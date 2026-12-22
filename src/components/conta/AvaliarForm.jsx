import { useState } from 'react'
import { Star } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../../supabaseClient'

const ROTULOS = ['', 'Muito ruim', 'Ruim', 'Regular', 'Bom', 'Excelente']

export default function AvaliarForm({ horario, onSalvo, onFechar }) {
  const [nota, setNota] = useState(horario.rating || 0)
  const [texto, setTexto] = useState(horario.comment || '')
  const [salvando, setSalvando] = useState(false)

  async function salvar(e) {
    e.preventDefault()
    if (!nota) return toast.error('Escolha de 1 a 5 estrelas.')
    setSalvando(true)
    const { data, error } = await supabase.rpc('avaliar_atendimento', { p_token: horario.token, p_nota: nota, p_comentario: texto.trim() || null })
    setSalvando(false)
    if (error || !data?.ok) return toast.error(data?.reason || 'Não consegui salvar a avaliação agora.')
    toast.success('Obrigado! Avaliação publicada.')
    onSalvo()
  }

  return (
    <form onSubmit={salvar} style={{ marginTop: 12, borderTop: '1px solid #f1f5f9', paddingTop: 12 }}>
      <fieldset style={{ border: 'none', padding: 0, margin: '0 0 10px' }}>
        <legend style={{ fontWeight: 600, fontSize: 14, padding: 0 }}>Como foi?</legend>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" aria-label={`${n} ${n === 1 ? 'estrela' : 'estrelas'}`} aria-pressed={nota === n} onClick={() => setNota(n)} style={{ background: 'none', border: 'none', padding: 6, cursor: 'pointer' }}>
              <Star size={30} color="#f59e0b" fill={n <= nota ? '#f59e0b' : 'none'} />
            </button>
          ))}
          <span className="bk-hint" style={{ marginLeft: 6 }}>{ROTULOS[nota]}</span>
        </div>
      </fieldset>
      <div className="bk-field">
        <label htmlFor="av-texto">Comentário (opcional)</label>
        <textarea id="av-texto" rows={3} maxLength={600} value={texto} onChange={e => setTexto(e.target.value)} />
        <span className="bk-hint">Aparece na página do salão com seu primeiro nome e a inicial do sobrenome.</span>
      </div>
      <div className="bk-actions-row">
        <button type="button" className="bk-cta ghost" onClick={onFechar}>Agora não</button>
        <button type="submit" className="bk-cta" disabled={salvando}>{salvando ? 'Salvando...' : 'Publicar'}</button>
      </div>
    </form>
  )
}
