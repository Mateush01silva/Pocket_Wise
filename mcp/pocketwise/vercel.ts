/**
 * Entrada da função da Vercel (empacotada em api/mcp.js por `npm run mcp:bundle`).
 * Atende /api/mcp e, via rewrite do vercel.json, /.well-known/oauth-protected-resource.
 */
import { configDoAmbiente, tratarRequisicao } from './remoto'

async function handler(req: Request): Promise<Response> {
  try {
    return await tratarRequisicao(req, configDoAmbiente())
  } catch (e) {
    console.error('[pocketwise-mcp]', e)
    return new Response(JSON.stringify({ error: 'server_error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

export const GET = handler
export const POST = handler
export const DELETE = handler
export const OPTIONS = handler
