/**
 * Relatórios do MCP do PocketWise — funções PURAS (sem banco) para o Claude
 * analisar as finanças: resumo do mês, evolução, faturas, saldos, metas,
 * assinaturas e orçamento.
 *
 * Os critérios são os mesmos do app:
 * - "Gasto do mês" usa getMesEnvelope (parcelas contam no mês do vencimento
 *   da fatura; demais pela data da compra) e status 'pago' ou 'projetado'
 *   (src/lib/budgetCalculations.ts).
 * - Faturas e limite usam src/lib/faturaUtils.ts.
 */
import { addMonths, format, parseISO, startOfMonth } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { gerarEnvelopesDigitais, getMesEnvelope } from '../../src/lib/budgetCalculations'
import {
  calcularFaturaAtual,
  consomeLimiteCartao,
  getMesFaturaLancamento,
  isFaturaFechada,
  valorAssinadoFatura,
} from '../../src/lib/faturaUtils'
import type { Categoria, CategoriaBudget, Lancamento } from '../../src/types'
import type { CartaoCtx, CategoriaCtx, ContaCtx, Contexto } from './planejamento'

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100
export const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const pct = (parte: number, todo: number) => (todo > 0 ? `${Math.round((parte / todo) * 1000) / 10}%` : '—')
const dataBr = (d: string) => format(parseISO(d), 'dd/MM/yyyy')
export const nomeMes = (anoMes: string) => format(parseISO(`${anoMes}-01`), "MMMM 'de' yyyy", { locale: ptBR })

const efetivado = (l: Lancamento) => l.status === 'pago' || l.status === 'projetado'

/** Lista de meses 'yyyy-MM' terminando em `ultimo` (inclusive). */
export function mesesAte(ultimo: string, quantidade: number): string[] {
  const base = parseISO(`${ultimo}-01`)
  return Array.from({ length: quantidade }, (_, i) => format(addMonths(base, i - quantidade + 1), 'yyyy-MM'))
}

/** Primeiro e último dia (yyyy-MM-dd) de um intervalo de meses. */
export function limitesMeses(primeiro: string, ultimo: string): { inicio: string; fim: string } {
  const fim = format(addMonths(parseISO(`${ultimo}-01`), 1), 'yyyy-MM-dd')
  const fimReal = format(new Date(parseISO(fim).getTime() - 86400000), 'yyyy-MM-dd')
  return { inicio: `${primeiro}-01`, fim: fimReal }
}

function nomes(ctx: Contexto) {
  const cat = new Map(ctx.categorias.map((c) => [c.id, c.nome]))
  const cartao = new Map(ctx.cartoes.map((c) => [c.id, c]))
  const conta = new Map(ctx.contas.map((c) => [c.id, c.nome]))
  return { cat, cartao, conta }
}

function somarPor<K>(itens: Lancamento[], chave: (l: Lancamento) => K): Map<K, number> {
  const m = new Map<K, number>()
  for (const l of itens) m.set(chave(l), r2((m.get(chave(l)) ?? 0) + l.valor))
  return m
}

const ordenar = <K>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])

function descreverItem(l: Lancamento, ctx: Contexto): string {
  const n = nomes(ctx)
  const partes = [dataBr(l.data), brl(l.valor), n.cat.get(l.categoria_id ?? '') ?? 'Sem categoria']
  if (l.observacao) partes.push(`"${l.observacao}"`)
  if (l.cartao_id) partes.push(`cartão ${n.cartao.get(l.cartao_id)?.nome ?? '?'}`)
  return partes.join(' · ')
}

// ---------------------------------------------------------------------------
// Resumo de um mês
// ---------------------------------------------------------------------------

export interface ResumoMes {
  anoMes: string
  receitas: number
  despesas: number
  saldo: number
  despesasPorCategoria: Array<{ categoria: string; total: number; subcategorias: Array<[string, number]> }>
  receitasPorCategoria: Array<[string, number]>
  porFormaPagamento: Array<[string, number]>
  porCartao: Array<{ cartao: string; total: number; porPortador: Array<[string, number]> }>
  porTag: Array<[string, number]>
  maioresDespesas: Lancamento[]
  pendentes: Lancamento[]
  quantidade: number
}

export function resumoMes(lancamentos: Lancamento[], ctx: Contexto, anoMes: string): ResumoMes {
  const n = nomes(ctx)
  const doMes = lancamentos.filter((l) => getMesEnvelope(l) === anoMes)
  const ok = doMes.filter(efetivado)
  const despesas = ok.filter((l) => l.tipo === 'despesa')
  const receitas = ok.filter((l) => l.tipo === 'receita')
  const totalD = r2(despesas.reduce((s, l) => s + l.valor, 0))
  const totalR = r2(receitas.reduce((s, l) => s + l.valor, 0))

  const porCat = somarPor(despesas, (l) => l.categoria_id ?? '')
  const despesasPorCategoria = ordenar(porCat).map(([catId, total]) => {
    const subs = somarPor(
      despesas.filter((l) => (l.categoria_id ?? '') === catId),
      (l) => (l.subcategoria_id ? n.cat.get(l.subcategoria_id) ?? '?' : '(sem subcategoria)')
    )
    return { categoria: n.cat.get(catId) ?? 'Sem categoria', total, subcategorias: ordenar(subs) }
  })

  const credito = despesas.filter((l) => l.forma_pagamento === 'credito' && l.cartao_id)
  const porCartao = ordenar(somarPor(credito, (l) => l.cartao_id!)).map(([id, total]) => {
    const cartao = n.cartao.get(id)
    const portadores = new Map((cartao?.portadores ?? []).map((p) => [p.id, p.nome]))
    const porPortador = ordenar(
      somarPor(
        credito.filter((l) => l.cartao_id === id),
        (l) => (l.portador_id ? portadores.get(l.portador_id) ?? '?' : '(não informado)')
      )
    )
    return { cartao: cartao?.nome ?? '?', total, porPortador }
  })

  const porTag = new Map<string, number>()
  for (const l of despesas) for (const t of l.tags ?? []) porTag.set(t, r2((porTag.get(t) ?? 0) + l.valor))

  return {
    anoMes,
    receitas: totalR,
    despesas: totalD,
    saldo: r2(totalR - totalD),
    despesasPorCategoria,
    receitasPorCategoria: ordenar(somarPor(receitas, (l) => n.cat.get(l.categoria_id ?? '') ?? 'Sem categoria')),
    porFormaPagamento: ordenar(somarPor(despesas, (l) => l.forma_pagamento)),
    porCartao,
    porTag: ordenar(porTag),
    maioresDespesas: [...despesas].sort((a, b) => b.valor - a.valor).slice(0, 10),
    pendentes: doMes.filter((l) => l.status === 'pendente').sort((a, b) => a.data.localeCompare(b.data)),
    quantidade: doMes.length,
  }
}

export function formatarResumoMes(r: ResumoMes, ctx: Contexto): string {
  const linhas: string[] = [
    `Resumo de ${nomeMes(r.anoMes)} (${r.quantidade} lançamentos)`,
    `Receitas: ${brl(r.receitas)} · Despesas: ${brl(r.despesas)} · Saldo do mês: ${brl(r.saldo)}` +
      (r.receitas > 0 ? ` (taxa de poupança ${pct(r.saldo, r.receitas)})` : ''),
    '',
    'Despesas por categoria:',
  ]
  for (const c of r.despesasPorCategoria) {
    linhas.push(`  - ${c.categoria}: ${brl(c.total)} (${pct(c.total, r.despesas)})`)
    if (c.subcategorias.length > 1 || (c.subcategorias[0] && c.subcategorias[0][0] !== '(sem subcategoria)')) {
      for (const [sub, v] of c.subcategorias) linhas.push(`      · ${sub}: ${brl(v)}`)
    }
  }
  if (r.receitasPorCategoria.length) {
    linhas.push('', 'Receitas por categoria:', ...r.receitasPorCategoria.map(([c, v]) => `  - ${c}: ${brl(v)}`))
  }
  linhas.push('', 'Despesas por forma de pagamento:', ...r.porFormaPagamento.map(([f, v]) => `  - ${f}: ${brl(v)}`))
  if (r.porCartao.length) {
    linhas.push('', 'Despesas por cartão:')
    for (const c of r.porCartao) {
      linhas.push(`  - ${c.cartao}: ${brl(c.total)}`)
      if (c.porPortador.length > 1) for (const [p, v] of c.porPortador) linhas.push(`      · ${p}: ${brl(v)}`)
    }
  }
  if (r.porTag.length) linhas.push('', 'Por tag:', ...r.porTag.map(([t, v]) => `  - ${t}: ${brl(v)}`))
  if (r.maioresDespesas.length) {
    linhas.push('', 'Maiores despesas:', ...r.maioresDespesas.map((l) => `  - ${descreverItem(l, ctx)}`))
  }
  if (r.pendentes.length) {
    linhas.push('', 'Pendentes no mês (ainda não efetivados):')
    linhas.push(...r.pendentes.map((l) => `  - [${l.tipo}] ${descreverItem(l, ctx)}`))
  }
  linhas.push(
    '',
    'Critério (igual aos envelopes do app): status pago/projetado; parcelas contam no mês do vencimento da fatura.'
  )
  return linhas.join('\n')
}

// ---------------------------------------------------------------------------
// Evolução mensal
// ---------------------------------------------------------------------------

export interface EvolucaoMensal {
  meses: Array<{ anoMes: string; receitas: number; despesas: number; saldo: number }>
  categorias: Array<{ categoria: string; porMes: number[]; media: number }>
  mediaDespesas: number
  mediaReceitas: number
}

export function evolucaoMensal(lancamentos: Lancamento[], ctx: Contexto, meses: string[]): EvolucaoMensal {
  const n = nomes(ctx)
  const ok = lancamentos.filter(efetivado)
  const porMes = meses.map((anoMes) => {
    const doMes = ok.filter((l) => getMesEnvelope(l) === anoMes)
    const receitas = r2(doMes.filter((l) => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0))
    const despesas = r2(doMes.filter((l) => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0))
    return { anoMes, receitas, despesas, saldo: r2(receitas - despesas) }
  })

  const despesas = ok.filter((l) => l.tipo === 'despesa' && meses.includes(getMesEnvelope(l)))
  const totaisCat = ordenar(somarPor(despesas, (l) => l.categoria_id ?? ''))
  const categorias = totaisCat.slice(0, 10).map(([catId, total]) => ({
    categoria: n.cat.get(catId) ?? 'Sem categoria',
    porMes: meses.map((m) =>
      r2(despesas.filter((l) => (l.categoria_id ?? '') === catId && getMesEnvelope(l) === m).reduce((s, l) => s + l.valor, 0))
    ),
    media: r2(total / meses.length),
  }))

  return {
    meses: porMes,
    categorias,
    mediaDespesas: r2(porMes.reduce((s, m) => s + m.despesas, 0) / meses.length),
    mediaReceitas: r2(porMes.reduce((s, m) => s + m.receitas, 0) / meses.length),
  }
}

export function formatarEvolucao(e: EvolucaoMensal): string {
  const linhas = [
    `Evolução dos últimos ${e.meses.length} meses`,
    `Média mensal: receitas ${brl(e.mediaReceitas)} · despesas ${brl(e.mediaDespesas)}`,
    '',
    'Mês a mês:',
    ...e.meses.map((m) => `  - ${m.anoMes}: receitas ${brl(m.receitas)} · despesas ${brl(m.despesas)} · saldo ${brl(m.saldo)}`),
    '',
    `Principais categorias de despesa (valores por mês: ${e.meses.map((m) => m.anoMes).join(', ')}):`,
    ...e.categorias.map((c) => `  - ${c.categoria} (média ${brl(c.media)}): ${c.porMes.map(brl).join(' | ')}`),
    '',
    'Obs.: o mês atual pode estar incompleto.',
  ]
  return linhas.join('\n')
}

// ---------------------------------------------------------------------------
// Faturas dos cartões
// ---------------------------------------------------------------------------

export interface FaturaCartao {
  cartao: CartaoCtx
  limite: number | null
  limiteUsado: number
  faturaAtual: string // yyyy-MM (mês do vencimento)
  faturas: Array<{ anoMes: string; total: number; fechada: boolean; atual: boolean; itens: number }>
}

/**
 * `abertos`: lançamentos de crédito NÃO pagos (projetado/pendente).
 * `hoje`: data de referência.
 */
export function faturasCartoes(abertos: Lancamento[], cartoes: CartaoCtx[], hoje: Date, mesesFuturos = 12): FaturaCartao[] {
  return cartoes
    .filter((c) => c.ativo)
    .map((cartao) => {
      const doCartao = abertos.filter((l) => l.cartao_id === cartao.id && l.status !== 'pago')
      const atual = format(calcularFaturaAtual(cartao, hoje), 'yyyy-MM')
      const limiteMes = format(addMonths(startOfMonth(hoje), mesesFuturos), 'yyyy-MM')

      const porMes = new Map<string, { total: number; itens: number }>()
      for (const l of doCartao) {
        const mes = format(getMesFaturaLancamento(l, cartao), 'yyyy-MM')
        if (mes > limiteMes) continue
        const atualMes = porMes.get(mes) ?? { total: 0, itens: 0 }
        porMes.set(mes, { total: r2(atualMes.total + valorAssinadoFatura(l)), itens: atualMes.itens + 1 })
      }
      const faturas = [...porMes.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([anoMes, v]) => ({
          anoMes,
          total: v.total,
          itens: v.itens,
          atual: anoMes === atual,
          fechada: isFaturaFechada(parseISO(`${anoMes}-01`), cartao, hoje),
        }))

      const limiteUsado = r2(
        doCartao.filter((l) => consomeLimiteCartao(l, hoje)).reduce((s, l) => s + valorAssinadoFatura(l), 0)
      )
      return { cartao, limite: cartao.limite ?? null, limiteUsado, faturaAtual: atual, faturas }
    })
}

export function formatarFaturas(fs: FaturaCartao[]): string {
  if (fs.length === 0) return 'Nenhum cartão de crédito ativo.'
  const linhas: string[] = []
  for (const f of fs) {
    linhas.push(
      `${f.cartao.nome} (fecha dia ${f.cartao.dia_fechamento}, vence dia ${f.cartao.dia_vencimento})`,
      f.limite
        ? `  Limite: ${brl(f.limite)} · usado ${brl(f.limiteUsado)} (${pct(f.limiteUsado, f.limite)}) · disponível ${brl(r2(f.limite - f.limiteUsado))}`
        : `  Limite comprometido: ${brl(f.limiteUsado)} (limite não cadastrado)`
    )
    if (f.faturas.length === 0) linhas.push('  Nenhuma fatura em aberto.')
    for (const ft of f.faturas) {
      const rotulo = ft.anoMes < f.faturaAtual ? 'ANTERIOR, em aberto' : ft.atual ? 'atual' : ft.fechada ? 'fechada' : 'futura'
      linhas.push(`  - vence em ${ft.anoMes}: ${brl(ft.total)} (${ft.itens} itens, ${rotulo})`)
    }
    linhas.push('')
  }
  linhas.push('Valores das faturas consideram só itens ainda não pagos; estornos/créditos abatem o total.')
  return linhas.join('\n')
}

// ---------------------------------------------------------------------------
// Saldos, caixinhas e assinaturas
// ---------------------------------------------------------------------------

export interface CaixinhaResumo {
  nome: string
  tipo: string
  status: string
  saldo_atual: number
  meta_valor: number | null
  prazo_data: string | null
  valor_mercado: number | null
}

export function formatarPatrimonio(contas: ContaCtx[], caixinhas: CaixinhaResumo[], hoje: string): string {
  const ativas = contas.filter((c) => c.ativo)
  const totalContas = r2(ativas.reduce((s, c) => s + (c.saldo_atual ?? 0), 0))
  const caix = caixinhas.filter((c) => c.status !== 'concluida')
  const totalCaix = r2(caix.reduce((s, c) => s + (c.valor_mercado ?? c.saldo_atual), 0))
  const linhas = [
    `Contas bancárias (total ${brl(totalContas)}):`,
    ...(ativas.length ? ativas.map((c) => `  - ${c.nome}${c.tipo ? ` (${c.tipo})` : ''}: ${brl(c.saldo_atual ?? 0)}`) : ['  (nenhuma)']),
    '',
    `Caixinhas, objetivos e investimentos (total ${brl(totalCaix)}):`,
  ]
  if (caix.length === 0) linhas.push('  (nenhuma)')
  for (const c of caix) {
    const valor = c.valor_mercado ?? c.saldo_atual
    let extra = ''
    if (c.meta_valor) {
      extra = ` · meta ${brl(c.meta_valor)} (${pct(valor, c.meta_valor)})`
      if (c.prazo_data) {
        const mesesRest = Math.max(
          0,
          (parseISO(c.prazo_data).getFullYear() - parseISO(hoje).getFullYear()) * 12 +
            parseISO(c.prazo_data).getMonth() -
            parseISO(hoje).getMonth()
        )
        const falta = Math.max(0, c.meta_valor - valor)
        extra += ` · prazo ${dataBr(c.prazo_data)}`
        if (falta > 0) extra += mesesRest > 0 ? ` · faltam ${brl(falta)} (~${brl(r2(falta / mesesRest))}/mês)` : ` · faltam ${brl(falta)} (prazo vencido)`
      }
    }
    linhas.push(`  - ${c.nome} [${c.tipo}${c.status !== 'ativa' ? `, ${c.status}` : ''}]: ${brl(valor)}${extra}`)
  }
  linhas.push('', `Total (contas + caixinhas): ${brl(r2(totalContas + totalCaix))}`)
  return linhas.join('\n')
}

export interface AssinaturaResumo {
  nome: string
  valor: number
  frequencia: 'mensal' | 'anual'
  dia_cobranca: number
  categoria_id: string
  cartao_id: string | null
  ativa: boolean
}

export function formatarAssinaturas(assinaturas: AssinaturaResumo[], ctx: Contexto): string {
  const n = nomes(ctx)
  const ativas = assinaturas.filter((a) => a.ativa)
  if (ativas.length === 0) return 'Nenhuma assinatura ativa.'
  const mensal = (a: AssinaturaResumo) => (a.frequencia === 'anual' ? a.valor / 12 : a.valor)
  const total = r2(ativas.reduce((s, a) => s + mensal(a), 0))
  return [
    `Assinaturas ativas: ${ativas.length} · custo mensal equivalente ${brl(total)} · anual ${brl(r2(total * 12))}`,
    ...[...ativas]
      .sort((a, b) => mensal(b) - mensal(a))
      .map(
        (a) =>
          `  - ${a.nome}: ${brl(a.valor)}/${a.frequencia === 'anual' ? 'ano' : 'mês'}` +
          ` · dia ${a.dia_cobranca} · ${n.cat.get(a.categoria_id) ?? 'Sem categoria'}` +
          (a.cartao_id ? ` · cartão ${n.cartao.get(a.cartao_id)?.nome ?? '?'}` : '')
      ),
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Orçamento (envelopes) do mês
// ---------------------------------------------------------------------------

export interface OrcamentoResumo {
  mes_referencia: string
  meta_poupanca: number
  status: string
}

export function formatarOrcamento(
  orcamento: OrcamentoResumo | null,
  categoriasBudget: CategoriaBudget[],
  lancamentos: Lancamento[],
  categorias: CategoriaCtx[],
  anoMes: string
): string {
  if (!orcamento) return `Não há orçamento cadastrado para ${nomeMes(anoMes)}.`
  const envelopes = gerarEnvelopesDigitais(
    categoriasBudget,
    lancamentos,
    categorias as unknown as Categoria[],
    `${anoMes}-01`
  ).sort((a, b) => b.percentual_usado - a.percentual_usado)
  const orcado = r2(envelopes.reduce((s, e) => s + e.valor_orcado, 0))
  const gasto = r2(envelopes.reduce((s, e) => s + e.valor_gasto, 0))
  const rotulo = { saudavel: 'ok', atencao: 'ATENÇÃO', critico: 'ESTOURADO' } as Record<string, string>
  return [
    `Orçamento de ${nomeMes(anoMes)} (${orcamento.status}) · meta de poupança ${brl(orcamento.meta_poupanca)}`,
    `Total orçado ${brl(orcado)} · gasto ${brl(gasto)} (${pct(gasto, orcado)}) · disponível ${brl(r2(orcado - gasto))}`,
    '',
    'Envelopes (do mais usado ao menos usado):',
    ...envelopes.map(
      (e) =>
        `  - ${e.categoria.nome}: gasto ${brl(e.valor_gasto)} de ${brl(e.valor_orcado)} (${e.percentual_usado}%) · ` +
        `disponível ${brl(e.valor_disponivel)} · ${rotulo[e.status] ?? e.status} · prioridade ${e.prioridade}`
    ),
  ].join('\n')
}
