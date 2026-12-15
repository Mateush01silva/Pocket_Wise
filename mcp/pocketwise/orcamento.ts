/**
 * Orçamento (aba de envelopes) — lógica pura usada pelas ferramentas de
 * escrita do MCP. Sem acesso ao banco; testada em orcamento.test.ts.
 *
 * Como o app guarda o orçamento (ver BudgetPlanningModal.tsx e
 * src/lib/budgetCalculations.ts):
 * - orcamentos_mensais: 1 por família e mês (mes_referencia = AAAA-MM-01),
 *   com meta_poupanca (R$) e meta_poupanca_percentual (% das receitas).
 * - categorias_budget: 1 linha por categoria PRINCIPAL. Categorias de despesa
 *   são os envelopes; categorias de receita são as "receitas previstas".
 *   Subcategorias não são orçadas (o gasto do envelope casa pela categoria_id
 *   do lançamento, que é sempre a principal).
 * - "Disponível" = receitas previstas + retiradas de caixinhas destinadas ao
 *   mês − envelopes de despesa − meta de poupança. Se ficar negativo o app
 *   NÃO deixa salvar; aqui é igual.
 * - Meta em %: calculada sobre as receitas previstas por categoria (sem as
 *   caixinhas), e o app grava em meta_poupanca o valor resultante.
 *
 * Todas as operações DEFINEM valores absolutos (nunca somam), então repetir a
 * mesma chamada não muda nada (idempotente).
 */
import { addMonths, format, parseISO } from 'date-fns'
import type { CategoriaPrioridade } from '../../src/types'
import { ErroValidacao, arredondar2, normalizar, resolver, type CategoriaCtx } from './planejamento'

export const MAX_MESES_ORCAMENTO = 24
export const PRIORIDADES: CategoriaPrioridade[] = ['essencial', 'importante', 'desejavel']

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const nomeMesCurto = (anoMes: string) => {
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return `${nomes[Number(anoMes.slice(5, 7)) - 1]}/${anoMes.slice(0, 4)}`
}

// ---------------------------------------------------------------------------
// Meses
// ---------------------------------------------------------------------------

export function validarAnoMes(anoMes: string, campo = 'mês'): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(anoMes)) {
    throw new ErroValidacao(`${campo} inválido "${anoMes}". Use AAAA-MM (ex.: 2027-03).`)
  }
}

/** Lista de meses AAAA-MM de `inicio` a `fim` (inclusive), no máximo 24. */
export function mesesIntervalo(inicio: string, fim: string = inicio, max = MAX_MESES_ORCAMENTO): string[] {
  validarAnoMes(inicio, 'mes_inicio')
  validarAnoMes(fim, 'mes_fim')
  if (fim < inicio) throw new ErroValidacao('mes_fim não pode ser anterior a mes_inicio.')
  const meses: string[] = []
  for (let d = parseISO(`${inicio}-01`); format(d, 'yyyy-MM') <= fim; d = addMonths(d, 1)) {
    meses.push(format(d, 'yyyy-MM'))
    if (meses.length > max) {
      throw new ErroValidacao(`Intervalo grande demais: no máximo ${max} meses por pedido.`)
    }
  }
  return meses
}

/** Valida um valor em R$: número ≥ 0 com no máximo 2 casas decimais. */
export function validarValorReais(valor: number, rotulo: string): number {
  if (!Number.isFinite(valor) || valor < 0) throw new ErroValidacao(`${rotulo}: o valor deve ser maior ou igual a zero.`)
  if (Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6) {
    throw new ErroValidacao(`${rotulo}: use no máximo 2 casas decimais (centavos).`)
  }
  return arredondar2(valor)
}

// ---------------------------------------------------------------------------
// Estado de um mês e totais
// ---------------------------------------------------------------------------

export interface OrcamentoMesDb {
  id: string
  mes_referencia: string
  meta_poupanca: number
  meta_poupanca_percentual: number | null
  status: string
}

export interface EnvelopeDb {
  id?: string
  categoria_id: string
  valor_orcado: number
  prioridade: CategoriaPrioridade
}

export interface EstadoMes {
  anoMes: string
  orcamento: OrcamentoMesDb | null
  envelopes: EnvelopeDb[]
  /** Retiradas de caixinhas destinadas a compor este mês */
  retiradasCaixinhas: number
}

export interface TotaisMes {
  receitasPrevistas: number
  retiradasCaixinhas: number
  despesasOrcadas: number
  metaPoupanca: number
  disponivel: number
}

/** Meta efetiva (R$): percentual sobre as receitas previstas, ou o valor fixo. */
export function metaEfetiva(meta: { valor: number; percentual: number | null }, receitasPrevistas: number): number {
  return meta.percentual ? arredondar2((receitasPrevistas * meta.percentual) / 100) : arredondar2(meta.valor)
}

export function totaisMes(
  envelopes: EnvelopeDb[],
  meta: { valor: number; percentual: number | null },
  retiradasCaixinhas: number,
  categorias: CategoriaCtx[]
): TotaisMes {
  const tipo = new Map(categorias.map((c) => [c.id, c.tipo]))
  const receitasPrevistas = arredondar2(
    envelopes.filter((e) => tipo.get(e.categoria_id) === 'receita').reduce((s, e) => s + e.valor_orcado, 0)
  )
  const despesasOrcadas = arredondar2(
    envelopes.filter((e) => tipo.get(e.categoria_id) === 'despesa').reduce((s, e) => s + e.valor_orcado, 0)
  )
  const metaPoupanca = metaEfetiva(meta, receitasPrevistas)
  return {
    receitasPrevistas,
    retiradasCaixinhas: arredondar2(retiradasCaixinhas),
    despesasOrcadas,
    metaPoupanca,
    disponivel: arredondar2(receitasPrevistas + retiradasCaixinhas - despesasOrcadas - metaPoupanca),
  }
}

export function totaisDoEstado(estado: EstadoMes, categorias: CategoriaCtx[]): TotaisMes {
  return totaisMes(
    estado.envelopes,
    {
      valor: estado.orcamento?.meta_poupanca ?? 0,
      percentual: estado.orcamento?.meta_poupanca_percentual ?? null,
    },
    estado.retiradasCaixinhas,
    categorias
  )
}

// ---------------------------------------------------------------------------
// Categorias orçáveis
// ---------------------------------------------------------------------------

/**
 * Resolve uma categoria PRINCIPAL do tipo pedido (nome ou id). Se o nome for
 * de uma subcategoria, explica que o app só orça a categoria principal.
 */
export function resolverCategoriaOrcavel(
  termo: string,
  tipo: 'despesa' | 'receita',
  categorias: CategoriaCtx[]
): CategoriaCtx {
  const principais = categorias.filter((c) => c.tipo === tipo && !c.categoria_pai_id)
  try {
    return resolver(principais, termo, `Categoria de ${tipo}`)
  } catch (e) {
    const alvo = normalizar(termo)
    const sub = categorias.find((c) => c.categoria_pai_id && (c.id === termo || normalizar(c.nome) === alvo))
    if (sub) {
      const pai = categorias.find((c) => c.id === sub.categoria_pai_id)
      throw new ErroValidacao(
        `"${sub.nome}" é uma subcategoria${pai ? ` de "${pai.nome}"` : ''}. O orçamento do app é feito só por ` +
          `categoria principal${pai ? ` — use "${pai.nome}"` : ''}.`
      )
    }
    const outroTipo = categorias.find(
      (c) => c.tipo !== tipo && !c.categoria_pai_id && (c.id === termo || normalizar(c.nome) === alvo)
    )
    if (outroTipo) {
      throw new ErroValidacao(
        `"${outroTipo.nome}" é uma categoria de ${outroTipo.tipo}. ` +
          (tipo === 'despesa'
            ? 'Receitas previstas são definidas com pocketwise_definir_receita_prevista.'
            : 'Envelopes de despesa são definidos com pocketwise_definir_orcamento.')
      )
    }
    throw e
  }
}

// ---------------------------------------------------------------------------
// Planejamento de mudanças
// ---------------------------------------------------------------------------

export interface ItemValor {
  categoria_id: string
  valor: number
  prioridade?: CategoriaPrioridade
}

export interface MudancaMes {
  anoMes: string
  /** Valores absolutos por categoria (substituem o valor atual) */
  itens: ItemValor[]
  /** Nova meta: valor fixo OU percentual (percentual null = valor fixo) */
  meta?: { valor: number; percentual: number | null }
}

export interface AlteracaoEnvelope {
  categoria_id: string
  nome: string
  tipo: 'despesa' | 'receita'
  anterior: number | null
  novo: number
  prioridade: CategoriaPrioridade
}

export interface PlanoMes {
  anoMes: string
  orcamentoId: string | null
  criarOrcamento: boolean
  alteracoes: AlteracaoEnvelope[]
  /** Linhas a gravar em categorias_budget (só as que mudam) */
  upserts: EnvelopeDb[]
  /** Campos a gravar em orcamentos_mensais (meta), ou null se não muda */
  meta: { meta_poupanca: number; meta_poupanca_percentual: number | null } | null
  metaAntes: { valor: number; percentual: number | null }
  antes: TotaisMes
  depois: TotaisMes
}

export interface PlanoOrcamento {
  meses: PlanoMes[]
  /** true quando nada muda em nenhum mês (chamada repetida) */
  semMudancas: boolean
}

export function planejarMudancas(
  estados: EstadoMes[],
  mudancas: MudancaMes[],
  categorias: CategoriaCtx[]
): PlanoOrcamento {
  const porMes = new Map(estados.map((e) => [e.anoMes, e]))
  const nomeCat = new Map(categorias.map((c) => [c.id, c]))
  const meses: PlanoMes[] = []
  const desbalanceados: string[] = []

  for (const mud of mudancas) {
    const estado = porMes.get(mud.anoMes)
    if (!estado) throw new Error(`Estado do mês ${mud.anoMes} não carregado.`)
    if (estado.orcamento?.status === 'fechado') {
      throw new ErroValidacao(
        `O orçamento de ${nomeMesCurto(mud.anoMes)} está FECHADO no app; ele não pode ser alterado por aqui.`
      )
    }

    const atuais = new Map(estado.envelopes.map((e) => [e.categoria_id, e]))
    const finais = new Map(estado.envelopes.map((e) => [e.categoria_id, { ...e }]))
    const alteracoes: AlteracaoEnvelope[] = []
    const upserts: EnvelopeDb[] = []

    const vistos = new Set<string>()
    for (const item of mud.itens) {
      if (vistos.has(item.categoria_id)) {
        throw new ErroValidacao(`A categoria "${nomeCat.get(item.categoria_id)?.nome}" aparece duas vezes no pedido.`)
      }
      vistos.add(item.categoria_id)
      const cat = nomeCat.get(item.categoria_id)
      if (!cat) throw new ErroValidacao(`Categoria ${item.categoria_id} não encontrada.`)
      const atual = atuais.get(item.categoria_id)
      const prioridade = item.prioridade ?? atual?.prioridade ?? 'importante'
      const novo = arredondar2(item.valor)
      if (atual && atual.valor_orcado === novo && atual.prioridade === prioridade) continue
      alteracoes.push({
        categoria_id: item.categoria_id,
        nome: cat.nome,
        tipo: cat.tipo,
        anterior: atual ? atual.valor_orcado : null,
        novo,
        prioridade,
      })
      const linha: EnvelopeDb = { categoria_id: item.categoria_id, valor_orcado: novo, prioridade }
      upserts.push(linha)
      finais.set(item.categoria_id, linha)
    }

    const metaAntes = {
      valor: estado.orcamento?.meta_poupanca ?? 0,
      percentual: estado.orcamento?.meta_poupanca_percentual ?? null,
    }
    const metaDepois = mud.meta ?? metaAntes
    const antes = totaisDoEstado(estado, categorias)
    const depois = totaisMes([...finais.values()], metaDepois, estado.retiradasCaixinhas, categorias)

    // Como o app: com meta em %, grava em meta_poupanca o valor resultante
    // (que muda quando as receitas previstas mudam)
    const metaGravar = {
      meta_poupanca: depois.metaPoupanca,
      meta_poupanca_percentual: metaDepois.percentual,
    }
    const metaMudou =
      metaGravar.meta_poupanca !== arredondar2(metaAntes.valor) ||
      (metaGravar.meta_poupanca_percentual ?? null) !== (metaAntes.percentual ?? null)

    const plano: PlanoMes = {
      anoMes: mud.anoMes,
      orcamentoId: estado.orcamento?.id ?? null,
      criarOrcamento: !estado.orcamento,
      alteracoes,
      upserts,
      meta: metaMudou ? metaGravar : null,
      metaAntes,
      antes,
      depois,
    }
    // Sem nenhuma mudança: não cria orçamento vazio nem regrava
    if (alteracoes.length === 0 && !plano.meta) {
      plano.criarOrcamento = false
    }
    if (depois.disponivel < -0.004 && (alteracoes.length > 0 || plano.meta)) {
      desbalanceados.push(
        `${nomeMesCurto(mud.anoMes)}: receitas ${brl(depois.receitasPrevistas)}` +
          (depois.retiradasCaixinhas ? ` + caixinhas ${brl(depois.retiradasCaixinhas)}` : '') +
          ` < despesas ${brl(depois.despesasOrcadas)} + poupança ${brl(depois.metaPoupanca)} ` +
          `(faltam ${brl(-depois.disponivel)})`
      )
    }
    meses.push(plano)
  }

  if (desbalanceados.length) {
    throw new ErroValidacao(
      'O orçamento ficaria desbalanceado (o app não permite salvar assim: receitas devem ser ≥ despesas + poupança):\n' +
        desbalanceados.map((d) => `  • ${d}`).join('\n') +
        '\nAjuste os valores, defina/aumente as receitas previstas (pocketwise_definir_receita_prevista) ' +
        'ou reduza a meta de poupança.'
    )
  }

  return { meses, semMudancas: meses.every((m) => m.alteracoes.length === 0 && !m.meta) }
}

// ---------------------------------------------------------------------------
// Cópia de orçamento
// ---------------------------------------------------------------------------

export interface OpcoesCopia {
  ajustePercentual?: number
  incluirReceitas?: boolean
  incluirMeta?: boolean
}

/**
 * Monta as mudanças para copiar `origem` em cada destino. O valor no destino
 * é sempre origem × (1 + ajuste%) — nunca soma ao que já existe, então copiar
 * de novo não acumula. Categorias que existem só no destino ficam intactas.
 */
export function mudancasDeCopia(
  origem: EstadoMes,
  destinos: string[],
  categorias: CategoriaCtx[],
  opcoes: OpcoesCopia = {}
): MudancaMes[] {
  if (!origem.orcamento) throw new ErroValidacao(`Não há orçamento em ${nomeMesCurto(origem.anoMes)} para copiar.`)
  if (destinos.includes(origem.anoMes)) {
    throw new ErroValidacao('O mês de origem não pode estar entre os destinos.')
  }
  const ajuste = opcoes.ajustePercentual ?? 0
  if (!Number.isFinite(ajuste) || ajuste <= -100 || ajuste > 500) {
    throw new ErroValidacao('ajuste_percentual deve estar entre -99,99 e 500.')
  }
  const tipo = new Map(categorias.map((c) => [c.id, c.tipo]))
  const incluirReceitas = opcoes.incluirReceitas ?? true
  const fonte = origem.envelopes.filter(
    (e) => tipo.get(e.categoria_id) === 'despesa' || (incluirReceitas && tipo.get(e.categoria_id) === 'receita')
  )
  if (fonte.length === 0) throw new ErroValidacao(`O orçamento de ${nomeMesCurto(origem.anoMes)} não tem envelopes.`)
  const fator = 1 + ajuste / 100
  const itens: ItemValor[] = fonte.map((e) => ({
    categoria_id: e.categoria_id,
    valor: arredondar2(e.valor_orcado * fator),
    prioridade: e.prioridade,
  }))
  const incluirMeta = opcoes.incluirMeta ?? true
  const meta = incluirMeta
    ? origem.orcamento.meta_poupanca_percentual
      ? { valor: 0, percentual: origem.orcamento.meta_poupanca_percentual }
      : { valor: arredondar2(origem.orcamento.meta_poupanca * fator), percentual: null }
    : undefined
  return destinos.map((anoMes) => ({ anoMes, itens, meta }))
}

// ---------------------------------------------------------------------------
// Prévia
// ---------------------------------------------------------------------------

const seta = (a: number, b: number) => (a === b ? brl(b) : `${brl(a)} → ${brl(b)}`)

export function descreverPlanoOrcamento(plano: PlanoOrcamento): string {
  if (plano.semMudancas) return 'Nada a alterar: os valores pedidos já estão gravados.'
  const blocos: string[] = []
  const soma = { antes: { r: 0, d: 0, disp: 0 }, depois: { r: 0, d: 0, disp: 0 } }
  for (const m of plano.meses) {
    soma.antes.r += m.antes.receitasPrevistas
    soma.antes.d += m.antes.despesasOrcadas
    soma.antes.disp += m.antes.disponivel
    soma.depois.r += m.depois.receitasPrevistas
    soma.depois.d += m.depois.despesasOrcadas
    soma.depois.disp += m.depois.disponivel
    if (m.alteracoes.length === 0 && !m.meta) {
      blocos.push(`${nomeMesCurto(m.anoMes)}: sem mudanças.`)
      continue
    }
    const linhas = [`${nomeMesCurto(m.anoMes)}${m.criarOrcamento ? ' (orçamento novo)' : ''}:`]
    for (const a of m.alteracoes) {
      const rotulo = a.tipo === 'receita' ? `${a.nome} (receita prevista)` : a.nome
      const antes = a.anterior == null ? 'não orçado' : brl(a.anterior)
      linhas.push(`  • ${rotulo}: ${antes} → ${brl(a.novo)}${a.anterior == null ? ` · prioridade ${a.prioridade}` : ''}`)
    }
    if (m.meta) {
      const descr = (v: number, p: number | null) => (p ? `${p}% (${brl(v)})` : brl(v))
      linhas.push(
        `  • Meta de poupança: ${descr(m.metaAntes.valor, m.metaAntes.percentual)} → ` +
          `${descr(m.meta.meta_poupanca, m.meta.meta_poupanca_percentual)}`
      )
    }
    linhas.push(
      `  Receitas previstas ${seta(m.antes.receitasPrevistas, m.depois.receitasPrevistas)}` +
        (m.depois.retiradasCaixinhas ? ` (+ caixinhas ${brl(m.depois.retiradasCaixinhas)})` : '') +
        ` · Despesas orçadas ${seta(m.antes.despesasOrcadas, m.depois.despesasOrcadas)}` +
        ` · Poupança ${seta(m.antes.metaPoupanca, m.depois.metaPoupanca)}` +
        ` · Disponível ${seta(m.antes.disponivel, m.depois.disponivel)}`
    )
    blocos.push(linhas.join('\n'))
  }
  if (plano.meses.length > 1) {
    const r = (n: number) => arredondar2(n)
    blocos.push(
      `TOTAL ${plano.meses.length} meses — receitas previstas ${seta(r(soma.antes.r), r(soma.depois.r))} · ` +
        `despesas orçadas ${seta(r(soma.antes.d), r(soma.depois.d))} · disponível ${seta(r(soma.antes.disp), r(soma.depois.disp))}`
    )
  }
  return blocos.join('\n\n')
}
