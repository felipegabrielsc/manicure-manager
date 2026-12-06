import { useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { ClipboardList, Trash2 } from 'lucide-react'
import { supabase } from '../supabaseClient'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'

// Ficha técnica (047): fórmula de coloração, tipo de cabelo/unha, alergias, teste de mecha.
export const TIPOS_FICHA = [
  ['formula', 'Fórmula'],
  ['tipo', 'Tipo / característica'],
  ['alergia', 'Alergia'],
  ['teste', 'Teste (mecha, alergia)'],
  ['observacao', 'Observação'],
]
const ROTULO = Object.fromEntries(TIPOS_FICHA)

export default function FichaTecnica({ clienteId }) {
  const { profile } = useSessionProfile()
  const [notas, setNotas] = useState([])
  const [indisponivel, setIndisponivel] = useState(false)
  const [tipo, setTipo] = useState('formula')
  const [texto, setTexto] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase
      .from('client_technical_notes')
      .select('id, kind, content, created_at')
      .eq('client_id', clienteId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) {
      // Tabela ausente: a migration 047 ainda não foi aplicada.
      setIndisponivel(true)
      return
    }
    setNotas(data || [])
  }, [clienteId])

  useEffect(() => {
    if (clienteId) carregar()
  }, [clienteId, carregar])

  async function adicionar(e) {
    e.preventDefault()
    const conteudo = texto.trim()
    if (!conteudo) return
    setSalvando(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('client_technical_notes').insert({
      user_id: workspaceId(profile, user?.id),
      client_id: clienteId,
      kind: tipo,
      content: conteudo.slice(0, 2000),
    })
    setSalvando(false)
    if (error) return toast.error('Não consegui salvar a anotação.')
    setTexto('')
    carregar()
  }

  async function remover(id) {
    if (!window.confirm('Apagar esta anotação da ficha?')) return
    const { error } = await supabase.from('client_technical_notes').delete().eq('id', id)
    if (error) return toast.error('Não consegui apagar.')
    setNotas(prev => prev.filter(n => n.id !== id))
  }

  if (indisponivel) return null

  const alergias = notas.filter(n => n.kind === 'alergia')

  return (
    <section style={card}>
      <h3 style={h3}><ClipboardList size={18} color="#7c3aed" /> Ficha técnica</h3>
      {alergias.length > 0 && (
        <div style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: 10, padding: '8px 10px', fontSize: 13, marginBottom: 10 }}>
          ⚠️ Alergia: {alergias.map(a => a.content).join(' · ')}
        </div>
      )}
      <form onSubmit={adicionar} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        <select value={tipo} onChange={e => setTipo(e.target.value)} style={campo}>
          {TIPOS_FICHA.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <textarea
          value={texto}
          onChange={e => setTexto(e.target.value)}
          maxLength={2000}
          rows={2}
          placeholder={tipo === 'formula' ? 'Ex.: 7.1 + 20 vol, 35 min' : 'Escreva a anotação'}
          style={{ ...campo, resize: 'vertical' }}
        />
        <button type="submit" disabled={salvando || !texto.trim()} style={botao}>
          {salvando ? 'Salvando...' : 'Adicionar à ficha'}
        </button>
      </form>
      {notas.length === 0 ? (
        <p style={{ color: '#94a3b8', margin: 0, fontSize: 13 }}>Nenhuma anotação ainda.</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {notas.map(n => (
            <li key={n.id} style={{ borderTop: '1px solid #f1f5f9', paddingTop: 8, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  <strong>{ROTULO[n.kind] || 'Observação'}</strong> · {new Date(n.created_at).toLocaleDateString('pt-BR')}
                </div>
                <div style={{ fontSize: 14, color: '#0f172a', whiteSpace: 'pre-wrap' }}>{n.content}</div>
              </div>
              <button type="button" onClick={() => remover(n.id)} aria-label="Apagar anotação" style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const card = { background: 'white', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px', marginBottom: '4px' }
const h3 = { margin: '0 0 10px', fontSize: '15px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: 8 }
const campo = { padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '14px', fontFamily: 'inherit' }
const botao = { padding: '10px', borderRadius: '10px', border: 'none', background: '#7c3aed', color: 'white', fontWeight: 'bold', cursor: 'pointer' }
