#!/usr/bin/env node
/**
 * MCP do PocketWise — permite ao Claude consultar e criar lançamentos com as
 * mesmas regras do app (forma de pagamento, cartão, portador, parcelas,
 * recorrência, status, fatura, moeda estrangeira, tags, duplicados).
 *
 * Transporte stdio: nada pode ser escrito em stdout além do protocolo
 * (logs vão para stderr).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { subDays, format } from 'date-fns'
import { encontrarLancamentosParecidos, descreverLancamento } from '../../src/lib/duplicadosUtils'
import type { Lancamento } from '../../src/types'
import { garantirSessao, getSupabase } from './supabase'
import {
  ErroValidacao,
  FORMAS_PAGAMENTO,
  MAX_MESES_RECORRENCIA,
  MAX_PARCELAS,
  STATUS,
  descreverPlano,
  hojeBrasil,
  planejarLancamento,
  resolver,
  type Contexto,
  type PedidoLancamento,
} from './planejamento'

// ---------------------------------------------------------------------------
// Acesso a dados (sempre como o usuário logado, sob RLS)
// ---------------------------------------------------------------------------

interface Familia {
  userId: string
  familyId: string
  nome: string
}

/** Família ATIVA do usuário — a mesma que o app usa (users.family_id). */
async function familiaAtiva(): Promise<Familia> {
  const usuario = await garantirSessao()
  const sb = getSupabase()
  const { data, error } = await sb.from('users').select('family_id').eq('id', usuario.id).single()
  if (error) throw new Error(`Erro ao buscar a família: ${error.message}`)
  const familyId = (data as { family_id: string | null } | null)?.family_id
  if (!familyId) throw new Error('Usuário sem família ativa. Abra o app e selecione uma família.')
  const { data: fam } = await sb.from('families').select('nome').eq('id', familyId).maybeSingle()
  return { userId: usuario.id, familyId, nome: (fam as { nome?: string } | null)?.nome ?? '(sem nome)' }
}

async function carregarContexto(familyId: string): Promise<Contexto> {
  const sb = getSupabase()
  const [cats, carts, contas] = await Promise.all([
    sb.from('categorias').select('id, nome, tipo, categoria_pai_id').eq('family_id', familyId).order('nome'),
    sb
      .from('cartoes')
      .select('id, nome, dia_fechamento, dia_vencimento, ativo, portadores')
      .eq('family_id', familyId)
      .order('nome'),
    sb.from('contas_bancarias').select('id, nome, ativo').eq('family_id', familyId).order('nome'),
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

// ---------------------------------------------------------------------------
// Helpers de resposta
// ---------------------------------------------------------------------------

const texto = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const erro = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })

async function executar(fn: () => Promise<ReturnType<typeof texto>>) {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ErroValidacao) return erro(`Não foi possível lançar: ${e.message}`)
    console.error('[pocketwise-mcp]', e)
    return erro(e instanceof Error ? e.message : String(e))
  }
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

const server = new McpServer(
  { name: 'pocketwise', version: '1.0.0' },
  {
    instructions:
      'Ferramentas do PocketWise (finanças da família ativa do usuário, em pt-BR). ' +
      'Antes de lançar, use pocketwise_contexto para conhecer categorias, cartões (com portadores) e contas. ' +
      'pocketwise_criar_lancamento funciona em duas etapas: primeiro chame SEM confirmar para obter a prévia, ' +
      'mostre-a ao usuário e só então chame com confirmar=true. Nunca confirme possíveis duplicados sem o usuário pedir. ' +
      'Se faltar informação (forma de pagamento, cartão, conta, categoria), pergunte em vez de supor.',
  }
)

server.registerTool(
  'pocketwise_contexto',
  {
    title: 'Contexto da família',
    description:
      'Lista a família ativa, as categorias (com subcategorias) por tipo, os cartões de crédito ativos ' +
      '(dia de fechamento/vencimento e portadores) e as contas bancárias ativas. Use antes de lançar.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () =>
    executar(async () => {
      const fam = await familiaAtiva()
      const ctx = await carregarContexto(fam.familyId)

      const arvore = (tipo: 'despesa' | 'receita') =>
        ctx.categorias
          .filter((c) => c.tipo === tipo && !c.categoria_pai_id)
          .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
          .map((c) => {
            const subs = ctx.categorias
              .filter((s) => s.categoria_pai_id === c.id)
              .map((s) => s.nome)
              .sort((a, b) => a.localeCompare(b, 'pt-BR'))
            return `  - ${c.nome}${subs.length ? ` (subcategorias: ${subs.join(', ')})` : ''}`
          })

      const cartoes = ctx.cartoes
        .filter((c) => c.ativo)
        .map((c) => {
          const ports = (c.portadores ?? []).map((p) => p.nome)
          return `  - ${c.nome}: fecha dia ${c.dia_fechamento}, vence dia ${c.dia_vencimento}${ports.length ? `; portadores: ${ports.join(', ')}` : ''}`
        })
      const contas = ctx.contas.filter((c) => c.ativo).map((c) => `  - ${c.nome}`)

      return texto(
        [
          `Família ativa: ${fam.nome}`,
          `Hoje (Brasília): ${hojeBrasil()}`,
          '',
          'Categorias de DESPESA:',
          ...arvore('despesa'),
          '',
          'Categorias de RECEITA:',
          ...arvore('receita'),
          '',
          'Cartões de crédito ativos:',
          ...(cartoes.length ? cartoes : ['  (nenhum)']),
          '',
          'Contas bancárias ativas:',
          ...(contas.length ? contas : ['  (nenhuma)']),
          '',
          `Formas de pagamento: ${FORMAS_PAGAMENTO.join(', ')}. Conta obrigatória em débito, PIX e transferência; crédito exige cartão.`,
        ].join('\n')
      )
    })
)

server.registerTool(
  'pocketwise_buscar_lancamentos',
  {
    title: 'Buscar lançamentos',
    description:
      'Busca lançamentos da família ativa por período e filtros opcionais (categoria, cartão, texto na observação, tag). ' +
      'Padrão: últimos 30 dias.',
    inputSchema: {
      data_inicio: z.string().optional().describe('AAAA-MM-DD (padrão: 30 dias atrás)'),
      data_fim: z.string().optional().describe('AAAA-MM-DD (padrão: hoje + 1 ano, para incluir futuros)'),
      tipo: z.enum(['despesa', 'receita']).optional(),
      categoria: z.string().optional().describe('Nome ou id da categoria'),
      cartao: z.string().optional().describe('Nome ou id do cartão'),
      texto: z.string().optional().describe('Trecho da observação'),
      tag: z.string().optional(),
      limite: z.number().int().min(1).max(200).optional().describe('Máximo de resultados (padrão 50)'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) =>
    executar(async () => {
      const fam = await familiaAtiva()
      const ctx = await carregarContexto(fam.familyId)
      const hoje = hojeBrasil()
      const inicio = args.data_inicio ?? format(subDays(new Date(`${hoje}T00:00:00`), 30), 'yyyy-MM-dd')
      const fim = args.data_fim ?? `${Number(hoje.slice(0, 4)) + 1}${hoje.slice(4)}`

      let q = getSupabase()
        .from('lancamentos')
        .select('*')
        .eq('family_id', fam.familyId)
        .gte('data', inicio)
        .lte('data', fim)
        .order('data', { ascending: false })
        .limit(args.limite ?? 50)

      if (args.tipo) q = q.eq('tipo', args.tipo)
      if (args.categoria) {
        const cat = resolver(ctx.categorias, args.categoria, 'Categoria')
        q = cat.categoria_pai_id ? q.eq('subcategoria_id', cat.id) : q.eq('categoria_id', cat.id)
      }
      if (args.cartao) q = q.eq('cartao_id', resolver(ctx.cartoes, args.cartao, 'Cartão').id)
      if (args.texto) q = q.ilike('observacao', `%${args.texto}%`)
      if (args.tag) q = q.contains('tags', [args.tag])

      const { data, error } = await q
      if (error) throw new Error(`Erro ao buscar lançamentos: ${error.message}`)
      const linhas = (data ?? []) as Lancamento[]
      if (linhas.length === 0) return texto(`Nenhum lançamento entre ${inicio} e ${fim} com esses filtros.`)

      const nomeCat = new Map(ctx.categorias.map((c) => [c.id, c.nome]))
      const nomeCartao = new Map(ctx.cartoes.map((c) => [c.id, c.nome]))
      const nomeConta = new Map(ctx.contas.map((c) => [c.id, c.nome]))

      const out = linhas.map((l) => {
        const cat = [nomeCat.get(l.categoria_id ?? ''), l.subcategoria_id ? nomeCat.get(l.subcategoria_id) : null]
          .filter(Boolean)
          .join(' › ')
        const onde = l.cartao_id
          ? `cartão ${nomeCartao.get(l.cartao_id) ?? '?'}`
          : l.conta_id
            ? `conta ${nomeConta.get(l.conta_id) ?? '?'}`
            : null
        return [
          `• [${l.tipo}] ${descreverLancamento(l)}`,
          `    ${[cat, onde, `status ${l.status}`, l.tags?.length ? `tags: ${l.tags.join(', ')}` : null, `id ${l.id}`]
            .filter(Boolean)
            .join(' · ')}`,
        ].join('\n')
      })
      return texto(`${linhas.length} lançamento(s) de ${inicio} a ${fim} (família ${fam.nome}):\n${out.join('\n')}`)
    })
)

server.registerTool(
  'pocketwise_criar_lancamento',
  {
    title: 'Criar lançamento',
    description:
      'Cria um lançamento na família ativa seguindo as regras do app. DUAS ETAPAS: sem confirmar=true só devolve ' +
      'a prévia (nada é gravado); mostre ao usuário e chame de novo com confirmar=true. ' +
      'Regras: crédito exige cartão (portador opcional, deve ser do cartão) e não aceita conta; débito/PIX/transferência ' +
      'exigem conta; parcelas (2–24) só no crédito, divididas igualmente, todas "projetado", fatura avança 1 mês por parcela; ' +
      'recorrência (2–24 meses) cria 1 lançamento por mês com status pela data; status padrão: crédito=projetado, ' +
      'demais = pago até hoje / pendente se futuro. Saldo das contas é atualizado pelo banco para lançamentos "pago" com conta.',
    inputSchema: {
      tipo: z.enum(['despesa', 'receita']),
      valor: z.number().positive().optional().describe('Valor TOTAL em R$ (na compra parcelada, o total da compra). Omita se usar moeda.'),
      data: z.string().describe('Data da compra/transação AAAA-MM-DD'),
      categoria: z.string().describe('Nome ou id da categoria principal (ou de uma subcategoria)'),
      subcategoria: z.string().optional(),
      forma_pagamento: z.enum(FORMAS_PAGAMENTO as [string, ...string[]]),
      cartao: z.string().optional().describe('Nome ou id do cartão (obrigatório no crédito)'),
      portador: z.string().optional().describe('Quem usou o cartão (titular ou adicional)'),
      conta: z.string().optional().describe('Nome ou id da conta (obrigatório em débito/PIX/transferência; proibido no crédito)'),
      status: z.enum(STATUS as [string, ...string[]]).optional().describe('Omita para usar a regra automática do app'),
      parcelas: z.number().int().min(1).max(MAX_PARCELAS).optional(),
      recorrente_meses: z.number().int().min(1).max(MAX_MESES_RECORRENCIA).optional(),
      moeda: z
        .object({
          codigo: z.string().describe('EUR, USD, GBP, ARS, CLP, CAD, CHF, JPY'),
          valor_original: z.number().positive(),
          cotacao: z.number().positive().describe('R$ por 1 unidade da moeda'),
        })
        .optional(),
      tags: z.array(z.string()).optional(),
      observacao: z.string().optional().describe('Descrição do lançamento (ex.: "Mercado Extra")'),
      confirmar: z.boolean().optional().describe('true = grava. Omitido/false = só prévia.'),
      ignorar_duplicados: z
        .boolean()
        .optional()
        .describe('true = grava mesmo havendo lançamento parecido (use só se o usuário confirmar)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  (args) =>
    executar(async () => {
      const { confirmar, ignorar_duplicados, ...resto } = args
      const pedido = resto as PedidoLancamento
      const fam = await familiaAtiva()
      const ctx = await carregarContexto(fam.familyId)
      const plano = planejarLancamento(pedido, ctx)
      const previa = descreverPlano(plano)

      // Possíveis duplicados: mesmo critério do app (tipo, data, valor total, categoria)
      const l0 = plano.linhas[0]
      const { data: candidatos, error: errDup } = await getSupabase()
        .from('lancamentos')
        .select('*')
        .eq('family_id', fam.familyId)
        .eq('tipo', l0.tipo)
        .eq('data', pedido.data)
        .eq('categoria_id', l0.categoria_id)
      if (errDup) throw new Error(`Erro ao checar duplicados: ${errDup.message}`)
      const duplicados = encontrarLancamentosParecidos((candidatos ?? []) as Lancamento[], {
        tipo: l0.tipo,
        data: pedido.data,
        valor: plano.valorTotal,
        categoria_id: l0.categoria_id,
      })
      const textoDup = duplicados.length
        ? `\n\n⚠️ Possível duplicado — já existe(m) ${duplicados.length} lançamento(s) com mesma data, valor e categoria:\n` +
          duplicados.slice(0, 3).map((d) => `  • ${descreverLancamento(d)}`).join('\n')
        : ''

      if (!confirmar) {
        return texto(
          `PRÉVIA (nada foi gravado) — família ${fam.nome}\n\n${previa}${textoDup}\n\n` +
            'Para gravar, chame novamente com confirmar=true' +
            (duplicados.length ? ' e ignorar_duplicados=true (somente se o usuário confirmar que não é duplicado).' : '.')
        )
      }

      if (duplicados.length && !ignorar_duplicados) {
        return erro(
          `Nada foi gravado.${textoDup}\n\nSe o usuário confirmar que não é duplicado, repita com ignorar_duplicados=true.`
        )
      }

      const sb = getSupabase()
      let criados: Lancamento[]
      if (plano.modo === 'simples') {
        const { data, error } = await sb
          .from('lancamentos')
          .insert({ ...l0, family_id: fam.familyId, criado_por: fam.userId })
          .select()
          .single()
        if (error) throw new Error(`Erro ao gravar: ${error.message}`)
        criados = [data as Lancamento]
      } else {
        // Parcelas e recorrências: gravação atômica via RPC (a mesma das
        // parcelas do app) — ou entram todas, ou nenhuma
        const { data, error } = await sb.rpc('criar_grupo_parcelas', { p_parcelas: plano.linhas })
        if (error) throw new Error(`Erro ao gravar: ${error.message}`)
        criados = (data ?? []) as Lancamento[]
      }

      return texto(
        `✅ Gravado: ${criados.length} lançamento(s) na família ${fam.nome}.\n\n${previa}\n\n` +
          `IDs: ${criados.map((c) => c.id).join(', ')}`
      )
    })
)

const transporte = new StdioServerTransport()
await server.connect(transporte)
console.error('[pocketwise-mcp] pronto')
