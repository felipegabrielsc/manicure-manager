import { useState } from 'react'
import { supabase } from '../../supabaseClient'
import { conferirCodigo, emailValido, enviarCodigo, mensagemAuth, sugestaoEmail } from '../../utils/conta'
import CodigoEmail from './CodigoEmail'

/** Entrar ou criar conta de cliente: e-mail e código, sem senha. */
export default function EntrarComCodigo({ onEntrou }) {
  const [email, setEmail] = useState('')
  const [codigo, setCodigo] = useState('')
  const [enviado, setEnviado] = useState(false)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const sugestao = sugestaoEmail(email)

  async function pedir() {
    if (!emailValido(email)) return setErro('Digite um e-mail válido.')
    setErro('')
    setOcupado(true)
    const { error } = await enviarCodigo(supabase, email)
    setOcupado(false)
    if (error) return setErro(mensagemAuth(error))
    setEnviado(true)
  }

  async function conferir() {
    if (codigo.length < 6) return setErro('Digite o código completo.')
    setErro('')
    setOcupado(true)
    const { data, error } = await conferirCodigo(supabase, email, codigo)
    setOcupado(false)
    if (error) return setErro(mensagemAuth(error))
    onEntrou?.(data.user)
  }

  if (enviado) {
    return (
      <CodigoEmail email={email} codigo={codigo} onCodigo={v => { setCodigo(v); setErro('') }} onEnviar={conferir} onReenviar={pedir}
        onTrocar={() => { setEnviado(false); setCodigo(''); setErro('') }} erro={erro} ocupado={ocupado} textoBotao="Entrar" />
    )
  }

  return (
    <form onSubmit={e => { e.preventDefault(); pedir() }} noValidate>
      <div className="bk-field">
        <label htmlFor="conta-email">Seu e-mail</label>
        <input id="conta-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setErro('') }} placeholder="voce@email.com" />
        {sugestao && <button type="button" className="bk-link" style={{ textAlign: 'left', fontSize: 13 }} onClick={() => setEmail(sugestao)}>Quis dizer {sugestao}?</button>}
        {erro ? <span className="bk-err" role="alert">{erro}</span> : <span className="bk-hint">Mandamos um código para você entrar. Não precisa de senha.</span>}
      </div>
      <button type="submit" className="bk-cta full" disabled={ocupado}>{ocupado ? 'Enviando...' : 'Receber código'}</button>
    </form>
  )
}
