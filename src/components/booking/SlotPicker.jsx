import { agruparPorPeriodo } from '../../utils/publicBooking'

/** Só horários livres, agrupados em Manhã / Tarde / Noite. */
export default function SlotPicker({ slots, selecionado, onSelect }) {
  const grupos = agruparPorPeriodo(slots)
  return (
    <div>
      {grupos.map(g => (
        <section key={g.chave} className="bk-period" aria-label={g.titulo}>
          <h3>{g.titulo}</h3>
          <div className="bk-slots">
            {g.slots.map(s => (
              <button
                key={s.value}
                type="button"
                className="bk-slot"
                aria-pressed={selecionado === s.value}
                onClick={() => onSelect(s.value)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
