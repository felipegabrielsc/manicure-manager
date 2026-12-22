import { describe, expect, it } from 'vitest'
import { PALETAS, SECOES, contraste, corLegivel, maxFotos, normalizarSite, variaveisDoSite } from './siteTema'

describe('normalizarSite', () => {
  it('aceita lixo do banco sem quebrar', () => {
    for (const lixo of [null, undefined, 'x', [], 3]) expect(normalizarSite(lixo, { pro: true }).paleta).toBe('oceano')
    expect(normalizarSite({ paleta: 'constructor', animacao: '__proto__' }, { pro: true })).toMatchObject({ paleta: 'oceano', animacao: 'nenhuma' })
  })

  it('não deixa CSS entrar pela cor', () => {
    expect(normalizarSite({ cor: 'red;background:url(x)' }, { pro: true }).cor).toBe('')
    expect(normalizarSite({ cor: '#FF00aa' }, { pro: true }).cor).toBe('#ff00aa')
  })

  it('sem o plano só a paleta vale', () => {
    const s = normalizarSite({ paleta: 'rose', cor: '#123456', animacao: 'bolhas', frase: 'oi' })
    expect(s).toMatchObject({ paleta: 'rose', cor: '', animacao: 'nenhuma', frase: '' })
  })

  it('mantém a ordem das seções, tira repetidas e completa as que faltam', () => {
    const s = normalizarSite({ secoes: [{ id: 'local', on: false }, { id: 'fotos' }, { id: 'local' }, { id: 'x' }] }, { pro: true })
    expect(s.secoes.slice(0, 2)).toEqual([{ id: 'local', on: false }, { id: 'fotos', on: true }])
    expect(s.secoes).toHaveLength(Object.keys(SECOES).length)
  })
})

describe('cores', () => {
  it('toda cor usada em botão tem contraste com texto branco', () => {
    for (const p of Object.values(PALETAS)) expect(contraste(corLegivel(p.cor), '#ffffff')).toBeGreaterThanOrEqual(4.5)
    for (const cor of ['#ffff00', '#ffffff', '#ffc0cb']) expect(contraste(variaveisDoSite({ cor })['--sp-cor'], '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })
  it('limite de fotos por plano', () => {
    expect([maxFotos(false), maxFotos(true)]).toEqual([8, 24])
  })
})
