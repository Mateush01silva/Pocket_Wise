/**
 * Acesso a dados do MCP — sempre com o cliente Supabase DO USUÁRIO (anon key
 * + token dele), então tudo passa pelo RLS. Nada aqui usa service role.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { endOfMonth, format, parseISO } from 'date-fns'
import type { Contexto } from './planejamento'
import type { Lancamento, TransacaoCaixinha } from '../../src/types'
import { getRetiradasCaixinhasParaMes } from '../../src/lib/financialCalculations'
import type { EnvelopeDb, EstadoMes, OrcamentoMesDb, PlanoOrcamento } from './orcamento'

export interface Sessao {
  sb: SupabaseClient
  userId: string
}

export interface Familia {
  userId: string
  familyId: string
  nome: string
}

/** Família ATIVA do usuário — a mesma que o app usa (users.family_id). */
export async function familiaAtiva({ sb, userId }: Sessao): Promise<Familia> {
  const { data, error } = await sb.from('users').select('family_id').eq('id', userId).single()
  if (error) throw new Error(`Erro ao buscar a família: ${error.message}`)
  const familyId = (data as { family_id: string | null } | null)?.family_id
  if (!familyId) throw new Error('Usuário sem família ativa. Abra o app e selecione uma família.')
  const { data: fam } = await sb.from('families').select('nome').eq('id', familyId).maybeSingle()
  return { userId, familyId, nome: (fam as { nome?: string } | null)?.nome ?? '(sem nome)' }
}

export async function carregarContexto(sb: SupabaseClient, familyId: string): Promise<Contexto> {
  const [cats, carts, contas] = await Promise.all([
    sb.from('categorias').select('id, nome, tipo, categoria_pai_id, despesa_fixa').eq('family_id', familyId).order('nome'),
    sb
      .from('cartoes')
      .select('id, nome, dia_fechamento, dia_vencimento, ativo, portadores, limite')
      .eq('family_id', familyId)
      .order('nome'),
    sb.from('contas_bancarias').select('id, nome, ativo, saldo_atual, tipo').eq('family_id', familyId).order('nome'),
  ])
  for (const r of [cats, carts, contas]) {
    if (r.error) throw new Error(`Erro ao carregar dados da família: ${r.error.message}`)
  }
  return {
    categorias: (cats.data ?? []) as Contexto['categorias'],
    cartoes: (carts.data ?? []) as Contexto['cartoes'],
    contas: (contas.data ?? []) as Contexto['contas'],
  }
}

const PAGINA = 1000

/**
 * Busca TODAS as linhas de uma consulta, paginando com .range() — o
 * PostgREST corta em 1.000 linhas por requisição.
 */
export async function buscarTodos<T>(
  montar: () => { range: (de: number, ate: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> },
  limiteSeguranca = 20000
): Promise<T[]> {
  const todos: T[] = []
  for (let de = 0; de < limiteSeguranca; de += PAGINA) {
    const { data, error } = await montar().range(de, de + PAGINA - 1)
    if (error) throw new Error(`Erro ao consultar: ${error.message}`)
    const linhas = (data ?? []) as T[]
    todos.push(...linhas)
    if (linhas.length < PAGINA) break
  }
  return todos
}

/**
 * Lançamentos que pertencem ao período [inicio, fim] por DATA da compra OU
 * pelo vencimento da fatura (parcelas contam no mês do vencimento — regra
 * getMesEnvelope do app). As funções de relatório filtram o critério exato.
 */
export function lancamentosDoPeriodo(sb: SupabaseClient, familyId: string, inicio: string, fim: string) {
  return buscarTodos<Lancamento>(() =>
    sb
      .from('lancamentos')
      .select('*')
      .eq('family_id', familyId)
      .or(
        `and(data.gte.${inicio},data.lte.${fim}),and(data_vencimento_fatura.gte.${inicio},data_vencimento_fatura.lte.${fim})`
      )
      .order('data', { ascending: true })
      .order('id', { ascending: true })
  )
}

/** Lançamentos de crédito ainda não pagos (faturas em aberto e futuras). */
export function creditoEmAberto(sb: SupabaseClient, familyId: string) {
  return buscarTodos<Lancamento>(() =>
    sb
      .from('lancamentos')
      .select('*')
      .eq('family_id', familyId)
      .eq('forma_pagamento', 'credito')
      .neq('status', 'pago')
      .order('data', { ascending: true })
      .order('id', { ascending: true })
  )
}

// ---------------------------------------------------------------------------
// Orçamento
// ---------------------------------------------------------------------------

/** Header lido pelo trigger de auditoria (migration 082) para marcar origem='mcp'. */
export const HEADER_ORIGEM = { 'x-pocketwise-origem': 'mcp' } as const

/** Estado de cada mês: orçamento, envelopes e retiradas de caixinhas destinadas a ele. */
export async function carregarEstadosMeses(sb: SupabaseClient, familyId: string, meses: string[]): Promise<EstadoMes[]> {
  if (meses.length === 0) return []
  const { data: orcs, error } = await sb
    .from('orcamentos_mensais')
    .select('id, mes_referencia, meta_poupanca, meta_poupanca_percentual, status')
    .eq('family_id', familyId)
    .in(
      'mes_referencia',
      meses.map((m) => `${m}-01`)
    )
  if (error) throw new Error(`Erro ao buscar orçamentos: ${error.message}`)
  const orcamentos = ((orcs ?? []) as OrcamentoMesDb[]).map((o) => ({
    ...o,
    meta_poupanca: Number(o.meta_poupanca ?? 0),
    meta_poupanca_percentual: o.meta_poupanca_percentual == null ? null : Number(o.meta_poupanca_percentual),
  }))

  const ids = orcamentos.map((o) => o.id)
  const envelopes = ids.length
    ? await buscarTodos<EnvelopeDb & { orcamento_id: string }>(() =>
        sb
          .from('categorias_budget')
          .select('id, orcamento_id, categoria_id, valor_orcado, prioridade')
          .in('orcamento_id', ids)
          .order('id', { ascending: true })
      )
    : []

  const retiradas = await retiradasCaixinhasPorMes(sb, familyId, meses)

  return meses.map((anoMes) => {
    const orcamento = orcamentos.find((o) => o.mes_referencia.slice(0, 7) === anoMes) ?? null
    return {
      anoMes,
      orcamento,
      envelopes: orcamento
        ? envelopes
            .filter((e) => e.orcamento_id === orcamento.id)
            .map((e) => ({ id: e.id, categoria_id: e.categoria_id, valor_orcado: Number(e.valor_orcado), prioridade: e.prioridade }))
        : [],
      retiradasCaixinhas: retiradas.get(anoMes) ?? 0,
    }
  })
}

/** Retiradas de caixinhas destinadas a compor o orçamento de cada mês (regra do app). */
async function retiradasCaixinhasPorMes(sb: SupabaseClient, familyId: string, meses: string[]): Promise<Map<string, number>> {
  const resultado = new Map<string, number>()
  const { data: caixas, error } = await sb.from('caixinhas').select('id, nome, icone').eq('family_id', familyId)
  if (error) throw new Error(`Erro ao buscar caixinhas: ${error.message}`)
  const caixinhas = (caixas ?? []) as Array<{ id: string; nome: string; icone: string | null }>
  if (caixinhas.length === 0) return resultado
  const ordenados = [...meses].sort()
  const transacoes = await buscarTodos<TransacaoCaixinha>(() =>
    sb
      .from('transacoes_caixinhas')
      .select('*')
      .in(
        'caixinha_id',
        caixinhas.map((c) => c.id)
      )
      .eq('tipo', 'retirada')
      .gte('destino_mes_referencia', `${ordenados[0]}-01`)
      .lte('destino_mes_referencia', format(endOfMonth(parseISO(`${ordenados[ordenados.length - 1]}-01`)), 'yyyy-MM-dd'))
      .order('id', { ascending: true })
  )
  for (const m of meses) {
    resultado.set(m, getRetiradasCaixinhasParaMes(transacoes, caixinhas, m).totalRetiradas)
  }
  return resultado
}

/**
 * Grava um plano de orçamento. Cada mês é gravado com UMA operação de
 * envelopes (upsert pela chave única orcamento+categoria — atômica no mês) e,
 * se preciso, a meta. Valores são absolutos: repetir não soma nada.
 */
export async function gravarPlanoOrcamento(
  sb: SupabaseClient,
  fam: { familyId: string; userId: string },
  plano: PlanoOrcamento
): Promise<{ meses: number; envelopes: number; orcamentosCriados: number }> {
  let envelopes = 0
  let orcamentosCriados = 0
  let meses = 0
  for (const m of plano.meses) {
    if (m.alteracoes.length === 0 && !m.meta) continue
    meses++
    let orcamentoId = m.orcamentoId
    if (!orcamentoId) {
      const meta = m.meta ?? { meta_poupanca: 0, meta_poupanca_percentual: null }
      const { data, error } = await sb
        .from('orcamentos_mensais')
        .upsert(
          {
            family_id: fam.familyId,
            criado_por: fam.userId,
            mes_referencia: `${m.anoMes}-01`,
            meta_poupanca: meta.meta_poupanca,
            meta_poupanca_percentual: meta.meta_poupanca_percentual,
            dia_inicio_ciclo: 1,
            metodo_calculo: 'conservador',
            status: 'ativo',
          },
          { onConflict: 'family_id,mes_referencia', ignoreDuplicates: true }
        )
        .select('id')
      if (error) throw new Error(`Erro ao criar o orçamento de ${m.anoMes}: ${error.message}`)
      orcamentoId = ((data ?? []) as Array<{ id: string }>)[0]?.id ?? null
      if (!orcamentoId) {
        // Criado por outra pessoa entre a prévia e a gravação: refaça a prévia
        throw new Error(`O orçamento de ${m.anoMes} foi criado por outra pessoa agora há pouco. Peça a prévia de novo.`)
      }
      orcamentosCriados++
    } else if (m.meta) {
      const { error } = await sb
        .from('orcamentos_mensais')
        .update(m.meta)
        .eq('family_id', fam.familyId)
        .eq('id', orcamentoId)
      if (error) throw new Error(`Erro ao gravar a meta de ${m.anoMes}: ${error.message}`)
    }

    if (m.upserts.length) {
      const { error } = await sb.from('categorias_budget').upsert(
        m.upserts.map((u) => ({
          orcamento_id: orcamentoId,
          categoria_id: u.categoria_id,
          valor_orcado: u.valor_orcado,
          prioridade: u.prioridade,
        })),
        { onConflict: 'orcamento_id,categoria_id' }
      )
      if (error) throw new Error(`Erro ao gravar os envelopes de ${m.anoMes}: ${error.message}`)
      envelopes += m.upserts.length
    }
  }
  return { meses, envelopes, orcamentosCriados }
}
