import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Instagram, MapPin, MessageCircle, Star } from 'lucide-react'
import { formatarDuracao, formatarPrecoServico } from '../../utils/serviceBundle'
import { linkMapa } from '../../utils/publicBooking'
import { variaveisDoSite } from '../../utils/siteTema'
import FundoAnimado from './FundoAnimado'
import './site.css'

const nota = (n) => Number(n).toFixed(1).replace('.', ',')

function Estrelas({ valor, tamanho = 15 }) {
  return (
    <span role="img" aria-label={`${valor} de 5 estrelas`} style={{ whiteSpace: 'nowrap' }}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={tamanho} color="#f59e0b" fill={n <= Math.round(valor) ? '#f59e0b' : 'none'} style={{ verticalAlign: -2 }} />)}
    </span>
  )
}

function Foto({ foto }) {
  if (foto.kind === 'antes_depois' && foto.extra_url) {
    return <span className="par"><img src={foto.extra_url} alt="Antes" loading="lazy" /><img src={foto.url} alt="Depois" loading="lazy" /></span>
  }
  return <img src={foto.url} alt={foto.caption || (foto.kind === 'salao' ? 'Foto do salão' : 'Foto de trabalho')} loading="lazy" />
}

/** A página do salão. previa = dentro do editor: mesma tela, sem sair dela pelos links. */
export default function SiteSalao({ salaoId, perfil, servicos = [], fotos = [], avaliacoes, site, previa = false }) {
  const [aberta, setAberta] = useState(null)
  const zoom = useRef(null)
  const nome = perfil.business_name || 'Agende seu horário'
  const zap = String(perfil.whatsapp || '').replace(/\D/g, '')
  const insta = String(perfil.instagram || '').replace('@', '').trim()
  const total = avaliacoes?.total || 0
  const capa = site.capa === 'dividida' && !perfil.cover_url ? 'cheia' : site.capa
  const anim = { tipo: site.animacao, intensidade: site.intensidade, velocidade: site.velocidade }

  function ampliar(foto) {
    if (previa) return
    setAberta(foto)
    zoom.current?.showModal()
  }

  const secoes = {
    fotos: () => fotos.length > 0 && (
      <section className="sp-card" key="fotos">
        <h2>Trabalhos</h2>
        <div className={`sp-galeria ${site.galeria}`} tabIndex={site.galeria === 'carrossel' ? 0 : undefined}>
          {fotos.map((f) => (
            <button key={f.id} type="button" className="sp-item" onClick={() => ampliar(f)}>
              <Foto foto={f} />
              {(f.caption || f.kind === 'antes_depois') && <span className="sp-leg">{f.caption || 'Antes e depois'}</span>}
            </button>
          ))}
        </div>
      </section>
    ),
    servicos: () => servicos.length > 0 && (
      <section className="sp-card" key="servicos">
        <h2>Serviços</h2>
        {servicos.map((s, i) => (
          <div key={i} className="sp-serv">
            <div><strong>{s.name}</strong><small>{formatarDuracao(s.duration_minutes ?? 60)}</small></div>
            <b>{formatarPrecoServico(s)}</b>
          </div>
        ))}
      </section>
    ),
    avaliacoes: () => total > 0 && (
      <section className="sp-card" key="avaliacoes">
        <h2>O que dizem por aqui</h2>
        <p style={{ marginBottom: 14, color: '#475569', fontSize: 14 }}>
          <strong style={{ fontSize: 24, color: '#0f172a' }}>{nota(avaliacoes.average)}</strong> <Estrelas valor={avaliacoes.average} /> {total} {total === 1 ? 'avaliação' : 'avaliações'} de quem foi atendido
        </p>
        <div className="sp-avs">
          {(avaliacoes.items || []).map((a) => (
            <article key={a.id} className="sp-av">
              <Estrelas valor={a.rating} />
              {a.comment && <p style={{ marginTop: 6 }}>{a.comment}</p>}
              <small style={{ display: 'block', marginTop: 6 }}>{[a.author_name, a.service_name, new Date(a.created_at).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })].filter(Boolean).join(' · ')}</small>
              {a.reply && <p className="resp"><strong>{nome}:</strong> {a.reply}</p>}
            </article>
          ))}
        </div>
      </section>
    ),
    sobre: () => perfil.bio && (
      <section className="sp-card" key="sobre"><h2>Sobre</h2><p style={{ whiteSpace: 'pre-line', lineHeight: 1.6, color: '#475569' }}>{perfil.bio}</p></section>
    ),
    local: () => (perfil.address || insta || zap) && (
      <section className="sp-card" key="local">
        <h2>Onde estamos</h2>
        {perfil.address && <a className="sp-linha" href={linkMapa(perfil.address)} target="_blank" rel="noreferrer"><MapPin size={19} /> {perfil.address}</a>}
        {insta && <a className="sp-linha" href={`https://instagram.com/${encodeURIComponent(insta)}`} target="_blank" rel="noreferrer"><Instagram size={19} /> @{insta}</a>}
        {zap && <a className="sp-linha" href={`https://wa.me/55${zap}?text=${encodeURIComponent(`Olá ${nome}! Vi sua página e gostaria de mais informações.`)}`} target="_blank" rel="noreferrer"><MessageCircle size={19} /> Falar no WhatsApp</a>}
      </section>
    ),
  }

  return (
    <div className="sp" style={variaveisDoSite(site)}>
      <div className="sp-fundo"><FundoAnimado {...anim} /></div>
      <header className={`sp-capa ${capa}`}>
        {capa !== 'simples' && perfil.cover_url && <img className="sp-foto" src={perfil.cover_url} alt="" />}
        {capa === 'cheia' && <span className="sp-veu" />}
        <FundoAnimado {...anim} claro />
        <div className="sp-capa-txt">
          <div className="sp-logo">{perfil.logo_url ? <img src={perfil.logo_url} alt="" /> : nome.trim()[0]?.toUpperCase()}</div>
          <h1>{nome}</h1>
          {site.frase && <p className="sp-frase">{site.frase}</p>}
          {total > 0 && <span className="sp-nota"><Star size={15} color="#f59e0b" fill="#f59e0b" /> {nota(avaliacoes.average)} · {total} {total === 1 ? 'avaliação' : 'avaliações'}</span>}
        </div>
      </header>
      <main className="sp-corpo">
        {site.secoes.filter((s) => s.on).map((s) => secoes[s.id]?.())}
      </main>
      {perfil.booking_active !== false && (
        <div className="sp-fixo">
          <Link className="sp-cta" to={`/agendar/${salaoId}`} onClick={previa ? (e) => e.preventDefault() : undefined}><Calendar size={20} /> {site.botao.trim() || 'Agendar horário'}</Link>
        </div>
      )}
      <dialog ref={zoom} className="sp-zoom" onClose={() => setAberta(null)} onClick={(e) => e.target === zoom.current && zoom.current.close()}>
        {aberta && (
          <>
            <Foto foto={aberta} />
            <footer><span>{aberta.caption || (aberta.kind === 'antes_depois' ? 'Antes e depois' : '')}</span><button type="button" onClick={() => zoom.current.close()}>Fechar</button></footer>
          </>
        )}
      </dialog>
    </div>
  )
}
