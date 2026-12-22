// src/pages/Configuracoes.jsx
import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { ArrowLeft, Copy, Clock, Globe, User, Lock, Unlock, Loader2, HelpCircle, Bell, Ban, Trash2, ExternalLink, Smartphone, Download } from 'lucide-react'
import { subscribeToPush, unsubscribePush, getPushCapabilities } from '../utils/notifications'
import { toTimeInput } from '../utils/dates'
import { exportClientsCsv } from '../utils/exportReport'
import UnlockAdminForm from '../components/UnlockAdminForm'
import PortfolioEditor from '../components/PortfolioEditor'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'
import { Link } from 'react-router-dom'
import AlteracoesNaoSalvas from '../components/AlteracoesNaoSalvas'
import Ajuda from '../components/Ajuda'
import SiteEditor from '../components/SiteEditor'
import AvaliacoesEditor from '../components/AvaliacoesEditor'
import { RECURSO_SITE, normalizarSite } from '../utils/siteTema'
import { hasFeature } from '../utils/entitlements'
import { precisaAtualizar } from '../utils/precisaAtualizar'
import { detalheAviso, tituloAviso } from '../utils/filaAvisos'
import WhatsAppStatus from '../components/WhatsAppStatus'
import toast from 'react-hot-toast'
import { startTour } from '../utils/tour'
import { OPCOES_SEGMENTO, segmento } from '../config/segmentos'

export default function Configuracoes() {
  const { profile, refreshProfile } = useSessionProfile()
  const [userId, setUserId] = useState(null)
  const [authUserId, setAuthUserId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [savingLock, setSavingLock] = useState(false)
  
  const [nomeNegocio, setNomeNegocio] = useState('')
  const [meuWhatsapp, setMeuWhatsapp] = useState('')
  const [bio, setBio] = useState('')
  const [endereco, setEndereco] = useState('')
  const [instagram, setInstagram] = useState('')
  const [perfilPublicoAtivo, setPerfilPublicoAtivo] = useState(true)
  const [lembretesAtivos, setLembretesAtivos] = useState(true)
  const [iaAtiva, setIaAtiva] = useState(false)
  const [iaDisponivel, setIaDisponivel] = useState(false)
  const [filaMorta, setFilaMorta] = useState([])
  const [horasLembrete, setHorasLembrete] = useState(24)
  const [pushAtivo, setPushAtivo] = useState(false)
  const [agendamentoAtivo, setAgendamentoAtivo] = useState(null)
  const [coverUrl, setCoverUrl] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [autoConfirm, setAutoConfirm] = useState(false)
  const [reviewFirst, setReviewFirst] = useState(true)
  const [depositMode, setDepositMode] = useState('off')
  const [depositValue, setDepositValue] = useState('')
  const [pixKey, setPixKey] = useState('')
  const [horarios, setHorarios] = useState([])
  const [bloqueios, setBloqueios] = useState([])
  const [bloqueioData, setBloqueioData] = useState('')
  const [bloqueioInicio, setBloqueioInicio] = useState('')
  const [bloqueioFim, setBloqueioFim] = useState('')
  const [bloqueioMotivo, setBloqueioMotivo] = useState('')
  const [bloqueioStaff, setBloqueioStaff] = useState('')
  const [equipe, setEquipe] = useState([])
  // null = banco sem a 046 (campo some da tela e não vai no salvar).
  const [tipoNegocio, setTipoNegocio] = useState(null)
  // null = banco sem a 050 (bloco de regras do link some).
  const [regrasLink, setRegrasLink] = useState(null)
  // null = banco sem a 051 (editor de aparência some).
  const [site, setSite] = useState(null)
  const [fotos, setFotos] = useState([])
  const [salvando, setSalvando] = useState(false)
  // Retrato do que está gravado. Diferente do que está na tela = falta salvar.
  const [salvo, setSalvo] = useState(null)

  // Tudo que o botão Salvar grava. Bloqueios, fotos e agenda aberta/fechada gravam na hora.
  const formulario = {
    nomeNegocio, meuWhatsapp, bio, endereco, instagram, perfilPublicoAtivo, lembretesAtivos, iaAtiva, horasLembrete: String(horasLembrete),
    coverUrl, logoUrl, autoConfirm, reviewFirst, depositMode, depositValue, pixKey, horarios, tipoNegocio, regrasLink, site,
  }
  const retrato = JSON.stringify(formulario)
  if (!loading && salvo === null) setSalvo(retrato)
  const alterado = salvo !== null && salvo !== retrato

  function descartar() {
    const f = JSON.parse(salvo)
    setNomeNegocio(f.nomeNegocio); setMeuWhatsapp(f.meuWhatsapp); setBio(f.bio); setEndereco(f.endereco); setInstagram(f.instagram)
    setPerfilPublicoAtivo(f.perfilPublicoAtivo); setLembretesAtivos(f.lembretesAtivos); setIaAtiva(f.iaAtiva); setHorasLembrete(f.horasLembrete)
    setCoverUrl(f.coverUrl); setLogoUrl(f.logoUrl); setAutoConfirm(f.autoConfirm); setReviewFirst(f.reviewFirst)
    setDepositMode(f.depositMode); setDepositValue(f.depositValue); setPixKey(f.pixKey)
    setHorarios(f.horarios); setTipoNegocio(f.tipoNegocio); setRegrasLink(f.regrasLink); setSite(f.site)
  }

  const diasSemana = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']

  useEffect(() => { carregarDados() }, [])

  const iniciarTutorial = () => {
    startTour([
      { element: '#card-perfil', popover: { title: 'Seus Dados', description: 'Defina o nome do negócio e o WhatsApp.' } },
      { element: '#card-link', popover: { title: 'Link & Bloqueio', description: 'Copie seu link ou feche a agenda.' } },
      { element: '#card-horarios', popover: { title: 'Horários', description: 'Configure sua disponibilidade.' } },
      { popover: { title: 'Salvar', description: 'Quando você muda algo, uma barra escura aparece embaixo com o botão Salvar. Sem a barra, está tudo gravado.' } },
    ])
  }

  async function carregarDados() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const ws = workspaceId(profile, user.id)
    setAuthUserId(user.id)
    setUserId(ws)

    const { data: perfil } = await supabase.from('profiles').select('*').eq('id', ws).single()
    const { data: paradas } = await supabase
      .from('notifications')
      .select('id, type, channel, attempts, error_message, scheduled_for')
      .eq('user_id', ws)
      .eq('status', 'failed')
      .order('scheduled_for', { ascending: false })
      .limit(20)
    setFilaMorta(paradas || [])
    const { data: meuPush } = ws === user.id
      ? { data: perfil }
      : await supabase.from('profiles').select('push_enabled').eq('id', user.id).maybeSingle()
    if (perfil) {
        setNomeNegocio(perfil.business_name || '')
        setMeuWhatsapp(perfil.whatsapp || '')
        setBio(perfil.bio || '')
        setEndereco(perfil.address || '')
        setInstagram(perfil.instagram || '')
        setPerfilPublicoAtivo(perfil.public_profile_active !== false)
        setLembretesAtivos(perfil.reminders_enabled !== false)
        setIaDisponivel(Object.prototype.hasOwnProperty.call(perfil, 'ai_enabled'))
        setIaAtiva(perfil.ai_enabled === true)
        setHorasLembrete(perfil.reminder_hours_before ?? 24)
        setPushAtivo(meuPush?.push_enabled === true)
        setAgendamentoAtivo(perfil.booking_active === false ? false : true)
        setCoverUrl(perfil.cover_url || '')
        setLogoUrl(perfil.logo_url || '')
        setAutoConfirm(perfil.auto_confirm_public === true)
        setReviewFirst(perfil.review_first_visit !== false)
        setDepositMode(perfil.deposit_mode || 'off')
        setDepositValue(perfil.deposit_value != null ? String(perfil.deposit_value) : '')
        setPixKey(perfil.pix_key || '')
        setTipoNegocio(Object.prototype.hasOwnProperty.call(perfil, 'business_type') ? (perfil.business_type || 'manicure') : null)
        setRegrasLink(Object.prototype.hasOwnProperty.call(perfil, 'booking_min_notice_minutes')
          ? {
            antecedencia: String(perfil.booking_min_notice_minutes ?? 60),
            dias: String(perfil.booking_max_days ?? 60),
            intervalo: String(perfil.booking_slot_step ?? 30),
            cancelar: perfil.client_cancel_min_hours === null || perfil.client_cancel_min_hours === undefined ? 'nao' : String(perfil.client_cancel_min_hours),
            politica: perfil.booking_policy || '',
          }
          : null)
        setSite(Object.prototype.hasOwnProperty.call(perfil, 'site_config') ? normalizarSite(perfil.site_config, { pro: true }) : null)
    } else if (ws === user.id) {
        await supabase.from('profiles').insert({ id: user.id, booking_active: true })
        setAgendamentoAtivo(true)
    }

    const { data: existingHours } = await supabase.from('business_hours').select('*').eq('user_id', ws).order('day_of_week')
    let hoursMap = []
    for (let i = 0; i < 7; i++) {
        const found = existingHours?.find(h => h.day_of_week === i)
        if (found) {
          hoursMap.push({
            ...found,
            open_time: toTimeInput(found.open_time, '09:00'),
            close_time: toTimeInput(found.close_time, '18:00'),
            break_start: found.break_start ? toTimeInput(found.break_start, '') : '',
            break_end: found.break_end ? toTimeInput(found.break_end, '') : '',
          })
        }
        else hoursMap.push({ day_of_week: i, open_time: '09:00', close_time: '18:00', break_start: '', break_end: '', is_closed: i === 0, user_id: ws })
    }
    setHorarios(hoursMap)

    await carregarBloqueios(ws)
    const { data: time } = await supabase.from('staff_members').select('id, name').eq('active', true).order('name')
    setEquipe(time || [])
    setLoading(false)
  }

  async function carregarBloqueios(ws) {
    const { data: slots } = await supabase
      .from('blocked_slots')
      .select('*')
      .eq('user_id', ws)
      .gte('start_time', new Date().toISOString())
      .order('start_time')

    setBloqueios(slots || [])
  }

  const toggleBloqueio = async () => {
      if (!userId) return;
      const novoEstado = !agendamentoAtivo; 
      setAgendamentoAtivo(novoEstado); 
      setSavingLock(true);
      const { error } = await supabase.from('profiles').update({ booking_active: novoEstado }).eq('id', userId)
      setSavingLock(false);
      if (error) {
          setAgendamentoAtivo(!novoEstado); 
          toast.error("Erro ao salvar.");
      } else {
          toast(novoEstado ? 'Agenda Liberada!' : 'Agenda Bloqueada!', { icon: novoEstado ? '🔓' : '🔒' });
      }
  }

  const updateHorario = (index, field, value) => {
    if (field === 'open_time' || field === 'close_time') value = toTimeInput(value)
    if (field === 'break_start' || field === 'break_end') value = value ? toTimeInput(value, '') : ''
    setHorarios(prev => prev.map((h, i) => (i === index ? { ...h, [field]: value } : h)))
  }

  const handlePhoneChange = (e) => {
    let v = e.target.value.replace(/\D/g, '').slice(0, 11)
    if (v.length > 2) v = `(${v.slice(0,2)}) ${v.slice(2)}`
    if (v.length > 9) v = `${v.slice(0,10)}-${v.slice(10)}`
    setMeuWhatsapp(v)
  }

  async function reenfileirar(id) {
    const agora = new Date().toISOString()
    const { error } = await supabase.from('notifications').update({
      status: 'pending',
      attempts: 0,
      next_attempt_at: agora,
      error_message: null,
      updated_at: agora,
    }).eq('id', id).eq('status', 'failed')
    if (error) return toast.error('Não consegui reenviar agora.')
    setFilaMorta(prev => prev.filter(item => item.id !== id))
    toast.success('Vamos tentar enviar de novo em instantes.')
  }

  async function salvarDadosGerais() {
    setSalvando(true)
    const ok = await gravar().catch((e) => { console.error(e); toast.error('Não consegui salvar. Verifique a internet e tente de novo.'); return false })
    setSalvando(false)
    return ok
  }

  async function gravar() {
    const enviado = retrato
    const user = (await supabase.auth.getUser()).data.user
    if (!user) {
      toast.error('Sua sessão terminou. Entre de novo para salvar.')
      return false
    }
    const ws = workspaceId(profile, user.id)
    const { error: errPerfil } = ws === user.id
      ? await supabase.from('profiles').upsert({
        id: user.id,
        business_name: nomeNegocio,
        whatsapp: meuWhatsapp.replace(/\D/g, ''),
        bio,
        address: endereco,
        instagram: instagram.replace('@', ''),
        public_profile_active: perfilPublicoAtivo,
        reminders_enabled: lembretesAtivos,
        reminder_hours_before: parseInt(horasLembrete, 10) || 24,
        ...(iaDisponivel ? { ai_enabled: iaAtiva } : {}),
        cover_url: coverUrl || null,
        logo_url: logoUrl || null,
        auto_confirm_public: autoConfirm,
        review_first_visit: reviewFirst,
        deposit_mode: depositMode,
        deposit_value: Number(String(depositValue).replace(',', '.')) || 0,
        pix_key: pixKey.trim() || null,
        ...(tipoNegocio ? { business_type: tipoNegocio } : {}),
        ...(site ? { site_config: site } : {}),
        ...(regrasLink ? {
          booking_min_notice_minutes: Number(regrasLink.antecedencia),
          booking_max_days: Number(regrasLink.dias),
          booking_slot_step: Number(regrasLink.intervalo),
          client_cancel_min_hours: regrasLink.cancelar === 'nao' ? null : Number(regrasLink.cancelar),
          booking_policy: regrasLink.politica.trim().slice(0, 600) || null,
        } : {}),
    })
      : { error: null }
    const dadosHorarios = horarios.map(({ day_of_week, open_time, close_time, break_start, break_end, is_closed }) => ({
      day_of_week,
      open_time: toTimeInput(open_time, '09:00'),
      close_time: toTimeInput(close_time, '18:00'),
      break_start: break_start ? toTimeInput(break_start) : null,
      break_end: break_end ? toTimeInput(break_end) : null,
      is_closed,
      user_id: ws,
    }))
    const { error: errHorario } = await supabase.from('business_hours').upsert(dadosHorarios, { onConflict: 'user_id, day_of_week' })
    if (errPerfil || errHorario) {
      const m = errPerfil?.message || errHorario?.message || ''
      toast.error(
        /deposit_|pix_key/i.test(m)
          ? precisaAtualizar('039')
          : /cover_url|logo_url|auto_confirm|review_first/i.test(m)
            ? precisaAtualizar('028')
            : 'Não consegui salvar. Suas alterações continuam na tela: tente de novo.'
      )
      return false
    }
    // O que foi digitado durante o envio continua contando como não salvo.
    setSalvo(enviado)
    refreshProfile?.()
    toast.success('Tudo salvo!')
    return true
  }

  async function togglePush() {
    if (!authUserId) return
    const caps = getPushCapabilities()
    if (pushAtivo) {
      await unsubscribePush(authUserId)
      setPushAtivo(false)
      toast('Notificações desativadas')
      return
    }
    if (!caps.canSubscribe) {
      if (!caps.vapid) return toast.error('Os avisos no celular ainda não foram ativados no sistema. Fale com o suporte.')
      if (!caps.notificationApi) return toast.error('Este navegador não suporta notificações.')
      return toast.error('Adicione o site à tela inicial do celular, abra por lá e tente de novo.')
    }
    const result = await subscribeToPush(authUserId)
    if (result.ok) {
      setPushAtivo(true)
      toast.success('Pronto! Este aparelho vai receber os avisos.')
    } else if (result.reason === 'denied') {
      toast.error('Permissão bloqueada. Libere notificações nas configurações do celular/navegador.')
    } else if (result.reason === 'no_vapid') {
      toast.error('Os avisos no celular ainda não foram ativados no sistema. Fale com o suporte.')
    } else {
      toast.error('Não foi possível ativar agora.')
    }
  }

  const copiarLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/agendar/${userId}`)
    toast.success('Link de agendamento copiado!')
  }

  const copiarLinkPerfil = () => {
    navigator.clipboard.writeText(`${window.location.origin}/perfil/${userId}`)
    toast.success('Link do perfil copiado!')
  }

  async function adicionarBloqueio() {
    if (!bloqueioData || !bloqueioInicio || !bloqueioFim) return toast.error('Preencha data e horários.')
    const start = new Date(`${bloqueioData}T${bloqueioInicio}:00`)
    const end = new Date(`${bloqueioData}T${bloqueioFim}:00`)
    if (end <= start) return toast.error('Horário final deve ser depois do inicial.')

    const { error } = await supabase.from('blocked_slots').insert({
      user_id: userId,
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      reason: bloqueioMotivo || null,
      ...(bloqueioStaff ? { staff_id: bloqueioStaff } : {}),
    })

    if (error) {
      toast.error(/staff_id/i.test(error.message || '') ? precisaAtualizar('047') : 'Não consegui bloquear este horário. Tente de novo.')
    } else {
      toast.success('Horário bloqueado!')
      setBloqueioData('')
      setBloqueioInicio('')
      setBloqueioFim('')
      setBloqueioMotivo('')
      setBloqueioStaff('')
      carregarBloqueios(userId)
    }
  }

  async function removerBloqueio(id) {
    const { error } = await supabase.from('blocked_slots').delete().eq('id', id)
    if (error) toast.error('Erro ao remover bloqueio')
    else {
      toast.success('Bloqueio removido')
      setBloqueios(prev => prev.filter(b => b.id !== id))
    }
  }

  async function exportarClientes() {
    const { data, error } = await supabase.from('clients').select('name, phone, type, monthly_fee, monthly_due_day, loyalty_visits').order('name')
    if (error) return toast.error('Não foi possível exportar')
    exportClientsCsv(data || [])
    toast.success('CSV baixado')
  }

  async function pedirExclusaoConta() {
    if (!authUserId) return toast.error('Sessão expirada')
    if (profile?.deletion_requested_at) {
      return toast('Pedido de exclusão já registrado. A equipe entra em contato.', { icon: 'ℹ️' })
    }
    const ok = window.confirm('Registrar pedido para apagar sua conta e os dados do salão? Isso não apaga agora — só marca o pedido para a equipe.')
    if (!ok) return
    const { error } = await supabase.from('profiles').update({
      deletion_requested_at: new Date().toISOString(),
    }).eq('id', authUserId)
    if (error) {
      return toast.error(error.message?.includes('deletion_requested')
        ? precisaAtualizar('043')
        : error.message)
    }
    await refreshProfile()
    toast.success('Pedido registrado. A exclusão não é automática.')
  }

  if (loading) return <div style={{padding:'20px'}}>Carregando...</div>

  const pushCaps = getPushCapabilities()
  const sitePro = hasFeature(profile, RECURSO_SITE)

  return (
    <div style={{ paddingBottom: '24px', background: '#f8fafc', minHeight: '100%', overflowX: 'clip' }}>
      <style>{`
        .spin { animation: spin 1s linear infinite; }
        @keyframes spin { 100% { transform: rotate(360deg); } }
      `}</style>

      <div style={{ background: 'white', padding: '15px 20px', position: 'sticky', top: 0, zIndex: 10, boxShadow: '0 4px 6px rgba(0,0,0,0.05)', display: 'flex', alignItems: 'center', gap: '15px' }}>
        <Link to="/" style={{ color: '#000' }}><ArrowLeft size={28} /></Link>
        <h2 style={{ margin: 0, fontSize: '20px', color: '#000' }}>Configurações</h2>
      </div>

      <div className="page-inner" style={{ padding: '20px' }}>
        
        {/* CARD PERFIL */}
        <div id="card-perfil" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#2563eb', display:'flex', alignItems:'center', gap:'10px' }}><User size={20}/> Seus Dados</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Nome do Negócio</label>
                    <input placeholder={segmento(tipoNegocio).exemploNome} value={nomeNegocio} onChange={e => setNomeNegocio(e.target.value)} style={inputStyle} />
                </div>
                {tipoNegocio && (
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Tipo de negócio</label>
                    <select value={tipoNegocio} onChange={e => setTipoNegocio(e.target.value)} style={inputStyle}>
                        {OPCOES_SEGMENTO.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                </div>
                )}
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Seu WhatsApp</label>
                    <input placeholder="(00) 00000-0000" value={meuWhatsapp} onChange={handlePhoneChange} style={inputStyle} />
                </div>
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Sobre o negócio (bio)</label>
                    <textarea placeholder={segmento(tipoNegocio).exemploBio} value={bio} onChange={e => setBio(e.target.value)} rows={3} style={{...inputStyle, resize:'vertical'}} />
                </div>
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Endereço</label>
                    <input placeholder="Rua, bairro, cidade" value={endereco} onChange={e => setEndereco(e.target.value)} style={inputStyle} />
                </div>
                <div>
                    <label style={{fontSize:'12px', fontWeight:'bold'}}>Instagram</label>
                    <input placeholder="@seuinstagram" value={instagram} onChange={e => setInstagram(e.target.value)} style={inputStyle} />
                </div>
            </div>
        </div>

        {/* PERFIL PÚBLICO */}
        <div id="card-perfil-publico" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#7c3aed', display:'flex', alignItems:'center', gap:'10px' }}><Globe size={20}/> Página Pública</h3>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '12px' }}>
                <input readOnly value={`${window.location.origin}/perfil/${userId}`} style={{ flex: 1, background: '#f1f5f9', border: '1px solid #cbd5e1', padding: '10px', borderRadius: '8px', color: '#666', minWidth: 0, fontSize:'12px' }} />
                <button onClick={copiarLinkPerfil} style={{ background: '#7c3aed', color: 'white', border: 'none', borderRadius: '8px', padding: '0 15px', cursor: 'pointer' }}><Copy size={20} /></button>
                <a href={`/perfil/${userId}`} target="_blank" rel="noreferrer" style={{ background: '#f3e8ff', color: '#7c3aed', border: 'none', borderRadius: '8px', padding: '0 12px', display:'flex', alignItems:'center' }}><ExternalLink size={18}/></a>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={perfilPublicoAtivo} onChange={e => setPerfilPublicoAtivo(e.target.checked)} />
                Página no ar
            </label>
            <Ajuda>Desmarcado, quem abrir o link vê “página indisponível”. O link de agendamento continua funcionando.</Ajuda>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer', marginTop: 10 }}>
                <input type="checkbox" checked={autoConfirm} onChange={e => setAutoConfirm(e.target.checked)} />
                Confirmar pedidos do site automaticamente
            </label>
            <Ajuda>Desmarcado, cada pedido espera você aceitar na agenda. Marcado, o horário já entra confirmado.</Ajuda>
            {autoConfirm && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer', marginTop: 8, color: '#475569' }}>
                <input type="checkbox" checked={reviewFirst} onChange={e => setReviewFirst(e.target.checked)} />
                Mesmo assim, eu aprovo a primeira visita de cada cliente nova
              </label>
            )}
            <h4 style={{ margin: '18px 0 8px', fontSize: '14px' }}>Sinal PIX no agendamento</h4>
            <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 10px' }}>Um valor pago antes para garantir o horário. A cliente vê o valor e a sua chave ao marcar, e paga direto para você. Depois, marque “sinal recebido” na agenda; o restante entra quando o atendimento for concluído.</p>
            <select value={depositMode} onChange={e => setDepositMode(e.target.value)} style={inputStyle}>
              <option value="off">Sem sinal</option>
              <option value="fixed">Valor fixo (R$)</option>
              <option value="percent">Percentual do serviço (%)</option>
            </select>
            {depositMode !== 'off' && (
              <input
                aria-label="Valor do sinal"
                value={depositValue}
                onChange={e => setDepositValue(e.target.value)}
                inputMode="decimal"
                placeholder={depositMode === 'percent' ? 'Ex: 30' : 'Ex: 40'}
                style={{ ...inputStyle, marginTop: '10px' }}
              />
            )}
            {depositMode !== 'off' && (
            <input
              aria-label="Chave PIX"
              value={pixKey}
              onChange={e => setPixKey(e.target.value)}
              placeholder="Chave PIX (CPF, e-mail ou celular)"
              style={{ ...inputStyle, marginTop: '10px' }}
            />
            )}
        </div>

        {userId && site && (
          <SiteEditor userId={userId} site={site} onChange={setSite} pro={sitePro} fotos={fotos}
            perfil={{ business_name: nomeNegocio, bio, address: endereco, instagram, whatsapp: meuWhatsapp, cover_url: coverUrl, logo_url: logoUrl, booking_active: agendamentoAtivo }} />
        )}

        {userId && (
          <PortfolioEditor
            userId={userId}
            pro={sitePro}
            onFotos={setFotos}
            coverUrl={coverUrl}
            logoUrl={logoUrl}
            onBrandChange={(campo, url) => {
              if (campo === 'cover_url') setCoverUrl(url)
              else setLogoUrl(url)
            }}
          />
        )}

        {userId && site && <AvaliacoesEditor userId={userId} />}

        {/* LEMBRETES */}
        <div id="card-lembretes" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#d97706', display:'flex', alignItems:'center', gap:'10px' }}><Bell size={20}/> Lembretes</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', marginBottom: '12px', cursor: 'pointer' }}>
                <input type="checkbox" checked={lembretesAtivos} onChange={e => setLembretesAtivos(e.target.checked)} />
                Lembrar a cliente antes do horário
            </label>
            <div>
                <label style={{fontSize:'12px', fontWeight:'bold'}}>Avisar quantas horas antes?</label>
                <select value={horasLembrete} onChange={e => setHorasLembrete(e.target.value)} style={inputStyle}>
                    <option value="12">12 horas</option>
                    <option value="24">24 horas</option>
                    <option value="48">48 horas</option>
                </select>
            </div>
            <p style={{ fontSize: '12px', color: '#64748b', margin: '10px 0 0' }}>O lembrete sai sozinho pelo WhatsApp do salão. Quem marca em cima da hora recebe só a confirmação. Pela agenda você pode mandar de novo quando quiser.</p>
            {iaDisponivel ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', marginTop: '14px', cursor: 'pointer' }}>
                <input type="checkbox" checked={iaAtiva} onChange={e => setIaAtiva(e.target.checked)} />
                Atendimento automático no WhatsApp
              </label>
            ) : (
              <p style={{ fontSize: '12px', color: '#b45309', margin: '12px 0 0' }}>O atendimento automático ainda não foi ativado no sistema. Fale com o suporte.</p>
            )}
            <p style={{ fontSize: '12px', color: '#64748b', margin: '8px 0 0' }}>Ligado, a cliente manda mensagem e recebe os horários livres para escolher; só marca depois que ela confirma. Desligado, as confirmações e os lembretes continuam saindo sozinhos.</p>
        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
          <h3 style={{ marginTop: 0, color: '#991b1b' }}>Mensagens que não saíram</h3>
          <p style={{ fontSize: '12px', color: '#64748b', marginTop: 0 }}>Avisos que o sistema tentou enviar algumas vezes e não conseguiu. Resolva o motivo e toque em Reenviar.</p>
          {filaMorta.length === 0 ? <p style={{ color: '#94a3b8', fontSize: '13px' }}>Tudo certo: nenhuma mensagem parada.</p> : filaMorta.map(item => (
            <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'center', padding: '8px 0', borderTop: '1px solid #f1f5f9' }}>
              <div>
                <strong style={{ fontSize: '13px' }}>{tituloAviso(item)}</strong>
                <span style={{ display: 'block', fontSize: '12px', color: '#64748b' }}>{detalheAviso(item)}</span>
              </div>
              <button type="button" onClick={() => reenfileirar(item.id)} style={{ border: 'none', background: '#eff6ff', color: '#2563eb', borderRadius: '8px', padding: '8px 10px', fontWeight: 'bold', cursor: 'pointer' }}>
                Reenviar
              </button>
            </div>
          ))}
        </div>

        {userId && <WhatsAppStatus userId={userId} manage />}

        {/* PUSH NOTIFICATIONS */}
        <div id="card-push" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#2563eb', display:'flex', alignItems:'center', gap:'10px' }}><Smartphone size={20}/> Avisos neste celular</h3>
            <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 12px' }}>
              Receba um aviso quando alguém pedir horário e antes de cada atendimento, mesmo com o site fechado. Vale só para o aparelho em que você ativar.
            </p>
            {!pushCaps.vapid && (
              <p style={{ fontSize: '13px', color: '#b45309', background: '#fffbeb', padding: '10px', borderRadius: '8px', margin: '0 0 12px' }}>
                Este recurso ainda não foi ativado no sistema. Fale com o suporte.
              </p>
            )}
            {pushCaps.vapid && !pushCaps.serviceWorker && (
              <p style={{ fontSize: '13px', color: '#b45309', background: '#fffbeb', padding: '10px', borderRadius: '8px', margin: '0 0 12px' }}>
                No celular, use o menu do navegador → Adicionar à tela inicial, e abra por esse ícone.
              </p>
            )}
            {pushCaps.permission === 'denied' && (
              <p style={{ fontSize: '13px', color: '#991b1b', margin: '0 0 12px' }}>
                As notificações estão bloqueadas neste navegador. Libere em Ajustes → Notificações.
              </p>
            )}
            <button onClick={togglePush} disabled={!pushAtivo && !pushCaps.canSubscribe} style={{
              width: '100%', padding: '14px', borderRadius: '8px', border: 'none', fontWeight: 'bold',
              cursor: (!pushAtivo && !pushCaps.canSubscribe) ? 'not-allowed' : 'pointer',
              background: pushAtivo ? '#fee2e2' : '#2563eb', color: pushAtivo ? '#dc2626' : 'white',
              opacity: (!pushAtivo && !pushCaps.canSubscribe) ? 0.55 : 1,
            }}>
              {pushAtivo ? 'Desativar neste aparelho' : 'Ativar neste aparelho'}
            </button>
        </div>

        {/* CARD LINK */}
        <div id="card-link" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#2563eb', display:'flex', alignItems:'center', gap:'10px' }}><Globe size={20}/> Agendamento</h3>
            
            <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
                <input readOnly value={`${window.location.origin}/agendar/${userId}`} style={{ flex: 1, background: '#f1f5f9', border: '1px solid #cbd5e1', padding: '10px', borderRadius: '8px', color: '#666', minWidth: 0 }} />
                <button onClick={copiarLink} style={{ background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', padding: '0 15px', cursor: 'pointer' }}><Copy size={20} /></button>
            </div>

            <div style={{ background: agendamentoAtivo ? '#dcfce7' : '#fee2e2', padding: '15px', borderRadius: '8px', border: `1px solid ${agendamentoAtivo ? '#86efac' : '#fca5a5'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                    <strong style={{ color: agendamentoAtivo ? '#166534' : '#991b1b', display: 'block' }}>{agendamentoAtivo ? 'Agenda Aberta' : 'Bloqueada'}</strong>
                    <span style={{ fontSize: '11px', color: agendamentoAtivo ? '#166534' : '#991b1b' }}>{agendamentoAtivo ? 'Clientes podem agendar.' : 'Ninguém agenda.'}</span>
                </div>
                <button onClick={toggleBloqueio} disabled={savingLock} style={{ background: agendamentoAtivo ? 'white' : '#ef4444', color: agendamentoAtivo ? '#166534' : 'white', border: agendamentoAtivo ? '1px solid #166534' : 'none', padding: '8px 12px', borderRadius: '20px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '5px', opacity: savingLock ? 0.7 : 1 }}>
                    {savingLock ? <Loader2 size={14} className="spin" /> : (agendamentoAtivo ? <><Unlock size={14}/> Bloquear</> : <><Lock size={14}/> Liberar</>)}
                </button>
            </div>

            <a href={`/agendar/${userId}`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '12px', color: '#2563eb', fontWeight: 'bold', fontSize: '14px', textDecoration: 'none' }}>
                <ExternalLink size={16} /> Ver como a cliente vê
            </a>

            {regrasLink && userId === authUserId && (
              <div style={{ marginTop: '18px', borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                <strong style={{ display: 'block', marginBottom: '4px' }}>Regras para marcar pelo site</strong>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '0 0 12px' }}>Valem também para o atendimento automático do WhatsApp. O que você marca pela agenda não passa por elas.</p>
                <div style={{ display: 'grid', gap: '10px', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                  <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>Antecedência mínima
                    <Ajuda style={dica}>Quanto tempo antes a pessoa precisa marcar.</Ajuda>
                    <select value={regrasLink.antecedencia} onChange={e => setRegrasLink(r => ({ ...r, antecedencia: e.target.value }))} style={{ ...inputStyle, marginTop: '4px' }}>
                      <option value="0">Sem mínimo</option>
                      <option value="30">30 minutos</option>
                      <option value="60">1 hora</option>
                      <option value="120">2 horas</option>
                      <option value="240">4 horas</option>
                      <option value="720">12 horas</option>
                      <option value="1440">1 dia</option>
                      <option value="2880">2 dias</option>
                    </select>
                  </label>
                  <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>Agenda aberta para
                    <Ajuda style={dica}>Até onde no calendário dá para marcar.</Ajuda>
                    <select value={regrasLink.dias} onChange={e => setRegrasLink(r => ({ ...r, dias: e.target.value }))} style={{ ...inputStyle, marginTop: '4px' }}>
                      {[7, 15, 30, 60, 90, 180].map(d => <option key={d} value={String(d)}>Próximos {d} dias</option>)}
                    </select>
                  </label>
                  <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>Horários a cada
                    <Ajuda style={dica}>30 minutos oferece 9:00, 9:30, 10:00…</Ajuda>
                    <select value={regrasLink.intervalo} onChange={e => setRegrasLink(r => ({ ...r, intervalo: e.target.value }))} style={{ ...inputStyle, marginTop: '4px' }}>
                      {[10, 15, 20, 30, 60].map(m => <option key={m} value={String(m)}>{m} minutos</option>)}
                    </select>
                  </label>
                  <label style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>Cliente cancela ou remarca pelo link
                    <Ajuda style={dica}>Depois do prazo, só falando com você.</Ajuda>
                    <select value={regrasLink.cancelar} onChange={e => setRegrasLink(r => ({ ...r, cancelar: e.target.value }))} style={{ ...inputStyle, marginTop: '4px' }}>
                      <option value="nao">Não permitir (só comigo)</option>
                      <option value="0">Até o horário</option>
                      <option value="1">Até 1 hora antes</option>
                      <option value="2">Até 2 horas antes</option>
                      <option value="6">Até 6 horas antes</option>
                      <option value="12">Até 12 horas antes</option>
                      <option value="24">Até 1 dia antes</option>
                      <option value="48">Até 2 dias antes</option>
                    </select>
                  </label>
                </div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 'bold', color: '#334155', marginTop: '10px' }}>Recado antes de confirmar (opcional)
                  <textarea value={regrasLink.politica} maxLength={600} rows={3} onChange={e => setRegrasLink(r => ({ ...r, politica: e.target.value }))} placeholder="Ex.: Tolerância de 10 minutos. Atrasos maiores podem precisar remarcar." style={{ ...inputStyle, marginTop: '4px', resize: 'vertical', fontFamily: 'inherit' }} />
                </label>
              </div>
            )}
        </div>

        {/* BLOQUEIOS PONTUAIS */}
        <div id="card-bloqueios" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
            <h3 style={{ marginTop: 0, color: '#dc2626', display:'flex', alignItems:'center', gap:'10px' }}><Ban size={20}/> Bloquear Horários</h3>
            <p style={{ fontSize: '13px', color: '#64748b', marginTop: 0 }}>Bloqueie almoço, folga ou compromissos sem fechar a agenda inteira.</p>
            <div style={{ display: 'grid', gap: '10px', marginBottom: '12px' }}>
                <input type="date" value={bloqueioData} onChange={e => setBloqueioData(e.target.value)} style={inputStyle} />
                <div style={{ display: 'flex', gap: '10px' }}>
                    <input type="time" value={bloqueioInicio} onChange={e => setBloqueioInicio(toTimeInput(e.target.value, ''))} style={inputStyle} />
                    <input type="time" value={bloqueioFim} onChange={e => setBloqueioFim(toTimeInput(e.target.value, ''))} style={inputStyle} />
                </div>
                <input placeholder="Motivo (opcional)" value={bloqueioMotivo} onChange={e => setBloqueioMotivo(e.target.value)} style={inputStyle} />
                {equipe.length > 0 && (
                    <select value={bloqueioStaff} onChange={e => setBloqueioStaff(e.target.value)} style={inputStyle}>
                        <option value="">Fechar o salão todo</option>
                        {equipe.map(p => <option key={p.id} value={p.id}>Só {p.name}</option>)}
                    </select>
                )}
                <button type="button" onClick={adicionarBloqueio} style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', border: '1px solid #fca5a5', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>+ Adicionar bloqueio</button>
            </div>
            {bloqueios.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {bloqueios.map(b => (
                        <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', background: '#fef2f2', borderRadius: '8px', fontSize: '13px' }}>
                            <span>
                                {new Date(b.start_time).toLocaleDateString('pt-BR')} · {new Date(b.start_time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} - {new Date(b.end_time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                {b.staff_id && ` · só ${equipe.find(p => p.id === b.staff_id)?.name || 'uma profissional'}`}
                                {b.reason && ` · ${b.reason}`}
                            </span>
                            <button onClick={() => removerBloqueio(b.id)} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer' }}><Trash2 size={16}/></button>
                        </div>
                    ))}
                </div>
            )}
        </div>

        {/* CARD HORÁRIOS RESPONSIVO */}
        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: '8px' }}><Download size={20} /> Seus dados (LGPD)</h3>
          <p style={{ color: '#64748b', fontSize: '13px' }}>
            Baixe a lista de clientes (nome, WhatsApp, tipo e fidelidade) em uma planilha. A agenda, o financeiro e as fotos não entram.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            <button type="button" onClick={exportarClientes} style={{ padding: '12px 16px', background: '#0f172a', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>Baixar planilha de clientes</button>
            <button
              type="button"
              onClick={pedirExclusaoConta}
              style={{ padding: '12px 16px', background: 'white', color: '#b91c1c', border: '1px solid #fca5a5', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}
            >
              {profile?.deletion_requested_at ? 'Exclusão já pedida' : 'Pedir exclusão da conta'}
            </button>
          </div>
        </div>

        <div id="card-horarios" style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd' }}>
            <h3 style={{ marginTop: 0, color: '#16a34a', display:'flex', alignItems:'center', gap:'10px' }}><Clock size={20}/> Horários</h3>
            <p style={{ fontSize: '13px', color: '#64748b', marginTop: 0 }}>Quando o salão abre e fecha em cada dia. O almoço é opcional: nesse intervalo o site não oferece horário.</p>

            {horarios.map((h, i) => (
                <div key={h.day_of_week} className="hours-block">
                    <div className="hours-row">
                    <span className="day-name" style={{ color: h.is_closed ? '#94a3b8' : '#334155' }}>{diasSemana[h.day_of_week]}</span>
                    <input
                      className="hours-open"
                      type="time"
                      value={toTimeInput(h.open_time, '09:00')}
                      disabled={h.is_closed}
                      onChange={e => updateHorario(i, 'open_time', e.target.value)}
                    />
                    <span className="hours-dash" style={{ color: '#94a3b8', textAlign: 'center' }}>–</span>
                    <input
                      className="hours-close"
                      type="time"
                      value={toTimeInput(h.close_time, '18:00')}
                      disabled={h.is_closed}
                      onChange={e => updateHorario(i, 'close_time', e.target.value)}
                    />
                    <button
                      type="button"
                      className={`hours-toggle${h.is_closed ? '' : ' is-open'}`}
                      onClick={() => updateHorario(i, 'is_closed', !h.is_closed)}
                    >
                      {h.is_closed ? 'Fechado' : 'Aberto'}
                    </button>
                    </div>
                    {!h.is_closed && (
                      <div className="hours-row hours-break">
                        <span className="day-name" style={{ color: '#64748b', fontWeight: 600, fontSize: '12px' }}>Almoço</span>
                        <input
                          className="hours-open"
                          type="time"
                          value={h.break_start ? toTimeInput(h.break_start, '') : ''}
                          onChange={e => updateHorario(i, 'break_start', e.target.value)}
                        />
                        <span className="hours-dash" style={{ color: '#94a3b8', textAlign: 'center' }}>–</span>
                        <input
                          className="hours-close"
                          type="time"
                          value={h.break_end ? toTimeInput(h.break_end, '') : ''}
                          onChange={e => updateHorario(i, 'break_end', e.target.value)}
                        />
                        <button
                          type="button"
                          className="hours-toggle"
                          onClick={() => {
                            const next = [...horarios]
                            next[i] = { ...next[i], break_start: '', break_end: '' }
                            setHorarios(next)
                          }}
                        >
                          Sem
                        </button>
                      </div>
                    )}
                </div>
            ))}

        </div>

        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px dashed #cbd5e1', marginTop: '20px' }}>
          <h3 style={{ marginTop: 0, fontSize: '16px' }}>Admin da plataforma</h3>
          {profile?.is_admin ? (
            <>
              <p style={{ color: '#16a34a', fontSize: '14px' }}>Esta conta já é administradora. <Link to="/admin">Abrir painel Admin</Link></p>
              <UnlockAdminForm canCreate />
            </>
          ) : (
            <>
              <p style={{ color: '#64748b', fontSize: '13px' }}>Só para quem administra a plataforma. Cole o convite gerado por outra pessoa administradora.</p>
              <UnlockAdminForm onUnlocked={() => refreshProfile?.()} />
            </>
          )}
        </div>

        <button id="btn-tutorial" onClick={iniciarTutorial} style={{ position: 'fixed', right: '20px', bottom: alterado ? '136px' : '20px', width: '50px', height: '50px', borderRadius: '50%', background: 'white', color: '#d97706', border: '2px solid #d97706', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', zIndex: 20, cursor: 'pointer' }}>
            <HelpCircle size={24} />
        </button>

      </div>
      <AlteracoesNaoSalvas alterado={alterado} salvando={salvando} onSalvar={salvarDadosGerais} onDescartar={descartar} />
    </div>
  )
}

const inputStyle = { width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #ccc', marginTop: '5px', boxSizing:'border-box' }
const dica = { margin: '2px 0 0', fontWeight: 400 }
