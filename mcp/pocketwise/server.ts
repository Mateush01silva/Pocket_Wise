#!/usr/bin/env node
/**
 * MCP do PocketWise — modo LOCAL (stdio), para Claude Code / Claude Desktop
 * no seu computador. Login: `npm run mcp:login`.
 *
 * O modo remoto (claude.ai, app do celular) fica em remoto.ts / api/mcp.js.
 * As ferramentas são as mesmas (ferramentas.ts).
 *
 * Transporte stdio: nada pode ser escrito em stdout além do protocolo
 * (logs vão para stderr).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { garantirSessao, getSupabase } from './supabase'
import { INSTRUCOES_SERVIDOR, registrarFerramentas } from './ferramentas'

const server = new McpServer({ name: 'pocketwise', version: '1.1.0' }, { instructions: INSTRUCOES_SERVIDOR })

registrarFerramentas(server, async () => {
  const usuario = await garantirSessao()
  return { sb: getSupabase(), userId: usuario.id }
})

await server.connect(new StdioServerTransport())
console.error('[pocketwise-mcp] pronto')
