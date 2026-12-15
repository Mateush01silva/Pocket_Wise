/**
 * MCP do PocketWise — modo REMOTO (Streamable HTTP + OAuth 2.1 do Supabase),
 * para usar como conector no claude.ai, no app do celular e no desktop.
 *
 * Fluxo:
 * 1. Sem token → 401 com `WWW-Authenticate: Bearer resource_metadata=...`.
 *    O cliente lê os metadados (/.well-known/oauth-protected-resource), que
 *    apontam o Supabase Auth como servidor de autorização.
 * 2. O usuário faz login e aprova o acesso na tela /oauth/consent do app.
 * 3. Com o token (JWT do próprio usuário), as ferramentas rodam com um
 *    cliente Supabase DESSE usuário: o RLS continua valendo. Nunca usa a
 *    service role.
 * 4. Só e-mails/IDs da lista de permitidos (MCP_EMAILS_PERMITIDOS /
 *    MCP_IDS_PERMITIDOS) usam o conector.
 *
 * Sem estado (stateless): cada requisição cria servidor + transporte, o que
 * combina com funções serverless.
 */
import { HEADER_ORIGEM } from './dados'
import { createClient } from '@supabase/supabase-js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { INSTRUCOES_SERVIDOR, registrarFerramentas } from './ferramentas'

export interface ConfigRemoto {
  supabaseUrl: string
  anonKey: string
  emailsPermitidos: string[]
  idsPermitidos: string[]
  /** URL pública do endpoint (ex.: https://www.pocketwise.com.br/api/mcp); se vazia, deriva do host */
  urlPublica?: string
}

export interface UsuarioToken {
  id: string
  email: string | null
}

export type ValidarToken = (token: string, cfg: ConfigRemoto) => Promise<UsuarioToken | null>

const lista = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

// Injetadas pelo bundle.mjs (valores públicos de .env); ausentes em testes/tsx
declare const __PW_SUPABASE_URL__: string | undefined
declare const __PW_SUPABASE_ANON_KEY__: string | undefined
const PADRAO_URL = typeof __PW_SUPABASE_URL__ !== 'undefined' ? __PW_SUPABASE_URL__ : undefined
const PADRAO_ANON = typeof __PW_SUPABASE_ANON_KEY__ !== 'undefined' ? __PW_SUPABASE_ANON_KEY__ : undefined

export function configDoAmbiente(
  env: Record<string, string | undefined> = process.env,
  padrao: { url?: string; anonKey?: string } = { url: PADRAO_URL, anonKey: PADRAO_ANON },
): ConfigRemoto {
  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || padrao.url
  const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || padrao.anonKey
  if (!supabaseUrl || !anonKey) {
    throw new Error('Configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no ambiente.')
  }
  return {
    supabaseUrl: supabaseUrl.replace(/\/$/, ''),
    anonKey,
    emailsPermitidos: lista(env.MCP_EMAILS_PERMITIDOS),
    idsPermitidos: lista(env.MCP_IDS_PERMITIDOS),
    urlPublica: env.MCP_URL_PUBLICA,
  }
}

/** Valida o token no próprio Supabase Auth (funciona com qualquer algoritmo de assinatura). */
export const validarTokenSupabase: ValidarToken = async (token, cfg) => {
  const resp = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` },
  })
  if (!resp.ok) return null
  const u = (await resp.json()) as { id?: string; email?: string | null }
  return u.id ? { id: u.id, email: u.email ?? null } : null
}

// ---------------------------------------------------------------------------
// Utilitários HTTP
// ---------------------------------------------------------------------------

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
}

function json(corpo: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...extra },
  })
}

function comCors(resp: Response): Response {
  const headers = new Headers(resp.headers)
  for (const [k, v] of Object.entries(CORS)) if (!headers.has(k)) headers.set(k, v)
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers })
}

/** Origem pública (https://host) — respeita proxies (Vercel) */
export function origemPublica(req: Request, cfg: ConfigRemoto): string {
  if (cfg.urlPublica) return new URL(cfg.urlPublica).origin
  const url = new URL(req.url)
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host
  const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')
  return `${proto}://${host}`
}

export function metadadosRecurso(req: Request, cfg: ConfigRemoto) {
  const origem = origemPublica(req, cfg)
  return {
    resource: cfg.urlPublica ?? `${origem}/api/mcp`,
    authorization_servers: [`${cfg.supabaseUrl}/auth/v1`],
    bearer_methods_supported: ['header'],
    resource_name: 'PocketWise',
    resource_documentation: `${origem}/`,
  }
}

function ehMetadados(req: Request): boolean {
  const url = new URL(req.url)
  return url.pathname.includes('/.well-known/oauth-protected-resource') || url.searchParams.has('wellknown')
}

function naoAutorizado(req: Request, cfg: ConfigRemoto, descricao: string): Response {
  const meta = `${origemPublica(req, cfg)}/.well-known/oauth-protected-resource`
  return json({ error: 'invalid_token', error_description: descricao }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${meta}", error="invalid_token", error_description="${descricao}"`,
  })
}

function permitido(u: UsuarioToken, cfg: ConfigRemoto): boolean {
  return (
    cfg.idsPermitidos.includes(u.id.toLowerCase()) ||
    (u.email != null && cfg.emailsPermitidos.includes(u.email.toLowerCase()))
  )
}

// ---------------------------------------------------------------------------
// Handler principal
// ---------------------------------------------------------------------------

export async function tratarRequisicao(
  req: Request,
  cfg: ConfigRemoto,
  validarToken: ValidarToken = validarTokenSupabase
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })

  // Metadados do recurso protegido (RFC 9728) — públicos
  if (ehMetadados(req)) {
    return json(metadadosRecurso(req, cfg), 200, { 'Cache-Control': 'public, max-age=3600' })
  }

  const auth = req.headers.get('authorization') ?? ''
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
  if (!token) return naoAutorizado(req, cfg, 'Autenticação necessária')

  const usuario = await validarToken(token, cfg)
  if (!usuario) return naoAutorizado(req, cfg, 'Token inválido ou expirado')

  if (!permitido(usuario, cfg)) {
    return json(
      {
        error: 'insufficient_scope',
        error_description: 'O conector do PocketWise ainda não está liberado para esta conta.',
      },
      403
    )
  }

  // Cliente Supabase com o token do usuário → RLS aplicado como ele
  const sb = createClient(cfg.supabaseUrl, cfg.anonKey, {
    global: { headers: { Authorization: `Bearer ${token}`, ...HEADER_ORIGEM } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })

  const server = new McpServer({ name: 'pocketwise', version: '1.1.0' }, { instructions: INSTRUCOES_SERVIDOR })
  registrarFerramentas(server, async () => ({ sb, userId: usuario.id }))

  const transporte = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // sem estado
    enableJsonResponse: true,
  })
  await server.connect(transporte)
  try {
    const resp = await transporte.handleRequest(req, {
      authInfo: { token, clientId: 'claude', scopes: [], extra: { userId: usuario.id } },
    })
    return comCors(resp)
  } finally {
    // Em modo JSON a resposta já está completa aqui
    void server.close().catch(() => {})
  }
}
