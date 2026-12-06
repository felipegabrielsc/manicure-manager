// src/pages/AgendamentoPublico.jsx
import { useState, useEffect, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { Clock, User, Scissors, Phone, Send, CheckCircle, Lock, Calendar, Users } from 'lucide-react'
import toast, { Toaster } from 'react-hot-toast'
import {
  fetchPublicAgenda,
  generateAvailableSlots,
  validateBookingSlot,
  staffWorksOn,
} from '../utils/scheduling'
import { toDateInputValue } from '../utils/dates'
import { msgPedidoPublico } from '../utils/bookingMessages'
import { computeDeposit, pixCopyText } from '../utils/deposit'
import { waMeUrl } from '../utils/whatsapp'
import { formatarDuracao, formatarPrecoServico, resumoServicos } from '../utils/serviceBundle'

const MAX_SERVICOS = 5

function rpcAntiga(error) {
  return /could not find the function|PGRST202|schema cache/i.test(error?.message || '')
}

export default function AgendamentoPublico() {
  const { userId } = useParams()

  const [etapa, setEtapa] = useState(1)
  const [loading, setLoading] = useState(false)
  const [agendaAberta, setAgendaAberta] = useState(null)

  const [servicos, setServicos] = useState([])
  const [equipe, setEquipe] = useState([])
  const [salaoPhone, setSalaoPhone] = useState('')
  const [businessName, setBusinessName] = useState('')

  const [nome, setNome] = useState('')
  const [phone, setPhone] = useState('')
  const [servicosIds, setServicosIds] = useState([])
  const [staffId, setStaffId] = useState('')
  const [data, setData] = useState('')
  const [horaSelecionada, setHoraSelecionada] = useState('')
  const [cupomCodigo, setCupomCodigo] = useState('')
  const [slotsDisponiveis, setSlotsDisponiveis] = useState([])
  const [carregandoSlots, setCarregandoSlots] = useState(false)
  const [esperaEnviada, setEsperaEnviada] = useState(false)
  const [pedidoStatus, setPedidoStatus] = useState('PENDENTE')
  const [profissionalPedido, setProfissionalPedido] = useState('')
  const [perfilSinal, setPerfilSinal] = useState(null)

  const selecionados = useMemo(
    () => servicosIds.map(id => servicos.find(s => String(s.id) === String(id))).filter(Boolean),
    [servicosIds, servicos],
  )
  const pacote = useMemo(() => resumoServicos(selecionados), [selecionados])
  const profissional = equipe.find(p => String(p.id) === String(staffId)) || null

  useEffect(() => {
    async function init() {
      try {
        const agenda = await fetchPublicAgenda(supabase, userId, new Date())
        const perfil = agenda.profile

        if (!agenda.ok || perfil?.booking_active === false) {
          setAgendaAberta(false)
          return
        }

        setAgendaAberta(true)
        setSalaoPhone(perfil?.whatsapp || '')
        setBusinessName(perfil?.business_name || 'nosso espaço')
        setPerfilSinal(perfil)
        setServicos(agenda.services || [])
        setEquipe(agenda.staff || [])
      } catch (err) {
        console.error(err)
        setAgendaAberta(false)
      }
    }
    init()
  }, [userId])

  useEffect(() => {
    if (!data || servicosIds.length === 0 || !userId) {
      setSlotsDisponiveis([])
      setHoraSelecionada('')
      return
    }

    let cancelado = false
    async function loadSlots() {
      setCarregandoSlots(true)
      const dateObj = new Date(`${data}T12:00:00`)
      const ctx = await fetchPublicAgenda(supabase, userId, dateObj)
      const equipeDia = ctx.staff || []
      const escolhida = equipeDia.find(p => String(p.id) === String(staffId))

      let slots = []
      if (!escolhida || staffWorksOn(escolhida, dateObj)) {
        slots = generateAvailableSlots({
          date: dateObj,
          durationMinutes: pacote.duracao,
          pauseStartMinutes: pacote.pausaInicio,
          pauseMinutes: pacote.pausa,
          businessHours: ctx.businessHours,
          appointments: ctx.appointments,
          blockedSlots: ctx.blockedSlots,
          staffId: escolhida ? escolhida.id : null,
          staffCandidates: escolhida ? null : equipeDia,
        })
      }

      if (cancelado) return
      setSlotsDisponiveis(slots)
      setHoraSelecionada('')
      setCarregandoSlots(false)
    }

    loadSlots()
    return () => { cancelado = true }
  }, [data, servicosIds, staffId, userId, pacote.duracao, pacote.pausaInicio, pacote.pausa])

  const handlePhone = (e) => {
    let v = e.target.value.replace(/\D/g, '').slice(0, 11)
    if (v.length > 2) v = `(${v.slice(0, 2)}) ${v.slice(2)}`
    if (v.length > 9) v = `${v.slice(0, 10)}-${v.slice(10)}`
    setPhone(v)
  }

  function alternarServico(id) {
    setServicosIds(prev => {
      const tem = prev.some(x => String(x) === String(id))
      if (tem) return prev.filter(x => String(x) !== String(id))
      if (prev.length >= MAX_SERVICOS) {
        toast.error(`Escolha no máximo ${MAX_SERVICOS} serviços`)
        return prev
      }
      return [...prev, id]
    })
  }

  async function avancarParaValidacao(e) {
    e.preventDefault()
    if (!nome || !phone || servicosIds.length === 0 || !data || !horaSelecionada) return toast.error('Preencha tudo e escolha um horário')
    if (phone.length < 14) return toast.error('WhatsApp inválido')

    setLoading(true)

    const ctx = await fetchPublicAgenda(supabase, userId, new Date(horaSelecionada))
    if (!ctx.ok || ctx.profile?.booking_active === false) {
      setLoading(false)
      setAgendaAberta(false)
      return toast.error('A agenda acabou de ser fechada.')
    }

    const startTime = new Date(horaSelecionada)
    const validation = validateBookingSlot({
      startTime,
      durationMinutes: pacote.duracao,
      pauseStartMinutes: pacote.pausaInicio,
      pauseMinutes: pacote.pausa,
      businessHours: ctx.businessHours,
      appointments: ctx.appointments,
      blockedSlots: ctx.blockedSlots,
      staffId: profissional ? profissional.id : null,
      staffCandidates: profissional ? null : (ctx.staff || []),
    })

    if (!validation.valid) {
      setLoading(false)
      return toast.error(validation.reason)
    }

    if (cupomCodigo) {
      const { data: cupom } = await supabase.rpc('validar_cupom', { p_user_id: userId, p_code: cupomCodigo })
      if (!cupom?.valid) {
        setLoading(false)
        return toast.error(cupom?.reason || 'Cupom inválido')
      }
    }

    const ids = servicosIds.map(String)
    const payload = {
      p_salon: userId,
      p_servico: ids[0],
      p_quando: startTime.toISOString(),
      p_nome: nome,
      p_whatsapp: phone,
      p_staff: profissional ? String(profissional.id) : null,
      p_servicos: ids,
    }
    if (cupomCodigo.trim()) payload.p_cupom = cupomCodigo.trim()

    let { data: result, error } = await supabase.rpc('marcar_horario_site', payload)

    // Banco ainda sem a 048: a versão antiga só aceita um serviço e sem profissional.
    if (error && rpcAntiga(error) && ids.length === 1 && !profissional) {
      const { p_staff: _s, p_servicos: _v, ...antigo } = payload
      const retry = await supabase.rpc('marcar_horario_site', antigo)
      result = retry.data
      error = retry.error
    }

    if (error || !result?.ok) {
      setLoading(false)
      if (error) console.error(error)
      return toast.error(result?.reason || 'Não foi possível agendar agora. Tente de novo em instantes.')
    }

    setPedidoStatus(result.status || 'PENDENTE')
    setProfissionalPedido(result.staff_name || '')
    setLoading(false)
    setEtapa(2)
  }

  function abrirWhatsAppPedido() {
    const dataFinal = new Date(horaSelecionada)
    const preco = pacote.preco > 0
      ? (pacote.variavel ? `a partir de R$ ${pacote.preco.toFixed(2)}` : `R$ ${pacote.preco.toFixed(2)}`)
      : null
    const msg = msgPedidoPublico({
      nome,
      negocio: businessName,
      start: dataFinal,
      servico: profissionalPedido ? `${pacote.nomes} com ${profissionalPedido}` : pacote.nomes,
      preco,
      status: pedidoStatus,
    })
    const url = waMeUrl(salaoPhone, msg)
    if (url) window.open(url, '_blank')
    setEtapa(3)
  }

  async function entrarEspera() {
    if (!nome || phone.length < 14) return toast.error('Preencha nome e WhatsApp')
    const { data: result, error } = await supabase.rpc('entrar_lista_espera', {
      p_user_id: userId,
      p_name: nome,
      p_phone: phone,
      p_service_id: servicosIds[0] || null,
      p_preferred_date: data || null,
      p_note: pacote.itens.length > 1 ? `Serviços: ${pacote.nomes}` : null,
    })
    if (error || !result?.ok) {
      if (error) console.error(error)
      return toast.error(result?.reason || 'Não foi possível entrar na lista de espera agora.')
    }
    setEsperaEnviada(true)
    toast.success('Você entrou na lista de espera!')
  }

  const minDate = toDateInputValue()
  const sinalPublico = computeDeposit(pacote.preco, perfilSinal?.deposit_mode, perfilSinal?.deposit_value)
  const naoAtendeNoDia = data && profissional && !staffWorksOn(profissional, new Date(`${data}T12:00:00`))

  if (agendaAberta === null) {
    return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666' }}>Carregando agenda...</div>
  }

  if (agendaAberta === false) {
    return (
      <div style={{ minHeight: '100vh', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
        <div className="ui-card" style={{ padding: '40px', textAlign: 'center', maxWidth: '400px' }}>
          <div style={{ background: '#fee2e2', width: '80px', height: '80px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
            <Lock size={40} color="#dc2626" />
          </div>
          <h2 style={{ color: '#991b1b', margin: '0 0 10px 0' }}>Agenda Fechada</h2>
          <p style={{ color: '#666', lineHeight: '1.5' }}>No momento não estamos recebendo novos agendamentos pelo site.</p>
        </div>
      </div>
    )
  }

  if (etapa === 3) {
    return (
      <div className="public-book" style={{ textAlign: 'center', padding: '50px 20px' }}>
        <CheckCircle size={80} color="#16a34a" style={{ margin: '0 auto' }} />
        <h1 style={{ color: '#16a34a' }}>{pedidoStatus === 'AGENDADO' ? 'Horário confirmado' : 'Pedido enviado'}</h1>
        <p style={{ color: '#64748b', maxWidth: 360, margin: '0 auto' }}>
          {pedidoStatus === 'AGENDADO'
            ? 'Seu horário já está confirmado. Se quiser, avise no WhatsApp.'
            : <>Aguarde a confirmação no WhatsApp. Até lá o horário fica como <strong>pendente</strong>.</>}
        </p>
      </div>
    )
  }

  return (
    <div className="public-book">
      <Toaster position="top-center" />
      <div className="ui-card" style={{ maxWidth: '500px', margin: '0 auto', overflow: 'hidden' }}>
        <div style={{ background: '#2563eb', padding: '20px', color: 'white', textAlign: 'center' }}>
          <h2 style={{ margin: 0 }}>Agendar com {businessName}</h2>
        </div>

        {etapa === 1 ? (
          <form onSubmit={avancarParaValidacao} style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div><label style={lbl}><User size={16} /> Seu Nome</label><input required value={nome} onChange={e => setNome(e.target.value)} style={inp} placeholder="Nome Completo" /></div>
            <div><label style={lbl}><Phone size={16} /> Seu WhatsApp</label><input required value={phone} onChange={handlePhone} style={inp} placeholder="(00) 00000-0000" inputMode="numeric" /></div>

            <div>
              <label style={lbl}><Scissors size={16} /> Serviços</label>
              <p style={{ margin: '0 0 8px', fontSize: '13px', color: '#64748b' }}>Pode escolher mais de um (até {MAX_SERVICOS}).</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {servicos.map(s => {
                  const marcado = servicosIds.some(x => String(x) === String(s.id))
                  return (
                    <label key={s.id} style={{ ...cardServico, borderColor: marcado ? '#2563eb' : '#cbd5e1', background: marcado ? '#eff6ff' : 'white' }}>
                      <input type="checkbox" checked={marcado} onChange={() => alternarServico(s.id)} style={{ width: 18, height: 18 }} />
                      <span style={{ flex: 1 }}>
                        <strong style={{ display: 'block' }}>{s.name}</strong>
                        <span style={{ fontSize: '13px', color: '#64748b' }}>{formatarPrecoServico(s)} · {formatarDuracao(s.duration_minutes)}</span>
                      </span>
                    </label>
                  )
                })}
                {servicos.length === 0 && <p style={{ color: '#64748b', fontSize: '14px' }}>Nenhum serviço disponível no momento.</p>}
              </div>
              {selecionados.length > 0 && (
                <p style={{ margin: '10px 0 0', fontSize: '14px', color: '#0f172a' }}>
                  Total: <strong>{pacote.variavel ? 'a partir de ' : ''}R$ {pacote.preco.toFixed(2)}</strong> · {formatarDuracao(pacote.duracao)}
                  {pacote.variavel && <span style={{ display: 'block', fontSize: '12px', color: '#64748b' }}>O valor final depende do comprimento e do volume. Confirmado no atendimento.</span>}
                </p>
              )}
            </div>

            {equipe.length > 0 && (
              <div>
                <label style={lbl}><Users size={16} /> Profissional</label>
                <select value={staffId} onChange={e => setStaffId(e.target.value)} style={inp}>
                  <option value="">Qualquer profissional</option>
                  {equipe.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}

            {sinalPublico > 0 && (
              <div style={{ background: '#f0fdfa', border: '1px solid #99f6e4', borderRadius: '10px', padding: '12px', fontSize: '13px', color: '#115e59' }}>
                <strong>Sinal PIX: R$ {sinalPublico.toFixed(2)}</strong>
                <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                  {pixCopyText({ pixKey: perfilSinal?.pix_key, amount: sinalPublico, businessName })}
                </p>
                <p style={{ margin: '8px 0 0' }}>Envie o comprovante no WhatsApp. O sinal é confirmado na agenda.</p>
              </div>
            )}
            <div>
              <label style={lbl}><Calendar size={16} /> Data</label>
              <input required type="date" min={minDate} value={data} onChange={e => setData(e.target.value)} style={inp} />
            </div>
            <div>
              <label style={lbl}>Cupom (opcional)</label>
              <input placeholder="Código promocional" value={cupomCodigo} onChange={e => setCupomCodigo(e.target.value.toUpperCase())} style={inp} />
            </div>
            {data && servicosIds.length > 0 && (
              <div>
                <label style={lbl}><Clock size={16} /> Horários disponíveis</label>
                {carregandoSlots ? (
                  <p style={{ color: '#64748b', fontSize: '14px' }}>Carregando horários...</p>
                ) : slotsDisponiveis.filter(s => !s.disabled).length === 0 ? (
                  <div>
                    <p style={{ color: '#dc2626', fontSize: '14px' }}>
                      {naoAtendeNoDia
                        ? `${profissional.name} não atende neste dia. Escolha outra data ou "Qualquer profissional".`
                        : 'Nenhum horário livre nesta data.'}
                    </p>
                    {esperaEnviada ? (
                      <p style={{ color: '#16a34a', fontSize: '14px' }}>Você já está na lista de espera. Avisamos no WhatsApp quando abrir um horário.</p>
                    ) : (
                      <button type="button" onClick={entrarEspera} style={{ ...btn, background: '#0f172a', fontSize: '15px' }}>Entrar na lista de espera</button>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                    {slotsDisponiveis.map(slot => (
                      <button
                        key={slot.value}
                        type="button"
                        disabled={slot.disabled}
                        onClick={() => !slot.disabled && setHoraSelecionada(slot.value)}
                        style={{
                          padding: '10px 6px',
                          borderRadius: '8px',
                          border: horaSelecionada === slot.value ? '2px solid #2563eb' : '1px solid #cbd5e1',
                          background: slot.kind === 'busy' ? '#f1f5f9' : (horaSelecionada === slot.value ? '#eff6ff' : 'white'),
                          color: slot.disabled ? '#94a3b8' : '#1e293b',
                          fontWeight: horaSelecionada === slot.value ? 'bold' : 'normal',
                          cursor: slot.disabled ? 'not-allowed' : 'pointer',
                          fontSize: slot.kind === 'free' ? '14px' : '11px',
                          textDecoration: slot.kind === 'busy' ? 'line-through' : 'none',
                        }}
                      >
                        {slot.kind === 'busy' ? `${slot.label} ocupado` : slot.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0 }}>
              O horário só fica confirmado depois do aceite do salão. Até lá ele aparece como pendente.
            </p>
            <button type="submit" disabled={loading || !horaSelecionada} className="ui-btn ui-btn-primary" style={{ width: '100%', opacity: loading || !horaSelecionada ? 0.6 : 1 }}>
              {loading ? 'Verificando...' : 'Continuar'}
            </button>
          </form>
        ) : (
          <div style={{ padding: '30px 20px', textAlign: 'center' }}>
            <h3 style={{ color: pedidoStatus === 'AGENDADO' ? '#166534' : '#b45309' }}>
              {pedidoStatus === 'AGENDADO' ? 'Horário confirmado' : 'Pedido na agenda'}
            </h3>
            {profissionalPedido && <p style={{ color: '#334155', margin: '0 0 8px' }}>Com <strong>{profissionalPedido}</strong>.</p>}
            <p style={{ color: '#666', marginBottom: '16px' }}>
              {pedidoStatus === 'AGENDADO'
                ? 'O horário já está confirmado. Se quiser, avise no WhatsApp. Não precisa de código.'
                : 'O pedido já está na agenda. Se quiser, avise no WhatsApp. Não precisa de código.'}
            </p>
            <button onClick={abrirWhatsAppPedido} className="ui-btn" style={{ background: '#16a34a', color: 'white', width: '100%' }}>
              <Send size={20} /> Avisar no WhatsApp
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

const lbl = { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 'bold', marginBottom: '5px', color: '#333' }
const inp = { width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #ccc', fontSize: '16px', boxSizing: 'border-box' }
const btn = { width: '100%', padding: '15px', borderRadius: '8px', border: 'none', background: '#2563eb', color: 'white', fontWeight: 'bold', fontSize: '18px', cursor: 'pointer' }
const cardServico = { display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: '10px', cursor: 'pointer' }
