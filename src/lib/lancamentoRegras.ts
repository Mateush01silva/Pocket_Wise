/**
 * Divide um valor total em N parcelas sem perder centavos.
 *
 * Trabalha em centavos: todas as parcelas recebem a divisão inteira e a
 * diferença do arredondamento vai para a PRIMEIRA parcela (como fazem as
 * operadoras de cartão). Ex.: R$ 100 em 3x → 33,34 + 33,33 + 33,33.
 * A soma das parcelas é sempre exatamente o total.
 */
export function dividirEmParcelas(total: number, numeroParcelas: number): number[] {
  const n = Math.max(1, Math.floor(numeroParcelas))
  const totalCentavos = Math.round(total * 100)
  const baseCentavos = Math.floor(totalCentavos / n)
  const restoCentavos = totalCentavos - baseCentavos * n
  return Array.from({ length: n }, (_, i) =>
    (i === 0 ? baseCentavos + restoCentavos : baseCentavos) / 100
  )
}

/**
 * Status padrão de um lançamento novo (antes de o usuário escolher):
 * - Crédito: 'projetado' (fica em aberto até pagar a fatura).
 * - Demais formas: 'pago' se a data já chegou, 'pendente' se é futura —
 *   evita que uma conta agendada altere o saldo antes da hora.
 * `hoje` no formato YYYY-MM-DD (use hojeLocal()).
 */
export function statusPadraoLancamento(
  formaPagamento: string | undefined,
  data: string | undefined,
  hoje: string
): 'pago' | 'pendente' | 'projetado' {
  if (formaPagamento === 'credito') return 'projetado'
  return data && data > hoje ? 'pendente' : 'pago'
}
