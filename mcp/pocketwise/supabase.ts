/**
 * Cliente Supabase do MCP: usa a MESMA chave pública (anon) do app e entra
 * como o próprio usuário, então todo acesso passa pelo RLS — o MCP só vê e
 * grava o que o usuário veria/gravaria no app.
 *
 * Login: `npm run mcp:login` (recomendado — a senha não fica salva). Como
 * alternativa, credenciais em `.env.mcp.local` na raiz (nunca commitado) ou
 * em variáveis de ambiente:
 *   POCKETWISE_EMAIL + POCKETWISE_PASSWORD   (login com e-mail e senha), ou
 *   POCKETWISE_REFRESH_TOKEN                 (para quem entra com Google)
 * A sessão é salva em ~/.config/pocketwise-mcp/session.json (permissão 600)
 * e renovada automaticamente.
 */
import { HEADER_ORIGEM } from './dados'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

// Ordem de prioridade: variáveis já definidas > .env.mcp.local > .env.local > .env
for (const arquivo of ['.env.mcp.local', '.env.local', '.env']) {
  const caminho = join(RAIZ, arquivo)
  if (existsSync(caminho)) process.loadEnvFile(caminho)
}

const DIR_SESSAO = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'pocketwise-mcp')
const ARQ_SESSAO = join(DIR_SESSAO, 'session.json')

function lerSessoes(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(ARQ_SESSAO, 'utf8'))
  } catch {
    return {}
  }
}

function gravarSessoes(dados: Record<string, string>): void {
  mkdirSync(DIR_SESSAO, { recursive: true, mode: 0o700 })
  writeFileSync(ARQ_SESSAO, JSON.stringify(dados), { mode: 0o600 })
  chmodSync(ARQ_SESSAO, 0o600)
}

const armazenamentoArquivo = {
  getItem: (chave: string) => lerSessoes()[chave] ?? null,
  setItem: (chave: string, valor: string) => gravarSessoes({ ...lerSessoes(), [chave]: valor }),
  removeItem: (chave: string) => {
    const dados = lerSessoes()
    delete dados[chave]
    gravarSessoes(dados)
  },
}

let cliente: SupabaseClient | null = null

export function getSupabase(): SupabaseClient {
  if (cliente) return cliente
  const url = process.env.VITE_SUPABASE_URL
  const anon = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon) {
    throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY não encontradas (.env ou .env.local na raiz).')
  }
  cliente = createClient(url, anon, {
    global: { headers: { ...HEADER_ORIGEM } },
    auth: {
      storage: armazenamentoArquivo,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  })
  return cliente
}

export interface Usuario {
  id: string
  email: string | null
}

/** Garante uma sessão válida (reaproveita a salva; senão faz login). */
export async function garantirSessao(): Promise<Usuario> {
  const sb = getSupabase()
  const { data } = await sb.auth.getSession()
  if (data.session) return { id: data.session.user.id, email: data.session.user.email ?? null }

  const email = process.env.POCKETWISE_EMAIL
  const senha = process.env.POCKETWISE_PASSWORD
  const refresh = process.env.POCKETWISE_REFRESH_TOKEN

  if (email && senha) {
    const { data: login, error } = await sb.auth.signInWithPassword({ email, password: senha })
    if (error || !login.user) throw new Error(`Falha no login do PocketWise: ${error?.message ?? 'sem usuário'}`)
    return { id: login.user.id, email: login.user.email ?? null }
  }
  if (refresh) {
    const { data: ref, error } = await sb.auth.refreshSession({ refresh_token: refresh })
    if (error || !ref.user) {
      throw new Error(
        `Refresh token inválido ou já usado (${error?.message ?? 'sem usuário'}). Copie um novo do navegador.`
      )
    }
    return { id: ref.user.id, email: ref.user.email ?? null }
  }
  throw new Error(
    'MCP do PocketWise sem login. No terminal, na raiz do repositório, rode: npm run mcp:login ' +
      '(ou crie .env.mcp.local com POCKETWISE_EMAIL/POCKETWISE_PASSWORD — veja mcp/pocketwise/README.md).'
  )
}
