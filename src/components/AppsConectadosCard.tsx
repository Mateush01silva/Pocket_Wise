import { useCallback, useEffect, useState } from 'react'
import { Bot, Link2, Trash2 } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card'
import { Button } from './ui/Button'
import { confirmDialog } from './ui'
import { supabase } from '../lib/supabase'

interface Acesso {
  client: { id: string; name: string; uri: string; logo_uri: string }
  scopes: string[]
  granted_at: string
}

/**
 * Apps conectados via OAuth (ex.: conector do PocketWise no Claude):
 * lista os acessos autorizados e permite revogar. Ao revogar, as sessões e
 * tokens daquele app são invalidados na hora pelo Supabase Auth.
 */
export function AppsConectadosCard() {
  const [acessos, setAcessos] = useState<Acesso[] | null>(null)
  const [indisponivel, setIndisponivel] = useState(false)
  const [revogando, setRevogando] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.auth.oauth.listGrants()
    if (error) {
      // Servidor OAuth desligado no projeto: só esconde a seção
      setIndisponivel(true)
      return
    }
    setAcessos((data ?? []) as Acesso[])
  }, [])

  useEffect(() => {
    // Carga inicial: o setState acontece no retorno assíncrono da API
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregar()
  }, [carregar])

  const revogar = async (acesso: Acesso) => {
    if (!supabase) return
    const ok = await confirmDialog({
      title: 'Revogar acesso',
      message: `${acesso.client.name || 'Este app'} deixará de acessar seu PocketWise imediatamente. Para usar de novo, será preciso autorizar outra vez.`,
      confirmLabel: 'Revogar',
      cancelLabel: 'Cancelar',
    })
    if (!ok) return
    setRevogando(acesso.client.id)
    const { error } = await supabase.auth.oauth.revokeGrant({ clientId: acesso.client.id })
    setRevogando(null)
    if (error) {
      toast.error('Não foi possível revogar o acesso. Tente novamente.')
      return
    }
    toast.success('Acesso revogado')
    void carregar()
  }

  if (!supabase || indisponivel) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Link2 size={20} className="text-sky-400" />
          Apps conectados
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-gray-400">
          Aplicativos que você autorizou a acessar seu PocketWise, como o conector do Claude.
        </p>
        {acessos === null && <p className="text-sm text-gray-500">Carregando…</p>}
        {acessos?.length === 0 && <p className="text-sm text-gray-500">Nenhum app conectado.</p>}
        {acessos?.map((a) => (
          <div
            key={a.client.id}
            className="flex items-center justify-between gap-3 p-3 rounded-lg bg-dark-800 border border-dark-700"
          >
            <div className="flex items-center gap-3 min-w-0">
              {a.client.logo_uri ? (
                <img src={a.client.logo_uri} alt="" className="w-8 h-8 rounded shrink-0" />
              ) : (
                <Bot className="w-8 h-8 text-primary-400 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-100 truncate">{a.client.name || 'App sem nome'}</p>
                <p className="text-xs text-gray-500">
                  Autorizado em {format(parseISO(a.granted_at), "d 'de' MMM 'de' yyyy", { locale: ptBR })}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={revogando === a.client.id}
              onClick={() => void revogar(a)}
              className="text-red-400 hover:text-red-300 shrink-0"
            >
              <Trash2 className="w-4 h-4 mr-1" />
              {revogando === a.client.id ? 'Revogando…' : 'Revogar'}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
