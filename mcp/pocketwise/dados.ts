/**
 * Acesso a dados do MCP — sempre com o cliente Supabase DO USUÁRIO (anon key
 * + token dele), então tudo passa pelo RLS. Nada aqui usa service role.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Contexto } from './planejamento'
import type { Lancamento } from '../../src/types'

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
    sb.from('categorias').select('id, nome, tipo, categoria_pai_id').eq('family_id', familyId).order('nome'),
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
