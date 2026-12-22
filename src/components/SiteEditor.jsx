import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, Crown, Eye, EyeOff, Palette } from 'lucide-react'
import { supabase } from '../supabaseClient'
import { ANIMACOES, CAPAS, FONTES, GALERIAS, INTENSIDADES, PALETAS, SECOES, VELOCIDADES, normalizarSite } from '../utils/siteTema'
import SiteSalao from './site/SiteSalao'
import Ajuda from './Ajuda'

const EXEMPLO = { total: 1, average: 5, items: [{ id: 0, author_name: 'Exemplo', rating: 5, comment: 'As avaliações de quem você atender aparecem aqui.', created_at: '2026-01-15T12:00:00Z' }] }

function Escolha({ titulo, opcoes, valor, onChange }) {
  return (
    <fieldset style={{ border: 'none', padding: 0, margin: '0 0 14px' }}>
      <legend style={rotulo}>{titulo}</legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {Object.entries(opcoes).map(([id, op]) => (
          <button key={id} type="button" aria-pressed={valor === id} onClick={() => onChange(id)} style={{ ...chip, ...(valor === id ? chipOn : {}) }}>{op.nome || op}</button>
        ))}
      </div>
    </fieldset>
  )
}

/** Aparência da página pública com prévia ao vivo. O salvar é o da tela de Configurações. */
export default function SiteEditor({ userId, site, onChange, pro, perfil, fotos }) {
  const [extra, setExtra] = useState({ services: [], reviews: null })

  useEffect(() => {
    let vivo = true
    supabase.rpc('get_perfil_publico', { p_user_id: userId }).then(({ data }) => {
      if (vivo && data?.ok) setExtra({ services: data.services || [], reviews: data.reviews })
    })
    return () => { vivo = false }
  }, [userId])

  const mudar = (campo) => (valor) => onChange({ ...site, [campo]: valor })
  function mover(i, passo) {
    const secoes = [...site.secoes]
    ;[secoes[i], secoes[i + passo]] = [secoes[i + passo], secoes[i]]
    mudar('secoes')(secoes)
  }

  return (
    <div id="card-aparencia" style={{ background: 'white', padding: 20, borderRadius: 12, border: '1px solid #ddd', marginBottom: 20 }}>
      <h3 style={{ marginTop: 0, color: '#7c3aed', display: 'flex', alignItems: 'center', gap: 10 }}><Palette size={20} /> Aparência da sua página</h3>
      <Ajuda style={{ margin: '0 0 16px' }}>As cores valem também na tela em que a cliente marca o horário. A prévia muda na hora; para quem visita, só muda depois de salvar.</Ajuda>

      <div className="site-editor">
        <div style={{ minWidth: 0 }}>
          <fieldset style={{ border: 'none', padding: 0, margin: '0 0 16px' }}>
            <legend style={rotulo}>Cores prontas</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(PALETAS).map(([id, p]) => {
                const on = site.paleta === id && !(pro && site.cor)
                return (
                  <button key={id} type="button" aria-pressed={on} onClick={() => onChange({ ...site, paleta: id, cor: '' })} style={{ ...chip, ...(on ? chipOn : {}), display: 'flex', alignItems: 'center', gap: 6 }}>
                    <i style={{ width: 18, height: 18, borderRadius: '50%', background: `linear-gradient(135deg, ${p.cor}, ${p.cor2})` }} /> {p.nome}
                  </button>
                )
              })}
            </div>
          </fieldset>

          {!pro && (
            <div style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#78350f', borderRadius: 12, padding: 14, margin: '0 0 16px', fontSize: 14, lineHeight: 1.5 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Crown size={17} /> Do plano Pro</strong>
              Experimente à vontade: a prévia mostra como fica. No seu plano, a página publicada usa a logo, a capa, as fotos e as cores prontas. <Link to="/planos" style={{ color: '#92400e', fontWeight: 700 }}>Ver planos</Link>
            </div>
          )}

          <div style={{ marginBottom: 14 }}>
            <label htmlFor="site-cor" style={rotulo}>Cor da sua marca</label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <input id="site-cor" type="color" value={site.cor || PALETAS[site.paleta].cor} onChange={(e) => mudar('cor')(e.target.value)} style={{ width: 56, height: 44, padding: 2, borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer' }} />
              {site.cor && <button type="button" style={chip} onClick={() => mudar('cor')('')}>Voltar para {PALETAS[site.paleta].nome}</button>}
            </div>
            <Ajuda>Cores muito claras são escurecidas para o texto continuar legível.</Ajuda>
          </div>
          <Escolha titulo="Letra" opcoes={FONTES} valor={site.fonte} onChange={mudar('fonte')} />
          <Escolha titulo="Topo da página" opcoes={CAPAS} valor={site.capa} onChange={mudar('capa')} />
          <Escolha titulo="Animação de fundo" opcoes={ANIMACOES} valor={site.animacao} onChange={mudar('animacao')} />
          {site.animacao !== 'nenhuma' && (
            <>
              <Escolha titulo="Quantidade" opcoes={INTENSIDADES} valor={site.intensidade} onChange={mudar('intensidade')} />
              <Escolha titulo="Velocidade" opcoes={VELOCIDADES} valor={site.velocidade} onChange={mudar('velocidade')} />
              <Ajuda style={{ margin: '-6px 0 14px' }}>Quem desliga animações no aparelho vê o fundo parado.</Ajuda>
            </>
          )}
          <Escolha titulo="Galeria de fotos" opcoes={GALERIAS} valor={site.galeria} onChange={mudar('galeria')} />
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="site-frase" style={rotulo}>Frase abaixo do nome</label>
            <input id="site-frase" maxLength={90} value={site.frase} onChange={(e) => mudar('frase')(e.target.value)} placeholder="Ex.: Cor e corte com hora marcada" style={campo} />
          </div>
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="site-botao" style={rotulo}>Texto do botão de agendar</label>
            <input id="site-botao" maxLength={28} value={site.botao} onChange={(e) => mudar('botao')(e.target.value)} placeholder="Agendar horário" style={campo} />
          </div>
          <span style={rotulo}>Ordem das partes da página</span>
          {site.secoes.map((s, i) => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0', borderTop: '1px solid #f1f5f9' }}>
              <span style={{ flex: 1, fontSize: 14, color: s.on ? '#0f172a' : '#64748b', textDecoration: s.on ? 'none' : 'line-through' }}>{SECOES[s.id]}</span>
              <button type="button" style={mini} aria-label={`${s.on ? 'Esconder' : 'Mostrar'} ${SECOES[s.id]}`} onClick={() => mudar('secoes')(site.secoes.map((x) => (x.id === s.id ? { ...x, on: !x.on } : x)))}>{s.on ? <Eye size={17} /> : <EyeOff size={17} />}</button>
              <button type="button" style={mini} disabled={i === 0} aria-label={`Subir ${SECOES[s.id]}`} onClick={() => mover(i, -1)}><ArrowUp size={17} /></button>
              <button type="button" style={mini} disabled={i === site.secoes.length - 1} aria-label={`Descer ${SECOES[s.id]}`} onClick={() => mover(i, 1)}><ArrowDown size={17} /></button>
            </div>
          ))}
        </div>

        <div className="site-previa" role="region" aria-label="Prévia da página" tabIndex={0}>
          <SiteSalao previa salaoId={userId} perfil={perfil} servicos={extra.services} avaliacoes={extra.reviews?.total ? extra.reviews : EXEMPLO}
            fotos={fotos.map((f) => ({ id: f.id, url: f.public_url, extra_url: f.extra_url, kind: f.kind, caption: f.caption }))} site={normalizarSite(site, { pro: true })} />
        </div>
      </div>
    </div>
  )
}

const rotulo = { display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6, padding: 0, color: '#334155' }
const chip = { padding: '9px 13px', minHeight: 40, borderRadius: 999, border: '1px solid #cbd5e1', background: 'white', color: '#334155', cursor: 'pointer', fontSize: 14 }
const chipOn = { border: '1px solid #7c3aed', background: '#f5f3ff', color: '#5b21b6', fontWeight: 700 }
const campo = { width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }
const mini = { width: 40, height: 40, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8, border: '1px solid #e2e8f0', background: 'white', cursor: 'pointer', color: '#334155' }
