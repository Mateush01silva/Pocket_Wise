/** Formato das respostas das ferramentas do MCP (texto e erro em pt-BR). */
import { ErroValidacao } from './planejamento'

export const texto = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
export const erro = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })

export async function executar(fn: () => Promise<ReturnType<typeof texto>>) {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ErroValidacao) return erro(`Não foi possível concluir: ${e.message}`)
    console.error('[pocketwise-mcp]', e)
    return erro(e instanceof Error ? e.message : String(e))
  }
}
