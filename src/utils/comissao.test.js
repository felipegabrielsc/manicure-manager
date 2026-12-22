import { describe, expect, it } from 'vitest'
import { exemploComissao, lerComissao } from './comissao'

describe('comissão', () => {
  it('lê vírgula, % e vazio; recusa fora da faixa e texto', () => {
    expect(['', '40', '12,5', '30%', '0'].map(lerComissao)).toEqual([0, 40, 12.5, 30, 0])
    expect(['-1', '101', 'abc'].map(lerComissao)).toEqual([null, null, null])
  })
  it('explica o zero e dá exemplo em reais', () => {
    expect(exemploComissao(0)).toMatch(/não recebe/)
    expect(exemploComissao('12,5')).toMatch(/R\$ 12,5/)
  })
})
