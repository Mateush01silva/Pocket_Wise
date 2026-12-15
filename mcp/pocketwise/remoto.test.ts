import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tratarRequisicao, type ConfigRemoto, type ValidarToken } from './remoto'

const cfg: ConfigRemoto = {
  supabaseUrl: 'https://exemplo.supabase.co',
  anonKey: 'anon',
  emailsPermitidos: ['eu@exemplo.com'],
  idsPermitidos: [],
}
const validar: ValidarToken = async (token) =>
  token === 'bom' ? { id: 'u1', email: 'Eu@Exemplo.com' } : token === 'outro' ? { id: 'u2', email: 'x@y.com' } : null

const BASE = 'https://pocketwise.com.br'
const rpc = (metodo: string, params: unknown, token?: string, id = 1) =>
  new Request(`${BASE}/api/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: metodo, params }),
  })

const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }

test('metadados do recurso protegido apontam o Supabase Auth', async () => {
  for (const url of [`${BASE}/.well-known/oauth-protected-resource`, `${BASE}/api/mcp?wellknown=1`]) {
    const r = await tratarRequisicao(new Request(url), cfg, validar)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), {
      resource: `${BASE}/api/mcp`,
      authorization_servers: ['https://exemplo.supabase.co/auth/v1'],
      bearer_methods_supported: ['header'],
      resource_name: 'PocketWise',
      resource_documentation: `${BASE}/`,
    })
  }
})

test('respeita host do proxy (x-forwarded-host)', async () => {
  const r = await tratarRequisicao(
    new Request('http://interno/api/mcp?wellknown=1', { headers: { 'x-forwarded-host': 'pocketwise.com.br', 'x-forwarded-proto': 'https' } }),
    cfg,
    validar
  )
  assert.equal(((await r.json()) as { resource: string }).resource, 'https://pocketwise.com.br/api/mcp')
})

test('sem token: 401 com WWW-Authenticate apontando os metadados', async () => {
  const r = await tratarRequisicao(rpc('initialize', INIT), cfg, validar)
  assert.equal(r.status, 401)
  assert.match(r.headers.get('www-authenticate') ?? '', /resource_metadata="https:\/\/pocketwise\.com\.br\/\.well-known\/oauth-protected-resource"/)
})

test('token inválido: 401', async () => {
  const r = await tratarRequisicao(rpc('initialize', INIT, 'ruim'), cfg, validar)
  assert.equal(r.status, 401)
})

test('usuário fora da lista de permitidos: 403', async () => {
  const r = await tratarRequisicao(rpc('initialize', INIT, 'outro'), cfg, validar)
  assert.equal(r.status, 403)
  assert.match(JSON.stringify(await r.json()), /não está liberado/)
})

test('lista vazia de permitidos bloqueia todos', async () => {
  const r = await tratarRequisicao(rpc('initialize', INIT, 'bom'), { ...cfg, emailsPermitidos: [] }, validar)
  assert.equal(r.status, 403)
})

test('permitido: initialize e tools/list funcionam (sem estado)', async () => {
  const r1 = await tratarRequisicao(rpc('initialize', INIT, 'bom'), cfg, validar)
  assert.equal(r1.status, 200)
  const init = (await r1.json()) as { result: { serverInfo: { name: string }; instructions: string } }
  assert.equal(init.result.serverInfo.name, 'pocketwise')
  assert.match(init.result.instructions, /PocketWise/)

  const r2 = await tratarRequisicao(rpc('tools/list', {}, 'bom', 2), cfg, validar)
  assert.equal(r2.status, 200)
  const lista = (await r2.json()) as { result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> } }
  const nomes = lista.result.tools.map((t) => t.name).sort()
  assert.deepEqual(nomes, [
    'pocketwise_assinaturas',
    'pocketwise_buscar_lancamentos',
    'pocketwise_contexto',
    'pocketwise_copiar_orcamento',
    'pocketwise_criar_lancamento',
    'pocketwise_definir_meta_poupanca',
    'pocketwise_definir_orcamento',
    'pocketwise_definir_receita_prevista',
    'pocketwise_editar_lancamento',
    'pocketwise_evolucao_mensal',
    'pocketwise_faturas_cartoes',
    'pocketwise_media_gastos_categoria',
    'pocketwise_orcamento_mes',
    'pocketwise_patrimonio',
    'pocketwise_projecao_mes',
    'pocketwise_resumo_mes',
  ])
  // Escritas: lançamentos (criar/editar) e orçamento; não existe ferramenta de exclusão
  const escrita = lista.result.tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name).sort()
  assert.deepEqual(escrita, [
    'pocketwise_copiar_orcamento',
    'pocketwise_criar_lancamento',
    'pocketwise_definir_meta_poupanca',
    'pocketwise_definir_orcamento',
    'pocketwise_definir_receita_prevista',
    'pocketwise_editar_lancamento',
  ])
  assert.ok(!nomes.some((n) => /exclu|delet|remov|apag/.test(n)))
  assert.equal(r2.headers.get('access-control-allow-origin'), '*')
})

test('OPTIONS (CORS preflight)', async () => {
  const r = await tratarRequisicao(new Request(`${BASE}/api/mcp`, { method: 'OPTIONS' }), cfg, validar)
  assert.equal(r.status, 204)
  assert.match(r.headers.get('access-control-allow-headers') ?? '', /Authorization/)
})
