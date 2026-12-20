import { useEffect, useRef } from 'react'
import { DIAS_CURTOS } from '../../utils/publicBooking'

/**
 * Faixa horizontal de dias. Dia sem horário fica apagado; ponto verde = com vaga,
 * laranja = poucas vagas (3 ou menos).
 * dias: [{ date, chave, livres }]
 */
export default function DayStrip({ dias, selecionado, onSelect }) {
  const ref = useRef(null)

  useEffect(() => {
    const el = ref.current?.querySelector('[aria-pressed="true"]')
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [selecionado])

  const atual = dias.find(d => d.chave === selecionado) || dias[0]
  const mes = atual ? atual.date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : ''
  const mesTexto = mes ? mes[0].toLocaleUpperCase('pt-BR') + mes.slice(1) : ''

  return (
    <div>
      <div className="bk-month" aria-live="polite">{mesTexto}</div>
      <div className="bk-days" ref={ref} role="group" aria-label="Escolha o dia">
        {dias.map(d => {
          const vazio = d.livres === 0
          return (
            <button
              key={d.chave}
              type="button"
              className={`bk-day${d.livres > 0 && d.livres <= 3 ? ' poucos' : ''}`}
              disabled={vazio}
              aria-pressed={selecionado === d.chave}
              aria-label={`${d.date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${vazio ? ', sem horário' : `, ${d.livres} horários`}`}
              onClick={() => onSelect(d.chave)}
            >
              <span>{DIAS_CURTOS[d.date.getDay()]}</span>
              <b>{d.date.getDate()}</b>
              <i aria-hidden="true" />
            </button>
          )
        })}
      </div>
    </div>
  )
}
