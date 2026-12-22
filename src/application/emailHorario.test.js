import { describe, expect, it } from 'vitest'
import { classificarEnvioEmail, montarEmailHorario, remetente } from './emailHorario'

const payload = {
  name: 'Maria', business_name: 'Studio Aurora', business_whatsapp: '11999990000', address: 'Rua A, 1',
  service: 'Corte + Escova', staff: 'Ana', start_time: '2026-12-24T18:00:00+00:00', price: 90,
  status: 'AGENDADO', token: 'abc', salon_id: 'sal-1',
}
const baseUrl = 'https://site.test/'

describe('montarEmailHorario', () => {
  it('confirma com data no fuso de São Paulo e link do horário', () => {
    const e = montarEmailHorario({ type: 'appointment_confirmed', payload, baseUrl })
    expect(e.subject).toMatch(/confirmado.*24 de dezembro.*15:00/)
    expect(e.text).toContain('https://site.test/resumo/abc')
    expect(e.text).toContain('Valor: R$ 90,00')
  })

  it('alteração mostra o horário anterior e avisa se ainda depende do salão', () => {
    const e = montarEmailHorario({ type: 'appointment_rescheduled', payload: { ...payload, status: 'PENDENTE', previous_start: '2026-12-23T13:00:00Z' }, baseUrl })
    expect(e.text).toContain('Antes era: Quarta-feira, 23 de dezembro às 10:00')
    expect(e.text).toMatch(/depende da confirmação/)
  })

  it('cancelamento do salão leva motivo e link para marcar de novo', () => {
    const e = montarEmailHorario({ type: 'appointment_cancelled', payload: { ...payload, token: null, reason: 'Imprevisto' }, baseUrl })
    expect(e.text).toContain('Motivo: Imprevisto')
    expect(e.text).toContain('https://site.test/agendar/sal-1')
    expect(montarEmailHorario({ type: 'appointment_cancelled', payload: { ...payload, by_client: true, reason: 'Cancelado pela cliente' }, baseUrl }).text).not.toContain('Motivo')
  })

  it('concluído convida a avaliar na conta', () => {
    expect(montarEmailHorario({ type: 'appointment_completed', payload, baseUrl }).text).toContain('/minha-conta?horario=abc')
  })

  it('escapa HTML do nome e do serviço', () => {
    const e = montarEmailHorario({ type: 'appointment_created', payload: { ...payload, name: '<img src=x>', service: '"><script>' }, baseUrl })
    expect(e.html).not.toContain('<script>')
    expect(e.html).not.toContain('<img src=x>')
  })

  it('sem endereço do site sai sem botão, e tipo desconhecido não vira e-mail', () => {
    expect(montarEmailHorario({ type: 'appointment_confirmed', payload, baseUrl: '' }).html).not.toContain('<a href')
    expect(montarEmailHorario({ type: 'campaign', payload, baseUrl })).toBeNull()
  })
})

describe('remetente e resposta do provedor', () => {
  it('usa o nome do salão e não deixa injetar cabeçalho', () => {
    expect(remetente('Agenda <avisos@dominio.com>', 'Studio "A"\r\nBcc: x@y.z')).toBe('"Studio A Bcc x y.z" <avisos@dominio.com>')
    expect(remetente('sem-arroba', 'X')).toBeNull()
  })
  it('separa o que vale tentar de novo', () => {
    expect([200, 0, 429, 503, 422].map(classificarEnvioEmail)).toEqual(['sent', 'retry', 'retry', 'retry', 'failed'])
  })
})
