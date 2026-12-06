// src/pages/NovoAgendamento.jsx
import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowLeft, Calendar, User, Scissors, CheckCircle, AlertCircle, Save, Clock, X } from 'lucide-react'
import SelectBusca from '../components/SelectBusca'
import toast from 'react-hot-toast'
import { fetchSchedulingContext, generateAvailableSlots } from '../utils/scheduling'
import { formatarDuracao, formatarPrecoServico, resumoServicos } from '../utils/serviceBundle'
import { criarAgendamento } from '../application/appointmentService'

import { calcularDesconto } from '../utils/exportReport'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'
import { toDateInputValue, toLocalDatetimeInput } from '../utils/dates'

export default function NovoAgendamento() {
  const navigate = useNavigate()
  const { profile } = useSessionProfile()
  const [loading, setLoading] = useState(false)
  const [userId, setUserId] = useState(null)

  const [clientes, setClientes] = useState([])
  const [servicos, setServicos] = useState([])
  const [staffList, setStaffList] = useState([])
  const [locations, setLocations] = useState([])

  const [selectedClienteId, setSelectedClienteId] = useState('')
  const [selectedServicoIds, setSelectedServicoIds] = useState([])
  const [precoManual, setPrecoManual] = useState('')
  const [selectedStaffId, setSelectedStaffId] = useState('')
  const [selectedLocationId, setSelectedLocationId] = useState('')
  const [cupomCodigo, setCupomCodigo] = useState('')
  const [cupomAplicado, setCupomAplicado] = useState(null)
  const [dataHora, setDataHora] = useState('')
  const [dataDia, setDataDia] = useState(toDateInputValue())
  const [slots, setSlots] = useState([])
  const [carregandoSlots, setCarregandoSlots] = useState(false)

  useEffect(() => {
    async function fetchDados() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      setUserId(workspaceId(profile, user.id))

      const [{ data: c }, { data: s }, { data: st }, { data: loc }] = await Promise.all([
        supabase.from('clients').select('*').order('name'),
        supabase.from('services').select('*').order('name'),
        supabase.from('staff_members').select('*').eq('active', true).order('name'),
        supabase.from('locations').select('*').eq('active', true).order('name'),
      ])
      setClientes(c || [])
      setServicos((s || []).filter(item => item.active !== false))
      setStaffList(st || [])
      setLocations(loc || [])
      const defaultLoc = loc?.find(l => l.is_default)
      if (defaultLoc) setSelectedLocationId(defaultLoc.id)
      // Profissional logada marca na própria agenda por padrão.
      if (profile?.staff_member_id) setSelectedStaffId(profile.staff_member_id)
    }
    fetchDados()
  }, [profile])

  const clienteSelecionado = clientes.find(c => c.id == selectedClienteId)
  const servicosSelecionados = selectedServicoIds.map(id => servicos.find(s => String(s.id) === String(id))).filter(Boolean)
  const pacote = resumoServicos(servicosSelecionados)
  const selectedServicoId = selectedServicoIds[0] || ''
  const isMensalista = clienteSelecionado?.type === 'MENSALISTA'
  const precoDigitado = parseFloat(String(precoManual).replace(',', '.'))
  const precoPreview = Number.isFinite(precoDigitado) && precoDigitado >= 0 ? precoDigitado : pacote.preco
  const duracaoPreview = pacote.duracao
  const descontoPreview = cupomAplicado && !isMensalista
    ? calcularDesconto(precoPreview, cupomAplicado.discount_type, cupomAplicado.discount_value)
    : 0
  const precoComDesconto = isMensalista ? 0 : Math.max(0, precoPreview - descontoPreview)

  useEffect(() => {
    if (!dataDia || !selectedServicoId || !userId) {
      setSlots([])
      return
    }
    let cancelled = false
    async function loadSlots() {
      setCarregandoSlots(true)
      const dateObj = new Date(`${dataDia}T12:00:00`)
      const ctx = await fetchSchedulingContext(supabase, userId, dateObj)
      const bookable = generateAvailableSlots({
        date: dateObj,
        durationMinutes: duracaoPreview,
        pauseStartMinutes: pacote.pausaInicio,
        pauseMinutes: pacote.pausa,
        businessHours: ctx.businessHours,
        appointments: ctx.appointments,
        blockedSlots: ctx.blockedSlots,
        staffId: selectedStaffId || null,
      })
      if (!cancelled) setSlots(bookable)
      setCarregandoSlots(false)
    }
    loadSlots()
    return () => { cancelled = true }
  }, [dataDia, selectedServicoId, selectedStaffId, userId, duracaoPreview, pacote.pausaInicio, pacote.pausa])

  async function aplicarCupom() {
    if (!cupomCodigo || !userId) return
    const { data, error } = await supabase.rpc('validar_cupom', { p_user_id: userId, p_code: cupomCodigo })
    if (error || !data?.valid) toast.error(data?.reason || 'Cupom inválido')
    else {
      setCupomAplicado(data)
      toast.success('Cupom aplicado!')
    }
  }

  const optionsClientes = clientes.map(c => ({
    id: c.id,
    label: c.name,
    subLabel: c.type === 'MENSALISTA' ? 'Pacote Mensal' : null
  }))

  const optionsServicos = servicos.map(s => ({
    id: s.id,
    label: s.name,
    subLabel: `${formatarPrecoServico(s)} · ${formatarDuracao(s.duration_minutes ?? 60)}`
  }))

  function adicionarServico(id) {
    if (!id) return
    setSelectedServicoIds(prev => (prev.some(x => String(x) === String(id)) || prev.length >= 5) ? prev : [...prev, id])
    setPrecoManual('')
  }

  function removerServico(id) {
    setSelectedServicoIds(prev => prev.filter(x => String(x) !== String(id)))
    setPrecoManual('')
  }

  async function handleSalvar(e) {
    e.preventDefault()

    if (!selectedClienteId || !selectedServicoId || !dataHora) {
      return toast.error('Preencha todos os campos!')
    }

    if (!userId) return toast.error('Usuário não autenticado.')

    setLoading(true)
    const startTime = new Date(dataHora)
    const result = await criarAgendamento(supabase, {
      workspaceId: userId,
      clientId: selectedClienteId,
      serviceId: selectedServicoId,
      startTime,
      durationMinutes: pacote.duracao,
      pauseStartMinutes: pacote.pausaInicio,
      pauseMinutes: pacote.pausa,
      itens: pacote.itens,
      staffId: selectedStaffId || null,
      locationId: selectedLocationId || null,
      agreedPrice: precoComDesconto,
      couponId: cupomAplicado?.coupon_id || null,
      discountApplied: descontoPreview || 0,
      clientName: clienteSelecionado?.name,
    })
    setLoading(false)

    if (!result.ok) {
      toast.error(result.error || 'Erro ao agendar')
    } else {
      toast.success('Agendamento realizado!')
      if (result.avisoCupom) toast(result.avisoCupom, { icon: '⚠️' })
      if (result.avisoItens) toast(result.avisoItens, { icon: '⚠️' })
      navigate('/')
    }
  }

  return (
    <div style={{ paddingBottom: '50px', background: '#eef2f6', minHeight: '100%' }}>
      <div style={{
        background: 'white', padding: '15px 20px',
        position: 'sticky', top: 0, zIndex: 10,
        boxShadow: '0 4px 6px rgba(0,0,0,0.1)',
        display: 'flex', alignItems: 'center', gap: '15px'
      }}>
        <Link to="/" style={{ color: '#000' }}><ArrowLeft size={28} /></Link>
        <h2 style={{ margin: 0, fontSize: '20px', color: '#000' }}>Novo Agendamento</h2>
      </div>

      <div className="page-inner" style={{ padding: '20px' }}>
        <form onSubmit={handleSalvar} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={cardStyle}>
            <div style={labelHeaderStyle}>
              <User size={20} color="#2563eb" />
              <span>Quem é a cliente?</span>
            </div>
            <SelectBusca placeholder="Digite para buscar..." options={optionsClientes} value={selectedClienteId} onChange={setSelectedClienteId} />
            <div style={{ textAlign: 'right' }}>
              <Link to="/clientes" style={{ fontSize: '12px', color: '#2563eb', fontWeight: 'bold', textDecoration: 'none' }}>+ Cadastrar Nova</Link>
            </div>
          </div>

          <div style={cardStyle}>
            <div style={labelHeaderStyle}>
              <Scissors size={20} color="#2563eb" />
              <span>Quais serviços?</span>
            </div>
            {servicosSelecionados.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                {servicosSelecionados.map(s => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#eff6ff', borderRadius: '8px', padding: '8px 10px' }}>
                    <span><strong>{s.name}</strong> <span style={{ fontSize: '12px', color: '#64748b' }}>{formatarPrecoServico(s)} · {formatarDuracao(s.duration_minutes ?? 60)}</span></span>
                    <button type="button" onClick={() => removerServico(s.id)} aria-label={`Tirar ${s.name}`} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626' }}><X size={18} /></button>
                  </div>
                ))}
              </div>
            )}
            <SelectBusca
              placeholder={servicosSelecionados.length ? 'Adicionar outro serviço...' : 'Selecione o serviço...'}
              options={optionsServicos.filter(o => !selectedServicoIds.some(x => String(x) === String(o.id)))}
              value=""
              onChange={adicionarServico}
            />
          </div>

          <div style={cardStyle}>
            <div style={labelHeaderStyle}>
              <Calendar size={20} color="#2563eb" />
              <span>Quando?</span>
            </div>
            <input
              type="date"
              value={dataDia}
              onChange={e => { setDataDia(e.target.value); setDataHora('') }}
              required
              style={inputStyle}
            />
            {selectedServicoId && (
              <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#64748b' }}>
                Duração estimada: {formatarDuracao(duracaoPreview)}{pacote.pausa ? ` (com ${pacote.pausa} min de pausa livre no meio)` : ''}
              </p>
            )}
            {selectedServicoId && (
              <div style={{ marginTop: '12px' }}>
                <div style={{ ...labelHeaderStyle, marginBottom: '8px' }}>
                  <Clock size={18} color="#2563eb" />
                  <span>Horários livres</span>
                </div>
                {carregandoSlots ? (
                  <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>Carregando horários...</p>
                ) : slots.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '13px', color: '#dc2626' }}>Nenhum horário livre neste dia. Confira o expediente em Configurações.</p>
                ) : (
                  <div className="slot-grid">
                    {slots.map(slot => (
                      <button
                        key={slot.value}
                        type="button"
                        disabled={slot.disabled}
                        className={`slot-chip${slot.kind === 'busy' ? ' is-busy' : ''}${dataHora === toLocalDatetimeInput(slot.start) ? ' is-on' : ''}`}
                        onClick={() => !slot.disabled && setDataHora(toLocalDatetimeInput(slot.start))}
                      >
                        {slot.kind === 'busy' ? `${slot.label} ocupado` : slot.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <label style={{ display: 'block', marginTop: '12px', fontSize: '12px', color: '#64748b' }}>Ou escolha data e hora manualmente</label>
            <input type="datetime-local" value={dataHora} onChange={e => { setDataHora(e.target.value); if (e.target.value) setDataDia(e.target.value.slice(0, 10)) }} required style={{ ...inputStyle, marginTop: '6px' }} />
          </div>

          {(staffList.length > 0 || locations.length > 0) && (
            <div style={cardStyle}>
              <div style={labelHeaderStyle}><User size={20} color="#2563eb" /><span>Profissional & Unidade</span></div>
              {locations.length > 0 && (
                <select value={selectedLocationId} onChange={e => setSelectedLocationId(e.target.value)} style={inputStyle}>
                  <option value="">Unidade padrão</option>
                  {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              )}
              {staffList.length > 0 && (
                <select value={selectedStaffId} onChange={e => setSelectedStaffId(e.target.value)} style={{ ...inputStyle, marginTop: '10px' }}>
                  <option value="">Sem profissional (ocupa a agenda de todas)</option>
                  {staffList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
            </div>
          )}

          {!isMensalista && (
            <div style={cardStyle}>
              <div style={labelHeaderStyle}><span>Cupom de desconto</span></div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input placeholder="Código" value={cupomCodigo} onChange={e => { setCupomCodigo(e.target.value.toUpperCase()); setCupomAplicado(null) }} style={{ ...inputStyle, flex: 1 }} />
                <button type="button" onClick={aplicarCupom} style={{ padding: '0 16px', background: '#7c3aed', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Aplicar</button>
              </div>
              {cupomAplicado && <p style={{ color: '#16a34a', fontSize: '13px', margin: '8px 0 0' }}>Desconto: R$ {descontoPreview.toFixed(2)}</p>}
            </div>
          )}

          {selectedClienteId && selectedServicoId && (
            <div style={{
              background: isMensalista ? '#f3e8ff' : '#dcfce7',
              padding: '20px', borderRadius: '12px',
              border: `2px solid ${isMensalista ? '#7e22ce' : '#16a34a'}`,
              textAlign: 'center', boxShadow: '0 4px 6px rgba(0,0,0,0.05)'
            }}>
              <span style={{ display: 'block', fontSize: '14px', color: '#444', marginBottom: '5px', fontWeight: 'bold' }}>RESUMO DA COBRANÇA</span>
              {isMensalista ? (
                <div>
                  <strong style={{ fontSize: '24px', color: '#581c87', display: 'block' }}>ISENTO</strong>
                  <span style={{ fontSize: '14px', color: '#6b21a8' }}>
                    <CheckCircle size={14} style={{ display: 'inline', verticalAlign: 'middle' }} /> Coberto pelo Pacote Mensal
                  </span>
                </div>
              ) : (
                <div>
                  <strong style={{ fontSize: '28px', color: '#14532d', display: 'block' }}>R$ {precoComDesconto.toFixed(2)}</strong>
                  {descontoPreview > 0 && <span style={{ fontSize: '12px', color: '#64748b', textDecoration: 'line-through' }}>R$ {precoPreview.toFixed(2)}</span>}
                  <label style={{ display: 'block', margin: '10px auto 6px', fontSize: '12px', color: '#166534', maxWidth: 260 }}>
                    Valor combinado {pacote.variavel ? `(tabela: R$ ${pacote.preco.toFixed(2)} a R$ ${pacote.precoMax.toFixed(2)})` : '(opcional)'}
                    <input
                      value={precoManual}
                      onChange={e => setPrecoManual(e.target.value.replace(/[^0-9.,]/g, ''))}
                      placeholder={pacote.preco.toFixed(2)}
                      inputMode="decimal"
                      style={{ ...inputStyle, marginTop: '4px', padding: '10px', textAlign: 'center' }}
                    />
                  </label>
                  <span style={{ fontSize: '14px', color: '#15803d' }}>
                    <AlertCircle size={14} style={{ display: 'inline', verticalAlign: 'middle' }} /> Receber após o serviço
                  </span>
                </div>
              )}
            </div>
          )}

          <button type="submit" disabled={loading} style={{
            padding: '18px', background: '#2563eb', color: 'white', border: 'none',
            borderRadius: '12px', fontSize: '18px', fontWeight: 'bold', marginTop: '10px',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px',
            boxShadow: '0 4px 10px rgba(37, 99, 235, 0.3)'
          }}>
            {loading ? 'Salvando...' : <><Save size={24} /> Confirmar Agendamento</>}
          </button>
        </form>
      </div>
    </div>
  )
}

const cardStyle = { background: 'white', padding: '15px', borderRadius: '12px', boxShadow: '0 2px 4px rgba(0,0,0,0.05)', border: '1px solid #ddd' }
const labelHeaderStyle = { display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px', fontWeight: 'bold', color: '#000', fontSize: '16px' }
const inputStyle = { width: '100%', padding: '14px', borderRadius: '8px', border: '1px solid #999', fontSize: '16px', background: '#fff', color: '#000', boxSizing: 'border-box', outline: 'none' }
