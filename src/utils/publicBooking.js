// Lógica da página pública de agendamento e do cartão do horário (050).
// Tudo puro: recebe o contexto já carregado e devolve dias, horários e textos.
import { generateAvailableSlots, staffWorksOn } from './scheduling'

export const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

/** Regras do link com os padrões da 050 (perfil antigo sem as colunas). */
export function regrasDoLink(perfil = {}) {
  const num = (v, padrao) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : padrao)
  const cancel = perfil?.client_cancel_min_hours
  return {
    antecedenciaMin: Math.max(0, num(perfil?.booking_min_notice_minutes, 60)),
    diasAbertos: Math.min(365, Math.max(1, num(perfil?.booking_max_days, 60))),
    intervalo: [10, 15, 20, 30, 60].includes(Number(perfil?.booking_slot_step)) ? Number(perfil.booking_slot_step) : 30,
    cancelarAteHoras: cancel === null || cancel === undefined || cancel === '' ? null : Math.max(0, Number(cancel)),
    politica: String(perfil?.booking_policy || '').trim(),
  }
}

/** Datas (meio-dia local) de hoje até `dias` à frente. */
export function listaDeDias(hoje = new Date(), dias = 21) {
  const base = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12)
  return Array.from({ length: Math.max(1, dias) }, (_, i) => {
    const d = new Date(base)
    d.setDate(base.getDate() + i)
    return d
  })
}

export function chaveDia(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Horários livres de um dia, já com antecedência mínima e intervalo do salão. */
export function horariosLivres({
  date,
  contexto,
  duracao,
  pausaInicio = null,
  pausa = null,
  profissional = null,
  equipe = [],
  regras,
  agora = new Date(),
}) {
  if (!contexto || !duracao) return []
  if (profissional && !staffWorksOn(profissional, date)) return []
  const limite = new Date(agora.getTime() + (regras?.antecedenciaMin || 0) * 60000)
  return generateAvailableSlots({
    date,
    durationMinutes: duracao,
    pauseStartMinutes: pausaInicio,
    pauseMinutes: pausa,
    businessHours: contexto.businessHours || [],
    appointments: contexto.appointments || [],
    blockedSlots: contexto.blockedSlots || [],
    slotStepMinutes: regras?.intervalo || 30,
    staffId: profissional ? profissional.id : null,
    staffCandidates: profissional ? null : (equipe.length > 0 ? equipe : null),
    now: limite,
  }).filter(s => !s.disabled)
}

/** Quantos horários livres em cada dia da lista (para a faixa de dias). */
export function disponibilidadePorDia(dias, opcoes) {
  return dias.map(date => ({ date, chave: chaveDia(date), livres: horariosLivres({ ...opcoes, date }).length }))
}

/** Primeiro horário livre na lista de dias, ou null. */
export function primeiroHorarioLivre(dias, opcoes) {
  for (const date of dias) {
    const slots = horariosLivres({ ...opcoes, date })
    if (slots.length > 0) return { date, slot: slots[0] }
  }
  return null
}

/** Manhã (até 11:59), tarde (12:00–17:59) e noite (18:00 em diante). */
export function agruparPorPeriodo(slots = []) {
  const grupos = [
    { chave: 'manha', titulo: 'Manhã', slots: [] },
    { chave: 'tarde', titulo: 'Tarde', slots: [] },
    { chave: 'noite', titulo: 'Noite', slots: [] },
  ]
  for (const s of slots) {
    const hora = Number(String(s.label).slice(0, 2))
    const g = hora < 12 ? grupos[0] : hora < 18 ? grupos[1] : grupos[2]
    g.slots.push(s)
  }
  return grupos.filter(g => g.slots.length > 0)
}

/** "seg a sex", "ter, qui e sáb", "todos os dias". */
export function textoDiasDeTrabalho(workDays) {
  const dias = Array.isArray(workDays) ? [...new Set(workDays.map(Number))].filter(d => d >= 0 && d <= 6).sort() : []
  if (dias.length === 0 || dias.length === 7) return 'todos os dias'
  const seguidos = dias.every((d, i) => i === 0 || d === dias[i - 1] + 1)
  if (seguidos && dias.length >= 3) return `${DIAS_CURTOS[dias[0]]} a ${DIAS_CURTOS[dias[dias.length - 1]]}`
  const nomes = dias.map(d => DIAS_CURTOS[d])
  return nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`
}

export function dataPorExtenso(date) {
  const d = new Date(date)
  const dia = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  return `${DIAS_LONGOS[d.getDay()]}, ${dia}`
}

// Maiúscula só na primeira letra ("Terça, 22/12 às 14:00"). O text-transform
// do CSS punha maiúscula em toda palavra ("Às", "De").
export function maiuscula(texto) {
  const s = String(texto || '')
  return s ? s[0].toLocaleUpperCase('pt-BR') + s.slice(1) : s
}

export function horaCurta(date) {
  return new Date(date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/** Texto do prazo para mudar pelo link. */
export function textoPrazo(cancelarAteHoras) {
  if (cancelarAteHoras === null || cancelarAteHoras === undefined) return 'Para cancelar ou remarcar, fale com o salão.'
  if (Number(cancelarAteHoras) === 0) return 'Você pode cancelar ou remarcar pelo link até o horário.'
  const h = Number(cancelarAteHoras)
  const quando = h % 24 === 0 ? `${h / 24} dia${h / 24 > 1 ? 's' : ''}` : `${h} hora${h > 1 ? 's' : ''}`
  return `Você pode cancelar ou remarcar pelo link até ${quando} antes.`
}

// ===== Agenda do celular =====

function icsData(d) {
  return new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function icsTexto(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
}

/** Arquivo .ics (Apple, Outlook, Google) com lembrete 2 h antes. */
export function arquivoIcs({ titulo, inicio, duracaoMin = 60, local = '', detalhes = '', uid = '' }) {
  const fim = new Date(new Date(inicio).getTime() + duracaoMin * 60000)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agenda//Agendamento//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid || icsData(inicio)}@agenda`,
    `DTSTAMP:${icsData(new Date())}`,
    `DTSTART:${icsData(inicio)}`,
    `DTEND:${icsData(fim)}`,
    `SUMMARY:${icsTexto(titulo)}`,
    local ? `LOCATION:${icsTexto(local)}` : null,
    detalhes ? `DESCRIPTION:${icsTexto(detalhes)}` : null,
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsTexto(titulo)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean).join('\r\n')
}

export function linkGoogleAgenda({ titulo, inicio, duracaoMin = 60, local = '', detalhes = '' }) {
  const fim = new Date(new Date(inicio).getTime() + duracaoMin * 60000)
  const p = new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates: `${icsData(inicio)}/${icsData(fim)}` })
  if (detalhes) p.set('details', detalhes)
  if (local) p.set('location', local)
  return `https://calendar.google.com/calendar/render?${p.toString()}`
}

export function linkMapa(endereco) {
  const e = String(endereco || '').trim()
  return e ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e)}` : null
}

// ===== Cliente que volta (só neste aparelho) =====

const chaveCliente = salao => `agendar:${salao}`

/** Nome, WhatsApp e o último pedido gravados no aparelho, se a cliente deixou. */
export function lerClienteSalva(salao, storage = globalThis.localStorage) {
  try {
    const bruto = storage?.getItem(chaveCliente(salao))
    if (!bruto) return null
    const v = JSON.parse(bruto)
    if (!v || typeof v !== 'object') return null
    return {
      nome: typeof v.nome === 'string' ? v.nome.slice(0, 80) : '',
      telefone: typeof v.telefone === 'string' ? v.telefone.slice(0, 20) : '',
      servicos: Array.isArray(v.servicos) ? v.servicos.map(String).slice(0, 5) : [],
      profissional: v.profissional ? String(v.profissional) : '',
    }
  } catch {
    return null
  }
}

export function salvarCliente(salao, dados, storage = globalThis.localStorage) {
  try {
    storage?.setItem(chaveCliente(salao), JSON.stringify({
      nome: String(dados.nome || '').slice(0, 80),
      telefone: String(dados.telefone || '').slice(0, 20),
      servicos: (dados.servicos || []).map(String).slice(0, 5),
      profissional: dados.profissional ? String(dados.profissional) : '',
    }))
  } catch {
    // Modo anônimo ou armazenamento cheio: só não lembra.
  }
}

export function esquecerCliente(salao, storage = globalThis.localStorage) {
  try { storage?.removeItem(chaveCliente(salao)) } catch { /* nada */ }
}

/** Máscara (11) 98888-7777 / (11) 3333-4444. */
export function mascaraTelefone(valor) {
  const v = String(valor || '').replace(/\D/g, '').slice(0, 11)
  if (v.length <= 2) return v
  if (v.length <= 6) return `(${v.slice(0, 2)}) ${v.slice(2)}`
  if (v.length <= 10) return `(${v.slice(0, 2)}) ${v.slice(2, 6)}-${v.slice(6)}`
  return `(${v.slice(0, 2)}) ${v.slice(2, 7)}-${v.slice(7)}`
}

export function telefoneValido(valor) {
  const d = String(valor || '').replace(/\D/g, '')
  return d.length === 10 || d.length === 11
}

/**
 * Tira da ocupação os pedaços do próprio horário (remarcar): o servidor exclui o
 * horário pelo id, mas a ocupação pública não traz ids.
 */
export function semOProprioHorario(appointments, { inicio, duracaoMin, staffId }) {
  const ini = new Date(inicio).getTime()
  const fim = ini + (Number(duracaoMin) || 60) * 60000
  return (appointments || []).filter(a => {
    const s = new Date(a.start_time).getTime()
    const e = s + (Number(a.duration_minutes) || 60) * 60000
    const mesmo = (a.staff_id || null) === (staffId || null)
    return !(mesmo && s >= ini && e <= fim)
  })
}
