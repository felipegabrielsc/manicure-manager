import { useCallback, useEffect, useState } from 'react'
import { Star } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../supabaseClient'
import Ajuda from './Ajuda'

async function buscar(userId) {
  const { data, error } = await supabase.from('salon_reviews')
    .select('id, author_name, rating, comment, service_name, reply, hidden, created_at')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(50)
  return { lista: data || [], erro: Boolean(error) }
}

/** Avaliações: a dona responde ou tira do site. Nota e texto da cliente não mudam. */
export default function AvaliacoesEditor({ userId }) {
  const [dados, setDados] = useState(null)
  const recarregar = useCallback(async () => setDados(await buscar(userId)), [userId])

  useEffect(() => {
    let vivo = true
    buscar(userId).then((r) => { if (vivo) setDados(r) })
    return () => { vivo = false }
  }, [userId])

  if (!dados) return null
  const { lista, erro } = dados
  const media = lista.length ? lista.reduce((s, a) => s + a.rating, 0) / lista.length : 0

  return (
    <div id="card-avaliacoes" style={{ background: 'white', padding: 20, borderRadius: 12, border: '1px solid #ddd', marginBottom: 20 }}>
      <h3 style={{ marginTop: 0, color: '#b45309', display: 'flex', alignItems: 'center', gap: 10 }}><Star size={20} /> Avaliações {lista.length > 0 && <span style={{ fontWeight: 400, fontSize: 15, color: '#64748b' }}>{media.toFixed(1).replace('.', ',')} de 5 · {lista.length}</span>}</h3>
      <Ajuda style={{ margin: '0 0 12px' }}>Só avalia quem tem conta e já foi atendido aqui: o convite sai por e-mail quando você conclui o atendimento. Esconder tira o comentário da página, mas a nota continua na média.</Ajuda>
      {erro ? <p style={{ color: '#b91c1c', fontSize: 14 }}>Não consegui carregar as avaliações.</p>
        : lista.length === 0 ? <p style={{ color: '#64748b', fontSize: 14, margin: 0 }}>Nenhuma avaliação ainda.</p>
          : lista.map((a) => <Item key={`${a.id}-${a.reply || ''}-${a.hidden}`} a={a} onSalvo={recarregar} />)}
    </div>
  )
}

function Item({ a, onSalvo }) {
  const [aberto, setAberto] = useState(false)
  const [resposta, setResposta] = useState(a.reply || '')
  const [salvando, setSalvando] = useState(false)

  async function salvar(texto, oculta) {
    setSalvando(true)
    const { data, error } = await supabase.rpc('moderar_avaliacao', { p_id: a.id, p_resposta: texto.trim() || null, p_oculta: oculta })
    setSalvando(false)
    if (error || !data?.ok) return toast.error(data?.reason || 'Não consegui salvar agora.')
    toast.success(oculta !== a.hidden ? (oculta ? 'Comentário fora da página.' : 'Comentário de volta à página.') : 'Resposta publicada.')
    onSalvo()
  }

  return (
    <div style={{ padding: '12px 0', borderTop: '1px solid #f1f5f9' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 14 }}>
        <span><strong>{a.author_name}</strong> · <span aria-label={`${a.rating} de 5`} style={{ color: '#b45309', fontWeight: 700 }}>{a.rating} ★</span></span>
        <span style={{ color: '#64748b' }}>{[a.service_name, new Date(a.created_at).toLocaleDateString('pt-BR')].filter(Boolean).join(' · ')}{a.hidden && ' · escondida'}</span>
      </div>
      {a.comment && <p style={{ margin: '6px 0', fontSize: 14, overflowWrap: 'anywhere', opacity: a.hidden ? 0.6 : 1 }}>{a.comment}</p>}
      {a.reply && !aberto && <p style={{ margin: '6px 0', paddingLeft: 10, borderLeft: '3px solid #fde68a', fontSize: 14, color: '#475569' }}>Sua resposta: {a.reply}</p>}
      {aberto && (
        <div style={{ margin: '8px 0' }}>
          <textarea aria-label={`Resposta para ${a.author_name}`} rows={2} maxLength={400} value={resposta} onChange={(e) => setResposta(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', fontFamily: 'inherit' }} />
          <button type="button" className="ui-btn ui-btn-primary" disabled={salvando} style={{ marginTop: 6, padding: '10px 14px', fontSize: 14 }} onClick={() => salvar(resposta, a.hidden)}>Publicar resposta</button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 16 }}>
        <button type="button" style={link} onClick={() => setAberto((v) => !v)}>{aberto ? 'Cancelar' : a.reply ? 'Editar resposta' : 'Responder'}</button>
        <button type="button" style={link} disabled={salvando} onClick={() => salvar(a.reply || '', !a.hidden)}>{a.hidden ? 'Mostrar na página' : 'Esconder da página'}</button>
      </div>
    </div>
  )
}

const link = { background: 'none', border: 'none', padding: '6px 0', color: '#2563eb', fontWeight: 600, cursor: 'pointer', fontSize: 14 }
