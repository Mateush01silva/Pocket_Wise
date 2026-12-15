import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, Bot, Check, Eye, PlusCircle, ShieldCheck, X } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

/**
 * Tela de autorização OAuth (servidor OAuth 2.1 do Supabase Auth).
 *
 * Um app externo (ex.: o conector do PocketWise no Claude) pede acesso; o
 * Supabase redireciona para cá com ?authorization_id=... O usuário entra (se
 * preciso), vê quem está pedindo e o que poderá fazer, e aprova ou nega.
 * Configurado em Supabase → Authentication → OAuth Server → Authorization
 * path = /oauth/consent.
 */

interface DetalhesAutorizacao {
  authorization_id: string
  redirect_url?: string
  client: { id: string; name: string; uri: string; logo_uri: string }
  user: { id: string; email: string }
  scope: string
}

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; mensagem: string }
  | { tipo: 'consentimento'; detalhes: DetalhesAutorizacao }
  | { tipo: 'redirecionando'; mensagem: string }

function Tela({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-dark-900 flex items-center justify-center p-4">
      <Card className="max-w-md w-full p-6 sm:p-8">{children}</Card>
    </div>
  )
}

export function OAuthConsent() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user, loading } = useAuth()
  const authorizationId = searchParams.get('authorization_id')
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' })
  const [enviando, setEnviando] = useState<'aprovar' | 'negar' | null>(null)

  const carregar = useCallback(async () => {
    if (!supabase || !authorizationId) return
    setEstado({ tipo: 'carregando' })
    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
    if (error || !data) {
      setEstado({
        tipo: 'erro',
        mensagem: 'Este pedido de autorização é inválido ou expirou. Volte ao aplicativo que pediu acesso e tente conectar de novo.',
      })
      return
    }
    const detalhes = data as DetalhesAutorizacao
    // Já autorizado antes: volta direto para o app que pediu
    if (detalhes.redirect_url) {
      setEstado({ tipo: 'redirecionando', mensagem: 'Acesso já autorizado. Voltando…' })
      window.location.assign(detalhes.redirect_url)
      return
    }
    setEstado({ tipo: 'consentimento', detalhes })
  }, [authorizationId])

  useEffect(() => {
    if (!authorizationId || !supabase || loading) return
    if (!user) {
      // Entra e volta para esta mesma tela, preservando o pedido
      const voltar = `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`
      navigate(`/login?redirect=${encodeURIComponent(voltar)}`, { replace: true })
      return
    }
    // setState só ocorre no retorno assíncrono da API
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregar()
  }, [authorizationId, user, loading, navigate, carregar])

  const decidir = async (aprovar: boolean) => {
    if (!supabase || !authorizationId) return
    setEnviando(aprovar ? 'aprovar' : 'negar')
    const { data, error } = aprovar
      ? await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
    if (error || !data?.redirect_url) {
      setEnviando(null)
      setEstado({ tipo: 'erro', mensagem: 'Não foi possível registrar sua decisão. Tente conectar de novo.' })
      return
    }
    setEstado({
      tipo: 'redirecionando',
      mensagem: aprovar ? 'Acesso autorizado! Voltando ao aplicativo…' : 'Acesso negado. Voltando ao aplicativo…',
    })
    window.location.assign(data.redirect_url)
  }

  // Erros que não dependem do servidor: derivados direto do link/modo do app
  const erroFixo = !authorizationId
    ? 'Link de autorização incompleto (falta authorization_id).'
    : !supabase
      ? 'Autorização indisponível neste modo do app.'
      : null
  if (erroFixo) {
    return (
      <Tela>
        <p className="text-center text-gray-300">{erroFixo}</p>
      </Tela>
    )
  }

  if (estado.tipo === 'carregando' || estado.tipo === 'redirecionando') {
    return (
      <Tela>
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-500" />
          <p className="text-gray-400">{estado.tipo === 'redirecionando' ? estado.mensagem : 'Carregando…'}</p>
        </div>
      </Tela>
    )
  }

  if (estado.tipo === 'erro') {
    return (
      <Tela>
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="w-16 h-16 rounded-full bg-red-500/10 flex items-center justify-center">
            <AlertCircle className="w-8 h-8 text-red-400" />
          </div>
          <h1 className="text-xl font-semibold text-gray-100">Não foi possível autorizar</h1>
          <p className="text-gray-400 text-sm">{estado.mensagem}</p>
          <Button variant="ghost" className="w-full" onClick={() => navigate('/app')}>
            Ir para o PocketWise
          </Button>
        </div>
      </Tela>
    )
  }

  const { detalhes } = estado
  const nomeApp = detalhes.client?.name || 'Aplicativo externo'

  return (
    <Tela>
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="w-16 h-16 rounded-full bg-primary-500/10 flex items-center justify-center">
          {detalhes.client?.logo_uri ? (
            <img src={detalhes.client.logo_uri} alt="" className="w-10 h-10 rounded" />
          ) : (
            <Bot className="w-8 h-8 text-primary-400" />
          )}
        </div>
        <h1 className="text-xl font-semibold text-gray-100">
          <span className="text-primary-400">{nomeApp}</span> quer acessar seu PocketWise
        </h1>
        <p className="text-sm text-gray-400">
          Conectado como <span className="text-gray-200">{detalhes.user?.email ?? user?.email}</span>
        </p>
      </div>

      <div className="mt-6 space-y-3 text-sm">
        <p className="text-gray-300 font-medium">Se você autorizar, ele poderá, na sua família ativa:</p>
        <div className="flex gap-3 items-start">
          <Eye className="w-4 h-4 mt-0.5 text-sky-400 shrink-0" />
          <span className="text-gray-300">
            Consultar lançamentos, categorias, saldos das contas, faturas dos cartões, orçamentos, caixinhas e assinaturas
          </span>
        </div>
        <div className="flex gap-3 items-start">
          <PlusCircle className="w-4 h-4 mt-0.5 text-emerald-400 shrink-0" />
          <span className="text-gray-300">Criar e ajustar lançamentos (valor, status, data, categoria…), sempre mostrando uma prévia e pedindo sua confirmação</span>
        </div>
        <div className="flex gap-3 items-start">
          <ShieldCheck className="w-4 h-4 mt-0.5 text-amber-400 shrink-0" />
          <span className="text-gray-300">
            Não pode excluir nada. Você pode revogar o acesso quando quiser em Configurações.
          </span>
        </div>
      </div>

      {detalhes.client?.uri && (
        <p className="mt-4 text-xs text-gray-500 break-all">Site do aplicativo: {detalhes.client.uri}</p>
      )}

      <div className="mt-6 flex flex-col-reverse sm:flex-row gap-3">
        <Button
          variant="ghost"
          className="w-full"
          disabled={enviando !== null}
          onClick={() => void decidir(false)}
        >
          <X className="w-4 h-4 mr-2" />
          {enviando === 'negar' ? 'Negando…' : 'Negar'}
        </Button>
        <Button className="w-full" disabled={enviando !== null} onClick={() => void decidir(true)}>
          <Check className="w-4 h-4 mr-2" />
          {enviando === 'aprovar' ? 'Autorizando…' : 'Autorizar'}
        </Button>
      </div>
    </Tela>
  )
}
