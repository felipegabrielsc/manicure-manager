import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useSearchParams, Link } from 'react-router-dom'
import { Lock, Mail, Star, ArrowRight, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import CodigoEmail from '../components/conta/CodigoEmail'
import { publicAppUrl } from '../config/app'
import { conferirCodigo, consumirConvitePendente, emailValido, enviarCodigo, mensagemAuth, sugestaoEmail } from '../utils/conta'

export default function Cadastro() {
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(true)
  const [inviteOk, setInviteOk] = useState(false)
  const [inviteReason, setInviteReason] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [searchParams] = useSearchParams()
  const [codigo, setCodigo] = useState('')
  const [erro, setErro] = useState('')
  // form | confirmar (conta nova) | existente (o e-mail já tem conta, ex.: cliente do link)
  const [etapa, setEtapa] = useState('form')
  const [inviteKind, setInviteKind] = useState('owner')
  const token = (searchParams.get('token') || '').trim()

  useEffect(() => {
    async function check() {
      if (!token) {
        setInviteOk(false)
        setInviteReason('Este cadastro só funciona com um convite do administrador.')
        setChecking(false)
        return
      }
      const staff = await supabase.rpc('validar_convite_staff', { p_token: token })
      if (!staff.error && staff.data?.ok) {
        setInviteKind('staff')
        setInviteOk(true)
        if (staff.data.email) setEmail(staff.data.email)
        setChecking(false)
        return
      }
      const { data, error } = await supabase.rpc('validar_convite', { p_token: token })
      if (error || !data?.ok) {
        setInviteOk(false)
        setInviteReason(data?.reason || staff.data?.reason || 'Convite inválido. Peça um novo link.')
        setChecking(false)
        return
      }
      setInviteKind('owner')
      if (data.email) setEmail(data.email)
      setInviteOk(true)
      setChecking(false)
    }
    check()
  }, [token])

  // O convite só é usado depois do e-mail confirmado (o banco confere, 051).
  async function liberar(user) {
    const r = await consumirConvitePendente(supabase, { ...user, user_metadata: { ...user?.user_metadata, invite_token: token } })
    if (!r.ok) {
      setLoading(false)
      setErro(r.reason || 'Não foi possível usar este convite.')
      return
    }
    toast.success(inviteKind === 'staff' ? 'E-mail confirmado. Seu acesso está pronto!' : 'E-mail confirmado. Vamos montar seu salão!')
    window.location.assign(inviteKind === 'staff' ? '/' : '/onboarding')
  }

  const handleCadastro = async (e) => {
    e.preventDefault()
    if (!inviteOk) return
    if (!emailValido(email)) return setErro('Digite um e-mail válido.')
    if (password.length < 8) return setErro('A senha precisa ter pelo menos 8 caracteres.')
    setErro('')
    setLoading(true)

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { invite_token: token }, emailRedirectTo: `${publicAppUrl()}/login?confirmado=1` },
    })

    // Com a confirmação ligada, o Supabase responde sem erro e sem identidade quando o e-mail já existe.
    const jaExiste = /already/i.test(error?.message || '') || (!error && data.user && !data.session && data.user.identities?.length === 0)
    if (jaExiste) {
      const envio = await enviarCodigo(supabase, email, { criar: false })
      setLoading(false)
      if (envio.error) return setErro(mensagemAuth(envio.error))
      setEtapa('existente')
      return
    }
    if (error) {
      setLoading(false)
      return setErro(mensagemAuth(error))
    }
    if (data.session) return liberar(data.user)
    setLoading(false)
    setEtapa('confirmar')
  }

  async function confirmar() {
    if (codigo.length < 6) return setErro('Digite o código completo.')
    setErro('')
    setLoading(true)
    const { data, error } = await conferirCodigo(supabase, email, codigo)
    if (error) {
      setLoading(false)
      return setErro(mensagemAuth(error))
    }
    if (etapa === 'existente') {
      // Conta de cliente não tem senha. Quem já tem painel fica com a senha atual.
      const { data: perfil } = await supabase.from('profiles').select('id').eq('id', data.user.id).maybeSingle()
      if (!perfil) {
        const senha = await supabase.auth.updateUser({ password })
        if (senha.error) toast.error('Entramos, mas a senha não foi gravada. Use "Esqueci minha senha" no próximo acesso.')
      }
    }
    await liberar(data.user)
  }

  async function reenviar() {
    setErro('')
    const { error } = etapa === 'existente'
      ? await enviarCodigo(supabase, email, { criar: false })
      : await supabase.auth.resend({ type: 'signup', email: email.trim() })
    if (error) setErro(mensagemAuth(error))
    else toast.success('Enviamos outro código.')
  }

  if (checking) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
        Verificando convite...
      </div>
    )
  }

  if (!inviteOk) {
    return (
      <div style={{ minHeight: '100vh', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', fontFamily: 'sans-serif' }}>
        <div style={{ background: 'white', padding: '30px', borderRadius: '16px', boxShadow: '0 4px 20px rgba(0,0,0,0.1)', width: '100%', maxWidth: '400px', textAlign: 'center' }}>
          <h2 style={{ color: '#991b1b', marginTop: 0 }}>Convite necessário</h2>
          <p style={{ color: '#64748b', lineHeight: 1.5 }}>{inviteReason}</p>
          <Link to="/login" style={{ color: '#2563eb' }}>Ir para o login</Link>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', fontFamily: 'sans-serif' }}>
      <div style={{ background: 'white', padding: '30px', borderRadius: '16px', boxShadow: '0 4px 20px rgba(0,0,0,0.1)', width: '100%', maxWidth: '400px', textAlign: 'center' }}>
        <div style={{ background: '#eff6ff', width: '60px', height: '60px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
          <Star size={30} color="#2563eb" />
        </div>
        <h2 style={{ color: '#1e3a8a', margin: '0 0 10px 0' }}>{etapa !== 'form' ? 'Confirme seu e-mail' : inviteKind === 'staff' ? 'Entrar na equipe' : 'Criar conta com convite'}</h2>
        <p style={{ color: '#666', marginBottom: '24px', display: etapa === 'form' ? 'block' : 'none' }}>
          {inviteKind === 'staff' ? 'Você vai acessar a agenda do salão com o seu login.' : 'Seu acesso de teste vale 14 dias. Depois, assine em Planos.'}
        </p>

        {etapa !== 'form' && (
          <>
            {etapa === 'existente' && <p style={{ background: '#eff6ff', color: '#1e3a8a', borderRadius: 10, padding: 12, fontSize: 14, textAlign: 'left' }}>Este e-mail já tem uma conta. Confirme que ela é sua para usar o convite.</p>}
            <CodigoEmail email={email} codigo={codigo} onCodigo={v => { setCodigo(v); setErro('') }} onEnviar={confirmar} onReenviar={reenviar}
              onTrocar={() => { setEtapa('form'); setCodigo(''); setErro('') }} erro={erro} ocupado={loading} textoBotao="Confirmar e continuar" />
          </>
        )}
        {etapa === 'form' && <form onSubmit={handleCadastro} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <div style={{ position: 'relative' }}>
            <Mail size={20} color="#9ca3af" style={{ position: 'absolute', left: '12px', top: '12px' }} />
            <input required type="email" autoComplete="email" aria-label="Seu e-mail" placeholder="Seu e-mail" value={email} onChange={e => { setEmail(e.target.value); setErro('') }} style={inputStyle} />
          </div>
          {sugestaoEmail(email) && <button type="button" onClick={() => setEmail(sugestaoEmail(email))} style={{ background: 'none', border: 'none', color: '#2563eb', textAlign: 'left', padding: 0, fontSize: 14, cursor: 'pointer' }}>Quis dizer {sugestaoEmail(email)}?</button>}
          <div style={{ position: 'relative' }}>
            <Lock size={20} color="#9ca3af" style={{ position: 'absolute', left: '12px', top: '12px' }} />
            <input required type="password" autoComplete="new-password" aria-label="Senha" placeholder="Senha (8 caracteres ou mais)" value={password} onChange={e => setPassword(e.target.value)} style={inputStyle} />
          </div>
          <button type="submit" disabled={loading} style={btnStyle}>
            {loading ? <><Loader2 className="spin" size={20} /> Processando...</> : <><ArrowRight size={20} /> Criar conta</>}
          </button>
          {erro && <p role="alert" style={{ color: '#b91c1c', fontSize: 14, margin: 0 }}>{erro}</p>}
          <p style={{ color: '#64748b', fontSize: 13, margin: 0 }}>Vamos enviar um código para este e-mail. A conta só é liberada depois da confirmação.</p>
        </form>}
        <style>{`.spin { animation: spin 1s linear infinite; } @keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  )
}

const inputStyle = { width: '100%', padding: '12px 12px 12px 40px', borderRadius: '8px', border: '1px solid #ccc', fontSize: '16px', boxSizing: 'border-box' }
const btnStyle = { width: '100%', padding: '15px', borderRadius: '8px', border: 'none', background: '#2563eb', color: 'white', fontWeight: 'bold', fontSize: '16px', cursor: 'pointer', marginTop: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }
