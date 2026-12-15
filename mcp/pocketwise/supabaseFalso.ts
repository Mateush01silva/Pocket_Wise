/**
 * Supabase falso, em memória, para testes das ferramentas (não é usado em
 * produção). Implementa só o subconjunto do query builder que o MCP usa.
 *
 * De propósito NÃO simula RLS: se uma ferramenta esquecer o filtro de
 * família, os dados da outra família "vazam" e os testes pegam.
 * Toda operação fica registrada em `log` (tabela, operação e colunas filtradas).
 */
type Linha = Record<string, unknown>
type Filtro = { coluna: string; teste: (l: Linha) => boolean }

export interface RegistroOp {
  tabela: string
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete'
  filtros: string[]
  linhas: number
}

let seq = 0
const novoId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`

function parseOr(expr: string): (l: Linha) => boolean {
  // Suporta o formato usado em lancamentosDoPeriodo: and(a.gte.X,a.lte.Y),and(...)
  const grupos = [...expr.matchAll(/and\(([^)]*)\)/g)].map((m) =>
    m[1].split(',').map((c) => {
      const [col, op, ...resto] = c.split('.')
      return { col, op, val: resto.join('.') }
    })
  )
  return (l) =>
    grupos.some((g) =>
      g.every(({ col, op, val }) => {
        const v = l[col] as string | null
        if (v == null) return false
        return op === 'gte' ? v >= val : op === 'lte' ? v <= val : op === 'eq' ? v === val : false
      })
    )
}

class Consulta implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filtros: Filtro[] = []
  private op: RegistroOp['op'] = 'select'
  private payload: Linha[] = []
  private conflito: string[] = []
  private ignorarDuplicados = false
  private modo: 'lista' | 'single' | 'maybeSingle' = 'lista'
  private faixa: [number, number] | null = null
  private limite: number | null = null

  constructor(
    private db: SupabaseFalso,
    private tabela: string
  ) {}

  select() {
    return this
  }
  insert(dados: Linha | Linha[]) {
    this.op = 'insert'
    this.payload = Array.isArray(dados) ? dados : [dados]
    return this
  }
  upsert(dados: Linha | Linha[], opcoes: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = 'upsert'
    this.payload = Array.isArray(dados) ? dados : [dados]
    this.conflito = (opcoes.onConflict ?? 'id').split(',')
    this.ignorarDuplicados = !!opcoes.ignoreDuplicates
    return this
  }
  update(dados: Linha) {
    this.op = 'update'
    this.payload = [dados]
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(c: string, v: unknown) {
    this.filtros.push({ coluna: c, teste: (l) => l[c] === v })
    return this
  }
  neq(c: string, v: unknown) {
    this.filtros.push({ coluna: c, teste: (l) => l[c] !== v })
    return this
  }
  in(c: string, vs: unknown[]) {
    this.filtros.push({ coluna: c, teste: (l) => vs.includes(l[c]) })
    return this
  }
  gte(c: string, v: string) {
    this.filtros.push({ coluna: c, teste: (l) => l[c] != null && (l[c] as string) >= v })
    return this
  }
  lte(c: string, v: string) {
    this.filtros.push({ coluna: c, teste: (l) => l[c] != null && (l[c] as string) <= v })
    return this
  }
  or(expr: string) {
    this.filtros.push({ coluna: '(or)', teste: parseOr(expr) })
    return this
  }
  contains(c: string, vs: unknown[]) {
    this.filtros.push({ coluna: c, teste: (l) => vs.every((v) => (l[c] as unknown[] | null)?.includes(v)) })
    return this
  }
  ilike(c: string, p: string) {
    const alvo = p.replace(/%/g, '').toLowerCase()
    this.filtros.push({ coluna: c, teste: (l) => String(l[c] ?? '').toLowerCase().includes(alvo) })
    return this
  }
  order() {
    return this
  }
  limit(n: number) {
    this.limite = n
    return this
  }
  range(de: number, ate: number) {
    this.faixa = [de, ate]
    return this
  }
  single() {
    this.modo = 'single'
    return this
  }
  maybeSingle() {
    this.modo = 'maybeSingle'
    return this
  }

  private executar(): { data: unknown; error: { message: string } | null } {
    const linhas = this.db.tabela(this.tabela)
    const passa = (l: Linha) => this.filtros.every((f) => f.teste(l))
    let resultado: Linha[] = []

    if (this.op === 'select') {
      resultado = linhas.filter(passa)
      if (this.faixa) resultado = resultado.slice(this.faixa[0], this.faixa[1] + 1)
      if (this.limite != null) resultado = resultado.slice(0, this.limite)
    } else if (this.op === 'insert') {
      resultado = this.payload.map((p) => ({ id: novoId(), ...p }))
      linhas.push(...resultado)
    } else if (this.op === 'upsert') {
      for (const p of this.payload) {
        const existente = linhas.find((l) => this.conflito.every((c) => l[c] === p[c]))
        if (existente) {
          if (this.ignorarDuplicados) continue
          Object.assign(existente, p)
          resultado.push(existente)
        } else {
          const nova = { id: novoId(), ...p }
          linhas.push(nova)
          resultado.push(nova)
        }
      }
    } else if (this.op === 'update') {
      resultado = linhas.filter(passa)
      for (const l of resultado) Object.assign(l, this.payload[0])
    } else {
      resultado = linhas.filter(passa)
      this.db.dados[this.tabela] = linhas.filter((l) => !passa(l))
    }

    this.db.log.push({
      tabela: this.tabela,
      op: this.op,
      filtros: this.filtros.map((f) => f.coluna),
      linhas: resultado.length,
    })
    const copia = resultado.map((l) => ({ ...l }))
    if (this.modo === 'lista') return { data: copia, error: null }
    if (copia.length === 0 && this.modo === 'single') return { data: null, error: { message: 'no rows' } }
    return { data: copia[0] ?? null, error: null }
  }

  then<R1 = { data: unknown; error: { message: string } | null }, R2 = never>(
    ok?: ((v: { data: unknown; error: { message: string } | null }) => R1 | PromiseLike<R1>) | null,
    falha?: ((e: unknown) => R2 | PromiseLike<R2>) | null
  ): PromiseLike<R1 | R2> {
    return Promise.resolve()
      .then(() => this.executar())
      .then(ok, falha)
  }
}

export class SupabaseFalso {
  log: RegistroOp[] = []
  constructor(public dados: Record<string, Linha[]>) {}
  tabela(nome: string): Linha[] {
    if (!this.dados[nome]) this.dados[nome] = []
    return this.dados[nome]
  }
  from(nome: string) {
    return new Consulta(this, nome)
  }
  rpc(): never {
    throw new Error('rpc não suportado no Supabase falso')
  }
  /** Cópia profunda do estado, para comparar antes/depois. */
  foto(): string {
    return JSON.stringify(this.dados)
  }
}
