/**
 * Empacota o MCP remoto em api/mcp.js (função da Vercel).
 *   node mcp/pocketwise/bundle.mjs           gera o arquivo
 *   node mcp/pocketwise/bundle.mjs --check   falha se api/mcp.js estiver desatualizado
 *
 * Só o nosso código (mcp/ + src/lib) é empacotado; as bibliotecas de
 * node_modules ficam externas e a Vercel as inclui na função.
 *
 * A URL e a chave anon do Supabase (públicas, as mesmas que o app embute no
 * build) são lidas de .env/.env.local e gravadas como padrão no bundle: a
 * função da Vercel não recebe esses arquivos em tempo de execução.
 * Variáveis de ambiente da Vercel, se existirem, continuam tendo prioridade.
 */
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const saida = resolve(raiz, 'api/mcp.js')

function lerEnv(arquivo) {
  const vars = {}
  let texto = ''
  try {
    texto = readFileSync(resolve(raiz, arquivo), 'utf8')
  } catch {
    return vars
  }
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return vars
}
const env = { ...lerEnv('.env'), ...lerEnv('.env.local') }
const PUBLICAS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']
for (const k of PUBLICAS) {
  if (!env[k]) {
    console.error(`Faltou ${k} em .env/.env.local para gerar api/mcp.js.`)
    process.exit(1)
  }
}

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
  define: {
    __PW_SUPABASE_URL__: JSON.stringify(env.VITE_SUPABASE_URL),
    __PW_SUPABASE_ANON_KEY__: JSON.stringify(env.VITE_SUPABASE_ANON_KEY),
  },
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
