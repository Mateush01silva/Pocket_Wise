/**
 * Edição de um lançamento existente pelo MCP — lógica pura (testada em
 * edicao.test.ts), sem acesso ao banco.
 *
 * Escopo: ajustes do dia a dia (valor, status, data, descrição, categoria,
 * conta, portador, tags). Mudanças estruturais — tipo, forma de pagamento,
 * cartão, número de parcelas — e exclusões continuam sendo feitas no app.
 *
 * Regras espelhadas do app:
 * - Mudou a data de uma compra no crédito → recalcula a fatura
 *   (`data_vencimento_fatura`), mantendo o deslocamento mês a mês da parcela
 *   (mesma regra de `updateLancamento` em useTransacoesStore).
 * - Moeda estrangeira: `valor` segue em R$; ajustar o valor em R$ recalcula a
 *   cotação, ajustar o valor na moeda recalcula o valor em R$.
 * - Saldo da conta: quem ajusta é o trigger `atualizar_saldo_conta` do banco
 *   (desfaz o efeito antigo e aplica o novo) — aqui só avisamos o efeito.
 * - Em parcelas e recorrências, só o lançamento escolhido é alterado.
 */
import { addMonths, format, parseISO } from 'date-fns'
import { calcularDataVencimentoFatura } from '../../src/lib/faturaUtils'
import type { Lancamento } from '../../src/types'
import {
  ErroValidacao,
  STATUS,
  arredondar2,
  resolver,
  resolverCategoria,
  validarData,
  type Contexto,
  type StatusLancamento,
} from './planejamento'

export interface PedidoEdicao {
  valor?: number
  valor_original?: number
  status?: string
  data?: string
  observacao?: string
  categoria?: string
  subcategoria?: string
  conta?: string
  portador?: string
  tags?: string[]
}

export type LancamentoAtual = Pick<
  Lancamento,
  | 'id'
  | 'tipo'
  | 'data'
  | 'valor'
  | 'categoria_id'
  | 'subcategoria_id'
  | 'observacao'
  | 'forma_pagamento'
  | 'cartao_id'
  | 'portador_id'
  | 'conta_id'
  | 'parcela_atual'
  | 'parcela_total'
  | 'grupo_parcelas_id'
  | 'status'
  | 'data_vencimento_fatura'
  | 'assinatura_id'
  | 'tags'
  | 'moeda_original'
  | 'valor_original'
  | 'cotacao'
>

export type MudancasLancamento = Partial<
  Pick<
    Lancamento,
    | 'valor'
    | 'valor_original'
    | 'cotacao'
    | 'status'
    | 'data'
    | 'data_vencimento_fatura'
    | 'observacao'
    | 'categoria_id'
    | 'subcategoria_id'
    | 'conta_id'
    | 'portador_id'
    | 'tags'
  >
>

export interface PlanoEdicao {
  mudancas: MudancasLancamento
  /** "campo: antes → depois", para a prévia */
  alteracoes: string[]
  avisos: string[]
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const arredondar4 = (n: number) => Math.round(n * 10000) / 10000

export function planejarEdicao(atual: LancamentoAtual, pedido: PedidoEdicao, ctx: Contexto): PlanoEdicao {
  const mudancas: MudancasLancamento = {}
  const alteracoes: string[] = []
  const avisos: string[] = []

  const nomeCat = (id: string | null) => (id ? (ctx.categorias.find((c) => c.id === id)?.nome ?? '?') : '—')
  const nomeConta = (id: string | null) => (id ? (ctx.contas.find((c) => c.id === id)?.nome ?? '?') : 'nenhuma')
  const cartao = atual.cartao_id ? (ctx.cartoes.find((c) => c.id === atual.cartao_id) ?? null) : null
  const nomePortador = (id: string | null) =>
    id ? (cartao?.portadores?.find((p) => p.id === id)?.nome ?? '?') : 'nenhum'
  const ehCredito = atual.forma_pagamento === 'credito'

  // --- Valor / moeda estrangeira ---------------------------------------------
  if (pedido.valor != null && pedido.valor_original != null) {
    throw new ErroValidacao('Informe "valor" (em R$) OU "valor_original" (na moeda estrangeira), não os dois.')
  }
  if (pedido.valor != null) {
    if (!(pedido.valor > 0)) throw new ErroValidacao('O valor deve ser maior que zero.')
    const novo = arredondar2(pedido.valor)
    if (novo !== atual.valor) {
      mudancas.valor = novo
      alteracoes.push(`valor: ${brl(atual.valor)} → ${brl(novo)}`)
      if (atual.moeda_original && atual.valor_original) {
        const cot = arredondar4(novo / atual.valor_original)
        mudancas.cotacao = cot
        alteracoes.push(`cotação ${atual.moeda_original}: ${atual.cotacao ?? '?'} → ${cot} (valor na moeda mantido: ${atual.valor_original})`)
      }
    }
  }
  if (pedido.valor_original != null) {
    if (!atual.moeda_original || !atual.cotacao) {
      throw new ErroValidacao('Este lançamento é em R$: use "valor" para ajustar.')
    }
    if (!(pedido.valor_original > 0)) throw new ErroValidacao('O valor na moeda deve ser maior que zero.')
    if (pedido.valor_original !== atual.valor_original) {
      const novoBrl = arredondar2(pedido.valor_original * atual.cotacao)
      mudancas.valor_original = pedido.valor_original
      mudancas.valor = novoBrl
      alteracoes.push(
        `valor em ${atual.moeda_original}: ${atual.valor_original} → ${pedido.valor_original} ` +
          `(em R$: ${brl(atual.valor)} → ${brl(novoBrl)}, cotação ${atual.cotacao})`
      )
    }
  }

  // --- Status ----------------------------------------------------------------
  if (pedido.status != null) {
    if (!STATUS.includes(pedido.status as StatusLancamento)) {
      throw new ErroValidacao(`status inválido. Use: ${STATUS.join(', ')}.`)
    }
    if (pedido.status !== atual.status) {
      mudancas.status = pedido.status as StatusLancamento
      alteracoes.push(`status: ${atual.status} → ${pedido.status}`)
      if (ehCredito && pedido.status === 'pago') {
        avisos.push(
          'Compras no crédito normalmente ficam "projetado" e são quitadas junto com a fatura (pagamento da fatura no app).'
        )
      }
    }
  }

  // --- Data (e fatura, no crédito) -------------------------------------------
  if (pedido.data != null) {
    validarData(pedido.data)
    if (pedido.data !== atual.data) {
      mudancas.data = pedido.data
      alteracoes.push(`data: ${atual.data} → ${pedido.data}`)
      if (ehCredito && atual.cartao_id) {
        if (!cartao) throw new ErroValidacao('Cartão deste lançamento não encontrado; ajuste a data pelo app.')
        const base = calcularDataVencimentoFatura(pedido.data, cartao)
        const deslocamento = atual.parcela_atual && atual.parcela_atual > 1 ? atual.parcela_atual - 1 : 0
        const venc = deslocamento > 0 ? format(addMonths(parseISO(base), deslocamento), 'yyyy-MM-dd') : base
        if (venc !== atual.data_vencimento_fatura) {
          mudancas.data_vencimento_fatura = venc
          alteracoes.push(`fatura (vencimento): ${atual.data_vencimento_fatura ?? '—'} → ${venc}`)
        }
      }
    }
  }

  // --- Descrição -------------------------------------------------------------
  if (pedido.observacao != null) {
    const nova = pedido.observacao.trim() || null
    if (nova !== (atual.observacao ?? null)) {
      mudancas.observacao = nova
      alteracoes.push(`descrição: "${atual.observacao ?? ''}" → "${nova ?? ''}"`)
    }
  }

  // --- Categoria / subcategoria ----------------------------------------------
  if (pedido.categoria != null || pedido.subcategoria != null) {
    let categoriaId: string
    let subcategoriaId: string | null
    if (pedido.categoria != null) {
      const r = resolverCategoria(
        { tipo: atual.tipo, categoria: pedido.categoria, subcategoria: pedido.subcategoria },
        ctx
      )
      categoriaId = r.categoria.id
      subcategoriaId = r.subcategoria?.id ?? null
    } else {
      if (!atual.categoria_id) throw new ErroValidacao('Informe também a categoria.')
      const filhas = ctx.categorias.filter((c) => c.categoria_pai_id === atual.categoria_id)
      if (filhas.length === 0) {
        throw new ErroValidacao(`A categoria "${nomeCat(atual.categoria_id)}" não tem subcategorias.`)
      }
      categoriaId = atual.categoria_id
      subcategoriaId = resolver(filhas, pedido.subcategoria!, `Subcategoria de "${nomeCat(atual.categoria_id)}"`).id
    }
    if (categoriaId !== atual.categoria_id || subcategoriaId !== atual.subcategoria_id) {
      mudancas.categoria_id = categoriaId
      mudancas.subcategoria_id = subcategoriaId
      const rotulo = (c: string | null, s: string | null) => [nomeCat(c), s ? nomeCat(s) : null].filter(Boolean).join(' › ')
      alteracoes.push(`categoria: ${rotulo(atual.categoria_id, atual.subcategoria_id)} → ${rotulo(categoriaId, subcategoriaId)}`)
    }
  }

  // --- Conta (fora do crédito) -----------------------------------------------
  if (pedido.conta != null) {
    if (ehCredito) {
      throw new ErroValidacao('Compras no crédito não têm conta: a conta é escolhida ao pagar a fatura.')
    }
    const conta = resolver(
      ctx.contas.filter((c) => c.ativo),
      pedido.conta,
      'Conta bancária ativa'
    )
    if (conta.id !== atual.conta_id) {
      mudancas.conta_id = conta.id
      alteracoes.push(`conta: ${nomeConta(atual.conta_id)} → ${conta.nome}`)
    }
  }

  // --- Portador (só crédito) -------------------------------------------------
  if (pedido.portador != null) {
    if (!ehCredito || !cartao) throw new ErroValidacao('Portador só se aplica a compras no cartão de crédito.')
    const portadores = cartao.portadores ?? []
    if (portadores.length === 0) throw new ErroValidacao(`O cartão "${cartao.nome}" não tem portadores cadastrados.`)
    const p = resolver(portadores, pedido.portador, `Portador do cartão "${cartao.nome}"`)
    if (p.id !== atual.portador_id) {
      mudancas.portador_id = p.id
      alteracoes.push(`portador: ${nomePortador(atual.portador_id)} → ${p.nome}`)
    }
  }

  // --- Tags ------------------------------------------------------------------
  if (pedido.tags != null) {
    const novas = [...new Set(pedido.tags.map((t) => t.trim()).filter(Boolean))]
    const atuais = atual.tags ?? []
    if (novas.join('\u0000') !== atuais.join('\u0000')) {
      mudancas.tags = novas
      alteracoes.push(`tags: [${atuais.join(', ')}] → [${novas.join(', ')}]`)
    }
  }

  if (alteracoes.length === 0) {
    throw new ErroValidacao('Nada a alterar: os valores informados são iguais aos atuais.')
  }

  // --- Efeito no saldo (feito pelo trigger do banco) -------------------------
  const sinal = atual.tipo === 'receita' ? 1 : -1
  const antesConta = atual.status === 'pago' && atual.conta_id ? atual.conta_id : null
  const depoisStatus = mudancas.status ?? atual.status
  const depoisContaId = mudancas.conta_id !== undefined ? mudancas.conta_id : atual.conta_id
  const depoisConta = depoisStatus === 'pago' && depoisContaId ? depoisContaId : null
  const depoisValor = mudancas.valor ?? atual.valor
  const efeitos = new Map<string, number>()
  if (antesConta) efeitos.set(antesConta, (efeitos.get(antesConta) ?? 0) - sinal * atual.valor)
  if (depoisConta) efeitos.set(depoisConta, (efeitos.get(depoisConta) ?? 0) + sinal * depoisValor)
  for (const [contaId, delta] of efeitos) {
    const d = arredondar2(delta)
    if (d !== 0) {
      avisos.push(`Saldo da conta ${nomeConta(contaId)}: ${d > 0 ? '+' : '−'}${brl(Math.abs(d))} (ajustado automaticamente).`)
    }
  }

  if (atual.grupo_parcelas_id) {
    const qual = atual.parcela_total ? `parcela ${atual.parcela_atual}/${atual.parcela_total}` : 'este mês da recorrência'
    avisos.push(`Só este lançamento (${qual}) será alterado; os demais do grupo continuam iguais.`)
  }

  return { mudancas, alteracoes, avisos }
}

export function descreverEdicao(plano: PlanoEdicao): string {
  const linhas = ['Alterações:', ...plano.alteracoes.map((a) => `  • ${a}`)]
  if (plano.avisos.length) linhas.push('', ...plano.avisos.map((a) => `⚠️ ${a}`))
  return linhas.join('\n')
}
