import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { format, addMonths, parseISO } from 'date-fns'
import { calcularDataVencimentoFatura as calcularDataVencimentoFaturaUtil } from '../lib/faturaUtils'
import { dividirEmParcelas } from '../lib/lancamentoRegras'
import { hojeLocal } from '../utils/date'
import type {
  Lancamento,
  CreateLancamentoInput,
  LancamentoFilters,
} from '../types'
import { db } from '../services/database'
import { useCartoesStore } from './useCartoesStore'
import { useContasBancariasStore } from './useContasBancariasStore'

interface TransacoesState {
  lancamentos: Lancamento[]
  isLoading: boolean
  error: string | null
  filters: LancamentoFilters
  initialized: boolean
}

interface TransacoesActions {
  // Inicialização
  initialize: () => Promise<void>

  // CRUD
  fetchLancamentos: (filters?: LancamentoFilters) => Promise<void>
  createLancamento: (data: CreateLancamentoInput) => Promise<Lancamento | null>
  createLancamentoParcelado: (data: CreateLancamentoInput, parcelas: number) => Promise<void>
  createLancamentoRecorrente: (data: CreateLancamentoInput, meses: number) => Promise<void>
  updateLancamento: (id: string, data: Partial<Lancamento>) => Promise<void>
  deleteLancamento: (id: string) => Promise<void>
  deleteGrupoParcelas: (grupoParcelasId: string) => Promise<void>

  // Ações especiais
  marcarComoPago: (id: string) => Promise<void>
  marcarComoPendente: (id: string) => Promise<void>
  marcarFaturaComoPaga: (cartaoId: string, mesAno: string) => Promise<void>
  pagarFatura: (lancamentoIds: string[], contaId: string) => Promise<number>

  // Cálculos
  calcularDataVencimentoFatura: (cartaoId: string, dataTransacao: string) => string | null

  // Manutenção
  atualizarDataVencimentoFaturaAntigos: () => Promise<number>
  recalcularTodasDatasFatura: (cartaoId?: string) => Promise<{ atualizados: number; erros: string[] }>

  // Queries
  getLancamentosPorCategoria: (categoriaId: string) => Lancamento[]
  getLancamentosPorCartao: (cartaoId: string) => Lancamento[]
  getFaturasCartao: (cartaoId: string, mesAno: string) => Lancamento[]
  getTotalPorPeriodo: (inicio: string, fim: string, tipo: 'despesa' | 'receita') => number

  // Filtros
  setFilters: (filters: Partial<LancamentoFilters>) => void
  clearFilters: () => void
}

type TransacoesStore = TransacoesState & TransacoesActions

export const useTransacoesStore = create<TransacoesStore>()(
  immer((set, get) => ({
    // Estado inicial
    lancamentos: [],
    isLoading: false,
    error: null,
    filters: {},
    initialized: false,

      // Inicialização - sempre busca do banco para garantir sincronização
      initialize: async () => {
        set({ isLoading: true, error: null })
        try {
          const { data, error } = await db.lancamentos.getAll()
          if (error) throw error
          set({ lancamentos: data || [], initialized: true, isLoading: false })
        } catch (error) {
          console.error('Erro ao inicializar transações:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Buscar lançamentos
      fetchLancamentos: async (filters) => {
        set({ isLoading: true, error: null })

        try {
          const currentFilters = filters || get().filters
          const { data, error } = await db.lancamentos.getAll(currentFilters)

          if (error) throw error

          set({ lancamentos: data || [], isLoading: false })
        } catch (error) {
          console.error('Erro ao buscar lançamentos:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Criar lançamento simples
      createLancamento: async (lancamentoData) => {
        set({ isLoading: true, error: null })

        try {
          // Determinar status baseado na forma de pagamento e data
          const hoje = hojeLocal()
          let status: 'pago' | 'pendente' | 'projetado'

          // Cartão de crédito: sempre projetado até pagar a fatura
          if (lancamentoData.cartao_id && lancamentoData.forma_pagamento === 'credito') {
            status = 'projetado'
          } else {
            // Outras formas: baseado na data (hoje/passado = pago, futuro = pendente)
            status = lancamentoData.data <= hoje ? 'pago' : 'pendente'
          }

          // Se for lançamento de cartão de crédito, calcular data de vencimento da fatura
          let dataVencimentoFatura: string | null = null
          if (lancamentoData.cartao_id && lancamentoData.forma_pagamento === 'credito') {
            dataVencimentoFatura = get().calcularDataVencimentoFatura(
              lancamentoData.cartao_id,
              lancamentoData.data
            )
          }

          const { data, error } = await db.lancamentos.create({
            ...lancamentoData,
            status: lancamentoData.status || status,
            data_vencimento_fatura: dataVencimentoFatura,
          })

          if (error) throw error
          if (!data) return null

          set((state) => {
            state.lancamentos.push(data)
            state.isLoading = false
          })

          return data
        } catch (error) {
          console.error('Erro ao criar lançamento:', error)
          set({ error: (error as Error).message, isLoading: false })
          return null
        }
      },

      // Criar lançamento parcelado (cartão de crédito) — todas as parcelas
      // são inseridas atomicamente via RPC (falha parcial não deixa grupo
      // incompleto)
      createLancamentoParcelado: async (lancamentoData, numeroParcelas) => {
        set({ isLoading: true, error: null })

        try {
          const grupoParcelasId = crypto.randomUUID()
          // Divide em centavos: a diferença do arredondamento vai para a 1ª
          // parcela e a soma fica exatamente igual ao total da compra
          const valoresParcelas = dividirEmParcelas(lancamentoData.valor, numeroParcelas)
          const valoresOriginais =
            lancamentoData.valor_original != null
              ? dividirEmParcelas(lancamentoData.valor_original, numeroParcelas)
              : null

          // Calcular data de vencimento da primeira parcela
          const dataVencimento = get().calcularDataVencimentoFatura(
            lancamentoData.cartao_id!,
            lancamentoData.data
          )

          if (!dataVencimento) {
            throw new Error('Erro ao calcular data de vencimento da fatura')
          }

          const parcelas: CreateLancamentoInput[] = []
          for (let i = 1; i <= numeroParcelas; i++) {
            // Calcular data de vencimento de cada parcela (mes a mes)
            const dataVencimentoParcela = format(
              addMonths(parseISO(dataVencimento), i - 1),
              'yyyy-MM-dd'
            )

            parcelas.push({
              ...lancamentoData,
              valor: valoresParcelas[i - 1],
              valor_original: valoresOriginais ? valoresOriginais[i - 1] : lancamentoData.valor_original,
              observacao: `Parcela ${i}/${numeroParcelas}${lancamentoData.observacao ? ` - ${lancamentoData.observacao}` : ''}`,
              parcela_atual: i,
              parcela_total: numeroParcelas,
              grupo_parcelas_id: grupoParcelasId,
              data_vencimento_fatura: dataVencimentoParcela,
              status: 'projetado', // Todas as parcelas começam como projetadas
            })
          }

          const { data, error } = await db.lancamentos.createGrupoParcelas(parcelas)

          if (error) throw error

          set((state) => {
            state.lancamentos.push(...(data || []))
            state.isLoading = false
          })
        } catch (error) {
          console.error('Erro ao criar lançamento parcelado:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Criar lançamento recorrente (repete por X meses)
      createLancamentoRecorrente: async (lancamentoData, numeroMeses) => {
        set({ isLoading: true, error: null })

        try {
          const grupoRecorrenciaId = crypto.randomUUID()
          const transacoes: CreateLancamentoInput[] = []
          const hoje = hojeLocal()

          // Monta uma transação para cada mês
          for (let i = 0; i < numeroMeses; i++) {
            // Calcular data da transação para cada mês
            const dataTransacao = format(
              addMonths(parseISO(lancamentoData.data), i),
              'yyyy-MM-dd'
            )

            // Determinar status baseado na data
            let status: 'pago' | 'pendente' | 'projetado'

            if (lancamentoData.cartao_id && lancamentoData.forma_pagamento === 'credito') {
              // Só a cobrança já realizada consome limite ('projetado').
              // Ocorrências futuras ficam 'pendente' (como assinaturas):
              // aparecem na fatura do mês, mas não seguram o limite do
              // cartão hoje — a recorrência pode ser cancelada antes.
              status = dataTransacao <= hoje ? 'projetado' : 'pendente'
            } else {
              status = dataTransacao <= hoje ? 'pago' : 'pendente'
            }

            // Calcular data de vencimento da fatura se for cartão
            let dataVencimentoFatura: string | null = null
            if (lancamentoData.cartao_id && lancamentoData.forma_pagamento === 'credito') {
              dataVencimentoFatura = get().calcularDataVencimentoFatura(
                lancamentoData.cartao_id,
                dataTransacao
              )
            }

            const transacao: CreateLancamentoInput = {
              ...lancamentoData,
              data: dataTransacao,
              observacao: `${lancamentoData.observacao || ''} (Recorrente ${i + 1}/${numeroMeses})`.trim(),
              grupo_parcelas_id: grupoRecorrenciaId, // Usar mesmo campo para agrupar
              status,
              data_vencimento_fatura: dataVencimentoFatura,
            }

            transacoes.push(transacao)
          }

          // Grava todos os meses ATOMICAMENTE (mesma RPC das parcelas): uma
          // falha no meio não deixa mais a recorrência incompleta
          const { data, error } = await db.lancamentos.createGrupoParcelas(transacoes)

          if (error) throw error

          set((state) => {
            state.lancamentos.push(...(data || []))
            state.isLoading = false
          })
        } catch (error) {
          console.error('Erro ao criar lançamento recorrente:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Atualizar lançamento
      updateLancamento: async (id, updateData) => {
        set({ isLoading: true, error: null })

        try {
          // Recalcular a fatura quando data, cartão ou forma de pagamento
          // mudam — sem isso a transação fica presa na fatura antiga
          // (data_vencimento_fatura stale). Não sobrescreve valores passados
          // explicitamente (ex.: parcelas e regeneração de assinaturas).
          const existente = get().lancamentos.find((l) => l.id === id)
          const afetaFatura =
            updateData.data !== undefined ||
            updateData.cartao_id !== undefined ||
            updateData.forma_pagamento !== undefined

          if (existente && afetaFatura && updateData.data_vencimento_fatura === undefined) {
            const novaForma = updateData.forma_pagamento ?? existente.forma_pagamento
            const novoCartaoId = updateData.cartao_id !== undefined ? updateData.cartao_id : existente.cartao_id
            const novaData = updateData.data ?? existente.data

            if (novaForma === 'credito' && novoCartaoId) {
              const base = get().calcularDataVencimentoFatura(novoCartaoId, novaData)
              if (base) {
                // Parcelas mantêm o deslocamento mês a mês a partir da 1ª fatura
                const mesesParcela = existente.parcela_atual && existente.parcela_atual > 1
                  ? existente.parcela_atual - 1
                  : 0
                updateData = {
                  ...updateData,
                  data_vencimento_fatura: mesesParcela > 0
                    ? format(addMonths(parseISO(base), mesesParcela), 'yyyy-MM-dd')
                    : base,
                }
              }
            } else {
              updateData = { ...updateData, data_vencimento_fatura: null }
            }
          }

          const { data, error } = await db.lancamentos.update({ id, ...updateData })

          if (error) throw error
          if (!data) return

          set((state) => {
            const index = state.lancamentos.findIndex((l) => l.id === id)
            if (index !== -1) {
              state.lancamentos[index] = data
            }
            state.isLoading = false
          })
        } catch (error) {
          console.error('Erro ao atualizar lançamento:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Deletar lançamento
      deleteLancamento: async (id) => {
        set({ isLoading: true, error: null })

        try {
          const { error } = await db.lancamentos.delete(id)

          if (error) throw error

          set((state) => {
            state.lancamentos = state.lancamentos.filter((l) => l.id !== id)
            state.isLoading = false
          })
        } catch (error) {
          console.error('Erro ao deletar lançamento:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Deletar grupo de parcelas — atômico via RPC (todas as parcelas na
      // mesma transação; antes era um loop de deletes com risco de grupo
      // pela metade em falha parcial)
      deleteGrupoParcelas: async (grupoParcelasId) => {
        set({ isLoading: true, error: null })

        try {
          const { error } = await db.lancamentos.deleteGrupoParcelas(grupoParcelasId)

          if (error) throw error

          set((state) => {
            state.lancamentos = state.lancamentos.filter(
              (l) => l.grupo_parcelas_id !== grupoParcelasId
            )
            state.isLoading = false
          })
        } catch (error) {
          console.error('Erro ao deletar grupo de parcelas:', error)
          set({ error: (error as Error).message, isLoading: false })
        }
      },

      // Marcar como pago
      marcarComoPago: async (id) => {
        await get().updateLancamento(id, { status: 'pago' })
      },

      // Marcar como pendente
      marcarComoPendente: async (id) => {
        await get().updateLancamento(id, { status: 'pendente' })
      },

      // Marcar fatura inteira como paga
      marcarFaturaComoPaga: async (cartaoId, mesAno) => {
        const faturas = get().getFaturasCartao(cartaoId, mesAno)

        for (const fatura of faturas) {
          await get().updateLancamento(fatura.id, { status: 'pago' })
        }
      },

      // Pagar fatura atomicamente (RPC): marca como pagos, com a conta de
      // débito, os lançamentos que ainda não estão pagos — tudo em uma
      // transação (o loop antigo podia deixar a fatura meio paga)
      pagarFatura: async (lancamentoIds, contaId) => {
        set({ error: null })

        const { data, error } = await db.lancamentos.pagarFatura(lancamentoIds, contaId)

        if (error) {
          set({ error: error.message })
          throw new Error(error.message)
        }

        // Recarregar lançamentos e contas (o trigger debitou o saldo)
        await get().fetchLancamentos()
        await useContasBancariasStore.getState().fetchContas()

        return data ?? 0
      },

      // Calcular data de vencimento da fatura (fonte única: lib/faturaUtils)
      calcularDataVencimentoFatura: (cartaoId, dataTransacao) => {
        const cartoes = useCartoesStore.getState().cartoes
        const cartao = cartoes.find((c) => c.id === cartaoId)

        if (!cartao) return null

        return calcularDataVencimentoFaturaUtil(dataTransacao, cartao)
      },

      // Queries

      getLancamentosPorCategoria: (categoriaId) => {
        return get().lancamentos.filter(
          (l) => l.categoria_id === categoriaId || l.subcategoria_id === categoriaId
        )
      },

      getLancamentosPorCartao: (cartaoId) => {
        return get().lancamentos.filter((l) => l.cartao_id === cartaoId)
      },

      getFaturasCartao: (cartaoId, mesAno) => {
        // mesAno no formato 'YYYY-MM'
        return get().lancamentos.filter((l) => {
          if (l.cartao_id !== cartaoId) return false
          if (!l.data_vencimento_fatura) return false

          const vencimentoMesAno = l.data_vencimento_fatura.substring(0, 7)
          return vencimentoMesAno === mesAno
        })
      },

      getTotalPorPeriodo: (inicio, fim, tipo) => {
        return get()
          .lancamentos.filter((l) => {
            if (l.tipo !== tipo) return false
            if (l.data < inicio || l.data > fim) return false
            return true
          })
          .reduce((total, l) => total + l.valor, 0)
      },

      // Filtros

      setFilters: (newFilters) => {
        set((state) => {
          state.filters = { ...state.filters, ...newFilters }
        })
        get().fetchLancamentos()
      },

    clearFilters: () => {
      set({ filters: {} })
      get().fetchLancamentos()
    },

    // Atualizar transações antigas de cartão de crédito que não têm data_vencimento_fatura
    atualizarDataVencimentoFaturaAntigos: async () => {
      const { lancamentos, calcularDataVencimentoFatura, updateLancamento } = get()
      let atualizados = 0

      // Filtrar transações de crédito sem data_vencimento_fatura
      const transacoesSemVencimento = lancamentos.filter(
        (l) => l.cartao_id && l.forma_pagamento === 'credito' && !l.data_vencimento_fatura
      )

      console.log(`Encontradas ${transacoesSemVencimento.length} transações de crédito sem data de vencimento`)

      for (const transacao of transacoesSemVencimento) {
        const dataVencimento = calcularDataVencimentoFatura(transacao.cartao_id!, transacao.data)

        if (dataVencimento) {
          await updateLancamento(transacao.id, { data_vencimento_fatura: dataVencimento })
          atualizados++
        }
      }

      console.log(`${atualizados} transações atualizadas com data de vencimento da fatura`)
      return atualizados
    },

    // Recalcular data_vencimento_fatura das transações de crédito não pagas.
    // Com cartaoId, restringe ao cartão (usado ao editar dia de fechamento/
    // vencimento). Transações pagas são preservadas: recalculá-las mudaria o
    // histórico de faturas já quitadas.
    recalcularTodasDatasFatura: async (cartaoId?: string) => {
      const { lancamentos, calcularDataVencimentoFatura, updateLancamento } = get()
      let atualizados = 0
      const erros: string[] = []

      const transacoesCredito = lancamentos.filter(
        (l) =>
          l.cartao_id &&
          l.forma_pagamento === 'credito' &&
          l.status !== 'pago' &&
          (!cartaoId || l.cartao_id === cartaoId)
      )

      console.log(`Recalculando data de fatura para ${transacoesCredito.length} transações de crédito`)

      for (const transacao of transacoesCredito) {
        // Calcular a data de vencimento base (primeira fatura)
        const dataVencimentoBase = calcularDataVencimentoFatura(transacao.cartao_id!, transacao.data)

        if (!dataVencimentoBase) {
          erros.push(`Transação ${transacao.id}: cartão não encontrado`)
          continue
        }

        // Se é uma parcela, adicionar (parcela_atual - 1) meses à data base
        // Ex: Parcela 1/3 = data base, Parcela 2/3 = +1 mês, Parcela 3/3 = +2 meses
        let dataVencimentoCorreta = dataVencimentoBase
        if (transacao.parcela_atual && transacao.parcela_atual > 1) {
          const mesesAdicionais = transacao.parcela_atual - 1
          dataVencimentoCorreta = format(
            addMonths(parseISO(dataVencimentoBase), mesesAdicionais),
            'yyyy-MM-dd'
          )
        }

        // Só atualiza se estiver diferente
        if (transacao.data_vencimento_fatura !== dataVencimentoCorreta) {
          console.log(`Corrigindo: ${transacao.observacao || 'Sem descrição'} - ${transacao.data}`)
          console.log(`  Parcela: ${transacao.parcela_atual || 'N/A'}/${transacao.parcela_total || 'N/A'}`)
          console.log(`  Antes: ${transacao.data_vencimento_fatura} → Depois: ${dataVencimentoCorreta}`)

          await updateLancamento(transacao.id, { data_vencimento_fatura: dataVencimentoCorreta })
          atualizados++
        }
      }

      console.log(`${atualizados} transações corrigidas`)
      return { atualizados, erros }
    },
  }))
)
