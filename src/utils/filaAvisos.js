// Fila de avisos em linguagem de salão.
const TIPOS = {
  appointment_created: 'Pedido de horário recebido', appointment_confirmed: 'Confirmação de horário',
  appointment_rescheduled: 'Mudança de horário', appointment_cancelled: 'Cancelamento de horário',
  appointment_completed: 'Convite para avaliar', appointment_reminder_24h: 'Lembrete de horário', appointment_reminder_2h: 'Lembrete de horário',
  birthday: 'Aniversário', campaign: 'Mensagem para clientes', maintenance_followup: 'Convite para retornar', followup: 'Convite para retornar', manual: 'Mensagem avulsa', test: 'Teste',
}
const CANAIS = { whatsapp: 'WhatsApp', push: 'aviso no celular', email: 'e-mail', sms: 'SMS' }

export function tituloAviso(item) {
  const tipo = String(item?.type || '')
  return TIPOS[tipo] || (/^new_booking|request/.test(tipo) ? 'Novo pedido de horário' : 'Aviso')
}

export function detalheAviso(item) {
  const erro = String(item?.error_message || '').toLowerCase()
  const motivo = /disconnect|not_connected|no_connection|session/.test(erro) ? 'o WhatsApp do salão estava desconectado'
    : /phone|number|recipient/.test(erro) ? 'o número da pessoa parece incorreto'
      : /subscription|no_push|410|404/.test(erro) ? 'o aparelho não recebe mais avisos'
        : 'o serviço de envio não respondeu'
  return `Por ${CANAIS[item?.channel] || 'mensagem'} · não saiu porque ${motivo}`
}
