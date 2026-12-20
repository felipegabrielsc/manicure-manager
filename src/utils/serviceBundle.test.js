import { describe, expect, it } from 'vitest'
import { formatarDuracao, formatarPrecoServico, resumoServicos } from './serviceBundle.js'

describe('resumoServicos', () => {
  it('soma duração e preço de vários serviços', () => {
    const r = resumoServicos([
      { id: 1, name: 'Corte', default_price: 60, duration_minutes: 45 },
      { id: 2, name: 'Escova', default_price: 40.5, duration_minutes: 30 },
    ])
    expect(r.duracao).toBe(75)
    expect(r.preco).toBe(100.5)
    expect(r.nomes).toBe('Corte + Escova')
    expect(r.itens.map(i => i.position)).toEqual([0, 1])
    expect(r.variavel).toBe(false)
  })

  it('marca preço variável e soma o máximo', () => {
    const r = resumoServicos([
      { id: 1, name: 'Coloração', default_price: 150, price_max: 300, duration_minutes: 150 },
      { id: 2, name: 'Corte', default_price: 60, duration_minutes: 45 },
    ])
    expect(r.variavel).toBe(true)
    expect(r.precoMax).toBe(360)
  })

  it('desloca a pausa do segundo serviço para dentro do atendimento', () => {
    const r = resumoServicos([
      { id: 1, name: 'Corte', default_price: 60, duration_minutes: 45 },
      { id: 2, name: 'Coloração', default_price: 150, duration_minutes: 150, pause_after_minutes: 40, pause_minutes: 40 },
    ])
    expect(r.pausaInicio).toBe(85)
    expect(r.pausa).toBe(40)
  })

  it('lista vazia vira 60 min sem preço', () => {
    expect(resumoServicos([]).duracao).toBe(60)
    expect(resumoServicos([]).preco).toBe(0)
  })
})

describe('formatação', () => {
  it('preço "a partir de"', () => {
    expect(formatarPrecoServico({ default_price: 80, price_max: 150 })).toBe('a partir de R$ 80,00')
    expect(formatarPrecoServico({ default_price: 80 })).toBe('R$ 80,00')
    expect(formatarPrecoServico({ default_price: null })).toBe('R$ 0,00')
    expect(formatarPrecoServico({ default_price: 1200.5 })).toBe('R$ 1.200,50')
  })
  it('duração legível', () => {
    expect(formatarDuracao(45)).toBe('45 min')
    expect(formatarDuracao(120)).toBe('2h')
    expect(formatarDuracao(150)).toBe('2h30')
  })
})
