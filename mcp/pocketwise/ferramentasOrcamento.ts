/**
 * Ferramentas de orçamento (envelopes, receitas previstas, meta de poupança),
 * análise do histórico e projeção de meses futuros.
 *
 * Escritas: DUAS ETAPAS (sem confirmar → prévia; confirmar=true → grava),
 * valores absolutos (repetir não soma), sempre na família ativa e com o
 * cliente Supabase do usuário (RLS). Gravações saem com o header
 * x-pocketwise-origem: mcp, usado pela auditoria (migration 082).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { addMonths, format, parseISO } from 'date-fns'
import { z } from 'zod'
import type { CategoriaBudget } from '../../src/types'
import {
  carregarContexto,
  carregarEstadosMeses,
  familiaAtiva,
  gravarPlanoOrcamento,
  lancamentosDoPeriodo,
  type Sessao,
} from './dados'
import { formatarMediaGastos, mediaGastosPorCategoria, type ModoOutlier } from './estatisticas'
import type { ObterSessao } from './ferramentas'
import {
  PRIORIDADES,
  descreverPlanoOrcamento,
  mesesIntervalo,
  mudancasDeCopia,
  nomeMesCurto,
  planejarMudancas,
  resolverCategoriaOrcavel,
  totaisDoEstado,
  validarAnoMes,
  validarValorReais,
  type MudancaMes,
} from './orcamento'
import { ErroValidacao, arredondar2, hojeBrasil, resolver, type Contexto } from './planejamento'
import { formatarProjecao, projetarMes, type AssinaturaProj } from './projecao'
import { brl, formatarOrcamento, limitesMeses, mesesAte, nomeMes, type OrcamentoResumo } from './relatorios'
import { executar, texto } from './resposta'

const LEITURA = { readOnlyHint: true, openWorldHint: false } as const
const ESCRITA = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const

const anoMes = z.string().regex(/^\d{4}-\d{2}$/, 'Use AAAA-MM')
const confirmar = z.boolean().optional().describe('true = grava. Omitido/false = só prévia (nada é gravado).')
const intervalo = {
  mes_inicio: anoMes.describe('Primeiro mês AAAA-MM'),
  mes_fim: anoMes.optional().describe('Último mês AAAA-MM (padrão: igual a mes_inicio; máx. 24 meses)'),
}
const itensSchema = z
  .array(
    z.object({
      categoria: z.string().min(1).describe('Nome ou id da categoria PRINCIPAL'),
      valor: z.number().min(0).describe('Valor em R$ (até 2 casas)'),
      prioridade: z.enum(PRIORIDADES as [string, ...string[]]).optional().describe('Só para envelopes novos ou para mudar'),
    })
  )
  .min(1)
  .max(60)

const mesAtual = () => hojeBrasil().slice(0, 7)
const mesSeguinte = (m: string) => format(addMonths(parseISO(`${m}-01`), 1), 'yyyy-MM')

async function contexto(obterSessao: ObterSessao) {
  const sessao = await obterSessao()
  const fam = await familiaAtiva(sessao)
  const ctx = await carregarContexto(sessao.sb, fam.familyId)
  return { sessao, fam, ctx }
}

/** Fluxo comum das escritas de orçamento: carrega o estado, planeja, mostra prévia ou grava. */
async function aplicarOrcamento(
  sessao: Sessao,
  fam: { familyId: string; userId: string; nome: string },
  ctx: Contexto,
  meses: string[],
  montar: (estados: Awaited<ReturnType<typeof carregarEstadosMeses>>) => MudancaMes[],
  gravar: boolean,
  titulo: string
) {
  const estados = await carregarEstadosMeses(sessao.sb, fam.familyId, meses)
  const plano = planejarMudancas(estados, montar(estados), ctx.categorias)
  const previa = descreverPlanoOrcamento(plano)
  if (!gravar) {
    return texto(
      `PRÉVIA (nada foi gravado) — ${titulo} — família ${fam.nome}\n\n${previa}` +
        (plano.semMudancas ? '' : '\n\nPara gravar, chame novamente com os mesmos parâmetros e confirmar=true.')
    )
  }
  if (plano.semMudancas) {
    return texto(`✅ Nada a gravar: o orçamento já está como pedido (família ${fam.nome}).`)
  }
  const r = await gravarPlanoOrcamento(sessao.sb, fam, plano)
  return texto(
    `✅ Gravado — ${titulo} — família ${fam.nome}: ${r.meses} mês(es), ${r.envelopes} envelope(s)` +
      (r.orcamentosCriados ? `, ${r.orcamentosCriados} orçamento(s) novo(s)` : '') +
      `.\n\n${previa}`
  )
}

function itensResolvidos(
  itens: Array<{ categoria: string; valor: number; prioridade?: string }>,
  tipo: 'despesa' | 'receita',
  ctx: Contexto
) {
  return itens.map((i) => {
    const cat = resolverCategoriaOrcavel(i.categoria, tipo, ctx.categorias)
    return {
      categoria_id: cat.id,
      valor: validarValorReais(i.valor, cat.nome),
      prioridade: i.prioridade as (typeof PRIORIDADES)[number] | undefined,
    }
  })
}

export function registrarFerramentasOrcamento(server: McpServer, obterSessao: ObterSessao): void {
  // -------------------------------------------------------------------------
  // Leitura: orçamento de um ou vários meses
  // -------------------------------------------------------------------------
  server.registerTool(
    'pocketwise_orcamento_mes',
    {
      title: 'Orçamento do mês (ou de vários meses)',
      description:
        'Envelopes do orçamento: valor orçado, gasto, disponível e situação de cada categoria, receitas previstas, ' +
        'meta de poupança e quanto sobra para orçar. Use "mes" para um mês ou mes_inicio/mes_fim para vários (máx. 24).',
      inputSchema: {
        mes: anoMes.optional().describe('Mês AAAA-MM (padrão: mês atual)'),
        mes_inicio: anoMes.optional(),
        mes_fim: anoMes.optional(),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const inicio = args.mes_inicio ?? args.mes ?? mesAtual()
        const meses = mesesIntervalo(inicio, args.mes_fim ?? (args.mes_inicio ? args.mes_inicio : inicio))
        const estados = await carregarEstadosMeses(sessao.sb, fam.familyId, meses)
        const { inicio: d0, fim: d1 } = limitesMeses(meses[0], meses[meses.length - 1])
        const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, d0, d1)
        const blocos = estados.map((e) => {
          const orc: OrcamentoResumo | null = e.orcamento
            ? { mes_referencia: e.orcamento.mes_referencia, meta_poupanca: e.orcamento.meta_poupanca, status: e.orcamento.status }
            : null
          const budgets = e.envelopes.map((x) => ({ ...x, orcamento_id: e.orcamento?.id ?? '' })) as unknown as CategoriaBudget[]
          let txt = formatarOrcamento(orc, budgets, lancs, ctx.categorias, e.anoMes)
          if (e.orcamento) {
            const t = totaisDoEstado(e, ctx.categorias)
            txt +=
              `\nReceitas previstas ${brl(t.receitasPrevistas)}` +
              (t.retiradasCaixinhas ? ` + caixinhas ${brl(t.retiradasCaixinhas)}` : '') +
              ` · despesas orçadas ${brl(t.despesasOrcadas)} · poupança ${brl(t.metaPoupanca)}` +
              (e.orcamento.meta_poupanca_percentual ? ` (${e.orcamento.meta_poupanca_percentual}%)` : '') +
              ` · disponível para orçar ${brl(t.disponivel)}`
          }
          return txt
        })
        return texto(`Família ${fam.nome}\n\n${blocos.join('\n\n')}`)
      })
  )

  // -------------------------------------------------------------------------
  // Escrita: envelopes, receitas previstas, cópia e meta
  // -------------------------------------------------------------------------
  server.registerTool(
    'pocketwise_definir_orcamento',
    {
      title: 'Definir envelopes do orçamento',
      description:
        'Define o valor orçado de categorias de DESPESA (envelopes) em um mês ou intervalo (mes_inicio..mes_fim, máx. 24). ' +
        'Aceita lote: itens=[{categoria, valor}]. Só categorias principais (o app não orça subcategorias). ' +
        'O valor informado SUBSTITUI o atual (não soma); categorias fora da lista ficam como estão. ' +
        'DUAS ETAPAS: sem confirmar devolve a prévia (antes → depois, total orçado, receitas previstas e disponível); ' +
        'mostre ao usuário e repita com confirmar=true. Como no app, é recusado se receitas previstas + caixinhas < ' +
        'despesas + poupança. Antes de sugerir valores, consulte pocketwise_media_gastos_categoria e pocketwise_projecao_mes.',
      inputSchema: { ...intervalo, itens: itensSchema, confirmar },
      annotations: ESCRITA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const meses = mesesIntervalo(args.mes_inicio, args.mes_fim)
        const itens = itensResolvidos(args.itens, 'despesa', ctx)
        return aplicarOrcamento(
          sessao,
          fam,
          ctx,
          meses,
          () => meses.map((m) => ({ anoMes: m, itens })),
          !!args.confirmar,
          'envelopes'
        )
      })
  )

  server.registerTool(
    'pocketwise_definir_receita_prevista',
    {
      title: 'Definir receitas previstas do orçamento',
      description:
        'Define as receitas previstas do orçamento (categorias de RECEITA, ex.: Salário) em um mês ou intervalo. ' +
        'No app elas ficam junto dos envelopes e formam a base do "disponível para orçar". Lote: itens=[{categoria, valor}]. ' +
        'Valor SUBSTITUI o atual. DUAS ETAPAS (prévia → confirmar=true). Se a meta de poupança for em %, ela é recalculada.',
      inputSchema: { ...intervalo, itens: itensSchema, confirmar },
      annotations: ESCRITA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const meses = mesesIntervalo(args.mes_inicio, args.mes_fim)
        const itens = itensResolvidos(args.itens, 'receita', ctx)
        return aplicarOrcamento(
          sessao,
          fam,
          ctx,
          meses,
          () => meses.map((m) => ({ anoMes: m, itens })),
          !!args.confirmar,
          'receitas previstas'
        )
      })
  )

  server.registerTool(
    'pocketwise_copiar_orcamento',
    {
      title: 'Copiar orçamento para outros meses',
      description:
        'Copia envelopes (e, por padrão, receitas previstas e meta de poupança) de mes_origem para os meses de ' +
        'mes_inicio..mes_fim, com ajuste_percentual opcional (ex.: 5 = +5%, -10 = −10%). Destino = origem × (1 + ajuste): ' +
        'repetir não acumula. Categorias que só existem no destino ficam intactas (nada é apagado). ' +
        'DUAS ETAPAS (prévia → confirmar=true).',
      inputSchema: {
        mes_origem: anoMes.describe('Mês AAAA-MM de onde copiar'),
        ...intervalo,
        ajuste_percentual: z.number().optional().describe('Ajuste em % sobre os valores da origem (padrão 0)'),
        incluir_receitas: z.boolean().optional().describe('Copiar receitas previstas (padrão true)'),
        incluir_meta: z.boolean().optional().describe('Copiar a meta de poupança (padrão true)'),
        confirmar,
      },
      annotations: ESCRITA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        validarAnoMes(args.mes_origem, 'mes_origem')
        const destinos = mesesIntervalo(args.mes_inicio, args.mes_fim)
        const [origem] = await carregarEstadosMeses(sessao.sb, fam.familyId, [args.mes_origem])
        const mudancas = mudancasDeCopia(origem, destinos, ctx.categorias, {
          ajustePercentual: args.ajuste_percentual,
          incluirReceitas: args.incluir_receitas,
          incluirMeta: args.incluir_meta,
        })
        const ajuste = args.ajuste_percentual ? ` com ajuste de ${args.ajuste_percentual > 0 ? '+' : ''}${args.ajuste_percentual}%` : ''
        return aplicarOrcamento(
          sessao,
          fam,
          ctx,
          destinos,
          () => mudancas,
          !!args.confirmar,
          `cópia de ${nomeMesCurto(args.mes_origem)}${ajuste}`
        )
      })
  )

  server.registerTool(
    'pocketwise_definir_meta_poupanca',
    {
      title: 'Definir meta de poupança',
      description:
        'Define a meta de poupança do orçamento em um mês ou intervalo: valor fixo em R$ (valor) OU percentual das ' +
        'receitas previstas (percentual) — informe só um. DUAS ETAPAS (prévia → confirmar=true). ' +
        'Recusado se deixar o orçamento desbalanceado (regra do app).',
      inputSchema: {
        ...intervalo,
        valor: z.number().min(0).optional().describe('Meta em R$'),
        percentual: z.number().gt(0).max(100).optional().describe('Meta em % das receitas previstas'),
        confirmar,
      },
      annotations: ESCRITA,
    },
    (args) =>
      executar(async () => {
        if ((args.valor == null) === (args.percentual == null)) {
          throw new ErroValidacao('Informe a meta em "valor" (R$) OU em "percentual", não os dois (nem nenhum).')
        }
        if (args.percentual != null && Math.abs(args.percentual * 100 - Math.round(args.percentual * 100)) > 1e-6) {
          throw new ErroValidacao('percentual: use no máximo 2 casas decimais.')
        }
        const meta =
          args.valor != null
            ? { valor: validarValorReais(args.valor, 'Meta de poupança'), percentual: null }
            : { valor: 0, percentual: arredondar2(args.percentual!) }
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const meses = mesesIntervalo(args.mes_inicio, args.mes_fim)
        return aplicarOrcamento(
          sessao,
          fam,
          ctx,
          meses,
          () => meses.map((m) => ({ anoMes: m, itens: [], meta })),
          !!args.confirmar,
          'meta de poupança'
        )
      })
  )

  // -------------------------------------------------------------------------
  // Análise do histórico e projeção
  // -------------------------------------------------------------------------
  server.registerTool(
    'pocketwise_media_gastos_categoria',
    {
      title: 'Média de gastos por categoria',
      description:
        'Histórico dos últimos N meses completos (padrão 6, máx. 24) por categoria e subcategoria: média, mediana, mínimo, ' +
        'máximo, desvio-padrão, total por mês e tendência (subindo/estável/caindo). Mesmo critério dos envelopes ' +
        '(pagos + projetados; parcelas no mês da fatura; mês sem gasto = 0). Opções: excluir_outliers ' +
        '("moderado"/"extremo", ex.: quitações pontuais), excluir_lancamentos (ids), excluir_categorias, separar_fixos ' +
        '(recorrências/assinaturas x variáveis), incluir_parcelas. Os excluídos são listados. ' +
        'Use antes de sugerir valores de envelope — prefira a mediana quando houver meses atípicos.',
      inputSchema: {
        meses: z.number().int().min(1).max(24).optional().describe('Quantidade de meses (padrão 6)'),
        incluir_mes_atual: z.boolean().optional().describe('Incluir o mês corrente, ainda incompleto (padrão false)'),
        categoria: z.string().optional().describe('Analisar só esta categoria (nome ou id)'),
        excluir_outliers: z
          .enum(['nenhum', 'moderado', 'extremo'])
          .optional()
          .describe('Exclui lançamentos muito acima do padrão da categoria (padrão "nenhum")'),
        excluir_lancamentos: z.array(z.string()).optional().describe('ids de lançamentos a ignorar'),
        excluir_categorias: z.array(z.string()).optional().describe('Categorias ou subcategorias a ignorar'),
        separar_fixos: z.boolean().optional().describe('Separar gastos fixos (recorrências, assinaturas e categorias marcadas como Despesa Fixa) dos variáveis'),
        incluir_parcelas: z.boolean().optional().describe('Incluir parcelas de cartão (padrão true)'),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const ultimo = args.incluir_mes_atual
          ? mesAtual()
          : format(addMonths(parseISO(`${mesAtual()}-01`), -1), 'yyyy-MM')
        const meses = mesesAte(ultimo, args.meses ?? 6)
        const { inicio, fim } = limitesMeses(meses[0], meses[meses.length - 1])
        const lancs = await lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim)
        const excluirCategoriaIds = (args.excluir_categorias ?? []).map(
          (c) => resolver(ctx.categorias, c, 'Categoria a excluir').id
        )
        const r = mediaGastosPorCategoria(lancs, ctx.categorias, meses, {
          excluirIds: args.excluir_lancamentos,
          excluirCategoriaIds,
          outliers: (args.excluir_outliers ?? 'nenhum') as ModoOutlier,
          separarFixos: args.separar_fixos,
          incluirParcelas: args.incluir_parcelas,
        })
        if (args.categoria) {
          const alvo = resolver(
            ctx.categorias.filter((c) => !c.categoria_pai_id),
            args.categoria,
            'Categoria'
          )
          r.categorias = r.categorias.filter((c) => c.id === alvo.id)
          if (r.categorias.length === 0) return texto(`Sem gastos em "${alvo.nome}" no período.`)
        }
        return texto(`Família ${fam.nome}\n\n${formatarMediaGastos(r)}`)
      })
  )

  server.registerTool(
    'pocketwise_projecao_mes',
    {
      title: 'Projeção de um mês',
      description:
        'O que já está comprometido num mês (padrão: o próximo) por categoria: parcelas de cartão, recorrências, ' +
        'assinaturas (inclusive as ainda não lançadas), pendentes e o que já foi gasto — comparado com o orçamento do ' +
        'mês, se existir. Use para planejar meses futuros e checar se os envelopes cobrem os compromissos.',
      inputSchema: {
        mes: anoMes.optional().describe('Mês AAAA-MM (padrão: próximo mês)'),
        detalhar: z.boolean().optional().describe('Listar os itens de cada categoria (padrão true)'),
      },
      annotations: LEITURA,
    },
    (args) =>
      executar(async () => {
        const { sessao, fam, ctx } = await contexto(obterSessao)
        const mes = args.mes ?? mesSeguinte(mesAtual())
        validarAnoMes(mes)
        const { inicio, fim } = limitesMeses(mes, mes)
        const [lancs, estados, assin] = await Promise.all([
          lancamentosDoPeriodo(sessao.sb, fam.familyId, inicio, fim),
          carregarEstadosMeses(sessao.sb, fam.familyId, [mes]),
          sessao.sb
            .from('assinaturas')
            .select('id, nome, valor, frequencia, categoria_id, primeira_cobranca, ultima_cobranca, ativa')
            .eq('family_id', fam.familyId)
            .eq('ativa', true),
        ])
        if (assin.error) throw new Error(`Erro ao buscar assinaturas: ${assin.error.message}`)
        const estado = estados[0]
        const r = projetarMes(
          lancs,
          ((assin.data ?? []) as AssinaturaProj[]).map((a) => ({ ...a, valor: Number(a.valor) })),
          ctx.categorias,
          mes,
          estado.orcamento ? estado.envelopes : null
        )
        return texto(`Família ${fam.nome}\n\n${formatarProjecao(r, nomeMes(mes), args.detalhar ?? true)}`)
      })
  )
}
