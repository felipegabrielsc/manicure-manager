import { describe, expect, it } from 'vitest'
import {
  getBusyIntervals,
  occupiedRanges,
  staffWorksOn,
  validateBookingSlot,
  generateAvailableSlots,
} from './scheduling.js'

const hours = [{ day_of_week: 1, open_time: '09:00', close_time: '18:00', is_closed: false }]

function mondayAt(h, m = 0) {
  const local = new Date(2099, 5, 1)
  const delta = (1 - local.getDay() + 7) % 7
  local.setDate(local.getDate() + delta)
  local.setHours(h, m, 0, 0)
  return local
}

const now = new Date(2000, 0, 1)

describe('duração gravada no agendamento', () => {
  it('usa duration_minutes do agendamento antes da duração do serviço', () => {
    const busy = getBusyIntervals([{
      id: 1, start_time: mondayAt(9).toISOString(), status: 'AGENDADO',
      duration_minutes: 180, services: { duration_minutes: 30 },
    }], [])
    expect(busy[0].end.getTime() - busy[0].start.getTime()).toBe(180 * 60000)
  })

  it('serviço longo já marcado bloqueia encaixe curto no meio (bug do site corrigido)', () => {
    const apts = [{ id: 1, start_time: mondayAt(9).toISOString(), status: 'AGENDADO', duration_minutes: 180 }]
    const r = validateBookingSlot({ startTime: mondayAt(11), durationMinutes: 30, businessHours: hours, appointments: apts, now })
    expect(r.valid).toBe(false)
  })
})

describe('pausa dentro do serviço', () => {
  it('divide o horário ocupado em dois pedaços', () => {
    const r = occupiedRanges(mondayAt(9), 150, 60, 45)
    expect(r).toHaveLength(2)
    expect(r[0].end.getTime()).toBe(mondayAt(10).getTime())
    expect(r[1].start.getTime()).toBe(mondayAt(10, 45).getTime())
    expect(r[1].end.getTime()).toBe(mondayAt(11, 30).getTime())
  })

  it('ignora pausa que não cabe na duração', () => {
    expect(occupiedRanges(mondayAt(9), 60, 30, 40)).toHaveLength(1)
  })

  it('libera a pausa de quem já está marcado para outra cliente', () => {
    const apts = [{
      id: 1, start_time: mondayAt(9).toISOString(), status: 'AGENDADO',
      duration_minutes: 150, pause_start_minutes: 60, pause_minutes: 45,
    }]
    const naPausa = validateBookingSlot({ startTime: mondayAt(10), durationMinutes: 45, businessHours: hours, appointments: apts, now })
    const foraDaPausa = validateBookingSlot({ startTime: mondayAt(10, 30), durationMinutes: 45, businessHours: hours, appointments: apts, now })
    expect(naPausa.valid).toBe(true)
    expect(foraDaPausa.valid).toBe(false)
  })

  it('a pausa do serviço novo também deixa encaixar', () => {
    const apts = [{ id: 1, start_time: mondayAt(10).toISOString(), status: 'AGENDADO', duration_minutes: 30 }]
    const r = validateBookingSlot({
      startTime: mondayAt(9), durationMinutes: 150, pauseStartMinutes: 60, pauseMinutes: 45,
      businessHours: hours, appointments: apts, now,
    })
    expect(r.valid).toBe(true)
  })
})

describe('bloqueio por profissional', () => {
  const bloqueioAna = [{ start_time: mondayAt(9).toISOString(), end_time: mondayAt(12).toISOString(), staff_id: 'ana' }]

  it('bloqueio de uma profissional não fecha as outras', () => {
    const outra = validateBookingSlot({ startTime: mondayAt(10), durationMinutes: 60, businessHours: hours, blockedSlots: bloqueioAna, staffId: 'bia', now })
    const mesma = validateBookingSlot({ startTime: mondayAt(10), durationMinutes: 60, businessHours: hours, blockedSlots: bloqueioAna, staffId: 'ana', now })
    expect(outra.valid).toBe(true)
    expect(mesma.valid).toBe(false)
  })

  it('bloqueio sem profissional fecha o salão', () => {
    const geral = [{ start_time: mondayAt(9).toISOString(), end_time: mondayAt(12).toISOString() }]
    const r = validateBookingSlot({ startTime: mondayAt(10), durationMinutes: 60, businessHours: hours, blockedSlots: geral, staffId: 'bia', now })
    expect(r.valid).toBe(false)
  })
})

describe('qualquer profissional', () => {
  const equipe = [{ id: 'ana', work_days: [1, 2, 3] }, { id: 'bia', work_days: [1] }]

  it('horário fica livre se pelo menos uma está livre', () => {
    const apts = [{ id: 1, start_time: mondayAt(10).toISOString(), status: 'AGENDADO', duration_minutes: 60, staff_id: 'ana' }]
    const slots = generateAvailableSlots({ date: mondayAt(12), durationMinutes: 60, businessHours: hours, appointments: apts, staffCandidates: equipe, now })
    expect(slots.find(s => s.label === '10:00').kind).toBe('free')
  })

  it('horário fica ocupado quando todas estão ocupadas', () => {
    const apts = [
      { id: 1, start_time: mondayAt(10).toISOString(), status: 'AGENDADO', duration_minutes: 60, staff_id: 'ana' },
      { id: 2, start_time: mondayAt(10).toISOString(), status: 'AGENDADO', duration_minutes: 60, staff_id: 'bia' },
    ]
    const slots = generateAvailableSlots({ date: mondayAt(12), durationMinutes: 60, businessHours: hours, appointments: apts, staffCandidates: equipe, now })
    expect(slots.find(s => s.label === '10:00').kind).toBe('busy')
  })

  it('quem não trabalha no dia não conta', () => {
    const terca = new Date(mondayAt(10)); terca.setDate(terca.getDate() + 1)
    expect(staffWorksOn(equipe[1], terca)).toBe(false)
    expect(staffWorksOn(equipe[0], terca)).toBe(true)
    expect(staffWorksOn({ id: 'x' }, terca)).toBe(true)
  })

  it('agendamento sem profissional ocupa todas', () => {
    const apts = [{ id: 1, start_time: mondayAt(10).toISOString(), status: 'AGENDADO', duration_minutes: 60 }]
    const slots = generateAvailableSlots({ date: mondayAt(12), durationMinutes: 60, businessHours: hours, appointments: apts, staffCandidates: equipe, now })
    expect(slots.find(s => s.label === '10:00').kind).toBe('busy')
  })
})
