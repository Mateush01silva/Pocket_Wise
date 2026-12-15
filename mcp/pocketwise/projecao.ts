/**
 * Projeção de um mês: o que já está comprometido por categoria — lógica pura
 * (testada em projecao.test.ts).
 *
 * Mês de cada lançamento = getMesEnvelope do app (parcelas no mês da fatura;
 * o resto na data). Classificação:
 *   parcela      — compra parcelada no cartão (parcela_total > 1)
 *   assinatura   — lançamento gerado por uma assinatura (assinatura_id)
 *   recorrência  — repetição mensal (grupo sem nº de parcelas)
 *   pendente     — lançamento avulso ainda não pago
 *   realizado    — avulso já pago ou compra à vista no cartão (projetado)
 * Assinaturas ativas que ainda NÃO geraram lançamento no mês entram como
 * "assinatura (prevista)", sem contar duas vezes.
 */
import { getMesEnvelope } from '../../src/lib/budgetCalculations'
import type { Lancamento } from '../../src/types'
import { ehFixo, ehParcela } from './estatisticas'
import type { EnvelopeDb } from './orcamento'
import { arredondar2, type CategoriaCtx } from './planejamento'

export type TipoCompromisso = 'parcela' | 'assinatura' | 'recorrência' | 'pendente' | 'realizado' | 'assinatura (prevista)'

export interface AssinaturaProj {
  id: string
  nome: string
  valor: number
  frequencia: 'mensal' | 'anual'
  categoria_id: string
  primeira_cobranca: string
  ultima_cobranca: string | null
  ativa: boolean
}

export interface ItemCompromisso {
  tipo: TipoCompromisso
  valor: number
  descricao: string
}

export interface LinhaProjecao {
  categoria_id: string
  nome: string
  comprometido: number
  porTipo: Partial<Record<TipoCompromisso, number>>
  orcado: number | null
  itens: ItemCompromisso[]
}

export interface ResultadoProjecao {
  anoMes: string
  categorias: LinhaProjecao[]
  totalComprometido: number
  porTipo: Partial<Record<TipoCompromisso, number>>
  receitasLancadas: number
  totalOrcado: number | null
}

export function classificar(l: Lancamento): TipoCompromisso {
  if (ehParcela(l)) return 'parcela'
  if (l.assinatura_id) return 'assinatura'
  if (ehFixo(l)) return 'recorrência'
  if (l.status === 'pendente') return 'pendente'
  return 'realizado'
}

/** A assinatura cobra neste mês? (mensal: todo mês na vigência; anual: no mês da 1ª cobrança) */
export function assinaturaCobraNoMes(a: AssinaturaProj, anoMes: string): boolean {
  if (!a.ativa) return false
  const inicio = a.primeira_cobranca.slice(0, 7)
  if (anoMes < inicio) return false
  if (a.ultima_cobranca && anoMes > a.ultima_cobranca.slice(0, 7)) return false
  return a.frequencia === 'anual' ? a.primeira_cobranca.slice(5, 7) === anoMes.slice(5, 7) : true
}

export function projetarMes(
  lancamentos: Lancamento[],
  assinaturas: AssinaturaProj[],
  categorias: CategoriaCtx[],
  anoMes: string,
  envelopes: EnvelopeDb[] | null
): ResultadoProjecao {
  const cat = new Map(categorias.map((c) => [c.id, c]))
  const doMes = lancamentos.filter((l) => getMesEnvelope(l) === anoMes)
  const despesas = doMes.filter((l) => l.tipo === 'despesa')
  const linhas = new Map<string, LinhaProjecao>()
  const linha = (id: string) => {
    if (!linhas.has(id)) {
      linhas.set(id, {
        categoria_id: id,
        nome: cat.get(id)?.nome ?? '(sem categoria)',
        comprometido: 0,
        porTipo: {},
        orcado: null,
        itens: [],
      })
    }
    return linhas.get(id)!
  }
  const somar = (id: string, tipo: TipoCompromisso, valor: number, descricao: string) => {
    const l = linha(id)
    l.comprometido += valor
    l.porTipo[tipo] = (l.porTipo[tipo] ?? 0) + valor
    l.itens.push({ tipo, valor, descricao })
  }

  for (const l of despesas) {
    const descricao =
      (l.observacao || 'sem descrição') +
      (ehParcela(l) ? ` (${l.parcela_atual}/${l.parcela_total})` : '') +
      ` · ${l.status}`
    somar(l.categoria_id ?? '-', classificar(l), l.valor, descricao)
  }

  const jaGeradas = new Set(despesas.filter((l) => l.assinatura_id).map((l) => l.assinatura_id))
  for (const a of assinaturas) {
    if (jaGeradas.has(a.id) || !assinaturaCobraNoMes(a, anoMes)) continue
    somar(a.categoria_id, 'assinatura (prevista)', a.valor, `${a.nome} (${a.frequencia}, ainda não lançada)`)
  }

  if (envelopes) {
    for (const e of envelopes) {
      if (cat.get(e.categoria_id)?.tipo !== 'despesa') continue
      linha(e.categoria_id).orcado = e.valor_orcado
    }
  }

  const resultado = [...linhas.values()].map((l) => ({
    ...l,
    comprometido: arredondar2(l.comprometido),
    porTipo: Object.fromEntries(Object.entries(l.porTipo).map(([k, v]) => [k, arredondar2(v!)])),
    itens: l.itens.sort((a, b) => b.valor - a.valor),
  }))
  resultado.sort((a, b) => b.comprometido - a.comprometido)

  const porTipo: Partial<Record<TipoCompromisso, number>> = {}
  for (const l of resultado) {
    for (const [k, v] of Object.entries(l.porTipo)) {
      porTipo[k as TipoCompromisso] = arredondar2((porTipo[k as TipoCompromisso] ?? 0) + v!)
    }
  }

  return {
    anoMes,
    categorias: resultado,
    totalComprometido: arredondar2(resultado.reduce((s, l) => s + l.comprometido, 0)),
    porTipo,
    receitasLancadas: arredondar2(doMes.filter((l) => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)),
    totalOrcado: envelopes
      ? arredondar2(
          envelopes.filter((e) => cat.get(e.categoria_id)?.tipo === 'despesa').reduce((s, e) => s + e.valor_orcado, 0)
        )
      : null,
  }
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function formatarProjecao(r: ResultadoProjecao, nomeMes: string, detalhar = true): string {
  const out = [
    `Projeção de ${nomeMes} — já comprometido: ${brl(r.totalComprometido)}` +
      (r.totalOrcado != null ? ` de ${brl(r.totalOrcado)} orçados (sobra ${brl(arredondar2(r.totalOrcado - r.totalComprometido))})` : ' (mês sem orçamento)'),
    `Por tipo: ${Object.entries(r.porTipo).map(([k, v]) => `${k} ${brl(v!)}`).join(' · ') || 'nada lançado'}`,
    `Receitas já lançadas no mês: ${brl(r.receitasLancadas)}`,
    '',
    'Por categoria:',
  ]
  for (const l of r.categorias) {
    const comp =
      l.orcado != null
        ? ` / orçado ${brl(l.orcado)} → ${l.comprometido > l.orcado ? `ESTOURA em ${brl(arredondar2(l.comprometido - l.orcado))}` : `sobra ${brl(arredondar2(l.orcado - l.comprometido))}`}`
        : ''
    out.push(`• ${l.nome}: ${brl(l.comprometido)}${comp}`)
    if (detalhar) {
      for (const i of l.itens.slice(0, 8)) out.push(`    - ${i.tipo}: ${brl(i.valor)} · ${i.descricao}`)
      if (l.itens.length > 8) out.push(`    - … mais ${l.itens.length - 8} item(ns)`)
    }
  }
  return out.join('\n')
}
