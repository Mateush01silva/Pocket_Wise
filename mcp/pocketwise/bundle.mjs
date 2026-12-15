/**
 * Empacota o MCP remoto em api/mcp.js (função da Vercel).
 *   node mcp/pocketwise/bundle.mjs           gera o arquivo
 *   node mcp/pocketwise/bundle.mjs --check   falha se api/mcp.js estiver desatualizado
 *
 * Só o nosso código (mcp/ + src/lib) é empacotado; as bibliotecas de
 * node_modules ficam externas e a Vercel as inclui na função.
 */
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const saida = resolve(raiz, 'api/mcp.js')

const resultado = await build({
  entryPoints: [resolve(raiz, 'mcp/pocketwise/vercel.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  write: false,
  legalComments: 'none',
  banner: { js: '// ARQUIVO GERADO por `npm run mcp:bundle` a partir de mcp/pocketwise/ — não edite à mão.' },
  logLevel: 'error',
})
const codigo = resultado.outputFiles[0].text

if (process.argv.includes('--check')) {
  let atual = ''
  try {
    atual = readFileSync(saida, 'utf8')
  } catch {
    // arquivo ausente
  }
  if (atual !== codigo) {
    console.error('api/mcp.js está desatualizado. Rode: npm run mcp:bundle')
    process.exit(1)
  }
  console.log('api/mcp.js atualizado.')
} else {
  writeFileSync(saida, codigo)
  console.log(`api/mcp.js gerado (${(codigo.length / 1024).toFixed(1)} KB).`)
}
