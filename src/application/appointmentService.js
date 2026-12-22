import { invalidarFinanceiro } from './financeiroCache.js'
import { sanarCobrancaDaConclusao } from './financeiroLoad.js'
import { decrementLoyaltyVisit, incrementLoyaltyVisit } from '../utils/loyalty'
import {
  appointmentDuration,
  fetchSchedulingContext,
  validateBookingSlot,
} from '../utils/scheduling'
import { openWhatsApp } from '../utils/whatsapp'
import { msgLembrete, msgRetornoLembrete } from '../utils/bookingMessages'
import { toDateInputValue } from '../utils/dates'
import { computeDeposit } from '../utils/deposit'
import { precisaAtualizar } from '../utils/precisaAtualizar.js'
import {
  enqueueWaitlistAvailable,
  marcarEnvioManual,
  syncAppointmentNotifications,
} from './notificationService.js'

const AVISO_SQL_040 = 'O horário foi salvo, mas a cobrança não entrou no financeiro. Fale com o suporte.'

export function rpcAusente(error) {
  const message = error?.message || ''
  return /schema cache|could not find the function|PGRST202|404/i.test(message)
}

async function sincronizarConclusao(supabase, appointmentId) {
  const { error } = await supabase.rpc('sincronizar_conclusao_atendimento', {
    p_appointment_id: appointmentId,
  })
  if (!error) return { ok: true }
  if (rpcAusente(error)) return { ok: true, avisoFinanceiro: AVISO_SQL_040 }
  return { ok: false, error: error.message }
}

async function reverterConclusao(supabase, appointmentId) {
  const { error } = await supabase.rpc('reverter_conclusao_atendimento', {
    p_appointment_id: appointmentId,
  })
  if (!error) return { ok: true }
  if (rpcAusente(error)) return { ok: true, avisoFinanceiro: AVISO_SQL_040 }
  return { ok: false, error: error.message }
}

async function consumirCupomRpc(supabase, couponId) {
  const { data, error } = await supabase.rpc('consumir_cupom', { p_coupon_id: couponId })
  if (!error) {
    if (data?.ok === false) return { ok: false, error: data.error || 'Cupom esgotado ou inválido.' }
    return { ok: true }
  }
  if (rpcAusente(error)) return { ok: false, ausente: true }
  return { ok: false, error: error.message }
}

async function consumirCupomLegado(supabase, couponId) {
  const { data: cup, error: selErr } = await supabase.from('coupons').select('uses_count, max_uses').eq('id', couponId).single()
  if (selErr) return { ok: false, error: selErr.message }
  const used = Number(cup?.uses_count) || 0
  const max = cup?.max_uses == null ? null : Number(cup.max_uses)
  if (max != null && used >= max) return { ok: false, error: 'Cupom esgotado ou inválido.' }
  const { error: updErr } = await supabase.from('coupons').update({ uses_count: used + 1 }).eq('id', couponId)
  if (updErr) return { ok: false, error: updErr.message }
  return { ok: true, avisoCupom: precisaAtualizar('043') }
}

async function syncQuiet(supabase, appointment, options) {
  try {
    await syncAppointmentNotifications(supabase, appointment, options)
  } catch {
    // A fila depende da migration 030. A agenda continua sem ela.
  }
}

export function validarRemarcacao(input) {
  return validateBookingSlot(input)
}

/** Colunas novas (045/047) ausentes no banco: tenta de novo sem elas. */
function colunaNovaAusente(error) {
  return /duration_minutes|pause_start_minutes|pause_minutes|public_token/i.test(error?.message || '')
}

/** Link público do resumo. Sem token (banco sem a 045) não há link seguro. */
export function linkResumo(origin, agendamento) {
  return agendamento?.public_token ? `${origin}/resumo/${agendamento.public_token}` : null
}

export async function criarAgendamento(supabase, {
  workspaceId,
  clientId,
  serviceId,
  startTime,
  durationMinutes,
  staffId,
  locationId,
  agreedPrice,
  couponId,
  discountApplied,
  clientName,
  itens = [],
  pauseStartMinutes = null,
  pauseMinutes = null,
}) {
  const ctx = await fetchSchedulingContext(supabase, workspaceId, startTime)
  const validation = validarRemarcacao({
    startTime,
    durationMinutes,
    pauseStartMinutes,
    pauseMinutes,
    businessHours: ctx.businessHours,
    appointments: ctx.appointments,
    blockedSlots: ctx.blockedSlots,
    staffId: staffId || null,
  })
  if (!validation.valid) return { ok: false, error: validation.reason }

  let { data: rpcCheck, error: rpcErr } = await supabase.rpc('validar_horario_agendamento', {
    p_user_id: workspaceId,
    p_start_time: startTime.toISOString(),
    p_duration_minutes: durationMinutes,
    p_staff_id: staffId || null,
  })
  if (rpcErr) {
    const retry = await supabase.rpc('validar_horario_agendamento', {
      p_user_id: workspaceId,
      p_start_time: startTime.toISOString(),
      p_duration_minutes: durationMinutes,
    })
    rpcCheck = retry.data
    rpcErr = retry.error
  }
  // Com pausa, o servidor (que não recebe a pausa) seria mais rígido que a tela:
  // a conferência local acima já considera a pausa.
  if (!rpcErr && rpcCheck?.valid === false && !(pauseMinutes > 0)) {
    return { ok: false, error: rpcCheck.reason || 'Horário indisponível.' }
  }

  const { data: perfilSinal } = await supabase
    .from('profiles')
    .select('deposit_mode, deposit_value')
    .eq('id', workspaceId)
    .maybeSingle()
  const depositAmount = computeDeposit(agreedPrice, perfilSinal?.deposit_mode, perfilSinal?.deposit_value)

  let avisoCupom
  let cupomViaRpc = false
  if (couponId) {
    const cupom = await consumirCupomRpc(supabase, couponId)
    if (cupom.ok) {
      cupomViaRpc = true
    } else if (!cupom.ausente) {
      return { ok: false, error: cupom.error || 'Cupom esgotado ou inválido.' }
    }
  }

  const payload = {
    client_id: clientId,
    service_id: serviceId,
    start_time: startTime.toISOString(),
    agreed_price: agreedPrice,
    status: 'AGENDADO',
    user_id: workspaceId,
    staff_id: staffId || null,
    location_id: locationId || null,
    coupon_id: couponId || null,
    discount_applied: discountApplied || 0,
  }
  const extras = {
    duration_minutes: durationMinutes || null,
    pause_start_minutes: pauseMinutes > 0 ? pauseStartMinutes : null,
    pause_minutes: pauseMinutes > 0 ? pauseMinutes : null,
  }
  let { data, error } = await supabase.from('appointments').insert({
    ...payload,
    ...extras,
    ...(depositAmount > 0 ? { deposit_amount: depositAmount, deposit_status: 'pending' } : {}),
  }).select('id, public_token').maybeSingle()
  if (error && (error.message?.includes('deposit_') || colunaNovaAusente(error))) {
    const retry = await supabase.from('appointments').insert(payload).select('id').maybeSingle()
    data = retry.data
    error = retry.error
  }

  if (error) return { ok: false, error: error.message }

  let avisoItens
  if (data?.id && itens.length > 1) {
    const { error: itensErr } = await supabase.from('appointment_services').insert(itens.map(item => ({
      user_id: workspaceId,
      appointment_id: data.id,
      service_id: item.service_id,
      service_name: item.service_name,
      price: item.price,
      duration_minutes: item.duration_minutes,
      position: item.position,
    })))
    if (itensErr) avisoItens = 'O horário foi salvo, mas só com o primeiro serviço. Fale com o suporte.'
  }

  if (couponId && !cupomViaRpc) {
    const cupom = await consumirCupomLegado(supabase, couponId)
    if (!cupom.ok) {
      avisoCupom = cupom.error || 'Não foi possível registrar o uso do cupom.'
    } else if (cupom.avisoCupom) {
      avisoCupom = cupom.avisoCupom
    }
  }

  if (data?.id) {
    await syncQuiet(supabase, {
      id: data.id,
      user_id: workspaceId,
      client_id: clientId,
      start_time: startTime.toISOString(),
      status: 'AGENDADO',
      clients: { name: clientName || 'Cliente' },
    })
  }
  return { ok: true, id: data?.id, avisoCupom, avisoItens }
}

export async function marcarSinalPago(supabase, agendamento, amount) {
  const depositAmount = Number(agendamento.deposit_amount) > 0
    ? Number(agendamento.deposit_amount)
    : Number(amount) || 0
  const { error } = await supabase.from('appointments').update({
    deposit_status: 'paid',
    ...(depositAmount > 0 ? { deposit_amount: depositAmount } : {}),
  }).eq('id', agendamento.id)
  if (error) {
    return {
      ok: false,
      error: error.message?.includes('deposit_') ? precisaAtualizar('039') : error.message,
    }
  }
  return { ok: true }
}

export async function confirmarPedido(supabase, agendamento, depositHint) {
  const patch = { status: 'AGENDADO' }
  if ((Number(agendamento.deposit_amount) || 0) <= 0 && Number(depositHint) > 0) {
    patch.deposit_amount = Number(depositHint)
    patch.deposit_status = 'pending'
  }
  let { error } = await supabase.from('appointments').update(patch).eq('id', agendamento.id)
  if (error?.message?.includes('deposit_')) {
    const retry = await supabase.from('appointments').update({ status: 'AGENDADO' }).eq('id', agendamento.id)
    error = retry.error
  }
  if (error) return { ok: false, error: error.message }
  await syncQuiet(supabase, { ...agendamento, status: 'AGENDADO' })
  return { ok: true }
}

export async function recusarPedido(supabase, agendamento, motivo, origin) {
  const { error } = await supabase.from('appointments').update({
    status: 'CANCELADO',
    cancellation_reason: motivo || 'Recusado',
  }).eq('id', agendamento.id)
  if (error) return { ok: false, error: error.message }
  const atual = { ...agendamento, status: 'CANCELADO', cancellation_reason: motivo || 'Recusado' }
  await syncQuiet(supabase, atual)
  await enqueueWaitlistAvailable(supabase, {
    workspaceId: agendamento.user_id,
    serviceId: agendamento.service_id,
    origin,
  }).catch(() => {})
  return { ok: true }
}

export async function concluirAtendimento(supabase, { agendamento, metodo }) {
  let packageUsed = null

  if (metodo === 'PACOTE') {
    if (!agendamento?.client_id) return { ok: false, error: 'Cliente não encontrada' }
    const { data: cli } = await supabase.from('clients').select('package_size, package_used').eq('id', agendamento.client_id).single()
    const size = Number(cli?.package_size) || 0
    packageUsed = Number(cli?.package_used) || 0
    if (size < 1 || packageUsed >= size) {
      return { ok: false, error: 'Essa cliente não tem visita no pacote. Cadastre 4 ou 6 no perfil dela.' }
    }
  }

  const patch = {
    status: 'CONCLUIDO',
    payment_method: metodo,
  }
  if (agendamento?.deposit_status === 'paid') patch.deposit_status = 'applied'

  const { error } = await supabase.from('appointments').update(patch).eq('id', agendamento.id)
  if (error) return { ok: false, error: error.message }

  if (metodo === 'PACOTE' && agendamento.client_id) {
    const { error: pkgErr } = await supabase.from('clients').update({ package_used: packageUsed + 1 }).eq('id', agendamento.client_id)
    if (pkgErr) {
      await supabase.from('appointments').update({
        status: agendamento.status || 'AGENDADO',
        payment_method: agendamento.payment_method || null,
        ...(agendamento.deposit_status ? { deposit_status: agendamento.deposit_status } : {}),
      }).eq('id', agendamento.id)
      return { ok: false, error: pkgErr.message.includes('package_') ? precisaAtualizar('028') : pkgErr.message }
    }
  }

  const financeiro = await sincronizarConclusao(supabase, agendamento.id)
  if (!financeiro.ok) {
    await supabase.from('appointments').update({
      status: agendamento.status || 'AGENDADO',
      payment_method: agendamento.payment_method || null,
      ...(agendamento.deposit_status ? { deposit_status: agendamento.deposit_status } : {}),
    }).eq('id', agendamento.id)
    if (metodo === 'PACOTE' && agendamento.client_id && packageUsed != null) {
      await supabase.from('clients').update({ package_used: packageUsed }).eq('id', agendamento.client_id)
    }
    return financeiro
  }

  await sanarCobrancaDaConclusao(supabase, agendamento, metodo)
  if (agendamento.user_id) invalidarFinanceiro(agendamento.user_id)

  await incrementLoyaltyVisit(supabase, agendamento.client_id)
  await syncQuiet(supabase, { ...agendamento, status: 'CONCLUIDO' })

  if (metodo === 'MENSALIDADE' && agendamento.client_id) {
    const { data: cli } = await supabase.from('clients').select('monthly_due_day, monthly_due_offset').eq('id', agendamento.client_id).single()
    await supabase.from('clients').update({ type: 'MENSALISTA' }).eq('id', agendamento.client_id)
    const extra = {}
    if (cli?.monthly_due_day == null) extra.monthly_due_day = 10
    if (cli?.monthly_due_offset == null) extra.monthly_due_offset = 1
    if (Object.keys(extra).length) {
      await supabase.from('clients').update(extra).eq('id', agendamento.client_id)
    }
    return { ok: true, avisoMensalidade: true, avisoFinanceiro: financeiro.avisoFinanceiro }
  }

  return { ok: true, avisoFinanceiro: financeiro.avisoFinanceiro }
}

export async function reabrirAtendimento(supabase, agendamento) {
  const fidelidadeContada = agendamento?.status === 'CONCLUIDO' && agendamento?.payment_method !== 'PACOTE'
  let packageUsed = null
  if (agendamento?.payment_method === 'PACOTE' && agendamento.client_id) {
    const { data: cli } = await supabase.from('clients').select('package_used').eq('id', agendamento.client_id).maybeSingle()
    packageUsed = Number(cli?.package_used) || 0
    if (packageUsed > 0) {
      const { error: pkgErr } = await supabase.from('clients').update({ package_used: packageUsed - 1 }).eq('id', agendamento.client_id)
      if (pkgErr) return { ok: false, error: pkgErr.message }
    }
  }

  const { error } = await supabase.from('appointments').update({
    status: 'AGENDADO',
    payment_method: null,
  }).eq('id', agendamento.id)
  if (error) {
    if (packageUsed > 0) {
      await supabase.from('clients').update({ package_used: packageUsed }).eq('id', agendamento.client_id)
    }
    return { ok: false, error: error.message }
  }

  const financeiro = await reverterConclusao(supabase, agendamento.id)
  if (!financeiro.ok) {
    await supabase.from('appointments').update({
      status: 'CONCLUIDO',
      payment_method: agendamento.payment_method || null,
    }).eq('id', agendamento.id)
    if (packageUsed > 0) {
      await supabase.from('clients').update({ package_used: packageUsed }).eq('id', agendamento.client_id)
    }
    return financeiro
  }

  // A conclusão somou uma visita no cartão; reabrir tira, senão concluir de novo conta duas.
  if (fidelidadeContada) await decrementLoyaltyVisit(supabase, agendamento.client_id)
  await syncQuiet(supabase, { ...agendamento, status: 'AGENDADO', payment_method: null })
  if (agendamento.user_id) invalidarFinanceiro(agendamento.user_id)
  return { ok: true, avisoFinanceiro: financeiro.avisoFinanceiro }
}

export async function remarcar(supabase, { agendamento, workspaceId, startTime, staffId, origin }) {
  // Antes usava só services.duration_minutes, que a Agenda não carregava: valia 60 min sempre.
  const durationMinutes = appointmentDuration(agendamento)
  const ctx = await fetchSchedulingContext(supabase, workspaceId, startTime, agendamento.id)
  const validation = validarRemarcacao({
    startTime,
    durationMinutes,
    pauseStartMinutes: agendamento.pause_start_minutes,
    pauseMinutes: agendamento.pause_minutes,
    businessHours: ctx.businessHours,
    appointments: ctx.appointments,
    blockedSlots: ctx.blockedSlots,
    excludeAppointmentId: agendamento.id,
    staffId: staffId || null,
  })
  if (!validation.valid) return { ok: false, error: validation.reason }

  const { error } = await supabase.from('appointments').update({
    start_time: startTime.toISOString(),
    staff_id: staffId || null,
  }).eq('id', agendamento.id)
  if (error) return { ok: false, error: error.message || 'Erro ao remarcar' }

  await syncQuiet(supabase, {
    ...agendamento,
    start_time: startTime.toISOString(),
    status: agendamento.status || 'AGENDADO',
  }, { rescheduled: true })
  await enqueueWaitlistAvailable(supabase, {
    workspaceId,
    serviceId: agendamento.service_id,
    origin,
  }).catch(() => {})
  return { ok: true }
}

export async function marcarAusencia(supabase, { agendamento, status, motivo, origin }) {
  const reason = motivo?.trim() || null
  const { error } = await supabase.from('appointments').update({
    status,
    cancellation_reason: reason,
  }).eq('id', agendamento.id)
  if (error) return { ok: false, error: error.message || 'Não foi possível atualizar' }
  await syncQuiet(supabase, { ...agendamento, status, cancellation_reason: reason })
  await enqueueWaitlistAvailable(supabase, {
    workspaceId: agendamento.user_id,
    serviceId: agendamento.service_id,
    origin,
  }).catch(() => {})
  return { ok: true }
}

export async function excluirAgendamento(supabase, agendamento, { origin } = {}) {
  const id = agendamento?.id ?? agendamento
  const { error } = await supabase.from('appointments').delete().eq('id', id)
  if (error) return { ok: false, error: 'Erro ao excluir' }
  if (agendamento?.service_id) {
    await enqueueWaitlistAvailable(supabase, {
      workspaceId: agendamento.user_id,
      serviceId: agendamento.service_id,
      origin,
    }).catch(() => {})
  }
  return { ok: true }
}

export async function marcarRetorno(supabase, { agendamento, workspaceId, dias }) {
  const start = new Date(agendamento.start_time)
  start.setDate(start.getDate() + dias)
  const { data, error } = await supabase.from('appointments').insert({
    client_id: agendamento.client_id,
    service_id: agendamento.service_id,
    start_time: start.toISOString(),
    agreed_price: agendamento.agreed_price,
    status: 'AGENDADO',
    user_id: workspaceId,
    staff_id: agendamento.staff_id || null,
    ...(agendamento.duration_minutes ? {
      duration_minutes: agendamento.duration_minutes,
      pause_start_minutes: agendamento.pause_start_minutes ?? null,
      pause_minutes: agendamento.pause_minutes ?? null,
    } : {}),
  }).select('id').maybeSingle()
  if (error) return { ok: false, error: error.message }
  if (data?.id) {
    await syncQuiet(supabase, {
      id: data.id,
      user_id: workspaceId,
      client_id: agendamento.client_id,
      start_time: start.toISOString(),
      status: 'AGENDADO',
      clients: agendamento.clients,
    })
  }
  return { ok: true, start }
}

export async function registrarLembreteRetorno(supabase, { agendamento, workspaceId, dias = 15 }) {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  const { error } = await supabase.from('followup_reminders').insert({
    user_id: workspaceId,
    client_id: agendamento.client_id,
    phone: agendamento.clients?.phone || null,
    client_name: agendamento.clients?.name || null,
    remind_on: toDateInputValue(d),
  })
  if (error) {
    return { ok: false, error: error.message.includes('followup') ? precisaAtualizar('028') : error.message }
  }
  return { ok: true }
}

export async function avisarEspera(supabase, { item, workspaceId, origin }) {
  if (!item?.phone) return { ok: false, error: 'Sem WhatsApp nesta espera' }
  const result = await enqueueWaitlistAvailable(supabase, { workspaceId, item, origin })
  if (!result.ok) return { ok: false, error: result.error || 'Não foi possível avisar' }
  if (result.skipped) return { ok: false, error: 'Sem WhatsApp nesta espera' }
  return { ok: true, message: result.message }
}

export async function enviarLembrete(supabase, agendamento, origin) {
  const tel = agendamento.clients?.phone
  if (!tel) return { ok: false, error: 'Cliente sem telefone' }
  const link = linkResumo(origin, agendamento)
  const message = msgLembrete(agendamento, link)
  if (!openWhatsApp(tel, message)) return { ok: false, error: 'Cliente sem telefone' }
  const { error } = await supabase.from('appointments').update({
    reminder_sent_at: new Date().toISOString(),
  }).eq('id', agendamento.id)
  await marcarEnvioManual(supabase, {
    appointmentId: agendamento.id,
    types: ['appointment_reminder_24h', 'appointment_reminder_2h'],
  }).catch(() => {})
  return { ok: !error, error: error?.message, message }
}

export async function marcarRetornoEnviado(supabase, item) {
  const opened = openWhatsApp(item.phone, msgRetornoLembrete(item.client_name || ''))
  if (!opened) return { ok: false, error: 'Sem WhatsApp neste lembrete' }
  const { error } = await supabase.from('followup_reminders').update({
    sent_at: new Date().toISOString(),
  }).eq('id', item.id)
  if (item.client_id) {
    await marcarEnvioManual(supabase, {
      clientId: item.client_id,
      types: ['client_return_reminder'],
    }).catch(() => {})
  }
  return { ok: !error, error: error?.message }
}

const AVISO_MANUAL = [
  'appointment_created',
  'appointment_confirmed',
  'appointment_rescheduled',
  'appointment_cancelled',
  'appointment_completed',
]

export async function reenviarManual(supabase, agendamento, message) {
  const opened = openWhatsApp(agendamento.clients?.phone, message)
  if (!opened) return { ok: false, error: 'Sem telefone' }
  await marcarEnvioManual(supabase, {
    appointmentId: agendamento.id,
    types: AVISO_MANUAL,
  }).catch(() => {})
  return { ok: true }
}
