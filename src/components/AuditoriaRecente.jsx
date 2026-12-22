import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { GRUPOS, montarAuditoria, quandoFoi } from '../utils/auditoria'
import Ajuda from './Ajuda'

const PAGINA = 80
const buscar = (antes) => supabase.rpc('listar_auditoria', { p_limite: PAGINA, p_antes: antes || null })

export default function AuditoriaRecente() {
  const [linhas, setLinhas] = useState(null)
  const [erro, setErro] = useState(false)
  const [fim, setFim] = useState(false)
  const [grupo, setGrupo] = useState('')

  useEffect(() => {
    let vivo = true
    buscar().then(({ data, error }) => {
      if (!vivo) return
      setErro(Boolean(error))
      setLinhas(data || [])
      setFim((data || []).length < PAGINA)
    })
    return () => { vivo = false }
  }, [])

  async function mais() {
    const { data, error } = await buscar(linhas.at(-1)?.created_at)
    if (error) return setErro(true)
    setLinhas((atual) => [...atual, ...data])
    setFim(data.length < PAGINA)
  }

  if (!linhas) return <div className="fin-skeleton" />
  const acoes = montarAuditoria(linhas).filter((a) => !grupo || a.grupos.includes(grupo))

  return (
    <div className="ui-card" style={{ padding: 16 }}>
      <h3 style={{ margin: 0 }}>Quem mudou o quê</h3>
      <Ajuda style={{ marginBottom: 12 }}>Alterações na agenda, no dinheiro, na equipe e nos serviços, com o valor de antes e o de depois. Ninguém consegue apagar esta lista.</Ajuda>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        {[['', 'Tudo'], ...Object.entries(GRUPOS)].map(([id, nome]) => (
          <button key={id} type="button" aria-pressed={grupo === id} onClick={() => setGrupo(id)} style={{ padding: '8px 12px', borderRadius: 999, cursor: 'pointer', fontSize: 13, border: `1px solid ${grupo === id ? '#2563eb' : '#cbd5e1'}`, background: grupo === id ? '#eff6ff' : 'white', color: grupo === id ? '#1d4ed8' : '#334155', fontWeight: grupo === id ? 700 : 400 }}>{nome}</button>
        ))}
      </div>
      {erro && <p className="fin-aviso">Não consegui carregar as alterações.</p>}
      {!erro && acoes.length === 0 && <p style={{ color: '#64748b', fontSize: 14 }}>Nenhuma alteração por aqui ainda.</p>}
      {acoes.map((a) => (
        <article key={a.id} style={{ padding: '12px 0', borderTop: '1px solid #f1f5f9', fontSize: 14, overflowWrap: 'anywhere' }}>
          <strong style={{ display: 'block', color: '#0f172a' }}>{a.titulo}</strong>
          {a.mudancas.map((m) => (
            <span key={m.campo} style={{ display: 'block', marginTop: 4, color: '#334155' }}>{m.campo}: <s style={{ color: '#64748b' }}>{m.de}</s> → <b>{m.para}</b></span>
          ))}
          {a.outros.length > 0 && (
            <details style={{ marginTop: 4, color: '#475569' }}>
              <summary style={{ cursor: 'pointer', fontSize: 13 }}>Também mudou ({a.outros.length})</summary>
              {a.outros.map((o, i) => <span key={i} style={{ display: 'block', margin: '4px 0 0 14px', fontSize: 13 }}>{o}</span>)}
            </details>
          )}
          <span style={{ display: 'block', marginTop: 4, fontSize: 13, color: '#64748b' }}>Por <b style={{ color: '#334155' }}>{a.autor.nome}</b> ({a.autor.papel}) · {quandoFoi(a.quando)}</span>
        </article>
      ))}
      {!fim && !erro && <button type="button" className="ui-btn ui-btn-ghost" style={{ marginTop: 12 }} onClick={mais}>Ver mais antigas</button>}
    </div>
  )
}
