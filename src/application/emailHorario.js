// E-mails que a cliente com conta recebe sobre o horário (fila channel = 'email', 051).
// Sem dependência de navegador: também roda na edge function notification-dispatch.

const FUSO = 'America/Sao_Paulo'

export function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function quando(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, weekday: 'long', day: 'numeric', month: 'long' }).format(d)
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(d)
  return `${dia} às ${hora}`
}

const maiuscula = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** Título, frase e botão de cada aviso. */
function conteudo(type, p) {
  const salao = p.business_name || 'o salão'
  switch (type) {
    case 'appointment_created':
      return { assunto: `Pedido recebido: ${quando(p.start_time)}`, titulo: 'Recebemos o seu pedido', frase: `Agora ${salao} precisa confirmar. Você recebe outro e-mail assim que isso acontecer.`, cor: '#b45309', botao: 'Ver meu horário' }
    case 'appointment_confirmed':
      return { assunto: `Horário confirmado: ${quando(p.start_time)}`, titulo: 'Seu horário está confirmado', frase: `Está tudo certo com ${salao}.`, cor: '#15803d', botao: 'Ver, remarcar ou cancelar' }
    case 'appointment_rescheduled':
      return {
        assunto: `Horário alterado para ${quando(p.start_time)}`, titulo: 'Seu horário mudou',
        frase: p.status === 'PENDENTE' ? `O novo horário ainda depende da confirmação de ${salao}.` : 'O novo horário já está confirmado.',
        cor: '#1d4ed8', botao: 'Ver meu horário',
      }
    case 'appointment_cancelled':
      return {
        assunto: 'Horário cancelado', titulo: 'Seu horário foi cancelado',
        frase: p.by_client ? 'Você cancelou este horário. Se foi engano, é só marcar de novo.' : `O horário com ${salao} foi cancelado.`,
        cor: '#b91c1c', botao: 'Marcar outro horário',
      }
    case 'appointment_reminder_24h':
    case 'appointment_reminder_2h':
      return { assunto: `Lembrete: ${quando(p.start_time)}`, titulo: 'Seu horário está chegando', frase: `Esperamos você em ${salao}.`, cor: '#1d4ed8', botao: 'Ver, remarcar ou cancelar' }
    case 'appointment_completed':
      return { assunto: `Como foi em ${salao}?`, titulo: 'Conte como foi', frase: 'Sua avaliação leva menos de um minuto e ajuda outras pessoas a escolher.', cor: '#7c3aed', botao: 'Avaliar atendimento' }
    default:
      return null
  }
}

function linkDoBotao(type, p, baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) return null
  if (type === 'appointment_cancelled') return p.salon_id ? `${base}/agendar/${encodeURIComponent(p.salon_id)}` : null
  if (!p.token) return null
  if (type === 'appointment_completed') return `${base}/minha-conta?horario=${encodeURIComponent(p.token)}`
  return `${base}/resumo/${encodeURIComponent(p.token)}`
}

/** Assunto, HTML e texto do aviso. null = tipo que não vira e-mail. */
export function montarEmailHorario({ type, payload, baseUrl }) {
  const p = payload || {}
  const c = conteudo(type, p)
  if (!c) return null
  const link = linkDoBotao(type, p, baseUrl)
  const motivo = type === 'appointment_cancelled' && !p.by_client ? p.reason : null
  const concluido = type === 'appointment_completed'
  const linhas = [
    ['Quando', maiuscula(quando(p.start_time))],
    p.previous_start ? ['Antes era', maiuscula(quando(p.previous_start))] : null,
    p.service ? ['Serviço', p.service] : null,
    p.staff ? ['Com', p.staff] : null,
    !concluido && Number(p.price) > 0 ? ['Valor', `R$ ${Number(p.price).toFixed(2).replace('.', ',')}`] : null,
    !concluido && p.address ? ['Onde', p.address] : null,
    motivo ? ['Motivo', motivo] : null,
  ].filter(Boolean)

  const ola = p.name ? `Olá, ${p.name}!` : 'Olá!'
  const zap = String(p.business_whatsapp || '').replace(/\D/g, '')
  const contato = zap ? `Dúvidas? Fale com o salão no WhatsApp: ${zap}.` : ''

  const text = [ola, '', c.titulo, c.frase, '', ...linhas.map(([k, v]) => `${k}: ${v}`), '', link ? `${c.botao}: ${link}` : null, contato || null]
    .filter((l) => l !== null).join('\n')

  const tabela = linhas.map(([k, v]) => `<tr><td style="padding:8px 0;color:#64748b;font-size:13px;width:92px;vertical-align:top;">${escaparHtml(k)}</td><td style="padding:8px 0;font-size:15px;font-weight:bold;">${escaparHtml(v)}</td></tr>`).join('')
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaparHtml(c.assunto)}</title></head>
<body style="margin:0;padding:0;background:#eef2f6;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef2f6;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
<tr><td style="background:${c.cor};padding:26px 24px;text-align:center;"><p style="margin:0;color:#ffffff;font-size:13px;font-weight:bold;">${escaparHtml(p.business_name || 'Seu horário')}</p><h1 style="margin:8px 0 0;color:#ffffff;font-size:22px;">${escaparHtml(c.titulo)}</h1></td></tr>
<tr><td style="padding:24px;"><p style="margin:0 0 8px;font-size:16px;">${escaparHtml(ola)}</p><p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#475569;">${escaparHtml(c.frase)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">${tabela}</table>
${link ? `<p style="text-align:center;margin:24px 0 8px;"><a href="${escaparHtml(link)}" style="display:inline-block;background:${c.cor};color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 28px;border-radius:10px;">${escaparHtml(c.botao)}</a></p>` : ''}
${contato ? `<p style="margin:16px 0 0;font-size:13px;color:#64748b;">${escaparHtml(contato)}</p>` : ''}</td></tr>
<tr><td style="padding:0 24px 24px;text-align:center;font-size:12px;color:#94a3b8;">Você recebeu este aviso porque marcou um horário com sua conta.</td></tr>
</table></td></tr></table></body></html>`

  return { subject: c.assunto, html, text }
}

/** "Studio Aurora <avisos@dominio>", sem deixar o nome do salão quebrar o cabeçalho. */
export function remetente(emailFrom, nomeSalao) {
  const bruto = String(emailFrom || '').trim()
  const endereco = (bruto.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] || bruto).trim()
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(endereco)) return null
  const nome = String(nomeSalao || '').replace(/[\p{Cc}"<>\\,;:@()[\]]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return nome ? `"${nome}" <${endereco}>` : endereco
}

/** Resposta HTTP do provedor. status 0 = rede. */
export function classificarEnvioEmail(status) {
  if (status >= 200 && status < 300) return 'sent'
  if (status === 0 || status === 408 || status === 409 || status === 429 || status >= 500) return 'retry'
  return 'failed'
}
