import { describe, expect, it, vi } from 'vitest'
import { areaDaConta, consumirConvitePendente, emailValido, enviarCodigo, mensagemAuth, sugestaoEmail } from './conta'

function cliente(respostas) {
  return {
    rpc: vi.fn(async (nome) => respostas[nome]),
    auth: { updateUser: vi.fn(async () => ({})), signInWithOtp: vi.fn(async () => ({})) },
  }
}
const pessoa = (token) => ({ user_metadata: { invite_token: token } })

describe('conta', () => {
  it('traduz os erros do Auth', () => {
    expect(mensagemAuth({ message: 'Email not confirmed' })).toMatch(/confirmar/)
    expect(mensagemAuth({ message: 'Invalid login credentials' })).toMatch(/incorretos/)
    expect(mensagemAuth({ message: 'Token has expired or is invalid' })).toMatch(/Código/)
    expect(mensagemAuth({ message: 'For security purposes, you can only request this after 42 seconds.' })).toMatch(/minuto/)
  })

  it('valida e sugere correção de e-mail', () => {
    expect(emailValido('a@b.com')).toBe(true)
    expect(emailValido('a@b')).toBe(false)
    expect(sugestaoEmail('Ana@gmail.con')).toBe('ana@gmail.com')
    expect(sugestaoEmail('ana@gmail.com')).toBeNull()
  })

  it('conta criada pelo código nasce como cliente', async () => {
    const sb = cliente({})
    await enviarCodigo(sb, ' Ana@X.com ')
    expect(sb.auth.signInWithOtp).toHaveBeenCalledWith({ email: 'ana@x.com', options: { shouldCreateUser: true, data: { account_type: 'cliente' } } })
  })

  it('queda de rede não manda a dona para a área da cliente', () => {
    expect(areaDaConta({ profile: null, semPerfil: false })).toBe('erro')
    expect(areaDaConta({ profile: null, semPerfil: true })).toBe('cliente')
    expect(areaDaConta({ profile: { id: 1 }, semPerfil: false })).toBe('salao')
  })
})

describe('consumirConvitePendente', () => {
  it('tenta equipe, depois dona, e limpa o convite; chamadas simultâneas usam uma só', async () => {
    const sb = cliente({ consumir_convite_staff: { data: { ok: false } }, consumir_convite: { data: { ok: true } } })
    const [a, b] = await Promise.all([consumirConvitePendente(sb, pessoa('t1')), consumirConvitePendente(sb, pessoa('t1'))])
    expect(a.ok).toBe(true)
    expect(b).toBe(a)
    expect(sb.rpc).toHaveBeenCalledTimes(2)
    expect(sb.auth.updateUser).toHaveBeenCalledWith({ data: { invite_token: null, account_type: 'salao' } })
  })

  it('sem e-mail confirmado ou com erro de rede, guarda o convite para depois', async () => {
    const sb = cliente({ consumir_convite_staff: { data: { ok: false, code: 'confirmar_email', reason: 'x' } } })
    expect((await consumirConvitePendente(sb, pessoa('t2'))).pendente).toBe(true)
    const fora = cliente({ consumir_convite_staff: { error: { message: 'fetch' } } })
    expect((await consumirConvitePendente(fora, pessoa('t3'))).pendente).toBe(true)
    expect(sb.auth.updateUser).not.toHaveBeenCalled()
    expect(fora.auth.updateUser).not.toHaveBeenCalled()
  })

  it('sem convite não chama o banco', async () => {
    const sb = cliente({})
    expect(await consumirConvitePendente(sb, { user_metadata: {} })).toEqual({ pendente: false })
    expect(sb.rpc).not.toHaveBeenCalled()
  })
})
