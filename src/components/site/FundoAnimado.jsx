const QUANTIDADE = { suave: 8, media: 14, forte: 22 }
const RITMO = { lenta: 1.7, normal: 1, rapida: 0.6 }

/** Enfeite só de CSS. Quem pede menos movimento no aparelho vê o fundo parado. */
export default function FundoAnimado({ tipo, intensidade = 'suave', velocidade = 'normal', claro = false }) {
  if (!tipo || tipo === 'nenhuma') return null
  const total = tipo === 'aurora' || tipo === 'ondas' ? 3 : QUANTIDADE[intensidade] || QUANTIDADE.suave
  const ritmo = RITMO[velocidade] || 1
  return (
    <div className={`sp-anim sp-${tipo} sp-i-${intensidade}${claro ? ' claro' : ''}`} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        // Espalhamento fixo (número áureo): parece aleatório e não pula a cada render.
        <i key={i} style={{
          '--x': `${((i * 61.8) % 100).toFixed(1)}%`,
          '--y': `${((i * 38.2 + 7) % 100).toFixed(1)}%`,
          '--t': `${10 + ((i * 7) % 18)}px`,
          '--d': `${((9 + ((i * 5) % 8)) * ritmo).toFixed(1)}s`,
          '--a': `-${((i * i * 2.3 + i * 5.1) % 17).toFixed(1)}s`,
          '--n': i,
        }} />
      ))}
    </div>
  )
}
