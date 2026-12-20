/**
 * Junta os serviços de um atendimento (fase 3): duração e preço somados,
 * preço máximo quando algum serviço é "a partir de", e a primeira pausa
 * deslocada para dentro do atendimento (fase 4).
 */
export function resumoServicos(servicos = []) {
  const lista = (servicos || []).filter(Boolean)
  let duracao = 0
  let preco = 0
  let precoMax = 0
  let variavel = false
  let pausaInicio = null
  let pausa = null
  const itens = []

  lista.forEach((s, position) => {
    const d = Number(s.duration_minutes) || 60
    const p = Number(s.default_price) || 0
    const max = Number(s.price_max) > p ? Number(s.price_max) : p
    if (max > p) variavel = true
    const pa = Number(s.pause_after_minutes) || 0
    const pm = Number(s.pause_minutes) || 0
    if (pausa == null && pa > 0 && pm > 0 && pa + pm < d) {
      pausaInicio = duracao + pa
      pausa = pm
    }
    itens.push({ service_id: s.id, service_name: s.name, price: p, duration_minutes: d, position })
    duracao += d
    preco += p
    precoMax += max
  })

  return {
    duracao: duracao || 60,
    preco: round2(preco),
    precoMax: round2(precoMax),
    variavel,
    pausaInicio,
    pausa,
    nomes: lista.map(s => s.name).join(' + '),
    itens,
  }
}

export function formatarPrecoServico(servico) {
  const p = Number(servico?.default_price) || 0
  const max = Number(servico?.price_max) || 0
  // Vírgula nos centavos e ponto no milhar, como a cliente lê: R$ 1.200,00.
  const reais = p.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (max > p) return `a partir de R$ ${reais}`
  return `R$ ${reais}`
}

export function formatarDuracao(min) {
  const m = Number(min) || 0
  const h = Math.floor(m / 60)
  const r = m % 60
  if (!h) return `${r} min`
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`
}

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100
}
