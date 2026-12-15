import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Lancamento } from '../../src/types'
import {
  desvioPadrao,
  media,
  mediaGastosPorCategoria,
  mediana,
  outliersTukey,
  quantil,
  tendencia,
} from './estatisticas'
import type { CategoriaCtx } from './planejamento'

const quase = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)

test('média, mediana, quantis e desvio-padrão amostral', () => {
  assert.equal(media([]), 0)
  assert.equal(media([2, 4, 6]), 4)
  assert.equal(mediana([5, 1, 3]), 3)
  assert.equal(mediana([1, 2, 3, 4]), 2.5)
  assert.equal(quantil([1, 2, 3, 4, 5], 0.25), 2)
  quase(quantil([1, 2, 3, 4], 0.75), 3.25)
  assert.equal(desvioPadrao([7]), 0)
  quase(desvioPadrao([2, 4, 4, 4, 5, 5, 7, 9]), 2.138089935299395)
})

test('tendência: subindo, caindo, estável e séries curtas', () => {
  assert.equal(tendencia([100, 120, 140, 160]).tendencia, 'subindo')
  assert.equal(tendencia([160, 140, 120, 100]).tendencia, 'caindo')
  assert.equal(tendencia([100, 101, 99, 100]).tendencia, 'estável')
  assert.equal(tendencia([100, 300]).tendencia, 'estável') // < 3 pontos
  assert.equal(tendencia([0, 0, 0]).tendencia, 'estável')
  // +20/mês sobre média 130 ≈ +15,4%/mês
  assert.equal(tendencia([100, 120, 140, 160]).variacaoMensal, 15.4)
})

test('outliers (Tukey): pega a quitação do apê e ignora variação pequena', () => {
  const itens = [900, 950, 1000, 1000, 1050, 72865.16].map((valor, i) => ({ id: `x${i}`, valor }))
  assert.deepEqual(outliersTukey(itens, 'extremo').map((i) => i.valor), [72865.16])
  assert.deepEqual(outliersTukey(itens, 'nenhum'), [])
  // IQR = 0 e 120 não é > 2× mediana: não é outlier
  const iguais = [100, 100, 100, 100, 120].map((valor, i) => ({ id: `y${i}`, valor }))
  assert.deepEqual(outliersTukey(iguais, 'moderado'), [])
  // menos de 4 itens: nunca marca
  assert.deepEqual(outliersTukey(itens.slice(4), 'moderado'), [])
})

const categorias: CategoriaCtx[] = [
  { id: 'moradia', nome: 'Moradia', tipo: 'despesa', categoria_pai_id: null },
  { id: 'financ', nome: 'Financiamento', tipo: 'despesa', categoria_pai_id: 'moradia' },
  { id: 'aluguel', nome: 'Aluguel', tipo: 'despesa', categoria_pai_id: 'moradia' },
  { id: 'condo', nome: 'Condomínio', tipo: 'despesa', categoria_pai_id: 'moradia', despesa_fixa: true },
  { id: 'alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
  { id: 'sal', nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
]

let n = 0
function lanc(p: Partial<Lancamento>): Lancamento {
  return {
    id: `l${++n}`,
    family_id: 'f1',
    criado_por: null,
    tipo: 'despesa',
    data: '2026-01-10',
    valor: 100,
    categoria_id: 'alim',
    subcategoria_id: null,
    observacao: null,
    forma_pagamento: 'pix',
    cartao_id: null,
    portador_id: null,
    conta_id: 'c1',
    parcela_atual: null,
    parcela_total: null,
    grupo_parcelas_id: null,
    status: 'pago',
    data_vencimento_fatura: null,
    assinatura_id: null,
    tags: [],
    moeda_original: null,
    valor_original: null,
    cotacao: null,
    created_at: '',
    updated_at: '',
    ...p,
  }
}

const meses = ['2026-01', '2026-02', '2026-03', '2026-04']

test('média por categoria: meses sem gasto contam zero; pendente e receita não entram', () => {
  const ls = [
    lanc({ data: '2026-01-05', valor: 100 }),
    lanc({ data: '2026-03-05', valor: 300 }),
    lanc({ data: '2026-02-05', valor: 999, status: 'pendente' }),
    lanc({ data: '2026-02-05', valor: 5000, tipo: 'receita', categoria_id: 'sal' }),
    lanc({ data: '2025-12-31', valor: 777 }), // fora do período
  ]
  const r = mediaGastosPorCategoria(ls, categorias, meses)
  assert.equal(r.categorias.length, 1)
  const alim = r.categorias[0]
  assert.deepEqual(alim.stats.porMes, [100, 0, 300, 0])
  assert.equal(alim.stats.media, 100)
  assert.equal(alim.stats.mediana, 50)
  assert.equal(alim.stats.minimo, 0)
  assert.equal(alim.stats.maximo, 300)
  assert.equal(r.total.total, 400)
})

test('parcelas contam no mês da fatura e podem ser excluídas; fixos x variáveis', () => {
  const ls = [
    lanc({ data: '2025-12-20', valor: 50, forma_pagamento: 'credito', parcela_atual: 2, parcela_total: 3, grupo_parcelas_id: 'g', data_vencimento_fatura: '2026-02-10', status: 'projetado' }),
    lanc({ data: '2026-01-05', valor: 1000, categoria_id: 'moradia', subcategoria_id: 'aluguel', grupo_parcelas_id: 'rec' }),
    lanc({ data: '2026-02-05', valor: 1000, categoria_id: 'moradia', subcategoria_id: 'aluguel', grupo_parcelas_id: 'rec' }),
    lanc({ data: '2026-02-07', valor: 80, categoria_id: 'moradia' }),
    // lançado avulso, mas a subcategoria está marcada como "Despesa Fixa"
    lanc({ data: '2026-03-07', valor: 600, categoria_id: 'moradia', subcategoria_id: 'condo' }),
  ]
  const r = mediaGastosPorCategoria(ls, categorias, meses, { separarFixos: true })
  const alim = r.categorias.find((c) => c.id === 'alim')!
  assert.deepEqual(alim.stats.porMes, [0, 50, 0, 0])
  const moradia = r.categorias.find((c) => c.id === 'moradia')!
  assert.equal(moradia.fixos!.total, 2600)
  assert.equal(moradia.variaveis!.total, 80)
  assert.equal(r.totalFixos!.total, 2600)
  assert.deepEqual(
    moradia.subcategorias.map((s) => [s.nome, s.stats.total]),
    [['Aluguel', 2000], ['Condomínio', 600], ['(sem subcategoria)', 80]]
  )
  const semParcelas = mediaGastosPorCategoria(ls, categorias, meses, { incluirParcelas: false })
  assert.equal(semParcelas.categorias.find((c) => c.id === 'alim'), undefined)
})

test('exclusões por id, por categoria e por outlier são devolvidas na lista', () => {
  const ls = [
    lanc({ data: '2026-01-05', valor: 1500, categoria_id: 'moradia', subcategoria_id: 'financ' }),
    lanc({ data: '2026-02-05', valor: 1500, categoria_id: 'moradia', subcategoria_id: 'financ' }),
    lanc({ data: '2026-03-05', valor: 1500, categoria_id: 'moradia', subcategoria_id: 'financ' }),
    lanc({ id: 'quitacao', data: '2026-03-20', valor: 72865.16, categoria_id: 'moradia', subcategoria_id: 'financ', observacao: 'Quitação apê' }),
    lanc({ data: '2026-04-05', valor: 1500, categoria_id: 'moradia', subcategoria_id: 'financ' }),
    lanc({ id: 'mercado', data: '2026-01-08', valor: 200 }),
  ]
  const porOutlier = mediaGastosPorCategoria(ls, categorias, meses, { outliers: 'extremo' })
  assert.deepEqual(porOutlier.excluidos.map((e) => e.id), ['quitacao'])
  assert.equal(porOutlier.categorias.find((c) => c.id === 'moradia')!.stats.media, 1500)

  const porId = mediaGastosPorCategoria(ls, categorias, meses, { excluirIds: ['quitacao'] })
  assert.equal(porId.excluidos[0].motivo, 'excluído por id')
  assert.equal(porId.categorias.find((c) => c.id === 'moradia')!.stats.maximo, 1500)

  const porSub = mediaGastosPorCategoria(ls, categorias, meses, { excluirCategoriaIds: ['financ'] })
  assert.equal(porSub.excluidos.length, 5)
  assert.deepEqual(porSub.categorias.map((c) => c.id), ['alim'])

  const sem = mediaGastosPorCategoria(ls, categorias, meses)
  assert.equal(sem.excluidos.length, 0)
  assert.equal(sem.categorias[0].stats.maximo, 74365.16)
})
