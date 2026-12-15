/**
 * Ferramentas do MCP do PocketWise — registradas tanto no servidor local
 * (stdio, server.ts) quanto no remoto (HTTP + OAuth, remoto.ts).
 *
 * `obterSessao` entrega o cliente Supabase DO USUÁRIO (RLS) e o id dele; as
 * ferramentas nunca usam service role.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { format, parseISO, subDays } from 'date-fns'
import { encontrarLancamentosParecidos, descreverLancamento } from '../../src/lib/duplicadosUtils'
import type { CategoriaBudget, Lancamento } from '../../src/types'
import {
  carregarContexto,
  creditoEmAberto,
  familiaAtiva,
  lancamentosDoPeriodo,
  type Sessao,
} from './dados'
import { descreverEdicao, planejarEdicao, type LancamentoAtual, type PedidoEdicao } from './edicao'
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
  type PedidoLancamento,
} from './planejamento'
import {
  evolucaoMensal,
  faturasCartoes,
  formatarAssinaturas,
  formatarEvolucao,
  formatarFaturas,
  formatarOrcamento,
  formatarPatrimonio,
  formatarResumoMes,
  limitesMeses,
  mesesAte,
  resumoMes,
  type AssinaturaResumo,
  type CaixinhaResumo,
  type OrcamentoResumo,
} from './relatorios'

export type ObterSessao = () => Promise<Sessao>

export const INSTRUCOES_SERVIDOR =
  'Ferramentas do PocketWise: finanças da família ativa do usuário (pt-BR, valores em R$). ' +
  'Para análises e conselhos, consulte os dados antes de opinar (pocketwise_resumo_mes, pocketwise_evolucao_mensal, ' +
  'pocketwise_faturas_cartoes, pocketwise_patrimonio, pocketwise_assinaturas, pocketwise_orcamento_mes) e baseie-se nos números. ' +
  'Antes de lançar, use pocketwise_contexto para conhecer categorias, cartões (com portadores) e contas. ' +
  'pocketwise_criar_lancamento funciona em duas etapas: primeiro chame SEM confirmar para obter a prévia, ' +
  'mostre-a ao usuário e só então chame com confirmar=true. Nunca confirme possíveis duplicados sem o usuário pedir. ' +
  'Para ajustar um lançamento (ex.: valor real ao marcar como pago), ache o id com pocketwise_buscar_lancamentos e use ' +
  'pocketwise_editar_lancamento, também em duas etapas (prévia → confirmar=true). Excluir lançamentos não é possível por aqui: ' +
  'oriente o usuário a fazer no app. ' +
  'Se faltar informação (forma de pagamento, cartão, conta, categoria), pergunte em vez de supor.'

// ---------------------------------------------------------------------------
// Helpers de resposta
// ---------------------------------------------------------------------------

const texto = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const erro = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })

async function executar(fn: () => Promise<ReturnType<typeof texto>>) {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ErroValidacao) return erro(`Não foi possível concluir: ${e.message}`)
    console.error('[pocketwise-mcp]', e)
    return erro(e instanceof Error ? e.message : String(e))
  }
}

const LEITURA = { readOnlyHint: true, openWorldHint: false } as const
const mesSchema = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'Use AAAA-MM')
  .optional()
  .describe('Mês no formato AAAA-MM (padrão: mês atual)')

export function registrarFerramentas(server: McpServer, obterSessao: ObterSessao): void {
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
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)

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
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const hoje = hojeBrasil()
        const inicio = args.data_inicio ?? format(subDays(new Date(`${hoje}T00:00:00`), 30), 'yyyy-MM-dd')
        const fim = args.data_fim ?? `${Number(hoje.slice(0, 4)) + 1}${hoje.slice(4)}`

        let q = sessao.sb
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
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const plano = planejarLancamento(pedido, ctx)
        const previa = descreverPlano(plano)

        // Possíveis duplicados: mesmo critério do app (tipo, data, valor total, categoria)
        const l0 = plano.linhas[0]
        const { data: candidatos, error: errDup } = await sessao.sb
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

        const sb = sessao.sb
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


  server.registerTool(
    'pocketwise_editar_lancamento',
    {
      title: 'Editar lançamento',
      description:
        'Ajusta UM lançamento existente (pegue o id em pocketwise_buscar_lancamentos). DUAS ETAPAS: sem confirmar=true só ' +
        'devolve a prévia (antes → depois, efeito no saldo); mostre ao usuário e chame de novo com confirmar=true. ' +
        'Informe só os campos que mudam. Uso típico: lançamento pendente que foi pago com valor diferente → valor + status "pago". ' +
        'Mudar a data de compra no crédito recalcula a fatura. Em parcelas/recorrências altera só o lançamento escolhido. ' +
        'Não muda tipo, forma de pagamento, cartão nem nº de parcelas, e não exclui — isso é feito no app.',
      inputSchema: {
        id: z.string().uuid().describe('id do lançamento (de pocketwise_buscar_lancamentos)'),
        valor: z.number().positive().optional().describe('Novo valor em R$'),
        valor_original: z
          .number()
          .positive()
          .optional()
          .describe('Só para lançamento em moeda estrangeira: novo valor na moeda (R$ recalculado pela cotação)'),
        status: z.enum(STATUS as [string, ...string[]]).optional(),
        data: z.string().optional().describe('Nova data AAAA-MM-DD'),
        observacao: z.string().optional().describe('Nova descrição'),
        categoria: z.string().optional().describe('Nova categoria (nome ou id; pode ser uma subcategoria)'),
        subcategoria: z.string().optional(),
        conta: z.string().optional().describe('Nova conta (não se aplica a crédito)'),
        portador: z.string().optional().describe('Novo portador do cartão (só crédito)'),
        tags: z.array(z.string()).optional().describe('Substitui a lista de tags'),
        confirmar: z.boolean().optional().describe('true = grava. Omitido/false = só prévia.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (args) =>
      executar(async () => {
        const { id, confirmar, ...pedido } = args
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)

        const { data: achado, error: errBusca } = await sessao.sb
          .from('lancamentos')
          .select('*')
          .eq('family_id', fam.familyId)
          .eq('id', id)
          .maybeSingle()
        if (errBusca) throw new Error(`Erro ao buscar o lançamento: ${errBusca.message}`)
        if (!achado) {
          return erro(`Lançamento ${id} não encontrado na família ${fam.nome}. Use pocketwise_buscar_lancamentos para achar o id.`)
        }
        const atual = achado as Lancamento

        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const plano = planejarEdicao(atual as LancamentoAtual, pedido as PedidoEdicao, ctx)
        const cabecalho = `Lançamento: [${atual.tipo}] ${descreverLancamento(atual)} · status ${atual.status}`

        if (!confirmar) {
          return texto(
            `PRÉVIA (nada foi gravado) — família ${fam.nome}\n\n${cabecalho}\n\n${descreverEdicao(plano)}\n\n` +
              'Para gravar, chame novamente com confirmar=true.'
          )
        }

        const { data, error } = await sessao.sb
          .from('lancamentos')
          .update(plano.mudancas)
          .eq('family_id', fam.familyId)
          .eq('id', id)
          .select()
          .maybeSingle()
        if (error) throw new Error(`Erro ao gravar: ${error.message}`)
        if (!data) throw new Error('Nada foi alterado (sem permissão para editar este lançamento).')

        return texto(
          `✅ Lançamento atualizado na família ${fam.nome}.\n\n${cabecalho}\n\n${descreverEdicao(plano)}\n\n` +
            `Agora: [${(data as Lancamento).tipo}] ${descreverLancamento(data as Lancamento)} · status ${(data as Lancamento).status}`
        )
      })
  )

  // ---------------------------------------------------------------------
  // Consultas para análise financeira
  // ---------------------------------------------------------------------

  server.registerTool(
    'pocketwise_resumo_mes',
    {
      title: 'Resumo do mês',
      description:
        'Receitas, despesas e saldo de um mês, com despesas por categoria/subcategoria, forma de pagamento, cartão ' +
        '(e portador), tags, maiores gastos e pendências. Mesmo critério dos envelopes do app.',
      inputSchema: { mes: mesSchema },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const anoMes = args.mes ?? hojeBrasil().slice(0, 7)
        const { inicio, fim } = limitesMeses(anoMes, anoMes)
        const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim)
        return texto(`Família ${fam.nome}\n${formatarResumoMes(resumoMes(lancs, ctx, anoMes), ctx)}`)
      })
  )

  server.registerTool(
    'pocketwise_evolucao_mensal',
    {
      title: 'Evolução mensal',
      description:
        'Receitas, despesas e saldo mês a mês e a evolução das principais categorias de despesa, para identificar ' +
        'tendências, sazonalidade e onde cortar.',
      inputSchema: {
        meses: z.number().int().min(2).max(24).optional().describe('Quantidade de meses (padrão 6)'),
        ate: mesSchema.describe('Último mês AAAA-MM (padrão: mês atual)'),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const meses = mesesAte(args.ate ?? hojeBrasil().slice(0, 7), args.meses ?? 6)
        const { inicio, fim } = limitesMeses(meses[0], meses[meses.length - 1])
        const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim)
        return texto(`Família ${fam.nome}\n${formatarEvolucao(evolucaoMensal(lancs, ctx, meses))}`)
      })
  )

  server.registerTool(
    'pocketwise_faturas_cartoes',
    {
      title: 'Faturas dos cartões',
      description:
        'Para cada cartão ativo: limite usado/disponível e as faturas em aberto (atual, futuras e anteriores não pagas) ' +
        'com valor por mês de vencimento, incluindo parcelas futuras.',
      inputSchema: {},
      annotations: LEITURA,
    },
    () =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const abertos = await creditoEmAberto(sessao.sb, fam.familyId)
        const hoje = parseISO(hojeBrasil())
        return texto(`Família ${fam.nome}\n\n${formatarFaturas(faturasCartoes(abertos, ctx.cartoes, hoje))}`)
      })
  )

  server.registerTool(
    'pocketwise_patrimonio',
    {
      title: 'Saldos e caixinhas',
      description:
        'Saldo de cada conta bancária e das caixinhas (objetivos, reserva de emergência, investimentos), com progresso ' +
        'das metas e quanto falta por mês para atingi-las no prazo.',
      inputSchema: {},
      annotations: LEITURA,
    },
    () =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const { data, error } = await sessao.sb
          .from('caixinhas')
          .select('nome, tipo, status, saldo_atual, meta_valor, prazo_data, valor_mercado')
          .eq('family_id', fam.familyId)
          .order('nome')
        if (error) throw new Error(`Erro ao buscar caixinhas: ${error.message}`)
        return texto(
          `Família ${fam.nome}\n\n${formatarPatrimonio(ctx.contas, (data ?? []) as CaixinhaResumo[], hojeBrasil())}`
        )
      })
  )

  server.registerTool(
    'pocketwise_assinaturas',
    {
      title: 'Assinaturas',
      description: 'Assinaturas/recorrências ativas (streaming, apps, serviços) com custo mensal e anual equivalente.',
      inputSchema: {},
      annotations: LEITURA,
    },
    () =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const { data, error } = await sessao.sb
          .from('assinaturas')
          .select('nome, valor, frequencia, dia_cobranca, categoria_id, cartao_id, ativa')
          .eq('family_id', fam.familyId)
        if (error) throw new Error(`Erro ao buscar assinaturas: ${error.message}`)
        return texto(`Família ${fam.nome}\n\n${formatarAssinaturas((data ?? []) as AssinaturaResumo[], ctx)}`)
      })
  )

  server.registerTool(
    'pocketwise_orcamento_mes',
    {
      title: 'Orçamento do mês',
      description:
        'Envelopes do orçamento de um mês: valor orçado, gasto, disponível e situação de cada categoria, e a meta de poupança.',
      inputSchema: { mes: mesSchema },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const sessao = await obterSessao()
        const fam = await familiaAtiva(sessao)
        const ctx = await carregarContexto(sessao.sb, fam.familyId)
        const anoMes = args.mes ?? hojeBrasil().slice(0, 7)
        const { data: orc, error } = await sessao.sb
          .from('orcamentos_mensais')
          .select('id, mes_referencia, meta_poupanca, status')
          .eq('family_id', fam.familyId)
          .eq('mes_referencia', `${anoMes}-01`)
          .maybeSingle()
        if (error) throw new Error(`Erro ao buscar orçamento: ${error.message}`)
        let budgets: CategoriaBudget[] = []
        if (orc) {
          const r = await sessao.sb.from('categorias_budget').select('*').eq('orcamento_id', (orc as { id: string }).id)
          if (r.error) throw new Error(`Erro ao buscar envelopes: ${r.error.message}`)
          budgets = (r.data ?? []) as CategoriaBudget[]
        }
        const { inicio, fim } = limitesMeses(anoMes, anoMes)
        const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim)
        return texto(
          `Família ${fam.nome}\n\n${formatarOrcamento(orc as OrcamentoResumo | null, budgets, lancs, ctx.categorias, anoMes)}`
        )
      })
  )
}
