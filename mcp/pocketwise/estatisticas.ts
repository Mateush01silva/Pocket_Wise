/**
 * Análise do histórico de gastos — lógica pura (testada em
 * estatisticas.test.ts).
 *
 * Critério de "gasto do mês" = o mesmo dos envelopes do app
 * (budgetCalculations.calcularGastoPorCategoria): despesas com status
 * 'pago' ou 'projetado', no mês dado por getMesEnvelope (parcelas contam no
 * mês do vencimento da fatura; o resto, na data da compra). Pendentes não
 * entram. Mês sem gasto conta como R$ 0 nas estatísticas.
 */
import { getMesEnvelope } from '../../src/lib/budgetCalculations'
import type { Lancamento } from '../../src/types'
import { arredondar2, type CategoriaCtx } from './planejamento'

// ---------------------------------------------------------------------------
// Estatística básica
// ---------------------------------------------------------------------------

export function media(v: number[]): number {
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0
}

/** Quantil com interpolação linear (mesmo método padrão do Excel/NumPy). */
export function quantil(v: number[], q: number): number {
  if (v.length === 0) return 0
  const o = [...v].sort((a, b) => a - b)
  const pos = (o.length - 1) * q
  const base = Math.floor(pos)
  const resto = pos - base
  return o[base + 1] !== undefined ? o[base] + resto * (o[base + 1] - o[base]) : o[base]
}

export const mediana = (v: number[]) => quantil(v, 0.5)

/** Desvio-padrão amostral (n − 1); 0 com menos de 2 valores. */
export function desvioPadrao(v: number[]): number {
  if (v.length < 2) return 0
  const m = media(v)
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1))
}

export type Tendencia = 'subindo' | 'estável' | 'caindo'

/**
 * Tendência pela inclinação da reta de mínimos quadrados, relativa à média:
 * acima de +5% da média por mês = subindo; abaixo de −5% = caindo.
 */
export function tendencia(serie: number[], limiar = 0.05): { tendencia: Tendencia; variacaoMensal: number } {
  const n = serie.length
  const m = media(serie)
  if (n < 3 || m <= 0) return { tendencia: 'estável', variacaoMensal: 0 }
  const mx = (n - 1) / 2
  let num = 0
  let den = 0
  serie.forEach((y, x) => {
    num += (x - mx) * (y - m)
    den += (x - mx) ** 2
  })
  const rel = num / den / m
  return {
    tendencia: rel > limiar ? 'subindo' : rel < -limiar ? 'caindo' : 'estável',
    variacaoMensal: Math.round(rel * 1000) / 10,
  }
}

// ---------------------------------------------------------------------------
// Outliers
// ---------------------------------------------------------------------------

export type ModoOutlier = 'nenhum' | 'moderado' | 'extremo'

/**
 * Lançamentos atípicos de um grupo (Tukey): valor > Q3 + k·IQR, com k = 1,5
 * (moderado) ou 3 (extremo). Para não marcar variações pequenas quando quase
 * todos os valores são iguais (IQR ≈ 0), exige também valor > 2× a mediana.
 * Precisa de pelo menos 4 lançamentos no grupo.
 */
export function outliersTukey<T extends { valor: number }>(itens: T[], modo: ModoOutlier): T[] {
  if (modo === 'nenhum' || itens.length < 4) return []
  const valores = itens.map((i) => i.valor)
  const q1 = quantil(valores, 0.25)
  const q3 = quantil(valores, 0.75)
  const k = modo === 'extremo' ? 3 : 1.5
  const cerca = q3 + k * (q3 - q1)
  const med = mediana(valores)
  return itens.filter((i) => i.valor > cerca && i.valor > 2 * med)
}

// ---------------------------------------------------------------------------
// Média de gastos por categoria
// ---------------------------------------------------------------------------

export const ehParcela = (l: Pick<Lancamento, 'parcela_total'>) => !!l.parcela_total && l.parcela_total > 1
/** Lançamento recorrente: assinatura ou recorrência (grupo sem nº de parcelas). */
export const ehFixo = (l: Pick<Lancamento, 'assinatura_id' | 'grupo_parcelas_id' | 'parcela_total'>) =>
  !!l.assinatura_id || (!!l.grupo_parcelas_id && !ehParcela(l))

export interface OpcoesMedia {
  excluirIds?: string[]
  excluirCategoriaIds?: string[]
  outliers?: ModoOutlier
  separarFixos?: boolean
  incluirParcelas?: boolean
}

export interface EstatSerie {
  porMes: number[]
  total: number
  media: number
  mediana: number
  minimo: number
  maximo: number
  desvioPadrao: number
  tendencia: Tendencia
  variacaoMensal: number
}

export interface LinhaCategoria {
  id: string
  nome: string
  stats: EstatSerie
  fixos?: EstatSerie
  variaveis?: EstatSerie
  subcategorias: Array<{ id: string | null; nome: string; stats: EstatSerie }>
}

export interface Excluido {
  id: string
  data: string
  valor: number
  categoria: string
  descricao: string
  motivo: string
}

export interface ResultadoMedia {
  meses: string[]
  categorias: LinhaCategoria[]
  total: EstatSerie
  totalFixos?: EstatSerie
  totalVariaveis?: EstatSerie
  excluidos: Excluido[]
}

export function estatSerie(porMes: number[]): EstatSerie {
  const t = tendencia(porMes)
  return {
    porMes: porMes.map(arredondar2),
    total: arredondar2(porMes.reduce((s, x) => s + x, 0)),
    media: arredondar2(media(porMes)),
    mediana: arredondar2(mediana(porMes)),
    minimo: arredondar2(porMes.length ? Math.min(...porMes) : 0),
    maximo: arredondar2(porMes.length ? Math.max(...porMes) : 0),
    desvioPadrao: arredondar2(desvioPadrao(porMes)),
    tendencia: t.tendencia,
    variacaoMensal: t.variacaoMensal,
  }
}

export function mediaGastosPorCategoria(
  lancamentos: Lancamento[],
  categorias: CategoriaCtx[],
  meses: string[],
  opcoes: OpcoesMedia = {}
): ResultadoMedia {
  const idxMes = new Map(meses.map((m, i) => [m, i]))
  const cat = new Map(categorias.map((c) => [c.id, c]))
  const nomeCat = (id: string | null) => (id ? (cat.get(id)?.nome ?? '(categoria removida)') : '(sem categoria)')
  const excluirIds = new Set(opcoes.excluirIds ?? [])
  const excluirCats = new Set(opcoes.excluirCategoriaIds ?? [])
  const incluirParcelas = opcoes.incluirParcelas ?? true
  const excluidos: Excluido[] = []
  const excluir = (l: Lancamento, motivo: string) =>
    excluidos.push({
      id: l.id,
      data: l.data,
      valor: l.valor,
      categoria: [nomeCat(l.categoria_id), l.subcategoria_id ? nomeCat(l.subcategoria_id) : null].filter(Boolean).join(' › '),
      descricao: l.observacao ?? '',
      motivo,
    })

  // 1) Gastos do período pelo critério do envelope
  let base = lancamentos.filter(
    (l) =>
      l.tipo === 'despesa' &&
      (l.status === 'pago' || l.status === 'projetado') &&
      idxMes.has(getMesEnvelope(l)) &&
      (incluirParcelas || !ehParcela(l))
  )

  // 2) Exclusões explícitas
  base = base.filter((l) => {
    if (excluirIds.has(l.id)) {
      excluir(l, 'excluído por id')
      return false
    }
    if ((l.categoria_id && excluirCats.has(l.categoria_id)) || (l.subcategoria_id && excluirCats.has(l.subcategoria_id))) {
      excluir(l, 'categoria excluída')
      return false
    }
    return true
  })

  // 3) Outliers por categoria (cada categoria tem seu próprio padrão)
  if (opcoes.outliers && opcoes.outliers !== 'nenhum') {
    const grupos = new Map<string, Lancamento[]>()
    for (const l of base) {
      const k = l.categoria_id ?? '-'
      grupos.set(k, [...(grupos.get(k) ?? []), l])
    }
    const fora = new Set<string>()
    for (const itens of grupos.values()) {
      for (const o of outliersTukey(itens, opcoes.outliers)) {
        fora.add(o.id)
        excluir(o, `outlier (${opcoes.outliers}) — muito acima do padrão da categoria`)
      }
    }
    base = base.filter((l) => !fora.has(l.id))
  }

  // 4) Séries mensais
  const zeros = () => meses.map(() => 0)
  const porCat = new Map<string, { total: number[]; fixos: number[]; variaveis: number[]; subs: Map<string, number[]> }>()
  const total = zeros()
  const totFixos = zeros()
  const totVar = zeros()
  for (const l of base) {
    const i = idxMes.get(getMesEnvelope(l))!
    const k = l.categoria_id ?? '-'
    if (!porCat.has(k)) porCat.set(k, { total: zeros(), fixos: zeros(), variaveis: zeros(), subs: new Map() })
    const g = porCat.get(k)!
    g.total[i] += l.valor
    total[i] += l.valor
    // Fixo = recorrente/assinatura ou categoria marcada como "Despesa Fixa" no app
    const fixo =
      ehFixo(l) || !!cat.get(l.categoria_id ?? '')?.despesa_fixa || !!cat.get(l.subcategoria_id ?? '')?.despesa_fixa
    if (fixo) {
      g.fixos[i] += l.valor
      totFixos[i] += l.valor
    } else {
      g.variaveis[i] += l.valor
      totVar[i] += l.valor
    }
    const sk = l.subcategoria_id ?? '-'
    if (!g.subs.has(sk)) g.subs.set(sk, zeros())
    g.subs.get(sk)![i] += l.valor
  }

  const linhas: LinhaCategoria[] = [...porCat.entries()].map(([id, g]) => {
    const subs = [...g.subs.entries()]
      .filter(([sk]) => g.subs.size > 1 || sk !== '-')
      .map(([sk, serie]) => ({
        id: sk === '-' ? null : sk,
        nome: sk === '-' ? '(sem subcategoria)' : nomeCat(sk),
        stats: estatSerie(serie),
      }))
      .sort((a, b) => b.stats.total - a.stats.total)
    return {
      id,
      nome: id === '-' ? '(sem categoria)' : nomeCat(id),
      stats: estatSerie(g.total),
      ...(opcoes.separarFixos ? { fixos: estatSerie(g.fixos), variaveis: estatSerie(g.variaveis) } : {}),
      subcategorias: subs,
    }
  })
  linhas.sort((a, b) => b.stats.total - a.stats.total)

  return {
    meses,
    categorias: linhas,
    total: estatSerie(total),
    ...(opcoes.separarFixos ? { totalFixos: estatSerie(totFixos), totalVariaveis: estatSerie(totVar) } : {}),
    excluidos: excluidos.sort((a, b) => b.valor - a.valor),
  }
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const mesCurto = (anoMes: string) =>
  `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(anoMes.slice(5, 7)) - 1]}/${anoMes.slice(2, 4)}`
const seta = { subindo: '↑ subindo', 'estável': '→ estável', caindo: '↓ caindo' }

function linhaStats(s: EstatSerie, meses: string[], detalharMeses: boolean): string {
  const base =
    `média ${brl(s.media)} · mediana ${brl(s.mediana)} · mín ${brl(s.minimo)} · máx ${brl(s.maximo)} · ` +
    `desvio ${brl(s.desvioPadrao)} · ${seta[s.tendencia]}${s.tendencia !== 'estável' ? ` (${s.variacaoMensal > 0 ? '+' : ''}${s.variacaoMensal}%/mês)` : ''}`
  if (!detalharMeses) return base
  return `${base}\n      por mês: ${s.porMes.map((v, i) => `${mesCurto(meses[i])} ${brl(v)}`).join(' | ')}`
}

export function formatarMediaGastos(r: ResultadoMedia): string {
  const { meses } = r
  const out = [
    `Gastos de ${mesCurto(meses[0])} a ${mesCurto(meses[meses.length - 1])} (${meses.length} meses; ` +
      'pagos + projetados, parcelas no mês da fatura; mês sem gasto = R$ 0)',
    '',
    `TOTAL: ${linhaStats(r.total, meses, true)}`,
  ]
  if (r.totalFixos && r.totalVariaveis) {
    out.push(`  Fixos (recorrências, assinaturas e categorias "Despesa Fixa"): ${linhaStats(r.totalFixos, meses, false)}`)
    out.push(`  Variáveis: ${linhaStats(r.totalVariaveis, meses, false)}`)
  }
  out.push('', 'Por categoria (maior gasto primeiro):')
  for (const c of r.categorias) {
    out.push(`• ${c.nome} — total ${brl(c.stats.total)}`)
    out.push(`    ${linhaStats(c.stats, meses, true)}`)
    if (c.fixos && c.variaveis && c.fixos.total > 0) {
      out.push(`    fixos: média ${brl(c.fixos.media)} · variáveis: média ${brl(c.variaveis.media)}`)
    }
    for (const s of c.subcategorias) {
      out.push(`    ◦ ${s.nome}: ${linhaStats(s.stats, meses, false)}`)
    }
  }
  if (r.excluidos.length) {
    out.push('', `Excluídos da análise (${r.excluidos.length}):`)
    for (const e of r.excluidos) {
      out.push(`  - ${e.data} ${brl(e.valor)} · ${e.categoria}${e.descricao ? ` · ${e.descricao}` : ''} · ${e.motivo} · id ${e.id}`)
    }
  }
  return out.join('\n')
}
