import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  descreverPlanoOrcamento,
  mesesIntervalo,
  mudancasDeCopia,
  planejarMudancas,
  resolverCategoriaOrcavel,
  totaisDoEstado,
  validarValorReais,
  type EstadoMes,
} from './orcamento'
import { ErroValidacao, type CategoriaCtx } from './planejamento'

const categorias: CategoriaCtx[] = [
  { id: 'alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
  { id: 'merc', nome: 'Mercado', tipo: 'despesa', categoria_pai_id: 'alim' },
  { id: 'casa', nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
  { id: 'lazer', nome: 'Lazer', tipo: 'despesa', categoria_pai_id: null },
  { id: 'sal', nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
  { id: 'extra', nome: 'Renda Extra', tipo: 'receita', categoria_pai_id: null },
]

const estado = (p: Partial<EstadoMes> = {}): EstadoMes => ({
  anoMes: '2027-01',
  orcamento: { id: 'o1', mes_referencia: '2027-01-01', meta_poupanca: 1000, meta_poupanca_percentual: null, status: 'ativo' },
  envelopes: [
    { id: 'e1', categoria_id: 'sal', valor_orcado: 10000, prioridade: 'importante' },
    { id: 'e2', categoria_id: 'alim', valor_orcado: 2000, prioridade: 'essencial' },
    { id: 'e3', categoria_id: 'casa', valor_orcado: 4000, prioridade: 'essencial' },
  ],
  retiradasCaixinhas: 0,
  ...p,
})

test('meses: intervalo, validação e limite de 24', () => {
  assert.deepEqual(mesesIntervalo('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02'])
  assert.deepEqual(mesesIntervalo('2027-05'), ['2027-05'])
  assert.throws(() => mesesIntervalo('2027-13'), ErroValidacao)
  assert.throws(() => mesesIntervalo('2027-05', '2027-01'), ErroValidacao)
  assert.throws(() => mesesIntervalo('2027-01', '2029-01'), ErroValidacao)
  assert.equal(mesesIntervalo('2027-01', '2028-12').length, 24)
})

test('valores em R$: no máximo 2 casas e não negativos', () => {
  assert.equal(validarValorReais(10.1, 'x'), 10.1)
  assert.equal(validarValorReais(0.1 + 0.2, 'x'), 0.3)
  assert.throws(() => validarValorReais(10.123, 'x'), ErroValidacao)
  assert.throws(() => validarValorReais(-1, 'x'), ErroValidacao)
})

test('categoria orçável: só principal do tipo certo, com mensagem útil', () => {
  assert.equal(resolverCategoriaOrcavel('alimentacao', 'despesa', categorias).id, 'alim')
  assert.throws(() => resolverCategoriaOrcavel('Mercado', 'despesa', categorias), /subcategoria de "Alimentação"/)
  assert.throws(() => resolverCategoriaOrcavel('Salário', 'despesa', categorias), /pocketwise_definir_receita_prevista/)
  assert.throws(() => resolverCategoriaOrcavel('Lazer', 'receita', categorias), /pocketwise_definir_orcamento/)
})

test('totais e disponível iguais ao app (receitas + caixinhas − despesas − meta)', () => {
  const t = totaisDoEstado(estado({ retiradasCaixinhas: 500 }), categorias)
  assert.deepEqual(t, { receitasPrevistas: 10000, retiradasCaixinhas: 500, despesasOrcadas: 6000, metaPoupanca: 1000, disponivel: 3500 })
  // meta em % é sobre as receitas por categoria (sem caixinhas)
  const pct = estado({ orcamento: { ...estado().orcamento!, meta_poupanca_percentual: 20 }, retiradasCaixinhas: 500 })
  assert.equal(totaisDoEstado(pct, categorias).metaPoupanca, 2000)
})

test('definir envelopes: altera existente, cria novo, prévia com antes → depois', () => {
  const plano = planejarMudancas(
    [estado()],
    [{ anoMes: '2027-01', itens: [{ categoria_id: 'alim', valor: 2500 }, { categoria_id: 'lazer', valor: 300 }] }],
    categorias
  )
  const m = plano.meses[0]
  assert.equal(m.criarOrcamento, false)
  assert.deepEqual(m.upserts, [
    { categoria_id: 'alim', valor_orcado: 2500, prioridade: 'essencial' },
    { categoria_id: 'lazer', valor_orcado: 300, prioridade: 'importante' },
  ])
  assert.equal(m.antes.disponivel, 3000)
  assert.equal(m.depois.disponivel, 2200)
  assert.equal(m.meta, null)
  const txt = descreverPlanoOrcamento(plano)
  assert.match(txt, /Alimentação: R\$\s?2\.000,00 → R\$\s?2\.500,00/)
  assert.match(txt, /Lazer: não orçado → R\$\s?300,00/)
  assert.match(txt, /Disponível R\$\s?3\.000,00 → R\$\s?2\.200,00/)
})

test('idempotência: pedir o mesmo valor de novo não gera nenhuma gravação', () => {
  const plano = planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [{ categoria_id: 'alim', valor: 2000 }] }], categorias)
  assert.equal(plano.semMudancas, true)
  assert.deepEqual(plano.meses[0].upserts, [])
  assert.match(descreverPlanoOrcamento(plano), /Nada a alterar/)
})

test('bloqueia desbalanceado como o app e explica quanto falta', () => {
  assert.throws(
    () => planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [{ categoria_id: 'lazer', valor: 3000.01 }] }], categorias),
    (e: Error) => e instanceof ErroValidacao && /desbalanceado/.test(e.message) && /faltam R\$\s?0,01/.test(e.message)
  )
  // exatamente zero é permitido
  planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [{ categoria_id: 'lazer', valor: 3000 }] }], categorias)
})

test('mês novo cria orçamento; mês fechado é recusado', () => {
  const vazio = estado({ anoMes: '2027-02', orcamento: null, envelopes: [] })
  const plano = planejarMudancas([vazio], [{ anoMes: '2027-02', itens: [{ categoria_id: 'sal', valor: 8000 }] }], categorias)
  assert.equal(plano.meses[0].criarOrcamento, true)
  const fechado = estado({ orcamento: { ...estado().orcamento!, status: 'fechado' } })
  assert.throws(() => planejarMudancas([fechado], [{ anoMes: '2027-01', itens: [] }], categorias), /FECHADO/)
})

test('meta de poupança: valor fixo e percentual (grava o valor resultante)', () => {
  const p1 = planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [], meta: { valor: 1500, percentual: null } }], categorias)
  assert.deepEqual(p1.meses[0].meta, { meta_poupanca: 1500, meta_poupanca_percentual: null })
  const p2 = planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [], meta: { valor: 0, percentual: 15 } }], categorias)
  assert.deepEqual(p2.meses[0].meta, { meta_poupanca: 1500, meta_poupanca_percentual: 15 })
  assert.throws(
    () => planejarMudancas([estado()], [{ anoMes: '2027-01', itens: [], meta: { valor: 4000.01, percentual: null } }], categorias),
    /desbalanceado/
  )
})

test('cópia: aplica ajuste %, não acumula ao repetir, mantém categorias só do destino', () => {
  const origem = estado()
  const destino = estado({
    anoMes: '2027-02',
    orcamento: { id: 'o2', mes_referencia: '2027-02-01', meta_poupanca: 0, meta_poupanca_percentual: null, status: 'ativo' },
    envelopes: [{ id: 'd1', categoria_id: 'lazer', valor_orcado: 100, prioridade: 'desejavel' }],
  })
  const muds = mudancasDeCopia(origem, ['2027-02'], categorias, { ajustePercentual: 10 })
  const plano = planejarMudancas([destino], muds, categorias)
  const m = plano.meses[0]
  assert.deepEqual(
    m.upserts.map((u) => [u.categoria_id, u.valor_orcado]),
    [['sal', 11000], ['alim', 2200], ['casa', 4400]]
  )
  assert.deepEqual(m.meta, { meta_poupanca: 1100, meta_poupanca_percentual: null })
  assert.equal(m.depois.despesasOrcadas, 6700) // 2200 + 4400 + lazer 100 (mantido)

  // Depois de gravado, copiar de novo não muda nada (destino = origem × fator)
  const gravado: EstadoMes = {
    ...destino,
    orcamento: { ...destino.orcamento!, meta_poupanca: 1100 },
    envelopes: [...destino.envelopes, ...m.upserts],
  }
  assert.equal(planejarMudancas([gravado], muds, categorias).semMudancas, true)

  assert.throws(() => mudancasDeCopia(origem, ['2027-01'], categorias), /origem não pode/)
  assert.throws(() => mudancasDeCopia(estado({ orcamento: null }), ['2027-02'], categorias), /Não há orçamento/)
  const semReceitas = mudancasDeCopia(origem, ['2027-02'], categorias, { incluirReceitas: false })
  assert.deepEqual(semReceitas[0].itens.map((i) => i.categoria_id), ['alim', 'casa'])
})

test('categoria repetida no mesmo pedido é recusada', () => {
  assert.throws(
    () =>
      planejarMudancas(
        [estado()],
        [{ anoMes: '2027-01', itens: [{ categoria_id: 'alim', valor: 1 }, { categoria_id: 'alim', valor: 2 }] }],
        categorias
      ),
    /duas vezes/
  )
})
