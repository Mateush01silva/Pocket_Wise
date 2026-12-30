import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dividirEmParcelas, statusPadraoLancamento } from '../../src/lib/lancamentoRegras'
import { planejarLancamento, ErroValidacao, hojeBrasil, type Contexto, type PedidoLancamento } from './planejamento'

const ctx: Contexto = {
  categorias: [
    { id: 'cat-alim', nome: 'Alimentação', tipo: 'despesa', categoria_pai_id: null },
    { id: 'sub-merc', nome: 'Mercado', tipo: 'despesa', categoria_pai_id: 'cat-alim' },
    { id: 'sub-rest', nome: 'Restaurante', tipo: 'despesa', categoria_pai_id: 'cat-alim' },
    { id: 'cat-casa', nome: 'Casa', tipo: 'despesa', categoria_pai_id: null },
    { id: 'cat-sal', nome: 'Salário', tipo: 'receita', categoria_pai_id: null },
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
    // Vence ANTES do fechamento: vencimento cai no mês seguinte ao fechamento
    { id: 'car-xp', nome: 'XP Visa', dia_fechamento: 25, dia_vencimento: 5, ativo: true, portadores: [] },
    { id: 'car-old', nome: 'Antigo', dia_fechamento: 1, dia_vencimento: 8, ativo: false, portadores: [] },
  ],
  contas: [
    { id: 'cc-itau', nome: 'Itaú', ativo: true },
    { id: 'cc-fechada', nome: 'Conta Fechada', ativo: false },
  ],
}

const HOJE = '2026-12-15'
let seq = 0
const id = () => `grupo-${++seq}`
const plan = (p: Partial<PedidoLancamento>) =>
  planejarLancamento(
    { tipo: 'despesa', data: HOJE, categoria: 'Alimentação', forma_pagamento: 'pix', conta: 'Itaú', valor: 50, ...p } as PedidoLancamento,
    ctx,
    HOJE,
    id
  )
const falha = (p: Partial<PedidoLancamento>, trecho: RegExp) =>
  assert.throws(() => plan(p), (e: unknown) => e instanceof ErroValidacao && trecho.test(e.message))

test('PIX hoje: pago, com conta, sem fatura', () => {
  const { linhas, modo } = plan({})
  assert.equal(modo, 'simples')
  assert.equal(linhas.length, 1)
  assert.deepEqual(
    { status: linhas[0].status, conta: linhas[0].conta_id, fatura: linhas[0].data_vencimento_fatura, cartao: linhas[0].cartao_id },
    { status: 'pago', conta: 'cc-itau', fatura: null, cartao: null }
  )
})

test('data futura sem status: pendente (regra do app)', () => {
  assert.equal(plan({ data: '2027-01-10' }).linhas[0].status, 'pendente')
})

test('status explícito é respeitado no lançamento simples', () => {
  assert.equal(plan({ status: 'pendente' }).linhas[0].status, 'pendente')
})

test('débito/PIX/transferência exigem conta; dinheiro/boleto não', () => {
  falha({ forma_pagamento: 'debito', conta: undefined }, /conta bancária/)
  falha({ forma_pagamento: 'transferencia', conta: undefined }, /conta bancária/)
  assert.equal(plan({ forma_pagamento: 'dinheiro', conta: undefined }).linhas[0].conta_id, null)
  assert.equal(plan({ forma_pagamento: 'boleto', conta: undefined }).linhas[0].status, 'pago')
})

test('conta inativa não pode ser usada', () => {
  falha({ conta: 'Conta Fechada' }, /não encontrad/)
})

test('crédito: projetado, fatura calculada, portador do cartão', () => {
  const { linhas, portador } = plan({ forma_pagamento: 'credito', conta: undefined, cartao: 'nubank', portador: 'ana', data: '2026-12-02' })
  assert.equal(linhas[0].status, 'projetado')
  assert.equal(linhas[0].cartao_id, 'car-nu')
  assert.equal(linhas[0].portador_id, 'p2')
  assert.equal(portador?.nome, 'Ana')
  // compra 02/12, fecha dia 3 → fatura vence 10/12
  assert.equal(linhas[0].data_vencimento_fatura, '2026-12-10')
})

test('crédito: compra após o fechamento vai para a fatura seguinte; no dia do fechamento fica na atual', () => {
  const base = { forma_pagamento: 'credito' as const, conta: undefined, cartao: 'Nubank' }
  assert.equal(plan({ ...base, data: '2026-12-04' }).linhas[0].data_vencimento_fatura, '2027-01-10')
  assert.equal(plan({ ...base, data: '2026-12-03' }).linhas[0].data_vencimento_fatura, '2026-12-10')
})

test('crédito: cartão que vence antes do fechamento vence no mês seguinte', () => {
  const { linhas } = plan({ forma_pagamento: 'credito', conta: undefined, cartao: 'XP', data: '2026-12-10' })
  assert.equal(linhas[0].data_vencimento_fatura, '2027-01-05')
})

test('crédito: exige cartão ativo, proíbe conta, valida portador', () => {
  falha({ forma_pagamento: 'credito', conta: undefined }, /cartão/)
  falha({ forma_pagamento: 'credito', cartao: 'Nubank' }, /não se informa conta/)
  falha({ forma_pagamento: 'credito', conta: undefined, cartao: 'Antigo' }, /não encontrad/)
  falha({ forma_pagamento: 'credito', conta: undefined, cartao: 'Nubank', portador: 'Zé' }, /Portador/)
  falha({ forma_pagamento: 'credito', conta: undefined, cartao: 'XP', portador: 'Ana' }, /não tem portadores/)
})

test('crédito sem portador informado gera aviso quando o cartão tem portadores', () => {
  const { avisos } = plan({ forma_pagamento: 'credito', conta: undefined, cartao: 'Nubank' })
  assert.ok(avisos.some((a) => /portadores/.test(a)))
})

test('cartão/portador fora do crédito são rejeitados', () => {
  falha({ cartao: 'Nubank' }, /só se aplicam/)
})

test('parcelado: n parcelas projetadas, fatura mês a mês, observação e grupo', () => {
  const { linhas, modo, avisos } = plan({
    forma_pagamento: 'credito',
    conta: undefined,
    cartao: 'Nubank',
    portador: 'Mateus',
    valor: 100,
    parcelas: 3,
    data: '2026-12-20',
    observacao: 'Geladeira',
    status: 'pago',
  })
  assert.equal(modo, 'parcelado')
  assert.equal(linhas.length, 3)
  assert.deepEqual(linhas.map((l) => l.valor), [33.34, 33.33, 33.33])
  assert.deepEqual(linhas.map((l) => l.status), ['projetado', 'projetado', 'projetado'])
  assert.deepEqual(linhas.map((l) => l.data), ['2026-12-20', '2026-12-20', '2026-12-20'])
  assert.deepEqual(linhas.map((l) => l.data_vencimento_fatura), ['2027-01-10', '2027-02-10', '2027-03-10'])
  assert.deepEqual(linhas.map((l) => l.observacao), ['Parcela 1/3 - Geladeira', 'Parcela 2/3 - Geladeira', 'Parcela 3/3 - Geladeira'])
  assert.deepEqual(linhas.map((l) => [l.parcela_atual, l.parcela_total]), [[1, 3], [2, 3], [3, 3]])
  assert.equal(new Set(linhas.map((l) => l.grupo_parcelas_id)).size, 1)
  assert.ok(linhas.every((l) => l.portador_id === 'p1'))
  assert.ok(avisos.some((a) => /status informado foi ignorado/.test(a)))
})

test('parcelas só no crédito e não combinam com recorrência', () => {
  falha({ parcelas: 2 }, /só existe no crédito/)
  falha({ forma_pagamento: 'credito', conta: undefined, cartao: 'Nubank', parcelas: 2, recorrente_meses: 3 }, /parcelas OU recorrência/)
  falha({ forma_pagamento: 'credito', conta: undefined, cartao: 'Nubank', parcelas: 25 }, /1 a 24/)
})

test('recorrente fora do crédito: pago até hoje, pendente no futuro', () => {
  const { linhas, modo } = plan({ data: '2026-11-15', recorrente_meses: 3, observacao: 'Aluguel' })
  assert.equal(modo, 'recorrente')
  assert.deepEqual(linhas.map((l) => l.data), ['2026-11-15', '2026-12-15', '2027-01-15'])
  assert.deepEqual(linhas.map((l) => l.status), ['pago', 'pago', 'pendente'])
  assert.deepEqual(linhas.map((l) => l.observacao), ['Aluguel (Recorrente 1/3)', 'Aluguel (Recorrente 2/3)', 'Aluguel (Recorrente 3/3)'])
  assert.ok(linhas.every((l) => l.parcela_atual === null && l.grupo_parcelas_id === linhas[0].grupo_parcelas_id))
})

test('recorrente no crédito: projetado até hoje, pendente no futuro, fatura por mês', () => {
  const { linhas } = plan({ forma_pagamento: 'credito', conta: undefined, cartao: 'Nubank', data: '2026-12-01', recorrente_meses: 2 })
  assert.deepEqual(linhas.map((l) => l.status), ['projetado', 'pendente'])
  assert.deepEqual(linhas.map((l) => l.data_vencimento_fatura), ['2026-12-10', '2027-01-10'])
  assert.equal(linhas[0].observacao, '(Recorrente 1/2)')
})

test('moeda estrangeira: valor em R$ calculado, parcelas dividem valor original', () => {
  const simples = plan({ valor: undefined, moeda: { codigo: 'eur', valor_original: 10, cotacao: 6.155 } })
  assert.deepEqual(
    [simples.linhas[0].valor, simples.linhas[0].moeda_original, simples.linhas[0].valor_original, simples.linhas[0].cotacao],
    [61.55, 'EUR', 10, 6.155]
  )
  const parc = plan({
    valor: undefined,
    moeda: { codigo: 'USD', valor_original: 300, cotacao: 5 },
    forma_pagamento: 'credito',
    conta: undefined,
    cartao: 'Nubank',
    parcelas: 3,
  })
  assert.deepEqual(parc.linhas.map((l) => [l.valor, l.valor_original]), [[500, 100], [500, 100], [500, 100]])
  falha({ moeda: { codigo: 'EUR', valor_original: 10, cotacao: 6 } }, /OU "moeda"/)
  falha({ valor: undefined, moeda: { codigo: 'BTC', valor_original: 1, cotacao: 1 } }, /não suportada/)
})

test('categoria: sem acento/maiúsculas, subcategoria pelo nome, tipo correto', () => {
  const r = plan({ categoria: 'alimentacao', subcategoria: 'mercado' })
  assert.equal(r.linhas[0].categoria_id, 'cat-alim')
  assert.equal(r.linhas[0].subcategoria_id, 'sub-merc')
  // Nome de subcategoria direto em "categoria" resolve a categoria-pai
  const s = plan({ categoria: 'Restaurante' })
  assert.deepEqual([s.linhas[0].categoria_id, s.linhas[0].subcategoria_id], ['cat-alim', 'sub-rest'])
  falha({ categoria: 'Salário' }, /não encontrad/)
  falha({ categoria: 'Casa', subcategoria: 'Mercado' }, /não tem subcategorias/)
  assert.equal(plan({ tipo: 'receita', categoria: 'salario' }).linhas[0].tipo, 'receita')
})

test('validações gerais: data, valor, tags', () => {
  falha({ data: '15/12/2026' }, /Data inválida/)
  falha({ data: '2026-02-30' }, /Data inválida/)
  falha({ valor: undefined }, /Informe o valor/)
  assert.deepEqual(plan({ tags: [' Viagem ', 'Viagem', ''] }).linhas[0].tags, ['Viagem'])
})

test('hojeBrasil usa o fuso de Brasília', () => {
  // 01:00 UTC de 16/12 ainda é 15/12 em Brasília (UTC-3)
  assert.equal(hojeBrasil(new Date('2026-12-16T01:00:00Z')), '2026-12-15')
})

test('dividirEmParcelas (app): soma exata, diferença na 1ª parcela', () => {
  assert.deepEqual(dividirEmParcelas(100, 3), [33.34, 33.33, 33.33])
  assert.deepEqual(dividirEmParcelas(10, 4), [2.5, 2.5, 2.5, 2.5])
  assert.deepEqual(dividirEmParcelas(0.05, 3), [0.03, 0.01, 0.01])
  assert.deepEqual(dividirEmParcelas(99.9, 1), [99.9])
  for (const [total, n] of [[1234.56, 7], [3000, 24], [19.99, 11], [0.1 + 0.2, 2]] as const) {
    const partes = dividirEmParcelas(total, n)
    assert.equal(partes.length, n)
    assert.equal(Math.round(partes.reduce((a, b) => a + b, 0) * 100), Math.round(total * 100))
  }
})

test('statusPadraoLancamento (app): crédito projetado; demais pela data', () => {
  assert.equal(statusPadraoLancamento('credito', '2030-01-01', HOJE), 'projetado')
  assert.equal(statusPadraoLancamento('pix', HOJE, HOJE), 'pago')
  assert.equal(statusPadraoLancamento('boleto', '2026-12-16', HOJE), 'pendente')
  assert.equal(statusPadraoLancamento('dinheiro', '2026-01-01', HOJE), 'pago')
})

test('subcategoria vale pelo tipo do pai, mesmo com `tipo` próprio divergente', () => {
  const sub = (id: string, nome: string, tipo: 'despesa' | 'receita', pai: string) => ({ id, nome, tipo, categoria_pai_id: pai })
  const ruim: Contexto = {
    ...ctx,
    categorias: [
      ...ctx.categorias,
      sub('sub-clt', 'Salário CLT - Estéfany', 'despesa', 'cat-sal'),
      // mesmo nome sob pais de tipos diferentes, ambos gravados como "despesa"
      { id: 'out-d', nome: 'Outros', tipo: 'despesa', categoria_pai_id: null },
      { id: 'out-r', nome: 'Outros', tipo: 'receita', categoria_pai_id: null },
      sub('pres-d', 'Presentes', 'despesa', 'out-d'),
      sub('pres-r', 'Presentes', 'despesa', 'out-r'),
    ],
  }
  const resolve = (tipo: 'despesa' | 'receita', categoria: string, subcategoria?: string) => {
    const l = planejarLancamento(
      { tipo, categoria, subcategoria, data: HOJE, forma_pagamento: 'pix', conta: 'Itaú', valor: 50 },
      ruim,
      HOJE,
      id
    ).linhas[0]
    return [l.categoria_id, l.subcategoria_id]
  }
  assert.deepEqual(resolve('receita', 'Salário', 'Salário CLT - Estéfany'), ['cat-sal', 'sub-clt'])
  assert.deepEqual(resolve('receita', 'salario clt - estefany'), ['cat-sal', 'sub-clt'])
  assert.deepEqual(resolve('despesa', 'Presentes'), ['out-d', 'pres-d'])
  assert.deepEqual(resolve('receita', 'Presentes'), ['out-r', 'pres-r'])
  // e não vaza para o outro tipo
  assert.throws(() => resolve('despesa', 'Salário CLT - Estéfany'), ErroValidacao)
})
