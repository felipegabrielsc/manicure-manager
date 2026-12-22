/** Percentual digitado: vazio = 0. null = inválido (fora de 0 a 100 ou não é número). */
export function lerComissao(valor) {
  const texto = String(valor ?? '').replace('%', '').replace(',', '.').trim()
  if (!texto) return 0
  const n = Number(texto)
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
}

export function exemploComissao(valor) {
  const pct = lerComissao(valor)
  if (!pct) return 'Parte do valor de cada atendimento que fica com a pessoa. Vazio ou 0 = não recebe comissão.'
  return `Em um atendimento de R$ 100, a pessoa recebe R$ ${pct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}.`
}
