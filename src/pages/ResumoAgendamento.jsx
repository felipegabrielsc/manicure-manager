// src/pages/ResumoAgendamento.jsx
// "Meu horário": o link que a cliente recebe. Abre sem login: o token aleatório (045)
// é a chave. Mostra o horário, põe na agenda do celular e, dentro do prazo do
// salão (050), deixa cancelar ou remarcar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import toast, { Toaster } from 'react-hot-toast'
import { Calendar, CalendarClock, CheckCircle2, Clock, Download, MapPin, MessageCircle, Sparkles, User, XCircle } from 'lucide-react'
import { supabase } from '../supabaseClient'
import { fetchPublicAgenda } from '../utils/scheduling'
import { waMeUrl } from '../utils/whatsapp'
import { formatarDuracao } from '../utils/serviceBundle'
import {
  arquivoIcs, dataPorExtenso, horaCurta, linkGoogleAgenda, linkMapa, regrasDoLink, textoPrazo,
  maiuscula,
} from '../utils/publicBooking'
import DayStrip from '../components/booking/DayStrip'
import SlotPicker from '../components/booking/SlotPicker'
import { useDisponibilidade } from '../components/booking/useDisponibilidade'
import { useMarca } from '../components/site/useMarca'
import '../components/booking/booking.css'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const STATUS = {
  AGENDADO: { titulo: 'Horário confirmado', cor: '#15803d', fundo: '#dcfce7', Icone: CheckCircle2 },
  PENDENTE: { titulo: 'Aguardando confirmação', cor: '#b45309', fundo: '#fef3c7', Icone: Clock },
  CONCLUIDO: { titulo: 'Atendimento concluído', cor: '#334155', fundo: '#f1f5f9', Icone: CheckCircle2 },
  CANCELADO: { titulo: 'Horário cancelado', cor: '#b91c1c', fundo: '#fee2e2', Icone: XCircle },
  FALTOU: { titulo: 'Horário não realizado', cor: '#b91c1c', fundo: '#fee2e2', Icone: XCircle },
}

async function buscarResumo(token) {
  const { data, error } = await supabase.rpc('get_resumo_publico', { p_token: token })
  if (error) console.error(error)
  return !error && data?.ok ? data : null
}

function baixarIcs(conteudo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'horario.ics'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function ResumoAgendamento() {
  const { id } = useParams()
  const token = UUID.test(String(id)) ? id : null

  const [ag, setAg] = useState(null)
  const [carregando, setCarregando] = useState(Boolean(token))
  const [modo, setModo] = useState('ver') // ver | cancelar | remarcar
  const painelRef = useRef(null)
  // Hora de referência fixa por visita: a render não pode chamar Date.now().
  const [agora] = useState(() => Date.now())

  // No celular o painel abre abaixo do cartão, fora da tela: leva a cliente até ele.
  useEffect(() => {
    if (modo === 'ver' || !painelRef.current) return
    painelRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [modo])
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [agenda, setAgenda] = useState(null) // contexto público do salão para remarcar
  const [horaEscolhida, setNovaHora] = useState('')

  const aplicarResumo = useCallback((resumo) => {
    setAg(resumo)
    setCarregando(false)
  }, [])

  const carregar = useCallback(async () => {
    if (!token) return
    aplicarResumo(await buscarResumo(token))
  }, [token, aplicarResumo])

  useEffect(() => {
    if (!token) return
    let vivo = true
    buscarResumo(token).then(resumo => { if (vivo) aplicarResumo(resumo) })
    return () => { vivo = false }
  }, [token, aplicarResumo])

  const cores = useMarca(ag?.salon_id)

  useEffect(() => {
    document.title = ag?.business_name ? `Meu horário · ${ag.business_name}` : 'Meu horário'
  }, [ag])

  // Remarcar: carrega expediente, regras e equipe do salão.
  useEffect(() => {
    if (modo !== 'remarcar' || !ag?.salon_id || agenda) return
    fetchPublicAgenda(supabase, ag.salon_id, new Date()).then(ctx => {
      if (ctx.ok) setAgenda(ctx)
      else toast.error('Não consegui abrir a agenda agora.')
    })
  }, [modo, ag, agenda])

  const regras = useMemo(() => regrasDoLink(agenda?.profile || {}), [agenda])
  const profissional = useMemo(() => {
    if (!ag?.staff_id || !agenda) return null
    return (agenda.staff || []).find(p => String(p.id) === String(ag.staff_id)) || { id: ag.staff_id, name: ag.staff_name, work_days: null }
  }, [ag, agenda])
  const duracao = Number(ag?.services?.duration_minutes) || 60
  const proprio = useMemo(() => (ag ? { inicio: ag.start_time, duracaoMin: duracao, staffId: ag.staff_id || null } : null), [ag, duracao])

  const disp = useDisponibilidade({
    salonId: ag?.salon_id,
    businessHours: agenda?.businessHours || [],
    regras,
    duracao,
    pausaInicio: ag?.pause_start_minutes ?? null,
    pausa: ag?.pause_minutes ?? null,
    profissional,
    equipe: profissional ? [] : (agenda?.staff || []),
    proprio,
    ativo: modo === 'remarcar' && Boolean(agenda),
  })

  // Só vale se ainda está entre os horários livres do dia mostrado.
  const novaHora = disp.slots.some(s => s.value === horaEscolhida) ? horaEscolhida : ''

  async function cancelar() {
    setSalvando(true)
    const { data, error } = await supabase.rpc('cancelar_pelo_cliente', { p_token: token, p_motivo: motivo.trim() || null })
    setSalvando(false)
    if (error || !data?.ok) {
      if (error) console.error(error)
      return toast.error(data?.reason || 'Não foi possível cancelar agora.')
    }
    toast.success('Horário cancelado.')
    setModo('ver')
    carregar()
  }

  async function remarcar() {
    if (!novaHora) return
    setSalvando(true)
    const { data, error } = await supabase.rpc('remarcar_pelo_cliente', { p_token: token, p_quando: new Date(novaHora).toISOString() })
    setSalvando(false)
    if (error || !data?.ok) {
      if (error) console.error(error)
      toast.error(data?.reason || 'Não foi possível remarcar agora.')
      disp.recarregar()
      return
    }
    toast.success(data.status === 'AGENDADO' ? 'Horário remarcado!' : 'Pedido de remarcação enviado.')
    setModo('ver')
    setNovaHora('')
    setAgenda(null)
    carregar()
  }

  if (carregando) return <div className="bk bk-center"><p style={{ color: '#64748b' }}>Carregando seu horário...</p></div>

  if (!ag) {
    return (
      <div className="bk bk-center">
        <div className="bk-card">
          <h2 style={{ marginTop: 0 }}>Horário não encontrado</h2>
          <p style={{ color: '#64748b', margin: 0 }}>Confira se o link está completo. Se o problema continuar, fale com o salão.</p>
        </div>
      </div>
    )
  }

  const inicio = new Date(ag.start_time)
  const st = STATUS[ag.status] || STATUS.PENDENTE
  const ativo = ['AGENDADO', 'PENDENTE'].includes(ag.status)
  const passou = inicio.getTime() < agora
  const mapa = linkMapa(ag.address)
  const servico = ag.services?.name || 'Atendimento'
  const evento = {
    titulo: `${servico}${ag.business_name ? ` · ${ag.business_name}` : ''}`,
    inicio,
    duracaoMin: duracao,
    local: ag.address || '',
    detalhes: [ag.staff_name ? `Com ${ag.staff_name}` : null, window.location.href].filter(Boolean).join('\n'),
    uid: token,
  }
  const zap = waMeUrl(ag.whatsapp, `Olá! Sobre meu horário de ${dataPorExtenso(inicio)} às ${horaCurta(inicio)} (${servico}).`)
  const prazo = ag.change_deadline ? new Date(ag.change_deadline) : null
  const textoDoPrazo = prazo && prazo > new Date()
    ? `Você pode cancelar ou remarcar até ${dataPorExtenso(prazo)} às ${horaCurta(prazo)}.`
    : null

  return (
    <div className="bk" style={{ ...cores, paddingBottom: 32 }}>
      <Toaster position="top-center" />
      <header className="bk-head">
        <div className="bk-wrap">
          <div className="bk-logo">{ag.logo_url ? <img src={ag.logo_url} alt="" /> : String(ag.business_name || '?').slice(0, 1).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <h1>{ag.business_name || 'Meu horário'}</h1>
            <p>Olá{ag.clients?.name ? `, ${ag.clients.name}` : ''}! Este é o seu horário.</p>
          </div>
        </div>
      </header>

      <main className="bk-wrap">
        <div className="bk-hero" style={{ paddingTop: 20 }}>
          <div className="bk-badge" style={{ background: st.fundo }}><st.Icone size={34} color={st.cor} /></div>
          <h2 style={{ color: st.cor }}>{st.titulo}</h2>
          {ag.status === 'PENDENTE' && <p>O salão ainda vai confirmar. Avisamos por e-mail e WhatsApp.</p>}
        </div>

        <div className="bk-card">
          <div className="bk-row"><Calendar size={18} /><div className="bk-grow"><small>Quando</small><strong>{maiuscula(dataPorExtenso(inicio))} às {horaCurta(inicio)}</strong></div></div>
          <div className="bk-row"><Sparkles size={18} /><div className="bk-grow"><small>Serviço</small><strong>{servico}</strong> <span style={{ color: '#64748b' }}>· {formatarDuracao(duracao)}</span></div></div>
          {ag.staff_name && <div className="bk-row"><User size={18} /><div className="bk-grow"><small>Com</small><strong>{ag.staff_name}</strong></div></div>}
          {ag.address && <div className="bk-row"><MapPin size={18} /><div className="bk-grow"><small>Onde</small>{mapa ? <a href={mapa} target="_blank" rel="noreferrer">{ag.address}</a> : ag.address}</div></div>}
          {Number(ag.agreed_price) > 0 && (
            <div className="bk-total"><span>Valor</span><span>R$ {Number(ag.agreed_price).toFixed(2).replace('.', ',')}</span></div>
          )}
        </div>

        {modo === 'ver' && (
          <div className="bk-actions">
            {ativo && !passou && (
              <div className="bk-actions-row">
                <a className="bk-cta ghost" href={linkGoogleAgenda(evento)} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', justifyContent: 'center' }}>
                  <Calendar size={16} /> Google Agenda
                </a>
                <button type="button" className="bk-cta ghost" style={{ justifyContent: 'center' }} onClick={() => baixarIcs(arquivoIcs(evento))}>
                  <Download size={16} /> iPhone / outros
                </button>
              </div>
            )}
            {ativo && ag.can_reschedule && (
              <button type="button" className="bk-cta full" onClick={() => setModo('remarcar')}><CalendarClock size={18} /> Remarcar</button>
            )}
            {ativo && ag.can_change && (
              <button type="button" className="bk-cta full danger" onClick={() => setModo('cancelar')}><XCircle size={18} /> Cancelar horário</button>
            )}
            {zap && (
              <a className="bk-cta full green" href={zap} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                <MessageCircle size={18} /> Falar com o salão
              </a>
            )}
            {ativo && !passou && (
              <p className="bk-hint" style={{ textAlign: 'center' }}>
                {ag.can_change ? (textoDoPrazo || textoPrazo(null)) : (ag.change_reason || textoPrazo(null))}
              </p>
            )}
            {ag.status !== 'CANCELADO' && (
              <Link className="bk-link" to={`/minha-conta?horario=${token}`} style={{ textAlign: 'center', textDecoration: 'none' }}>
                {ag.status === 'CONCLUIDO' ? 'Avaliar este atendimento' : 'Ver todos os meus horários'}
              </Link>
            )}
            {ag.booking_policy && <div className="bk-note" style={{ marginTop: 4 }}><strong>Política do salão</strong>{'\n'}{ag.booking_policy}</div>}
            {ag.status === 'CANCELADO' && ag.salon_id && (
              <a className="bk-cta full" href={`/agendar/${ag.salon_id}`} style={{ textDecoration: 'none' }}>Marcar outro horário</a>
            )}
          </div>
        )}

        {modo === 'cancelar' && (
          <div ref={painelRef} className="bk-card">
            <strong style={{ display: 'block', marginBottom: 8 }}>Cancelar este horário?</strong>
            <p className="bk-hint" style={{ marginTop: 0 }}>O horário fica livre para outra pessoa e o salão é avisado.</p>
            <div className="bk-field">
              <label htmlFor="mot">Quer contar o motivo? (opcional)</label>
              <textarea id="mot" rows={2} maxLength={200} value={motivo} onChange={e => setMotivo(e.target.value)} />
            </div>
            <div className="bk-actions-row">
              <button type="button" className="bk-cta ghost" onClick={() => setModo('ver')} disabled={salvando}>Voltar</button>
              <button type="button" className="bk-cta danger" onClick={cancelar} disabled={salvando}>{salvando ? 'Cancelando...' : 'Sim, cancelar'}</button>
            </div>
          </div>
        )}

        {modo === 'remarcar' && (
          <div ref={painelRef}>
            <div className="bk-step-title"><h2>Escolha o novo horário</h2></div>
            {!agenda || disp.carregando ? (
              <div className="bk-empty"><p>Procurando horários livres...</p></div>
            ) : disp.porDia.every(d => d.livres === 0) ? (
              <div className="bk-empty"><p>Sem horário livre nos próximos dias. Fale com o salão.</p></div>
            ) : (
              <>
                <DayStrip dias={disp.porDia} selecionado={disp.diaEscolhido} onSelect={disp.setDiaEscolhido} />
                {disp.slots.length > 0
                  ? <SlotPicker slots={disp.slots} selecionado={novaHora} onSelect={setNovaHora} />
                  : <div className="bk-empty"><p>Sem horário livre neste dia.</p></div>}
              </>
            )}
            <div className="bk-actions-row" style={{ marginTop: 16 }}>
              <button type="button" className="bk-cta ghost" onClick={() => { setModo('ver'); setNovaHora('') }} disabled={salvando}>Voltar</button>
              <button type="button" className="bk-cta" onClick={remarcar} disabled={!novaHora || salvando}>
                {salvando ? 'Remarcando...' : novaHora ? `Mudar para ${horaCurta(novaHora)}` : 'Escolha um horário'}
              </button>
            </div>
            {ag.staff_name && <p className="bk-hint" style={{ marginTop: 10 }}>Mostrando os horários de {ag.staff_name}.</p>}
          </div>
        )}
      </main>
    </div>
  )
}
