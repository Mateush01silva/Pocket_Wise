/**
 * Planejamento de lançamentos do MCP do PocketWise.
 *
 * Replica as regras do app (TransactionModal + useTransacoesStore) sem tocar
 * no banco: valida o pedido e monta exatamente as linhas que o app gravaria.
 * A lógica de fatura vem do próprio app (src/lib/faturaUtils.ts), então as
 * duas pontas nunca divergem.
 */
import { addMonths, format, isValid, parseISO } from 'date-fns'
import { calcularDataVencimentoFatura } from '../../src/lib/faturaUtils'
import { MOEDAS } from '../../src/lib/moedas'
import { dividirEmParcelas, statusPadraoLancamento } from '../../src/lib/lancamentoRegras'

export type TipoLancamento = 'despesa' | 'receita'
export type FormaPagamento = 'dinheiro' | 'debito' | 'credito' | 'pix' | 'transferencia' | 'boleto'
export type StatusLancamento = 'pago' | 'pendente' | 'projetado'

export const FORMAS_PAGAMENTO: FormaPagamento[] = [
  'dinheiro',
  'debito',
  'credito',
  'pix',
  'transferencia',
  'boleto',
]
export const STATUS: StatusLancamento[] = ['pago', 'pendente', 'projetado']

/** Formas que exigem conta bancária (mesma regra do modal e da linha rápida) */
export const FORMAS_COM_CONTA_OBRIGATORIA: FormaPagamento[] = ['debito', 'pix', 'transferencia']

export const MAX_PARCELAS = 24
export const MAX_MESES_RECORRENCIA = 24

export interface CategoriaCtx {
  id: string
  nome: string
  tipo: TipoLancamento
  categoria_pai_id: string | null
  /** Marcada como "Despesa Fixa" no app (aluguel, condomínio…) */
  despesa_fixa?: boolean | null
}

export interface CartaoCtx {
  id: string
  nome: string
  dia_fechamento: number
  dia_vencimento: number
  ativo: boolean
  portadores: Array<{ id: string; nome: string }> | null
  limite?: number | null
}

export interface ContaCtx {
  id: string
  nome: string
  ativo: boolean
  saldo_atual?: number
  tipo?: string
}

export interface Contexto {
  categorias: CategoriaCtx[]
  cartoes: CartaoCtx[]
  contas: ContaCtx[]
}

export interface PedidoLancamento {
  tipo: TipoLancamento
  /** Valor total em R$. Não informe junto com `moeda` (aí é calculado). */
  valor?: number
  data: string
  categoria: string
  subcategoria?: string
  forma_pagamento: FormaPagamento
  cartao?: string
  portador?: string
  conta?: string
  status?: StatusLancamento
  parcelas?: number
  recorrente_meses?: number
  moeda?: { codigo: string; valor_original: number; cotacao: number }
  tags?: string[]
  observacao?: string
}

/** Uma linha de `lancamentos` como o app grava (sem family_id/criado_por) */
export interface LinhaLancamento {
  tipo: TipoLancamento
  categoria_id: string
  subcategoria_id: string | null
  valor: number
  data: string
  forma_pagamento: FormaPagamento
  cartao_id: string | null
  portador_id: string | null
  conta_id: string | null
  observacao: string | null
  status: StatusLancamento
  parcela_atual: number | null
  parcela_total: number | null
  grupo_parcelas_id: string | null
  data_vencimento_fatura: string | null
  tags: string[]
  moeda_original: string | null
  valor_original: number | null
  cotacao: number | null
}

export type ModoLancamento = 'simples' | 'parcelado' | 'recorrente'

export interface Plano {
  modo: ModoLancamento
  linhas: LinhaLancamento[]
  /** Valor total informado (R$), usado na checagem de duplicados como no app */
  valorTotal: number
  categoria: CategoriaCtx
  subcategoria: CategoriaCtx | null
  cartao: CartaoCtx | null
  conta: ContaCtx | null
  portador: { id: string; nome: string } | null
  avisos: string[]
}

export class ErroValidacao extends Error {}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

/** Data de hoje (yyyy-MM-dd) no fuso de Brasília */
export function hojeBrasil(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora)
}

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

export const arredondar2 = (n: number) => Math.round(n * 100) / 100

/**
 * Encontra um item por id ou nome (sem acento/maiúsculas). Aceita nome
 * parcial quando ele identifica um único item.
 */
export function resolver<T extends { id: string; nome: string }>(
  itens: T[],
  termo: string,
  oQue: string
): T {
  const exatoId = itens.find((i) => i.id === termo)
  if (exatoId) return exatoId

  const alvo = normalizar(termo)
  const exatos = itens.filter((i) => normalizar(i.nome) === alvo)
  if (exatos.length === 1) return exatos[0]

  const parciais = exatos.length > 1 ? exatos : itens.filter((i) => normalizar(i.nome).includes(alvo))
  if (parciais.length === 1) return parciais[0]

  const opcoes = (parciais.length > 1 ? parciais : itens).map((i) => i.nome).join(', ')
  if (parciais.length > 1) {
    throw new ErroValidacao(`"${termo}" é ambíguo para ${oQue}. Opções: ${opcoes}`)
  }
  throw new ErroValidacao(
    `${oQue} "${termo}" não encontrado(a).` + (opcoes ? ` Opções: ${opcoes}` : ' Nenhum(a) cadastrado(a).')
  )
}

export function validarData(data: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !isValid(parseISO(data)) || format(parseISO(data), 'yyyy-MM-dd') !== data) {
    throw new ErroValidacao(`Data inválida "${data}". Use o formato AAAA-MM-DD.`)
  }
}

// ---------------------------------------------------------------------------
// Planejamento
// ---------------------------------------------------------------------------

export function resolverCategoria(
  pedido: Pick<PedidoLancamento, 'tipo' | 'categoria' | 'subcategoria'>,
  ctx: Contexto
): { categoria: CategoriaCtx; subcategoria: CategoriaCtx | null } {
  const principais = ctx.categorias.filter((c) => c.tipo === pedido.tipo && !c.categoria_pai_id)
  // O tipo de uma subcategoria é o da categoria-pai (como no app, que as filtra
  // só pelo pai). O campo `tipo` da própria subcategoria não é confiável: há
  // registros gravados como "despesa" sob pais de receita.
  const idsPrincipais = new Set(principais.map((c) => c.id))
  const subs = ctx.categorias.filter((c) => c.categoria_pai_id && idsPrincipais.has(c.categoria_pai_id))

  let categoria: CategoriaCtx
  let subcategoria: CategoriaCtx | null = null

  try {
    categoria = resolver(principais, pedido.categoria, `Categoria de ${pedido.tipo}`)
  } catch (erroPrincipal) {
    // Se o nome é de uma subcategoria (e não foi informada outra), usa a
    // categoria-pai dela — o app também grava categoria + subcategoria
    if (pedido.subcategoria) throw erroPrincipal
    let sub: CategoriaCtx
    try {
      sub = resolver(subs, pedido.categoria, `Subcategoria de ${pedido.tipo}`)
    } catch {
      throw erroPrincipal
    }
    const pai = principais.find((c) => c.id === sub.categoria_pai_id)
    if (!pai) throw erroPrincipal
    categoria = pai
    subcategoria = sub
  }

  if (pedido.subcategoria) {
    const filhas = subs.filter((c) => c.categoria_pai_id === categoria.id)
    if (filhas.length === 0) {
      throw new ErroValidacao(`A categoria "${categoria.nome}" não tem subcategorias.`)
    }
    subcategoria = resolver(filhas, pedido.subcategoria, `Subcategoria de "${categoria.nome}"`)
  }

  return { categoria, subcategoria }
}

/**
 * Valida o pedido e monta as linhas exatamente como o app faria.
 * `hoje` (yyyy-MM-dd) e `novoId` são injetáveis para testes.
 */
export function planejarLancamento(
  pedido: PedidoLancamento,
  ctx: Contexto,
  hoje: string = hojeBrasil(),
  novoId: () => string = () => crypto.randomUUID()
): Plano {
  const avisos: string[] = []

  // --- Tipo, data -----------------------------------------------------------
  if (pedido.tipo !== 'despesa' && pedido.tipo !== 'receita') {
    throw new ErroValidacao('tipo deve ser "despesa" ou "receita".')
  }
  validarData(pedido.data)

  // --- Valor / moeda estrangeira ---------------------------------------------
  let valor: number
  let moedaOriginal: string | null = null
  let valorOriginal: number | null = null
  let cotacao: number | null = null

  if (pedido.moeda) {
    if (pedido.valor != null) {
      throw new ErroValidacao(
        'Informe "valor" (em R$) OU "moeda" (valor na moeda + cotação), não os dois — em moeda estrangeira o valor em R$ é calculado.'
      )
    }
    const codigo = pedido.moeda.codigo.toUpperCase()
    if (!MOEDAS.some((m) => m.codigo === codigo)) {
      throw new ErroValidacao(`Moeda "${codigo}" não suportada. Use: ${MOEDAS.map((m) => m.codigo).join(', ')}.`)
    }
    if (!(pedido.moeda.valor_original > 0) || !(pedido.moeda.cotacao > 0)) {
      throw new ErroValidacao('Informe o valor na moeda estrangeira e a cotação (ambos maiores que zero).')
    }
    moedaOriginal = codigo
    valorOriginal = pedido.moeda.valor_original
    cotacao = pedido.moeda.cotacao
    // Valor em R$ = valor na moeda × cotação (arredondado em centavos)
    valor = arredondar2(valorOriginal * cotacao)
  } else {
    if (pedido.valor == null) throw new ErroValidacao('Informe o valor.')
    valor = pedido.valor
  }
  if (!(valor > 0)) throw new ErroValidacao('O valor deve ser maior que zero.')

  // --- Categoria -------------------------------------------------------------
  const { categoria, subcategoria } = resolverCategoria(pedido, ctx)

  // --- Forma de pagamento, cartão, portador, conta ---------------------------
  const forma = pedido.forma_pagamento
  if (!FORMAS_PAGAMENTO.includes(forma)) {
    throw new ErroValidacao(`forma_pagamento inválida. Use: ${FORMAS_PAGAMENTO.join(', ')}.`)
  }

  let cartao: CartaoCtx | null = null
  let portador: { id: string; nome: string } | null = null
  let conta: ContaCtx | null = null

  if (forma === 'credito') {
    if (!pedido.cartao) throw new ErroValidacao('No crédito é obrigatório informar o cartão.')
    if (pedido.conta) {
      throw new ErroValidacao(
        'No crédito não se informa conta bancária: a conta é escolhida ao pagar a fatura.'
      )
    }
    cartao = resolver(
      ctx.cartoes.filter((c) => c.ativo),
      pedido.cartao,
      'Cartão de crédito ativo'
    )
    const portadores = cartao.portadores ?? []
    if (pedido.portador) {
      if (portadores.length === 0) {
        throw new ErroValidacao(`O cartão "${cartao.nome}" não tem portadores cadastrados.`)
      }
      portador = resolver(portadores, pedido.portador, `Portador do cartão "${cartao.nome}"`)
    } else if (portadores.length > 0) {
      avisos.push(
        `O cartão "${cartao.nome}" tem portadores (${portadores.map((p) => p.nome).join(', ')}), mas nenhum foi informado.`
      )
    }
  } else {
    if (pedido.cartao || pedido.portador) {
      throw new ErroValidacao('Cartão e portador só se aplicam à forma de pagamento "credito".')
    }
    if (FORMAS_COM_CONTA_OBRIGATORIA.includes(forma) && !pedido.conta) {
      throw new ErroValidacao('Selecione a conta bancária para esta forma de pagamento (débito, PIX e transferência).')
    }
    if (pedido.conta) {
      conta = resolver(
        ctx.contas.filter((c) => c.ativo),
        pedido.conta,
        'Conta bancária ativa'
      )
    }
  }

  // --- Parcelas / recorrência ------------------------------------------------
  const parcelas = pedido.parcelas ?? 1
  const meses = pedido.recorrente_meses ?? 1
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > MAX_PARCELAS) {
    throw new ErroValidacao(`parcelas deve ser um inteiro de 1 a ${MAX_PARCELAS}.`)
  }
  if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES_RECORRENCIA) {
    throw new ErroValidacao(`recorrente_meses deve ser um inteiro de 1 a ${MAX_MESES_RECORRENCIA}.`)
  }
  if (parcelas > 1 && forma !== 'credito') {
    throw new ErroValidacao('Parcelamento só existe no crédito (com cartão).')
  }
  if (parcelas > 1 && meses > 1) {
    throw new ErroValidacao('Escolha parcelas OU recorrência, não os dois (no app a recorrência ignora as parcelas).')
  }

  if (pedido.status && !STATUS.includes(pedido.status)) {
    throw new ErroValidacao(`status inválido. Use: ${STATUS.join(', ')}.`)
  }

  // --- Campos comuns ---------------------------------------------------------
  const tags = Array.from(new Set((pedido.tags ?? []).map((t) => t.trim()).filter(Boolean)))
  const observacao = pedido.observacao?.trim() || undefined
  const ehCredito = forma === 'credito' && cartao !== null

  const base = {
    tipo: pedido.tipo,
    categoria_id: categoria.id,
    subcategoria_id: subcategoria?.id ?? null,
    forma_pagamento: forma,
    cartao_id: cartao?.id ?? null,
    portador_id: portador?.id ?? null,
    conta_id: conta?.id ?? null,
    tags,
    moeda_original: moedaOriginal,
    cotacao,
  }

  const linhas: LinhaLancamento[] = []
  let modo: ModoLancamento

  if (meses > 1) {
    // Recorrente (useTransacoesStore.createLancamentoRecorrente)
    modo = 'recorrente'
    if (pedido.status) {
      avisos.push(
        'Na recorrência o status de cada mês é automático (igual ao app); o status informado foi ignorado.'
      )
    }
    const grupoId = novoId()
    for (let i = 0; i < meses; i++) {
      const dataMes = format(addMonths(parseISO(pedido.data), i), 'yyyy-MM-dd')
      const status: StatusLancamento = ehCredito
        ? dataMes <= hoje
          ? 'projetado'
          : 'pendente'
        : dataMes <= hoje
          ? 'pago'
          : 'pendente'
      linhas.push({
        ...base,
        valor,
        valor_original: valorOriginal,
        data: dataMes,
        observacao: `${observacao || ''} (Recorrente ${i + 1}/${meses})`.trim(),
        status,
        parcela_atual: null,
        parcela_total: null,
        grupo_parcelas_id: grupoId,
        data_vencimento_fatura: ehCredito ? calcularDataVencimentoFatura(dataMes, cartao!) : null,
      })
    }
  } else if (ehCredito && parcelas > 1) {
    // Parcelado (useTransacoesStore.createLancamentoParcelado)
    modo = 'parcelado'
    if (pedido.status && pedido.status !== 'projetado') {
      avisos.push('Parcelas sempre nascem como "projetado" (igual ao app); o status informado foi ignorado.')
    }
    const grupoId = novoId()
    const primeiroVencimento = calcularDataVencimentoFatura(pedido.data, cartao!)
    // Mesma divisão do app: centavos de diferença vão para a 1ª parcela
    const valores = dividirEmParcelas(valor, parcelas)
    const originais = valorOriginal != null ? dividirEmParcelas(valorOriginal, parcelas) : null
    for (let i = 1; i <= parcelas; i++) {
      linhas.push({
        ...base,
        valor: valores[i - 1],
        valor_original: originais ? originais[i - 1] : null,
        data: pedido.data,
        observacao: `Parcela ${i}/${parcelas}${observacao ? ` - ${observacao}` : ''}`,
        status: 'projetado',
        parcela_atual: i,
        parcela_total: parcelas,
        grupo_parcelas_id: grupoId,
        data_vencimento_fatura: format(addMonths(parseISO(primeiroVencimento), i - 1), 'yyyy-MM-dd'),
      })
    }
  } else {
    // Simples (useTransacoesStore.createLancamento)
    modo = 'simples'
    const statusAuto: StatusLancamento = statusPadraoLancamento(forma, pedido.data, hoje)
    linhas.push({
      ...base,
      valor,
      valor_original: valorOriginal,
      data: pedido.data,
      observacao: observacao ?? null,
      status: pedido.status ?? statusAuto,
      parcela_atual: null,
      parcela_total: null,
      grupo_parcelas_id: null,
      data_vencimento_fatura: ehCredito ? calcularDataVencimentoFatura(pedido.data, cartao!) : null,
    })
    if (!ehCredito && pedido.status === 'pago' && pedido.data > hoje) {
      avisos.push('Status "pago" com data futura: o saldo da conta já será alterado agora.')
    }
  }

  if (!ehCredito && !conta && linhas.some((l) => l.status === 'pago')) {
    avisos.push('Sem conta bancária: o lançamento não altera saldo de nenhuma conta.')
  }

  return {
    modo,
    linhas,
    valorTotal: valor,
    categoria,
    subcategoria,
    cartao,
    conta,
    portador,
    avisos,
  }
}

// ---------------------------------------------------------------------------
// Descrição (pré-visualização legível)
// ---------------------------------------------------------------------------

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const dataBr = (d: string) => format(parseISO(d), 'dd/MM/yyyy')

export function descreverPlano(plano: Plano): string {
  const l0 = plano.linhas[0]
  const cab: string[] = []
  const titulo = {
    simples: 'Lançamento simples',
    parcelado: `Compra parcelada em ${plano.linhas.length}x`,
    recorrente: `Lançamento recorrente por ${plano.linhas.length} meses`,
  }[plano.modo]

  cab.push(`${titulo} — ${l0.tipo === 'despesa' ? 'Despesa' : 'Receita'} de ${brl(plano.valorTotal)}`)
  cab.push(
    `Categoria: ${plano.categoria.nome}${plano.subcategoria ? ` › ${plano.subcategoria.nome}` : ''}`
  )
  cab.push(`Forma de pagamento: ${l0.forma_pagamento}`)
  if (plano.cartao) {
    cab.push(
      `Cartão: ${plano.cartao.nome} (fecha dia ${plano.cartao.dia_fechamento}, vence dia ${plano.cartao.dia_vencimento})`
    )
  }
  if (plano.portador) cab.push(`Portador: ${plano.portador.nome}`)
  if (plano.conta) cab.push(`Conta: ${plano.conta.nome}`)
  if (l0.moeda_original) {
    cab.push(`Moeda: ${l0.moeda_original} ${l0.valor_original} × cotação ${l0.cotacao}`)
  }
  if (l0.tags.length) cab.push(`Tags: ${l0.tags.join(', ')}`)

  const linhas = plano.linhas.map((l) => {
    const partes = [`${dataBr(l.data)}`, brl(l.valor), `status ${l.status}`]
    if (l.data_vencimento_fatura) partes.push(`fatura venc. ${dataBr(l.data_vencimento_fatura)}`)
    if (l.observacao) partes.push(`"${l.observacao}"`)
    return `  • ${partes.join(' · ')}`
  })

  const saldo = plano.linhas
    .filter((l) => l.conta_id && l.status === 'pago')
    .reduce((s, l) => s + (l.tipo === 'receita' ? l.valor : -l.valor), 0)

  const partes = [...cab, '', 'Linhas que serão gravadas:', ...linhas]
  if (saldo !== 0 && plano.conta) {
    partes.push('', `Efeito no saldo de "${plano.conta.nome}" agora: ${saldo > 0 ? '+' : ''}${brl(saldo)}`)
  }
  if (plano.avisos.length) partes.push('', 'Avisos:', ...plano.avisos.map((a) => `  ⚠️ ${a}`))
  return partes.join('\n')
}
