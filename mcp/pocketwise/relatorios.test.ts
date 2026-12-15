import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Lancamento } from '../../src/types'
import type { Contexto } from './planejamento'
import {
  evolucaoMensal,
  faturasCartoes,
  formatarAssinaturas,
  formatarFaturas,
  formatarOrcamento,
  formatarPatrimonio,
  formatarResumoMes,
  limitesMeses,
  mesesAte,
  resumoMes,
} from './relatorios'

const ctx: Contexto = {
  categorias: [
    { id: 'alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
    { id: 'merc', nome: 'Mercado', tipo: 'despesa', categoria_pai_id: 'alim' },
    { id: 'casa', nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
    { id: 'sal', nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
  ],
  cartoes: [
    {
      id: 'nu',
      nome: 'Nubank',
      dia_fechamento: 3,
      dia_vencimento: 10,
      ativo: true,
      limite: 5000,
      portadores: [
        { id: 'p1', nome: 'Mateus' },
        { id: 'p2', nome: 'Ana' },
      ],
    },
  ],
  contas: [
    { id: 'itau', nome: 'Itaú', ativo: true, saldo_atual: 3200.5, tipo: 'conta_corrente' },
    { id: 'velha', nome: 'Antiga', ativo: false, saldo_atual: 999 },
  ],
}

let seq = 0
function l(p: Partial<Lancamento>): Lancamento {
  return {
    id: `l${++seq}`,
    family_id: 'f',
    criado_por: null,
    tipo: 'despesa',
    data: '2026-12-05',
    valor: 10,
    categoria_id: 'alim',
    subcategoria_id: null,
    observacao: null,
    forma_pagamento: 'pix',
    cartao_id: null,
    portador_id: null,
    conta_id: 'itau',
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

const dezembro = [
  l({ tipo: 'receita', categoria_id: 'sal', valor: 8000, data: '2026-12-01' }),
  l({ valor: 300, subcategoria_id: 'merc', tags: ['Natal'] }),
  l({ valor: 120.5, categoria_id: 'casa', data: '2026-12-10' }),
  // crédito à vista (projetado) conta como gasto do mês
  l({ valor: 200, forma_pagamento: 'credito', cartao_id: 'nu', portador_id: 'p2', conta_id: null, status: 'projetado', data_vencimento_fatura: '2027-01-10' }),
  // pendente: não entra no total, aparece em pendentes
  l({ valor: 999, categoria_id: 'casa', status: 'pendente', data: '2026-12-20' }),
  // parcela 2/3 de compra de outubro com vencimento em dezembro: conta em DEZEMBRO
  l({ valor: 100, data: '2026-10-15', forma_pagamento: 'credito', cartao_id: 'nu', portador_id: 'p1', conta_id: null, status: 'projetado', parcela_atual: 2, parcela_total: 3, data_vencimento_fatura: '2026-12-10' }),
  // parcela 3/3 da mesma compra (vence em janeiro): NÃO conta em dezembro
  l({ valor: 100, data: '2026-10-15', forma_pagamento: 'credito', cartao_id: 'nu', portador_id: 'p1', conta_id: null, status: 'projetado', parcela_atual: 3, parcela_total: 3, data_vencimento_fatura: '2027-01-10' }),
]

test('mesesAte e limitesMeses', () => {
  assert.deepEqual(mesesAte('2027-02', 4), ['2026-11', '2026-12', '2027-01', '2027-02'])
  assert.deepEqual(limitesMeses('2026-11', '2027-02'), { inicio: '2026-11-01', fim: '2027-02-28' })
  assert.deepEqual(limitesMeses('2028-02', '2028-02'), { inicio: '2028-02-01', fim: '2028-02-29' })
})

test('resumoMes: critério dos envelopes (pago/projetado; parcela pelo vencimento)', () => {
  const r = resumoMes(dezembro, ctx, '2026-12')
  assert.equal(r.receitas, 8000)
  assert.equal(r.despesas, 300 + 120.5 + 200 + 100)
  assert.equal(r.saldo, 8000 - 720.5)
  assert.deepEqual(
    r.despesasPorCategoria.map((c) => [c.categoria, c.total]),
    [['Alimentação', 600], ['Casa', 120.5]]
  )
  const alim = r.despesasPorCategoria[0]
  assert.deepEqual([...alim.subcategorias].sort(), [['(sem subcategoria)', 300], ['Mercado', 300]])
  assert.deepEqual(r.porCartao, [{ cartao: 'Nubank', total: 300, porPortador: [['Ana', 200], ['Mateus', 100]] }])
  assert.deepEqual(r.porTag, [['Natal', 300]])
  assert.equal(r.pendentes.length, 1)
  assert.equal(r.pendentes[0].valor, 999)
  assert.equal(r.maioresDespesas[0].valor, 300)
  const texto = formatarResumoMes(r, ctx)
  assert.match(texto, /dezembro de 2026/)
  assert.match(texto, /taxa de poupança 91%/)
})

test('evolucaoMensal: totais por mês e categorias', () => {
  const e = evolucaoMensal(dezembro, ctx, ['2026-11', '2026-12', '2027-01'])
  assert.deepEqual(
    e.meses.map((m) => [m.anoMes, m.receitas, m.despesas]),
    [
      ['2026-11', 0, 0],
      ['2026-12', 8000, 720.5],
      ['2027-01', 0, 100],
    ]
  )
  assert.equal(e.categorias[0].categoria, 'Alimentação')
  assert.deepEqual(e.categorias[0].porMes, [0, 600, 100])
  assert.equal(e.mediaDespesas, Math.round(((720.5 + 100) / 3) * 100) / 100)
})

test('faturasCartoes: faturas por vencimento, estorno abate, limite usado', () => {
  const hoje = new Date(2026, 11, 15) // 15/12/2026: fatura atual vence em 10/01/2027
  const abertos = [
    ...dezembro.filter((x) => x.forma_pagamento === 'credito'),
    l({ tipo: 'receita', valor: 50, forma_pagamento: 'credito', cartao_id: 'nu', conta_id: null, status: 'projetado', data: '2026-12-12', data_vencimento_fatura: '2027-01-10' }),
    // assinatura futura pendente: aparece na fatura, mas não consome limite
    l({ valor: 40, forma_pagamento: 'credito', cartao_id: 'nu', conta_id: null, status: 'pendente', data: '2027-01-20', data_vencimento_fatura: '2027-02-10' }),
  ]
  const [f] = faturasCartoes(abertos, ctx.cartoes, hoje)
  assert.equal(f.faturaAtual, '2027-01')
  assert.deepEqual(
    f.faturas.map((x) => [x.anoMes, x.total, x.atual, x.fechada]),
    [
      ['2026-12', 100, false, true],
      ['2027-01', 250, true, false],
      ['2027-02', 40, false, false],
    ]
  )
  // limite: parcelas (100+100) + à vista 200 − estorno 50; pendente futuro fora
  assert.equal(f.limiteUsado, 350)
  const t = formatarFaturas([f])
  assert.match(t, /ANTERIOR, em aberto/)
  assert.match(t, /disponível R\$\s?4\.650,00/)
})

test('patrimônio: só contas ativas; metas com quanto falta por mês', () => {
  const t = formatarPatrimonio(
    ctx.contas,
    [
      { nome: 'Viagem', tipo: 'objetivo', status: 'ativa', saldo_atual: 2000, meta_valor: 8000, prazo_data: '2027-06-15', valor_mercado: null },
      { nome: 'CDB', tipo: 'investimento', status: 'ativa', saldo_atual: 1000, meta_valor: null, prazo_data: null, valor_mercado: 1100 },
      { nome: 'Antiga', tipo: 'objetivo', status: 'concluida', saldo_atual: 500, meta_valor: 500, prazo_data: null, valor_mercado: null },
    ],
    '2026-12-15'
  )
  assert.match(t, /total R\$\s?3\.200,50/)
  assert.doesNotMatch(t, /999/)
  assert.match(t, /faltam R\$\s?6\.000,00 \(~R\$\s?1\.000,00\/mês\)/)
  assert.match(t, /CDB \[investimento\]: R\$\s?1\.100,00/)
  assert.doesNotMatch(t, /Antiga \[/)
})

test('assinaturas: custo mensal equivalente', () => {
  const t = formatarAssinaturas(
    [
      { nome: 'Netflix', valor: 55.9, frequencia: 'mensal', dia_cobranca: 5, categoria_id: 'casa', cartao_id: 'nu', ativa: true },
      { nome: 'Antivírus', valor: 120, frequencia: 'anual', dia_cobranca: 1, categoria_id: 'casa', cartao_id: null, ativa: true },
      { nome: 'Cancelada', valor: 30, frequencia: 'mensal', dia_cobranca: 1, categoria_id: 'casa', cartao_id: null, ativa: false },
    ],
    ctx
  )
  assert.match(t, /Assinaturas ativas: 2 · custo mensal equivalente R\$\s?65,90/)
  assert.doesNotMatch(t, /Cancelada/)
})

test('orçamento: envelopes com gasto pelo critério do app', () => {
  const t = formatarOrcamento(
    { mes_referencia: '2026-12-01', meta_poupanca: 1500, status: 'ativo' },
    [
      { id: 'b1', orcamento_id: 'o', categoria_id: 'alim', valor_orcado: 500, prioridade: 'essencial', created_at: '', updated_at: '' },
      { id: 'b2', orcamento_id: 'o', categoria_id: 'casa', valor_orcado: 1000, prioridade: 'importante', created_at: '', updated_at: '' },
    ] as never,
    dezembro,
    ctx.categorias,
    '2026-12'
  )
  assert.match(t, /Alimentação: gasto R\$\s?600,00 de R\$\s?500,00 \(120%\).*ESTOURADO/)
  assert.match(t, /Casa: gasto R\$\s?120,50 de R\$\s?1\.000,00/)
  assert.equal(formatarOrcamento(null, [], [], ctx.categorias, '2026-12'), 'Não há orçamento cadastrado para dezembro de 2026.')
})
