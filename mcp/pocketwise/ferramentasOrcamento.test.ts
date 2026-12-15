/**
 * Testes de integração das ferramentas (handlers reais) contra o Supabase
 * falso em memória: prévia × gravação, idempotência, regras do app e
 * isolamento por família (sem RLS simulada — o filtro tem de estar no código).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { addMonths, format, parseISO } from 'date-fns'
import { registrarFerramentas } from './ferramentas'
import { hojeBrasil } from './planejamento'
import { SupabaseFalso } from './supabaseFalso'

type Resposta = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Resposta>

const A = 'fam-a'
const B = 'fam-b'
const mesAnt = (n: number) => format(addMonths(parseISO(`${hojeBrasil().slice(0, 7)}-01`), -n), 'yyyy-MM')

function cenario() {
  const db = new SupabaseFalso({
    users: [{ id: 'u1', family_id: A }],
    families: [
      { id: A, nome: 'Família A' },
      { id: B, nome: 'Família B' },
    ],
    categorias: [
      { id: 'a-alim', family_id: A, nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
      { id: 'a-merc', family_id: A, nome: 'Mercado', tipo: 'despesa', categoria_pai_id: 'a-alim' },
      { id: 'a-casa', family_id: A, nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
      { id: 'a-lazer', family_id: A, nome: 'Lazer', tipo: 'despesa', categoria_pai_id: null },
      { id: 'a-sal', family_id: A, nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
      // Família B tem nomes iguais e um nome que nunca pode aparecer para A
      { id: 'b-alim', family_id: B, nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
      { id: 'b-sal', family_id: B, nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
      { id: 'b-segredo', family_id: B, nome: 'Segredo da Família B', tipo: 'despesa', categoria_pai_id: null },
    ],
    cartoes: [],
    contas_bancarias: [
      { id: 'a-itau', family_id: A, nome: 'Itaú', ativo: true, saldo_atual: 1000, tipo: 'corrente' },
      { id: 'b-conta', family_id: B, nome: 'Conta B', ativo: true, saldo_atual: 5, tipo: 'corrente' },
    ],
    orcamentos_mensais: [
      { id: 'a-o1', family_id: A, mes_referencia: '2027-01-01', meta_poupanca: 1000, meta_poupanca_percentual: null, status: 'ativo' },
      { id: 'b-o1', family_id: B, mes_referencia: '2027-01-01', meta_poupanca: 7, meta_poupanca_percentual: null, status: 'ativo' },
      { id: 'a-fech', family_id: A, mes_referencia: '2026-06-01', meta_poupanca: 0, meta_poupanca_percentual: null, status: 'fechado' },
    ],
    categorias_budget: [
      { id: 'cb1', orcamento_id: 'a-o1', categoria_id: 'a-sal', valor_orcado: 10000, prioridade: 'importante' },
      { id: 'cb2', orcamento_id: 'a-o1', categoria_id: 'a-alim', valor_orcado: 2000, prioridade: 'essencial' },
      { id: 'cb3', orcamento_id: 'a-o1', categoria_id: 'a-casa', valor_orcado: 4000, prioridade: 'essencial' },
      { id: 'cbB1', orcamento_id: 'b-o1', categoria_id: 'b-segredo', valor_orcado: 99999, prioridade: 'importante' },
      { id: 'cbB2', orcamento_id: 'b-o1', categoria_id: 'b-sal', valor_orcado: 123456, prioridade: 'importante' },
    ],
    caixinhas: [
      { id: 'a-cx', family_id: A, nome: 'Reserva', icone: null },
      { id: 'b-cx', family_id: B, nome: 'Cofre B', icone: null },
    ],
    transacoes_caixinhas: [
      { id: 't1', caixinha_id: 'a-cx', tipo: 'retirada', valor: 500, destino_mes_referencia: '2027-01-01' },
      { id: 't2', caixinha_id: 'b-cx', tipo: 'retirada', valor: 77777, destino_mes_referencia: '2027-01-01' },
    ],
    assinaturas: [
      { id: 'a-as', family_id: A, nome: 'Streaming', valor: 40, frequencia: 'mensal', categoria_id: 'a-lazer', primeira_cobranca: '2026-01-10', ultima_cobranca: null, ativa: true },
      { id: 'b-as', family_id: B, nome: 'Assinatura B', valor: 888, frequencia: 'mensal', categoria_id: 'b-segredo', primeira_cobranca: '2026-01-10', ultima_cobranca: null, ativa: true },
    ],
    lancamentos: [
      ...['2027-01-05', '2027-02-05', '2027-03-05'].map((data, i) => lanc(`rec${i + 1}`, A, { data, valor: 150, grupo_parcelas_id: 'grp-a', status: 'pendente' })),
      lanc('b-l1', B, { data: '2027-01-05', valor: 4321, grupo_parcelas_id: 'grp-a', categoria_id: 'b-segredo' }),
      lanc('h1', A, { data: `${mesAnt(1)}-10`, valor: 800 }),
      lanc('h2', A, { data: `${mesAnt(2)}-10`, valor: 900 }),
      lanc('h3', A, { data: `${mesAnt(3)}-10`, valor: 1000 }),
      lanc('quit', A, { data: `${mesAnt(2)}-20`, valor: 72865.16, categoria_id: 'a-casa', observacao: 'Quitação apê' }),
      lanc('hb', B, { data: `${mesAnt(1)}-10`, valor: 55555, categoria_id: 'b-segredo' }),
    ],
  })
  const tools: Record<string, Handler> = {}
  const server = { registerTool: (nome: string, _d: unknown, h: Handler) => (tools[nome] = h) } as unknown as McpServer
  registrarFerramentas(server, async () => ({ sb: db as unknown as SupabaseClient, userId: 'u1' }))
  return { db, tools }
}

function lanc(id: string, family: string, p: Record<string, unknown>) {
  return {
    id, family_id: family, criado_por: 'u1', tipo: 'despesa', data: '2027-01-01', valor: 100,
    categoria_id: family === A ? 'a-alim' : 'b-alim', subcategoria_id: null, observacao: null, forma_pagamento: 'pix',
    cartao_id: null, portador_id: null, conta_id: family === A ? 'a-itau' : 'b-conta', parcela_atual: null,
    parcela_total: null, grupo_parcelas_id: null, status: 'pago', data_vencimento_fatura: null, assinatura_id: null,
    tags: [], moeda_original: null, valor_original: null, cotacao: null, created_at: '', updated_at: '', ...p,
  }
}

const txt = (r: Resposta) => r.content.map((c) => c.text).join('\n')
const linhasB = (db: SupabaseFalso) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(db.dados).map(([t, ls]) => [
        t,
        ls.filter((l) => l.family_id === B || String(l.id).startsWith('b-') || String(l.id).startsWith('cbB') || l.id === 't2'),
      ])
    )
  )

/** Toda consulta em tabela com family_id precisa filtrar por ela (ou por ids já filtrados). */
function conferirFiltrosDeFamilia(db: SupabaseFalso) {
  const comFamilia = ['orcamentos_mensais', 'categorias', 'cartoes', 'contas_bancarias', 'caixinhas', 'assinaturas', 'lancamentos']
  for (const op of db.log) {
    if (comFamilia.includes(op.tabela) && op.op !== 'insert' && op.op !== 'upsert') {
      assert.ok(op.filtros.includes('family_id'), `consulta sem family_id em ${op.tabela} (${op.op})`)
    }
    if (op.tabela === 'categorias_budget' && op.op === 'select') {
      assert.ok(op.filtros.includes('orcamento_id'), 'categorias_budget sem filtro de orçamento')
    }
    if (op.tabela === 'transacoes_caixinhas') assert.ok(op.filtros.includes('caixinha_id'))
  }
}

test('definir_orcamento: prévia não grava; confirmar grava; repetir não duplica nem soma', async () => {
  const { db, tools } = cenario()
  const pedido = { mes_inicio: '2027-01', itens: [{ categoria: 'alimentação', valor: 2500 }, { categoria: 'Lazer', valor: 300 }] }

  const antes = db.foto()
  const previa = await tools.pocketwise_definir_orcamento(pedido)
  assert.ok(!previa.isError, txt(previa))
  assert.match(txt(previa), /PRÉVIA/)
  assert.match(txt(previa), /Alimentação: R\$\s?2\.000,00 → R\$\s?2\.500,00/)
  // receitas 10.000 + caixinha 500 − despesas 6.800 − meta 1.000
  assert.match(txt(previa), /Disponível R\$\s?3\.500,00 → R\$\s?2\.700,00/)
  assert.equal(db.foto(), antes, 'a prévia não pode gravar nada')

  const r1 = await tools.pocketwise_definir_orcamento({ ...pedido, confirmar: true })
  assert.match(txt(r1), /✅ Gravado/)
  const envelopes = () => db.dados.categorias_budget.filter((c) => c.orcamento_id === 'a-o1')
  const depois1 = JSON.stringify(envelopes())
  assert.equal(envelopes().length, 4)
  assert.equal(envelopes().find((c) => c.categoria_id === 'a-alim')!.valor_orcado, 2500)

  const r2 = await tools.pocketwise_definir_orcamento({ ...pedido, confirmar: true })
  assert.match(txt(r2), /Nada a gravar/)
  assert.equal(JSON.stringify(envelopes()), depois1, 'repetir não pode mudar nada')
  assert.equal(db.log.filter((o) => o.tabela === 'categorias_budget' && o.op === 'upsert').length, 1)
  conferirFiltrosDeFamilia(db)
})

test('definir_orcamento: desbalanceado e mês fechado são recusados sem gravar', async () => {
  const { db, tools } = cenario()
  const antes = db.foto()
  const r = await tools.pocketwise_definir_orcamento({ mes_inicio: '2027-01', itens: [{ categoria: 'Lazer', valor: 3500.01 }], confirmar: true })
  assert.equal(r.isError, true)
  assert.match(txt(r), /desbalanceado/)
  const f = await tools.pocketwise_definir_orcamento({ mes_inicio: '2026-06', itens: [{ categoria: 'Lazer', valor: 1 }], confirmar: true })
  assert.match(txt(f), /FECHADO/)
  const sub = await tools.pocketwise_definir_orcamento({ mes_inicio: '2027-01', itens: [{ categoria: 'Mercado', valor: 1 }] })
  assert.match(txt(sub), /subcategoria/)
  assert.equal(db.foto(), antes)
})

test('receita prevista + envelopes em mês novo: cria o orçamento na família ativa', async () => {
  const { db, tools } = cenario()
  const r = await tools.pocketwise_definir_receita_prevista({ mes_inicio: '2027-02', mes_fim: '2027-03', itens: [{ categoria: 'Salário', valor: 9000 }], confirmar: true })
  assert.match(txt(r), /2 orçamento\(s\) novo\(s\)/)
  const novos = db.dados.orcamentos_mensais.filter((o) => ['2027-02-01', '2027-03-01'].includes(o.mes_referencia as string))
  assert.equal(novos.length, 2)
  assert.ok(novos.every((o) => o.family_id === A && o.status === 'ativo' && o.criado_por === 'u1'))
  const e = await tools.pocketwise_definir_orcamento({ mes_inicio: '2027-02', itens: [{ categoria: 'Casa', valor: 9000 }], confirmar: true })
  assert.match(txt(e), /✅ Gravado/)
  conferirFiltrosDeFamilia(db)
})

test('copiar_orcamento com ajuste: idempotente ao repetir', async () => {
  const { db, tools } = cenario()
  const pedido = { mes_origem: '2027-01', mes_inicio: '2027-02', mes_fim: '2027-03', ajuste_percentual: 10, confirmar: true }
  const r1 = await tools.pocketwise_copiar_orcamento(pedido)
  assert.match(txt(r1), /✅ Gravado/)
  const foto = db.foto()
  const r2 = await tools.pocketwise_copiar_orcamento(pedido)
  assert.match(txt(r2), /Nada a gravar/)
  assert.equal(db.foto(), foto)
  const fev = db.dados.orcamentos_mensais.find((o) => o.mes_referencia === '2027-02-01')!
  assert.equal(fev.meta_poupanca, 1100)
  const envFev = db.dados.categorias_budget.filter((c) => c.orcamento_id === fev.id)
  assert.deepEqual(
    envFev.map((c) => [c.categoria_id, c.valor_orcado]).sort(),
    [['a-alim', 2200], ['a-casa', 4400], ['a-sal', 11000]]
  )
})

test('meta de poupança: percentual grava o valor resultante; valor e percentual juntos é erro', async () => {
  const { db, tools } = cenario()
  const r = await tools.pocketwise_definir_meta_poupanca({ mes_inicio: '2027-01', percentual: 20, confirmar: true })
  assert.match(txt(r), /✅ Gravado/)
  const o = db.dados.orcamentos_mensais.find((x) => x.id === 'a-o1')!
  assert.equal(o.meta_poupanca, 2000)
  assert.equal(o.meta_poupanca_percentual, 20)
  const ambos = await tools.pocketwise_definir_meta_poupanca({ mes_inicio: '2027-01', valor: 1, percentual: 1 })
  assert.equal(ambos.isError, true)
})

test('editar_lancamento com escopo: prévia, um único UPDATE, repetição sem efeito e id de outra família', async () => {
  const { db, tools } = cenario()
  const antes = db.foto()
  const previa = await tools.pocketwise_editar_lancamento({ id: 'rec2', valor: 180, escopo: 'este_e_proximos' })
  assert.match(txt(previa), /2 lançamento\(s\) do grupo/)
  assert.equal(db.foto(), antes)

  const r = await tools.pocketwise_editar_lancamento({ id: 'rec2', valor: 180, escopo: 'este_e_proximos', confirmar: true })
  assert.match(txt(r), /✅ 2 lançamento/)
  const valores = db.dados.lancamentos.filter((l) => l.grupo_parcelas_id === 'grp-a').map((l) => [l.id, l.valor])
  assert.deepEqual(valores, [['rec1', 150], ['rec2', 180], ['rec3', 180], ['b-l1', 4321]])
  assert.equal(db.log.filter((o) => o.tabela === 'lancamentos' && o.op === 'update').length, 1)

  const again = await tools.pocketwise_editar_lancamento({ id: 'rec2', valor: 180, escopo: 'este_e_proximos', confirmar: true })
  assert.match(txt(again), /Nada a gravar/)

  const outra = await tools.pocketwise_editar_lancamento({ id: 'b-l1', valor: 1, confirmar: true })
  assert.equal(outra.isError, true)
  assert.match(txt(outra), /não encontrado/)
  conferirFiltrosDeFamilia(db)
})

test('leituras: média com outlier excluído, projeção e orçamento em intervalo', async () => {
  const { db, tools } = cenario()
  const media = await tools.pocketwise_media_gastos_categoria({ meses: 3, excluir_outliers: 'extremo' })
  assert.ok(!media.isError, txt(media))
  assert.match(txt(media), /Alimentação/)
  const semQuitacao = await tools.pocketwise_media_gastos_categoria({ meses: 3, excluir_lancamentos: ['quit'] })
  assert.match(txt(semQuitacao), /Excluídos da análise \(1\)/)
  assert.match(txt(semQuitacao), /Quitação apê/)

  const proj = await tools.pocketwise_projecao_mes({ mes: '2027-02' })
  assert.match(txt(proj), /recorrência/)
  assert.match(txt(proj), /Streaming/) // assinatura prevista

  const orc = await tools.pocketwise_orcamento_mes({ mes_inicio: '2027-01', mes_fim: '2027-02' })
  assert.match(txt(orc), /disponível para orçar R\$\s?3\.500,00/)
  assert.match(txt(orc), /Não há orçamento cadastrado para fevereiro de 2027/)

  // Nada de outra família aparece em nenhuma resposta
  for (const r of [media, semQuitacao, proj, orc]) {
    assert.doesNotMatch(txt(r), /Segredo|Família B|99\.999|77\.777|55\.555|888,00/)
  }
  conferirFiltrosDeFamilia(db)
})

test('isolamento: nenhuma operação altera dados da família B', async () => {
  const { db, tools } = cenario()
  const antesB = linhasB(db)
  await tools.pocketwise_definir_receita_prevista({ mes_inicio: '2027-01', itens: [{ categoria: 'Salário', valor: 12000 }], confirmar: true })
  await tools.pocketwise_definir_orcamento({ mes_inicio: '2027-01', itens: [{ categoria: 'Alimentação', valor: 3000 }], confirmar: true })
  await tools.pocketwise_copiar_orcamento({ mes_origem: '2027-01', mes_inicio: '2027-02', confirmar: true })
  await tools.pocketwise_definir_meta_poupanca({ mes_inicio: '2027-01', valor: 1500, confirmar: true })
  await tools.pocketwise_editar_lancamento({ id: 'rec1', status: 'pago', escopo: 'todos_do_grupo', confirmar: true })
  assert.equal(linhasB(db), antesB)
  // As categorias usadas são sempre as da família A, mesmo com nomes iguais aos de B
  const usadas = db.dados.categorias_budget.filter((c) => !String(c.orcamento_id).startsWith('b-')).map((c) => c.categoria_id)
  assert.ok(usadas.every((id) => String(id).startsWith('a-')))
  conferirFiltrosDeFamilia(db)
})
