import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Lancamento } from '../../src/types'
import { assinaturaCobraNoMes, projetarMes, type AssinaturaProj } from './projecao'
import type { CategoriaCtx } from './planejamento'

const categorias: CategoriaCtx[] = [
  { id: 'alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
  { id: 'casa', nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
  { id: 'lazer', nome: 'Lazer', tipo: 'despesa', categoria_pai_id: null },
  { id: 'sal', nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
]
let n = 0
const lanc = (p: Partial<Lancamento>): Lancamento => ({
  id: `l${++n}`, family_id: 'f1', criado_por: null, tipo: 'despesa', data: '2027-03-10', valor: 100,
  categoria_id: 'alim', subcategoria_id: null, observacao: null, forma_pagamento: 'pix', cartao_id: null,
  portador_id: null, conta_id: 'c1', parcela_atual: null, parcela_total: null, grupo_parcelas_id: null,
  status: 'pendente', data_vencimento_fatura: null, assinatura_id: null, tags: [], moeda_original: null,
  valor_original: null, cotacao: null, created_at: '', updated_at: '', ...p,
})
const assin = (p: Partial<AssinaturaProj>): AssinaturaProj => ({
  id: 'a1', nome: 'Streaming', valor: 40, frequencia: 'mensal', categoria_id: 'lazer',
  primeira_cobranca: '2026-01-15', ultima_cobranca: null, ativa: true, ...p,
})

test('assinatura cobra no mês: vigência, cancelamento e anual', () => {
  assert.equal(assinaturaCobraNoMes(assin({}), '2027-03'), true)
  assert.equal(assinaturaCobraNoMes(assin({ primeira_cobranca: '2027-04-01' }), '2027-03'), false)
  assert.equal(assinaturaCobraNoMes(assin({ ultima_cobranca: '2027-02-15' }), '2027-03'), false)
  assert.equal(assinaturaCobraNoMes(assin({ ativa: false }), '2027-03'), false)
  assert.equal(assinaturaCobraNoMes(assin({ frequencia: 'anual', primeira_cobranca: '2026-03-01' }), '2027-03'), true)
  assert.equal(assinaturaCobraNoMes(assin({ frequencia: 'anual', primeira_cobranca: '2026-05-01' }), '2027-03'), false)
})

test('projeção: classifica compromissos, não duplica assinatura e compara com o orçamento', () => {
  const ls = [
    // parcela de compra antiga cai na fatura de março
    lanc({ data: '2026-12-01', valor: 250, forma_pagamento: 'credito', conta_id: null, parcela_atual: 4, parcela_total: 6, grupo_parcelas_id: 'g', data_vencimento_fatura: '2027-03-10', status: 'projetado', categoria_id: 'casa' }),
    lanc({ valor: 1800, categoria_id: 'casa', grupo_parcelas_id: 'rec' }), // recorrência (aluguel)
    lanc({ valor: 40, categoria_id: 'lazer', assinatura_id: 'a1' }), // assinatura já gerada
    lanc({ valor: 90 }), // pendente avulso
    lanc({ valor: 5000, tipo: 'receita', categoria_id: 'sal' }),
    lanc({ data: '2027-04-02', valor: 999 }), // outro mês
  ]
  const assinaturas = [assin({}), assin({ id: 'a2', nome: 'Academia', valor: 120 })]
  const r = projetarMes(ls, assinaturas, categorias, '2027-03', [
    { categoria_id: 'casa', valor_orcado: 2000, prioridade: 'essencial' },
    { categoria_id: 'alim', valor_orcado: 1500, prioridade: 'essencial' },
    { categoria_id: 'sal', valor_orcado: 5000, prioridade: 'importante' },
  ])
  assert.equal(r.totalComprometido, 250 + 1800 + 40 + 90 + 120)
  assert.deepEqual(r.porTipo, { parcela: 250, 'recorrência': 1800, assinatura: 40, pendente: 90, 'assinatura (prevista)': 120 })
  assert.equal(r.receitasLancadas, 5000)
  assert.equal(r.totalOrcado, 3500) // receitas não entram
  const casa = r.categorias.find((c) => c.categoria_id === 'casa')!
  assert.equal(casa.comprometido, 2050)
  assert.equal(casa.orcado, 2000)
  const lazer = r.categorias.find((c) => c.categoria_id === 'lazer')!
  assert.equal(lazer.comprometido, 160) // a1 lançada (40) + a2 prevista (120); a1 não conta duas vezes
})
