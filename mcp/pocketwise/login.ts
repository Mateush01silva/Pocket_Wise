/**
 * Login interativo do MCP do PocketWise — a senha NÃO é salva em lugar
 * nenhum; só a sessão (renovável) vai para ~/.config/pocketwise-mcp.
 *
 *   npm run mcp:login            entra com e-mail e senha
 *   npm run mcp:login -- --token entra com refresh token (conta Google)
 *   npm run mcp:login -- --sair  encerra a sessão salva
 */
import { createInterface } from 'node:readline'
import { getSupabase } from './supabase'

function perguntar(pergunta: string, oculto = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  if (oculto) {
    // Não ecoa o que é digitado (senha/token)
    const rlInterno = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
    rlInterno._writeToOutput = (s: string) => {
      if (s.includes(pergunta)) rlInterno.output.write(s)
    }
  }
  return new Promise((resolve) =>
    rl.question(pergunta, (resposta) => {
      rl.close()
      if (oculto) process.stdout.write('\n')
      resolve(resposta.trim())
    })
  )
}

async function main() {
  const sb = getSupabase()
  const args = process.argv.slice(2)

  if (args.includes('--sair')) {
    await sb.auth.signOut({ scope: 'local' })
    console.log('Sessão do MCP encerrada.')
    return
  }

  let erro: string | undefined
  if (args.includes('--token')) {
    const token = await perguntar('Refresh token: ', true)
    const { error } = await sb.auth.refreshSession({ refresh_token: token })
    erro = error?.message
  } else {
    const email = await perguntar('E-mail: ')
    const senha = await perguntar('Senha: ', true)
    const { error } = await sb.auth.signInWithPassword({ email, password: senha })
    erro = error?.message
  }
  if (erro) {
    console.error(`Falha no login: ${erro}`)
    process.exit(1)
  }

  const { data: user } = await sb.auth.getUser()
  const { data: perfil } = await sb.from('users').select('family_id').eq('id', user.user!.id).single()
  const familyId = (perfil as { family_id: string | null } | null)?.family_id
  const { data: fam } = familyId
    ? await sb.from('families').select('nome').eq('id', familyId).maybeSingle()
    : { data: null }
  console.log(`✅ Logado como ${user.user!.email}. Família ativa: ${(fam as { nome?: string } | null)?.nome ?? '(nenhuma)'}`)
  console.log('A sessão fica salva e é renovada automaticamente. Reinicie o Claude Code (ou /mcp) para usar.')
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
