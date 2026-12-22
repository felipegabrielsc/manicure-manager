// Conta da cliente e da equipe: regras puras e chamadas de Auth em um lugar só.

/** Mensagem do Supabase Auth em português, sem termo técnico. */
export function mensagemAuth(error) {
  const m = `${error?.code || ''} ${error?.message || error || ''}`.toLowerCase()
  if (/email_not_confirmed|email not confirmed/.test(m)) return 'Falta confirmar seu e-mail.'
  if (/invalid_credentials|invalid login/.test(m)) return 'E-mail ou senha incorretos.'
  if (/otp_expired|token has expired|invalid.*token|token.*invalid/.test(m)) return 'Código incorreto ou vencido. Confira ou peça outro.'
  if (/rate_limit|rate limit|only request this after|security purposes|too many/.test(m)) return 'Muitos pedidos seguidos. Espere um minuto e tente de novo.'
  if (/already registered|user_already_exists|already exists/.test(m)) return 'Este e-mail já tem cadastro.'
  if (/weak_password|password should/.test(m)) return 'Escolha uma senha mais forte, com 8 caracteres ou mais.'
  if (/invalid.*email|email.*invalid|unable to validate email/.test(m)) return 'Este e-mail parece incorreto.'
  if (/fetch|network/.test(m)) return 'Sem conexão. Verifique a internet e tente de novo.'
  if (/error sending|smtp/.test(m)) return 'Não conseguimos enviar o e-mail agora. Tente de novo em alguns minutos.'
  return 'Não deu certo agora. Tente de novo em instantes.'
}

export function emailValido(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(valor || '').trim())
}

/** Dica para os erros de digitação mais comuns: um e-mail errado nunca recebe o código. */
export function sugestaoEmail(valor) {
  const [nome, dominio] = String(valor || '').trim().toLowerCase().split('@')
  if (!nome || !dominio) return null
  const certos = {
    'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.com.br': 'gmail.com', 'gmai.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.cm': 'gmail.com',
    'hotmail.con': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmail.co': 'hotmail.com',
    'outlook.con': 'outlook.com', 'outlok.com': 'outlook.com', 'yahoo.con': 'yahoo.com', 'icloud.con': 'icloud.com',
  }
  return certos[dominio] ? `${nome}@${certos[dominio]}` : null
}

/** Envia o código de 6 números. Conta nova nasce marcada como cliente (não vira salão). */
export function enviarCodigo(supabase, email, { criar = true, voltarPara } = {}) {
  return supabase.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: {
      shouldCreateUser: criar,
      data: { account_type: 'cliente' },
      ...(voltarPara ? { emailRedirectTo: voltarPara } : {}),
    },
  })
}

export function conferirCodigo(supabase, email, codigo) {
  return supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: String(codigo).replace(/\D/g, ''), type: 'email' })
}

/**
 * Para onde vai quem está logado: 'salao' (painel), 'cliente' (Minha conta) ou
 * 'erro' (não deu para ler o perfil: não troca a dona de área por queda de rede).
 */
export function areaDaConta({ profile, semPerfil }) {
  if (profile) return 'salao'
  return semPerfil ? 'cliente' : 'erro'
}

const emAndamento = new Map()

/**
 * Usa o convite guardado no cadastro depois que o e-mail foi confirmado, em
 * qualquer aparelho. Chamadas simultâneas dividem a mesma tentativa.
 */
export function consumirConvitePendente(supabase, user) {
  const token = String(user?.user_metadata?.invite_token || '').trim()
  if (!token) return Promise.resolve({ pendente: false })
  if (!emAndamento.has(token)) {
    const tentativa = usarConvite(supabase, token).finally(() => {
      // Um erro passageiro precisa poder tentar de novo.
      setTimeout(() => emAndamento.delete(token), 5000)
    })
    emAndamento.set(token, tentativa)
  }
  return emAndamento.get(token)
}

async function usarConvite(supabase, token) {
  let ultimo = null
  for (const rpc of ['consumir_convite_staff', 'consumir_convite']) {
    const { data, error } = await supabase.rpc(rpc, { p_token: token })
    if (error) return { pendente: true, ok: false, reason: 'Não consegui usar o convite agora. Tente entrar de novo.' }
    ultimo = data
    if (data?.ok || data?.code === 'confirmar_email') break
  }
  if (ultimo?.code === 'confirmar_email') return { pendente: true, ok: false, reason: ultimo.reason }
  // Usado ou inválido: tira do cadastro para não tentar a cada login.
  await supabase.auth.updateUser({ data: { invite_token: null, ...(ultimo?.ok ? { account_type: 'salao' } : {}) } })
  return { pendente: false, ok: ultimo?.ok === true, reason: ultimo?.reason }
}
