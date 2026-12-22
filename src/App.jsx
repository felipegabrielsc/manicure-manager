// src/App.jsx
import { useState, useEffect, useRef, useContext, createContext, lazy, Suspense } from 'react'
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate } from 'react-router-dom'
import { supabase } from './supabaseClient'
import toast, { Toaster } from 'react-hot-toast'

import Agenda from './pages/Agenda'
import NovoAgendamento from './pages/NovoAgendamento'
import Login from './pages/Login'
import Landing from './pages/Landing'
import ResumoAgendamento from './pages/ResumoAgendamento'
import AgendamentoPublico from './pages/AgendamentoPublico'
import Bloqueado from './pages/Bloqueado'
import Cadastro from './pages/Cadastro'
import EsqueciSenha from './pages/EsqueciSenha'
import RedefinirSenha from './pages/RedefinirSenha'
import PerfilPublico from './pages/PerfilPublico'
import Onboarding from './pages/Onboarding'
import AppLayout from './components/AppLayout'
import { SessionProfileContext } from './context/SessionProfile'
import { checkPendingNotifications } from './utils/notifications'
import { assembleSessionProfile } from './utils/sessionProfile'
import { areaDaConta, consumirConvitePendente } from './utils/conta'
import { limparCacheFinanceiro } from './application/financeiroCache'

const MinhaConta = lazy(() => import('./pages/MinhaConta'))
const Clientes = lazy(() => import('./pages/Clientes'))
const Servicos = lazy(() => import('./pages/Servicos'))
const Financeiro = lazy(() => import('./pages/Financeiro'))
const Configuracoes = lazy(() => import('./pages/Configuracoes'))
const Admin = lazy(() => import('./pages/Admin'))
const Estoque = lazy(() => import('./pages/Estoque'))
const Fidelidade = lazy(() => import('./pages/Fidelidade'))
const Equipe = lazy(() => import('./pages/Equipe'))
const Planos = lazy(() => import('./pages/Planos'))

function PageFallback() {
  return <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>Carregando...</div>
}

const PROFILE_SELECT = 'is_blocked, is_admin, plan_id, subscription_status, subscription_expires_at, trial_ends_at, salon_owner_id, onboarding_done, last_seen_at, business_name, deletion_requested_at, subscription_plans(name, price, features)'
const PROFILE_SELECT_FALLBACK = 'is_blocked, is_admin, plan_id, subscription_status, subscription_expires_at, trial_ends_at, subscription_plans(name, price, features)'

const SessaoContext = createContext({ session: null, area: 'erro', bloqueado: false, pronto: false })

function SemPerfil() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center', color: '#475569' }}>
      <p style={{ margin: 0 }}>Não consegui carregar sua conta. Verifique a internet.</p>
      <button type="button" className="ui-btn ui-btn-primary" onClick={() => window.location.reload()}>Tentar de novo</button>
    </div>
  )
}

function Telas() {
  const { session, area, bloqueado, pronto } = useContext(SessaoContext)
  return (
    <Routes>
      {/* Públicas: continuam montadas quando a cliente confirma o e-mail no meio do agendamento. */}
      <Route path="/resumo/:id" element={<ResumoAgendamento />} />
      <Route path="/agendar/:userId" element={<AgendamentoPublico />} />
      <Route path="/perfil/:userId" element={<PerfilPublico />} />
      <Route path="/minha-conta" element={<Suspense fallback={<PageFallback />}><MinhaConta /></Suspense>} />
      <Route path="/cadastro-vip" element={<Cadastro />} />
      <Route path="/redefinir-senha" element={<RedefinirSenha />} />

      {!session ? (
        <>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/esqueci-senha" element={<EsqueciSenha />} />
          <Route path="*" element={<Navigate to="/" />} />
        </>
      ) : !pronto ? (
        <Route path="*" element={<PageFallback />} />
      ) : bloqueado ? (
        <Route path="*" element={<Bloqueado />} />
      ) : area === 'cliente' ? (
        <Route path="*" element={<Navigate to="/minha-conta" replace />} />
      ) : area === 'erro' ? (
        <Route path="*" element={<SemPerfil />} />
      ) : (
        <>
          <Route path="/onboarding" element={<Onboarding />} />
          <Route element={<AppLayout />}>
            <Route path="/" element={<Agenda />} />
            <Route path="/novo" element={<NovoAgendamento />} />
            <Route path="/clientes" element={<Suspense fallback={<PageFallback />}><Clientes /></Suspense>} />
            <Route path="/servicos" element={<Suspense fallback={<PageFallback />}><Servicos /></Suspense>} />
            <Route path="/financeiro" element={<Suspense fallback={<PageFallback />}><Financeiro /></Suspense>} />
            <Route path="/configuracoes" element={<Suspense fallback={<PageFallback />}><Configuracoes /></Suspense>} />
            <Route path="/estoque" element={<Suspense fallback={<PageFallback />}><Estoque /></Suspense>} />
            <Route path="/fidelidade" element={<Suspense fallback={<PageFallback />}><Fidelidade /></Suspense>} />
            <Route path="/equipe" element={<Suspense fallback={<PageFallback />}><Equipe /></Suspense>} />
            <Route path="/planos" element={<Suspense fallback={<PageFallback />}><Planos /></Suspense>} />
            <Route path="/admin" element={<Suspense fallback={<PageFallback />}><Admin /></Suspense>} />
            <Route path="*" element={<Navigate to="/" />} />
          </Route>
        </>
      )}
    </Routes>
  )
}

// Router de dados (e não BrowserRouter) para o useBlocker avisar sobre alteração não salva.
const router = createBrowserRouter([{ path: '*', element: <Telas /> }])

export default function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profile, setProfile] = useState(null)
  const [bloqueado, setBloqueado] = useState(false)
  const [semPerfil, setSemPerfil] = useState(false)
  const [profileChecked, setProfileChecked] = useState(false)
  const contaCarregada = useRef(null)

  async function loadProfile(user) {
    const userId = user.id
    const convite = await consumirConvitePendente(supabase, user)
    if (convite.pendente === false && convite.ok === false && convite.reason) console.warn('convite:', convite.reason)

    let { data, error } = await supabase.from('profiles').select(PROFILE_SELECT).eq('id', userId).maybeSingle()
    if (error) {
      const retry = await supabase.from('profiles').select(PROFILE_SELECT_FALLBACK).eq('id', userId).maybeSingle()
      data = retry.data
      error = retry.error
    }

    let assembled = data || null
    if (assembled?.salon_owner_id) {
      const { data: owner } = await supabase.from('profiles').select(PROFILE_SELECT).eq('id', assembled.salon_owner_id).single()
      const { data: sm } = await supabase.from('staff_members').select('id').eq('auth_user_id', userId).maybeSingle()
      assembled = assembleSessionProfile(data, userId, { ownerRow: owner, staffMemberId: sm?.id })
    } else {
      assembled = assembleSessionProfile(assembled, userId)
    }

    // Trocou de conta enquanto carregava: a resposta velha não vale mais.
    if (contaCarregada.current !== userId) return
    // Queda de rede em uma releitura não derruba o painel que já estava aberto.
    if (error && !assembled) {
      setProfileChecked(true)
      return
    }
    if (!assembled && convite.ok === false && convite.reason) toast.error(convite.reason)
    setProfile(assembled)
    setSemPerfil(!assembled)
    setBloqueado(assembled?.is_blocked === true)
    setProfileChecked(true)
  }

  useEffect(() => {
    function aplicar(nova) {
      setSession(nova)
      const uid = nova?.user?.id || null
      // Só recomeça quando troca de pessoa. O Supabase repete SIGNED_IN ao voltar
      // para a aba, e desmontar a tela apagava o que estava sendo digitado.
      if (uid !== contaCarregada.current) {
        contaCarregada.current = uid
        setProfile(null)
        setBloqueado(false)
        setSemPerfil(false)
        setProfileChecked(!uid)
        if (uid) loadProfile(nova.user)
      }
      setLoading(false)
    }
    supabase.auth.getSession().then(({ data: { session } }) => aplicar(session))
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Fora do callback: chamar o Supabase aqui dentro pode travar o Auth.
      setTimeout(() => aplicar(session), 0)
    })
    return () => subscription.unsubscribe()
  }, [])

  const user = session?.user

  useEffect(() => {
    function onVis() {
      if (document.visibilityState === 'visible' && user) loadProfile(user)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [user])

  useEffect(() => {
    limparCacheFinanceiro()
  }, [user?.id])

  const temPainel = Boolean(profile) && !bloqueado
  useEffect(() => {
    if (!user?.id || !temPainel) return undefined
    checkPendingNotifications(user.id)
    const interval = setInterval(() => checkPendingNotifications(user.id), 5 * 60 * 1000)
    return () => clearInterval(interval)
  }, [user?.id, temPainel])

  if (loading) {
    return <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Carregando...</div>
  }

  const refreshProfile = () => (user ? loadProfile(user) : undefined)

  return (
    <SessionProfileContext.Provider value={{ profile, refreshProfile }}>
      <SessaoContext.Provider value={{ session, area: areaDaConta({ profile, semPerfil }), bloqueado, pronto: profileChecked }}>
        <Toaster position="top-center" toastOptions={{ duration: 3000 }} />
        <RouterProvider router={router} />
      </SessaoContext.Provider>
    </SessionProfileContext.Provider>
  )
}
