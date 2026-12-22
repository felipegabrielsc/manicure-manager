import { useEffect, useState } from 'react'

const ESPERA_REENVIO = 60

/**
 * Campo do código que chega por e-mail. Digitar o código (e não abrir o link)
 * funciona mesmo quando o e-mail está em outro aparelho.
 */
export default function CodigoEmail({ email, codigo, onCodigo, onEnviar, onReenviar, onTrocar, erro, ocupado, mostrarBotao = true, textoBotao = 'Confirmar código' }) {
  const [resta, setResta] = useState(ESPERA_REENVIO)

  useEffect(() => {
    if (resta <= 0) return undefined
    const t = setTimeout(() => setResta(r => r - 1), 1000)
    return () => clearTimeout(t)
  }, [resta])

  return (
    <form onSubmit={e => { e.preventDefault(); onEnviar() }} style={{ textAlign: 'left' }} noValidate>
      <p style={{ margin: '0 0 12px', color: '#475569', lineHeight: 1.5, fontSize: 15 }}>
        Enviamos um código para <strong style={{ wordBreak: 'break-all' }}>{email}</strong>. Se não aparecer em um minuto, olhe a caixa de spam.
      </p>
      <label htmlFor="codigo-email" style={{ fontWeight: 600, fontSize: 14 }}>Código do e-mail</label>
      <input
        id="codigo-email"
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={10}
        value={codigo}
        onChange={e => onCodigo(e.target.value.replace(/\D/g, ''))}
        aria-invalid={Boolean(erro)}
        aria-describedby={erro ? 'codigo-erro' : undefined}
        placeholder="000000"
        style={{ width: '100%', padding: 14, margin: '6px 0 4px', borderRadius: 12, border: `1px solid ${erro ? '#dc2626' : '#cbd5e1'}`, fontSize: 26, letterSpacing: 8, textAlign: 'center', fontWeight: 700 }}
      />
      {erro && <p id="codigo-erro" role="alert" style={{ color: '#b91c1c', fontSize: 13, margin: '4px 0 0' }}>{erro}</p>}
      {mostrarBotao && (
        <button type="submit" disabled={ocupado || codigo.length < 6} style={{ width: '100%', marginTop: 12, padding: 14, borderRadius: 12, border: 'none', background: 'var(--bk-accent, #2563eb)', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: ocupado || codigo.length < 6 ? 0.55 : 1 }}>
          {ocupado ? 'Conferindo...' : textoBotao}
        </button>
      )}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 14, fontSize: 14 }}>
        <button type="button" disabled={resta > 0 || ocupado} onClick={() => { setResta(ESPERA_REENVIO); onReenviar() }} style={{ ...link, color: resta > 0 ? '#64748b' : link.color }}>
          {resta > 0 ? `Enviar de novo em ${resta}s` : 'Enviar outro código'}
        </button>
        {onTrocar && <button type="button" onClick={onTrocar} style={link}>Corrigir o e-mail</button>}
      </div>
    </form>
  )
}

const link = { background: 'none', border: 'none', padding: 0, color: 'var(--bk-accent, #2563eb)', fontWeight: 600, cursor: 'pointer', fontSize: 14 }
