import { describe, it, expect } from 'vitest'
import {
  regrasDoLink,
  maiuscula,
  listaDeDias,
  horariosLivres,
  disponibilidadePorDia,
  primeiroHorarioLivre,
  agruparPorPeriodo,
  textoDiasDeTrabalho,
  textoPrazo,
  arquivoIcs,
  linkGoogleAgenda,
  lerClienteSalva,
  salvarCliente,
  esquecerCliente,
  mascaraTelefone,
  telefoneValido,
  semOProprioHorario,
} from './publicBooking'

const horas = [0, 1, 2, 3, 4, 5, 6].map(d => ({
  day_of_week: d,
  open_time: '09:00',
  close_time: '18:00',
  is_closed: d === 0,
}))

// Terça, 22/12/2026, 08:00 local.
const agora = new Date(2026, 11, 22, 8, 0)
const seg = new Date(2026, 11, 22, 12)
const regras = regrasDoLink({})

function memoria() {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }
}

describe('regrasDoLink', () => {
  it('usa os padrões da 050 quando o perfil não tem as colunas', () => {
    expect(regras).toEqual({ antecedenciaMin: 60, diasAbertos: 60, intervalo: 30, cancelarAteHoras: null, politica: '' })
  })
  it('respeita o que a dona configurou', () => {
    const r = regrasDoLink({ booking_min_notice_minutes: 0, booking_max_days: 15, booking_slot_step: 15, client_cancel_min_hours: 24, booking_policy: ' Tolerância de 10 min ' })
    expect(r).toEqual({ antecedenciaMin: 0, diasAbertos: 15, intervalo: 15, cancelarAteHoras: 24, politica: 'Tolerância de 10 min' })
  })
  it('intervalo inválido volta para 30', () => {
    expect(regrasDoLink({ booking_slot_step: 7 }).intervalo).toBe(30)
  })
})

describe('horários livres', () => {
  const contexto = { businessHours: horas, appointments: [], blockedSlots: [] }

  it('aplica a antecedência mínima', () => {
    const agora1030 = new Date(2026, 11, 22, 10, 30)
    const slots = horariosLivres({ date: seg, contexto, duracao: 60, regras, agora: agora1030 })
    expect(slots[0].label).toBe('11:30')
  })

  it('usa o intervalo do salão', () => {
    const r = regrasDoLink({ booking_slot_step: 15, booking_min_notice_minutes: 0 })
    const slots = horariosLivres({ date: seg, contexto, duracao: 60, regras: r, agora })
    expect(slots.slice(0, 3).map(s => s.label)).toEqual(['09:00', '09:15', '09:30'])
  })

  it('esconde os horários ocupados em vez de mostrar riscado', () => {
    const ocupado = { ...contexto, appointments: [{ id: 'b', start_time: new Date(2026, 11, 22, 9, 0).toISOString(), status: 'AGENDADO', duration_minutes: 60 }] }
    const slots = horariosLivres({ date: seg, contexto: ocupado, duracao: 60, regras, agora })
    expect(slots.map(s => s.label)).not.toContain('09:00')
    expect(slots.every(s => !s.disabled)).toBe(true)
  })

  it('profissional que não trabalha no dia não tem horário', () => {
    const ana = { id: 'ana', work_days: [3, 4, 5] }
    expect(horariosLivres({ date: seg, contexto, duracao: 60, profissional: ana, regras, agora })).toEqual([])
  })

  it('domingo fechado aparece com zero na faixa de dias', () => {
    const dias = listaDeDias(new Date(2026, 11, 20, 9), 3) // dom, seg, ter
    const disp = disponibilidadePorDia(dias, { contexto, duracao: 60, regras, agora: new Date(2026, 11, 20, 9) })
    expect(disp.map(d => d.livres > 0)).toEqual([false, true, true])
  })

  it('primeiro horário livre pula o dia fechado', () => {
    const dias = listaDeDias(new Date(2026, 11, 20, 9), 3)
    const p = primeiroHorarioLivre(dias, { contexto, duracao: 60, regras, agora: new Date(2026, 11, 20, 9) })
    expect(p.date.getDay()).toBe(1)
    expect(p.slot.label).toBe('09:00')
  })
})

describe('agruparPorPeriodo', () => {
  it('separa manhã, tarde e noite e some com grupo vazio', () => {
    const g = agruparPorPeriodo([{ label: '09:00' }, { label: '12:00' }, { label: '17:30' }])
    expect(g.map(x => [x.titulo, x.slots.length])).toEqual([['Manhã', 1], ['Tarde', 2]])
  })
})

describe('textos', () => {
  it('dias de trabalho', () => {
    expect(textoDiasDeTrabalho([1, 2, 3, 4, 5])).toBe('seg a sex')
    expect(textoDiasDeTrabalho([2, 4, 6])).toBe('ter, qui e sáb')
    expect(textoDiasDeTrabalho([0, 1, 2, 3, 4, 5, 6])).toBe('todos os dias')
    expect(textoDiasDeTrabalho(null)).toBe('todos os dias')
  })
  it('prazo para mudar', () => {
    expect(textoPrazo(null)).toMatch(/fale com o salão/)
    expect(textoPrazo(2)).toMatch(/até 2 horas antes/)
    expect(textoPrazo(24)).toMatch(/até 1 dia antes/)
    expect(textoPrazo(48)).toMatch(/até 2 dias antes/)
  })
})

describe('agenda do celular', () => {
  const ev = { titulo: 'Corte; Escova', inicio: '2026-12-22T13:00:00.000Z', duracaoMin: 90, local: 'Rua A, 10', detalhes: 'Linha 1\nLinha 2' }

  it('gera .ics com fim calculado, escapes e lembrete', () => {
    const ics = arquivoIcs(ev)
    expect(ics).toContain('DTSTART:20261222T130000Z')
    expect(ics).toContain('DTEND:20261222T143000Z')
    expect(ics).toContain('SUMMARY:Corte\\; Escova')
    expect(ics).toContain('LOCATION:Rua A\\, 10')
    expect(ics).toContain('DESCRIPTION:Linha 1\\nLinha 2')
    expect(ics).toContain('TRIGGER:-PT2H')
    expect(ics.split('\r\n')[0]).toBe('BEGIN:VCALENDAR')
  })

  it('link do Google Agenda', () => {
    const url = new URL(linkGoogleAgenda(ev))
    expect(url.searchParams.get('dates')).toBe('20261222T130000Z/20261222T143000Z')
    expect(url.searchParams.get('location')).toBe('Rua A, 10')
  })
})

describe('cliente que volta', () => {
  it('grava, lê e esquece por salão', () => {
    const s = memoria()
    salvarCliente('s1', { nome: 'Maria', telefone: '(11) 98888-7777', servicos: [1, 2], profissional: 'ana' }, s)
    expect(lerClienteSalva('s1', s)).toEqual({ nome: 'Maria', telefone: '(11) 98888-7777', servicos: ['1', '2'], profissional: 'ana' })
    expect(lerClienteSalva('s2', s)).toBeNull()
    esquecerCliente('s1', s)
    expect(lerClienteSalva('s1', s)).toBeNull()
  })
  it('ignora lixo no armazenamento', () => {
    const s = memoria()
    s.setItem('agendar:s1', '{quebrado')
    expect(lerClienteSalva('s1', s)).toBeNull()
  })
  it('sem localStorage não quebra', () => {
    expect(lerClienteSalva('s1', null)).toBeNull()
    expect(() => salvarCliente('s1', { nome: 'x' }, null)).not.toThrow()
  })
})

describe('telefone', () => {
  it('máscara de celular e fixo', () => {
    expect(mascaraTelefone('11988887777')).toBe('(11) 98888-7777')
    expect(mascaraTelefone('1133334444')).toBe('(11) 3333-4444')
    expect(mascaraTelefone('119')).toBe('(11) 9')
  })
  it('valida 10 ou 11 dígitos', () => {
    expect(telefoneValido('(11) 98888-7777')).toBe(true)
    expect(telefoneValido('(11) 3333-4444')).toBe(true)
    expect(telefoneValido('(11) 9888')).toBe(false)
  })
})

describe('remarcar', () => {
  it('tira da ocupação só os pedaços do próprio horário', () => {
    const inicio = '2026-12-22T13:00:00.000Z'
    const busy = [
      { start_time: inicio, duration_minutes: 60, staff_id: 'ana' },
      { start_time: inicio, duration_minutes: 60, staff_id: 'bia' },
      { start_time: '2026-12-22T15:00:00.000Z', duration_minutes: 60, staff_id: 'ana' },
    ]
    const r = semOProprioHorario(busy, { inicio, duracaoMin: 90, staffId: 'ana' })
    expect(r.map(b => b.staff_id)).toEqual(['bia', 'ana'])
  })
})

describe('maiuscula', () => {
  it('põe maiúscula só na primeira letra', () => {
    expect(maiuscula('terça, 22/12 às 14:00')).toBe('Terça, 22/12 às 14:00')
    expect(maiuscula('')).toBe('')
    expect(maiuscula(null)).toBe('')
  })
})
