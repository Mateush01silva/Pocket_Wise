import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planejarEdicao, type LancamentoAtual } from './edicao'
import { ErroValidacao, type Contexto } from './planejamento'

const ctx: Contexto = {
  categorias: [
    { id: 'cat-alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
    { id: 'sub-merc', nome: 'Mercado', tipo: 'despesa', categoria_pai_id: 'cat-alim' },
    { id: 'sub-rest', nome: 'Restaurante', tipo: 'despesa', categoria_pai_id: 'cat-alim' },
    { id: 'cat-casa', nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
  ],
  cartoes: [
    {
      id: 'car-nu',
      nome: 'Nubank',
      dia_fechamento: 3,
      dia_vencimento: 10,
      ativo: true,
      portadores: [
        { id: 'p1', nome: 'Mateus' },
        { id: 'p2', nome: 'Ana' },
      ],
    },
  ],
  contas: [
    { id: 'cc-itau', nome: 'Itaú', ativo: true },
    { id: 'cc-inter', nome: 'Inter', ativo: true },
    { id: 'cc-fechada', nome: 'Conta Fechada', ativo: false },
  ],
}

const base: LancamentoAtual = {
  id: 'l1',
  tipo: 'despesa',
  data: '2026-12-15',
  valor: 100,
  categoria_id: 'cat-alim',
  subcategoria_id: null,
  observacao: 'Conta de luz',
  forma_pagamento: 'boleto',
  cartao_id: null,
  portador_id: null,
  conta_id: 'cc-itau',
  parcela_atual: null,
  parcela_total: null,
  grupo_parcelas_id: null,
  status: 'pendente',
  data_vencimento_fatura: null,
  assinatura_id: null,
  tags: [],
  moeda_original: null,
  valor_original: null,
  cotacao: null,
}

const credito: LancamentoAtual = {
  ...base,
  forma_pagamento: 'credito',
  cartao_id: 'car-nu',
  portador_id: 'p1',
  conta_id: null,
  status: 'projetado',
  data_vencimento_fatura: '2027-01-10',
}

test('pendente → pago com valor ajustado: muda valor e status e avisa o saldo', () => {
  const p = planejarEdicao(base, { valor: 112.37, status: 'pago' }, ctx)
  assert.deepEqual(p.mudancas, { valor: 112.37, status: 'pago' })
  assert.ok(p.avisos.some((a) => a.includes('Itaú') && a.includes('−') && a.includes('112,37')))
})

test('ajuste de valor em lançamento já pago: aviso só da diferença', () => {
  const p = planejarEdicao({ ...base, status: 'pago' }, { valor: 90 }, ctx)
  assert.deepEqual(p.mudancas, { valor: 90 })
  assert.ok(p.avisos.some((a) => a.includes('+') && a.includes('10,00')))
})

test('receita paga trocando de conta: sai de uma e entra na outra', () => {
  const p = planejarEdicao({ ...base, tipo: 'receita', status: 'pago', forma_pagamento: 'pix' }, { conta: 'Inter' }, ctx)
  assert.deepEqual(p.mudancas, { conta_id: 'cc-inter' })
  assert.ok(p.avisos.some((a) => a.includes('Itaú') && a.includes('−')))
  assert.ok(p.avisos.some((a) => a.includes('Inter') && a.includes('+')))
})

test('nada mudou → erro; valor e valor_original juntos → erro', () => {
  assert.throws(() => planejarEdicao(base, { valor: 100 }, ctx), ErroValidacao)
  assert.throws(() => planejarEdicao(base, {}, ctx), ErroValidacao)
  assert.throws(() => planejarEdicao(base, { valor: 1, valor_original: 1 }, ctx), ErroValidacao)
})

test('data no crédito recalcula a fatura (com deslocamento da parcela)', () => {
  const p = planejarEdicao(credito, { data: '2026-12-02' }, ctx)
  assert.equal(p.mudancas.data_vencimento_fatura, '2026-12-10')

  const parcela3: LancamentoAtual = {
    ...credito,
    parcela_atual: 3,
    parcela_total: 5,
    grupo_parcelas_id: 'g1',
    data_vencimento_fatura: '2027-03-10',
  }
  const p3 = planejarEdicao(parcela3, { data: '2026-12-02' }, ctx)
  assert.equal(p3.mudancas.data_vencimento_fatura, '2027-02-10')
  assert.ok(p3.avisos.some((a) => a.includes('parcela 3/5')))
})

test('data fora do crédito não mexe em fatura; data inválida dá erro', () => {
  const p = planejarEdicao(base, { data: '2026-12-20' }, ctx)
  assert.deepEqual(p.mudancas, { data: '2026-12-20' })
  assert.throws(() => planejarEdicao(base, { data: '2026-02-30' }, ctx), ErroValidacao)
})

test('crédito: portador válido, conta proibida, aviso ao marcar pago', () => {
  assert.deepEqual(planejarEdicao(credito, { portador: 'ana' }, ctx).mudancas, { portador_id: 'p2' })
  assert.throws(() => planejarEdicao(credito, { conta: 'Itaú' }, ctx), ErroValidacao)
  assert.throws(() => planejarEdicao(credito, { portador: 'Zé' }, ctx), ErroValidacao)
  assert.throws(() => planejarEdicao(base, { portador: 'Ana' }, ctx), ErroValidacao)
  const pago = planejarEdicao(credito, { status: 'pago' }, ctx)
  assert.ok(pago.avisos.some((a) => a.includes('fatura')))
  // crédito não tem conta: nenhum aviso de saldo
  assert.ok(!pago.avisos.some((a) => a.includes('Saldo')))
})

test('categoria: subcategoria pelo nome, só subcategoria, conta inativa recusada', () => {
  assert.deepEqual(planejarEdicao(base, { categoria: 'Mercado' }, ctx).mudancas, {
    categoria_id: 'cat-alim',
    subcategoria_id: 'sub-merc',
  })
  assert.deepEqual(planejarEdicao(base, { subcategoria: 'rest' }, ctx).mudancas, {
    categoria_id: 'cat-alim',
    subcategoria_id: 'sub-rest',
  })
  assert.deepEqual(planejarEdicao({ ...base, subcategoria_id: 'sub-merc' }, { categoria: 'Casa' }, ctx).mudancas, {
    categoria_id: 'cat-casa',
    subcategoria_id: null,
  })
  assert.throws(() => planejarEdicao(base, { conta: 'Conta Fechada' }, ctx), ErroValidacao)
})

test('moeda estrangeira: valor em R$ recalcula a cotação; valor na moeda recalcula R$', () => {
  const eur: LancamentoAtual = { ...credito, valor: 307.5, moeda_original: 'EUR', valor_original: 50, cotacao: 6.15 }
  assert.deepEqual(planejarEdicao(eur, { valor: 310 }, ctx).mudancas, { valor: 310, cotacao: 6.2 })
  assert.deepEqual(planejarEdicao(eur, { valor_original: 55 }, ctx).mudancas, { valor_original: 55, valor: 338.25 })
  assert.throws(() => planejarEdicao(base, { valor_original: 10 }, ctx), ErroValidacao)
})

test('descrição e tags', () => {
  const p = planejarEdicao(base, { observacao: '  Luz dezembro ', tags: ['Casa', 'Casa', ' '] }, ctx)
  assert.deepEqual(p.mudancas, { observacao: 'Luz dezembro', tags: ['Casa'] })
})
