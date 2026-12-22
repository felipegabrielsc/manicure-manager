// src/pages/AgendamentoPublico.jsx
// Agendamento sem conta, em etapas curtas: serviço → profissional → horário → dados → revisão.
// O "ticket" no rodapé vai se preenchendo a cada escolha.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import toast, { Toaster } from 'react-hot-toast'
import {
  ArrowLeft, Calendar, Check, CheckCircle2, ChevronRight, Clock, Download, Lock,
  MapPin, MessageCircle, RotateCcw, Search, Sparkles, Tag, User, Zap,
} from 'lucide-react'
import { supabase } from '../supabaseClient'
import { fetchPublicAgenda } from '../utils/scheduling'
import { msgPedidoPublico } from '../utils/bookingMessages'
import { computeDeposit, pixCopyText } from '../utils/deposit'
import { waMeUrl } from '../utils/whatsapp'
import { formatarDuracao, formatarPrecoServico, resumoServicos } from '../utils/serviceBundle'
import {
  arquivoIcs, dataPorExtenso, esquecerCliente, horaCurta, lerClienteSalva, linkGoogleAgenda,
  linkMapa, mascaraTelefone, regrasDoLink, salvarCliente, telefoneValido, textoDiasDeTrabalho, textoPrazo,
  maiuscula,
} from '../utils/publicBooking'
import DayStrip from '../components/booking/DayStrip'
import SlotPicker from '../components/booking/SlotPicker'
import { useDisponibilidade } from '../components/booking/useDisponibilidade'
import CodigoEmail from '../components/conta/CodigoEmail'
import { conferirCodigo, emailValido, enviarCodigo, mensagemAuth, sugestaoEmail } from '../utils/conta'
import { useMarca } from '../components/site/useMarca'
import '../components/booking/booking.css'

const MAX_SERVICOS = 5
const BUSCA_A_PARTIR_DE = 8

function rpcAntiga(error) {
  return /could not find the function|PGRST202|schema cache/i.test(error?.message || '')
}

function reais(v) {
  return `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`
}

function iniciais(nome) {
  return String(nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase()
}

function baixarIcs(nomeArquivo, conteudo) {
  const blob = new Blob([conteudo], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nomeArquivo
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function AgendamentoPublico() {
  const { userId } = useParams()

  // Estado da página: null carregando, 'ok', 'fechada', 'invalido'
  const [situacao, setSituacao] = useState(null)
  const [perfil, setPerfil] = useState(null)
  const [servicos, setServicos] = useState([])
  const [equipe, setEquipe] = useState([])
  const [businessHours, setBusinessHours] = useState([])

  const [etapa, setEtapa] = useState('servicos')
  const [busca, setBusca] = useState('')
  const [servicosIds, setServicosIds] = useState([])
  const [staffId, setStaffId] = useState('')
  const [horaSelecionada, setHoraSelecionada] = useState('')

  const [nome, setNome] = useState('')
  const [phone, setPhone] = useState('')
  // Conta com e-mail confirmado: obrigatória para marcar (051).
  const [conta, setConta] = useState(null)
  const [email, setEmail] = useState('')
  const [codigo, setCodigo] = useState('')
  const [pedindoCodigo, setPedindoCodigo] = useState(false)
  const [erroConta, setErroConta] = useState('')
  const [ocupadoConta, setOcupadoConta] = useState(false)
  const cores = useMarca(userId)
  const [lembrar, setLembrar] = useState(true)
  const [salva, setSalva] = useState(null)
  const [mostrarCupom, setMostrarCupom] = useState(false)
  const [cupomCodigo, setCupomCodigo] = useState('')
  const [cupom, setCupom] = useState(null) // resultado de validar_cupom
  const [tentouAvancar, setTentouAvancar] = useState(false)

  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState(null) // { status, staff_name, public_token, start }
  const [espera, setEspera] = useState({ aberta: false, enviada: false })
  const horaPendente = useRef('')

  const regras = useMemo(() => regrasDoLink(perfil || {}), [perfil])
  const selecionados = useMemo(
    () => servicosIds.map(id => servicos.find(s => String(s.id) === String(id))).filter(Boolean),
    [servicosIds, servicos],
  )
  const pacote = useMemo(() => resumoServicos(selecionados), [selecionados])
  const profissional = equipe.find(p => String(p.id) === String(staffId)) || null
  const temEquipe = equipe.length > 0
  const etapas = useMemo(() => ['servicos', ...(temEquipe ? ['profissional'] : []), 'horario', 'dados', 'revisao'], [temEquipe])
  const indice = etapas.indexOf(etapa)

  const disp = useDisponibilidade({
    salonId: userId,
    businessHours,
    regras,
    duracao: pacote.duracao,
    pausaInicio: pacote.pausaInicio,
    pausa: pacote.pausa,
    profissional,
    equipe,
    ativo: situacao === 'ok',
  })

  // ===== Carga inicial =====
  useEffect(() => {
    let cancelado = false
    async function init() {
      const agenda = await fetchPublicAgenda(supabase, userId, new Date())
      if (cancelado) return
      if (!agenda.ok) {
        setSituacao(agenda.profile ? 'fechada' : 'invalido')
        return
      }
      setPerfil(agenda.profile)
      if (agenda.profile?.booking_active === false) {
        setSituacao('fechada')
        return
      }
      const lista = agenda.services || []
      setServicos(lista)
      setEquipe(agenda.staff || [])
      setBusinessHours(agenda.businessHours || [])

      const cliente = lerClienteSalva(userId)
      if (cliente) {
        setNome(cliente.nome)
        setPhone(cliente.telefone)
        const ainda = cliente.servicos.filter(id => lista.some(s => String(s.id) === id))
        setSalva(ainda.length === cliente.servicos.length && ainda.length > 0 ? cliente : { ...cliente, servicos: [] })
      }
      setSituacao('ok')
    }
    init().catch(err => {
      console.error(err)
      if (!cancelado) setSituacao('invalido')
    })
    return () => { cancelado = true }
  }, [userId])

  // Quem já entrou neste aparelho não digita tudo de novo.
  useEffect(() => {
    let vivo = true
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const user = session?.user
      if (!user?.email_confirmed_at || !vivo) return
      setConta({ id: user.id, email: user.email, cliente: user.user_metadata?.account_type === 'cliente' })
      const { data } = await supabase.from('client_accounts').select('name, phone').eq('user_id', user.id).maybeSingle()
      if (!vivo || !data) return
      setNome(atual => atual || data.name || '')
      setPhone(atual => atual || mascaraTelefone(data.phone || ''))
    })
    return () => { vivo = false }
  }, [])

  useEffect(() => {
    const nomeSalao = perfil?.business_name
    document.title = nomeSalao ? `Agendar · ${nomeSalao}` : 'Agendar horário'
  }, [perfil])

  // Hora escolhida some se mudou o pacote, a profissional ou o dia
  // (menos quando veio do atalho "primeiro horário livre").
  useEffect(() => {
    setHoraSelecionada(horaPendente.current)
    horaPendente.current = ''
  }, [pacote.duracao, staffId, disp.diaEscolhido])

  // ===== Navegação com o botão voltar do celular =====
  const irPara = useCallback((proxima) => {
    setEtapa(proxima)
    setTentouAvancar(false)
    window.history.pushState({ bkEtapa: proxima }, '')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  useEffect(() => {
    function aoVoltar(e) {
      const alvo = e.state?.bkEtapa
      if (alvo && etapas.includes(alvo)) setEtapa(alvo)
      else if (etapa !== 'pronto') setEtapa(etapas[0])
    }
    window.addEventListener('popstate', aoVoltar)
    return () => window.removeEventListener('popstate', aoVoltar)
  }, [etapas, etapa])

  function voltar() {
    if (indice > 0) window.history.back()
  }

  function avancar() {
    const proxima = etapas[indice + 1]
    if (proxima) irPara(proxima)
  }

  // ===== Ações =====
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

  function repetirUltimo() {
    if (!salva?.servicos?.length) return
    setServicosIds(salva.servicos)
    const aindaAtende = equipe.some(p => String(p.id) === salva.profissional)
    setStaffId(aindaAtende ? salva.profissional : '')
    irPara('horario')
  }

  function escolherPrimeiroLivre() {
    if (!disp.primeiro) return
    if (disp.primeiro.chave === disp.diaEscolhido) {
      setHoraSelecionada(disp.primeiro.slot.value)
      return
    }
    horaPendente.current = disp.primeiro.slot.value
    disp.setDiaEscolhido(disp.primeiro.chave)
  }

  async function aplicarCupom() {
    const codigo = cupomCodigo.trim()
    if (!codigo) return
    const { data, error } = await supabase.rpc('validar_cupom', { p_user_id: userId, p_code: codigo })
    if (error || !data?.valid) {
      setCupom(null)
      return toast.error(data?.reason || 'Cupom inválido')
    }
    setCupom(data)
    toast.success('Cupom aplicado')
  }

  const desconto = useMemo(() => {
    if (!cupom?.valid || !pacote.preco) return 0
    const v = Number(cupom.discount_value) || 0
    const d = cupom.discount_type === 'percent' ? pacote.preco * (v / 100) : v
    return Math.min(pacote.preco, Math.round(d * 100) / 100)
  }, [cupom, pacote.preco])
  const totalFinal = Math.max(0, pacote.preco - desconto)
  const sinal = computeDeposit(totalFinal, perfil?.deposit_mode, perfil?.deposit_value)

  const nomeValido = nome.trim().length >= 2
  const foneValido = telefoneValido(phone)

  async function pedirCodigo() {
    setErroConta('')
    setOcupadoConta(true)
    const { error } = await enviarCodigo(supabase, email)
    setOcupadoConta(false)
    if (error) return setErroConta(mensagemAuth(error))
    setPedindoCodigo(true)
  }

  async function validarCodigo() {
    if (codigo.length < 6) return setErroConta('Digite o código completo.')
    setErroConta('')
    setOcupadoConta(true)
    const { data, error } = await conferirCodigo(supabase, email, codigo)
    setOcupadoConta(false)
    if (error) return setErroConta(mensagemAuth(error))
    setConta({ id: data.user.id, email: data.user.email, cliente: data.user.user_metadata?.account_type === 'cliente' })
    setPedindoCodigo(false)
    setCodigo('')
    avancar()
  }

  function continuarDados() {
    setTentouAvancar(true)
    if (!nomeValido || !foneValido) return
    if (conta) return avancar()
    if (!emailValido(email)) return
    pedirCodigo()
  }

  async function trocarConta() {
    if (!conta.cliente && !window.confirm('Você está com a conta do painel do salão neste aparelho. Sair dela para usar outro e-mail?')) return
    await supabase.auth.signOut({ scope: 'local' })
    setConta(null)
    setEmail('')
  }

  async function confirmar() {
    if (!horaSelecionada || !nomeValido || !foneValido || servicosIds.length === 0) return
    setEnviando(true)

    const ids = servicosIds.map(String)
    const payload = {
      p_salon: userId,
      p_servico: ids[0],
      p_quando: new Date(horaSelecionada).toISOString(),
      p_nome: nome.trim(),
      p_whatsapp: phone,
      p_staff: profissional ? String(profissional.id) : null,
      p_servicos: ids,
    }
    if (cupom?.valid && cupomCodigo.trim()) payload.p_cupom = cupomCodigo.trim()

    let { data: result, error } = await supabase.rpc('marcar_horario_site', payload)

    // Banco ainda sem a 048: a versão antiga só aceita um serviço e sem profissional.
    if (error && rpcAntiga(error) && ids.length === 1 && !profissional) {
      const { p_staff: _s, p_servicos: _v, ...antigo } = payload
      const retry = await supabase.rpc('marcar_horario_site', antigo)
      result = retry.data
      error = retry.error
    }

    setEnviando(false)

    if (error || !result?.ok) {
      if (error) console.error(error)
      const motivo = result?.reason || 'Não foi possível agendar agora. Tente de novo em instantes.'
      toast.error(motivo)
      if (result?.code === 'conta') {
        setConta(null)
        irPara('dados')
        return
      }
      // Alguém pegou o horário ou ele venceu: volta para escolher outro.
      if (/ocupado|bloqueado|passou|em cima|expediente|almoço|fechado|não atende/i.test(motivo)) {
        setHoraSelecionada('')
        disp.recarregar()
        irPara('horario')
      }
      return
    }

    if (lembrar) salvarCliente(userId, { nome: nome.trim(), telefone: phone, servicos: ids, profissional: staffId })
    else esquecerCliente(userId)

    setResultado({
      status: result.status || 'PENDENTE',
      staff_name: result.staff_name || profissional?.name || '',
      public_token: result.public_token || null,
      start: horaSelecionada,
    })
    setEtapa('pronto')
    window.history.replaceState({ bkEtapa: 'pronto' }, '')
    window.scrollTo({ top: 0 })
  }

  async function entrarEspera() {
    if (!nomeValido || !foneValido) return toast.error('Preencha nome e WhatsApp')
    const { data: result, error } = await supabase.rpc('entrar_lista_espera', {
      p_user_id: userId,
      p_name: nome.trim(),
      p_phone: phone,
      p_service_id: servicosIds[0] || null,
      p_preferred_date: disp.diaEscolhido || null,
      p_note: [
        pacote.itens.length > 1 ? `Serviços: ${pacote.nomes}` : null,
        profissional ? `Com: ${profissional.name}` : null,
      ].filter(Boolean).join(' · ') || null,
    })
    if (error || !result?.ok) {
      if (error) console.error(error)
      return toast.error(result?.reason || 'Não foi possível entrar na lista de espera agora.')
    }
    setEspera({ aberta: false, enviada: true })
    toast.success('Pronto! Avisamos no WhatsApp quando abrir um horário.')
  }

  // ===== Telas de estado =====
  if (situacao === null) {
    return <div className="bk bk-center"><p style={{ color: '#64748b' }}>Carregando agenda...</p></div>
  }

  if (situacao === 'invalido') {
    return (
      <div className="bk bk-center">
        <div className="bk-card">
          <h2 style={{ marginTop: 0 }}>Link não encontrado</h2>
          <p style={{ color: '#64748b', margin: 0 }}>Confira se o endereço está completo ou peça o link de novo para o salão.</p>
        </div>
      </div>
    )
  }

  if (situacao === 'fechada') {
    const zap = waMeUrl(perfil?.whatsapp, 'Olá! Queria marcar um horário.')
    return (
      <div className="bk bk-center">
        <div className="bk-card">
          <div className="bk-hero" style={{ paddingTop: 0 }}>
            <div className="bk-badge" style={{ background: '#fee2e2' }}><Lock size={32} color="#dc2626" /></div>
            <h2>Agenda online fechada</h2>
            <p>{perfil?.business_name ? `${perfil.business_name} não está` : 'O salão não está'} recebendo pedidos pelo site agora.</p>
          </div>
          {zap && (
            <a className="bk-cta full green" href={zap} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', marginTop: 12 }}>
              <MessageCircle size={18} /> Chamar no WhatsApp
            </a>
          )}
        </div>
      </div>
    )
  }

  const nomeSalao = perfil?.business_name || 'Agendamento'
  const mapa = linkMapa(perfil?.address)

  const cabecalho = (
    <header className="bk-head">
      <div className="bk-wrap">
        <div className="bk-logo">{perfil?.logo_url ? <img src={perfil.logo_url} alt="" /> : iniciais(nomeSalao)}</div>
        <div style={{ minWidth: 0 }}>
          <h1>{nomeSalao}</h1>
          {perfil?.address && (
            <p>{mapa ? <a href={mapa} target="_blank" rel="noreferrer">{perfil.address}</a> : perfil.address}</p>
          )}
          <p><a href={`/perfil/${userId}`}>Ver fotos e informações</a></p>
        </div>
      </div>
    </header>
  )

  // ===== Sucesso =====
  if (etapa === 'pronto' && resultado) {
    const confirmado = resultado.status === 'AGENDADO'
    const inicio = new Date(resultado.start)
    const titulo = `${pacote.nomes} · ${nomeSalao}`
    const detalhes = [
      resultado.staff_name ? `Com ${resultado.staff_name}` : null,
      resultado.public_token ? `Seu horário: ${window.location.origin}/resumo/${resultado.public_token}` : null,
    ].filter(Boolean).join('\n')
    const evento = { titulo, inicio, duracaoMin: pacote.duracao, local: perfil?.address || '', detalhes, uid: resultado.public_token || '' }
    const zap = waMeUrl(perfil?.whatsapp, msgPedidoPublico({
      nome: nome.trim(),
      negocio: nomeSalao,
      start: inicio,
      servico: resultado.staff_name ? `${pacote.nomes} com ${resultado.staff_name}` : pacote.nomes,
      preco: totalFinal > 0 ? `${pacote.variavel ? 'a partir de ' : ''}${reais(totalFinal)}` : null,
      status: resultado.status,
    }))

    return (
      <div className="bk" style={cores}>
        <Toaster position="top-center" />
        {cabecalho}
        <main className="bk-wrap" style={{ paddingBottom: 24 }}>
          <div className="bk-hero">
            <div className="bk-badge" style={{ background: confirmado ? '#dcfce7' : '#fef3c7' }}>
              {confirmado ? <CheckCircle2 size={38} color="#15803d" /> : <Clock size={36} color="#b45309" />}
            </div>
            <h2>{confirmado ? 'Horário confirmado!' : 'Pedido enviado!'}</h2>
            <p>
              {confirmado
                ? `Está tudo certo. Enviamos os detalhes para ${conta?.email || 'o seu e-mail'}.`
                : `${nomeSalao} vai confirmar. Avisamos no seu e-mail${conta?.email ? ` (${conta.email})` : ''}. Enquanto isso, o horário fica reservado para você.`}
            </p>
          </div>

          <div className="bk-card">
            <div className="bk-row"><Calendar size={18} /><div className="bk-grow"><small>Quando</small><strong>{maiuscula(dataPorExtenso(inicio))} às {horaCurta(inicio)}</strong></div></div>
            <div className="bk-row"><Sparkles size={18} /><div className="bk-grow"><small>Serviço</small><strong>{pacote.nomes}</strong> <span style={{ color: '#64748b' }}>· {formatarDuracao(pacote.duracao)}</span></div></div>
            {resultado.staff_name && <div className="bk-row"><User size={18} /><div className="bk-grow"><small>Com</small><strong>{resultado.staff_name}</strong></div></div>}
            {perfil?.address && <div className="bk-row"><MapPin size={18} /><div className="bk-grow"><small>Onde</small>{mapa ? <a href={mapa} target="_blank" rel="noreferrer">{perfil.address}</a> : perfil.address}</div></div>}
          </div>

          <div className="bk-actions">
            <div className="bk-actions-row">
              <a className="bk-cta ghost" href={linkGoogleAgenda(evento)} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', justifyContent: 'center' }}>
                <Calendar size={16} /> Google Agenda
              </a>
              <button type="button" className="bk-cta ghost" style={{ justifyContent: 'center' }} onClick={() => baixarIcs('horario.ics', arquivoIcs(evento))}>
                <Download size={16} /> iPhone / outros
              </button>
            </div>
            {resultado.public_token && (
              <a className="bk-cta full" href={`/resumo/${resultado.public_token}`} style={{ textDecoration: 'none' }}>
                Ver ou mudar meu horário <ChevronRight size={18} />
              </a>
            )}
            <Link className="bk-cta full ghost" to="/minha-conta" style={{ textDecoration: 'none' }}>Todos os meus horários</Link>
            {zap && (
              <a className="bk-cta full green" href={zap} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                <MessageCircle size={18} /> Avisar no WhatsApp (opcional)
              </a>
            )}
          </div>

          <p className="bk-hint" style={{ textAlign: 'center', marginTop: 16 }}>
            {resultado.public_token ? `${textoPrazo(regras.cancelarAteHoras)} Guarde o link "Ver ou mudar meu horário".` : textoPrazo(regras.cancelarAteHoras)}
          </p>
        </main>
      </div>
    )
  }

  // ===== Ticket do rodapé =====
  const quando = horaSelecionada ? `${dataPorExtenso(horaSelecionada)} · ${horaCurta(horaSelecionada)}` : null
  const precoTicket = pacote.preco > 0 ? `${pacote.variavel ? 'a partir de ' : ''}${reais(totalFinal)}` : ''
  let ticket = { titulo: 'Escolha o que vai fazer', sub: 'Pode escolher mais de um', acao: 'Continuar', pode: false, onClick: avancar }
  if (etapa === 'servicos') {
    ticket = selecionados.length === 0
      ? ticket
      : { titulo: pacote.nomes, sub: [precoTicket, formatarDuracao(pacote.duracao)].filter(Boolean).join(' · '), acao: 'Continuar', pode: true, onClick: avancar }
  } else if (etapa === 'profissional') {
    ticket = { titulo: pacote.nomes, sub: profissional ? `com ${profissional.name}` : 'Sem preferência de profissional', acao: 'Ver horários', pode: true, onClick: avancar }
  } else if (etapa === 'horario') {
    ticket = { titulo: quando || 'Escolha o dia e a hora', sub: [pacote.nomes, profissional?.name].filter(Boolean).join(' · '), acao: 'Continuar', pode: Boolean(horaSelecionada), onClick: avancar }
  } else if (etapa === 'dados') {
    ticket = {
      titulo: quando || '', sub: pacote.nomes,
      acao: ocupadoConta ? 'Aguarde...' : pedindoCodigo ? 'Confirmar' : 'Continuar',
      pode: !ocupadoConta && (!pedindoCodigo || codigo.length >= 6),
      onClick: pedindoCodigo ? validarCodigo : continuarDados,
    }
  } else if (etapa === 'revisao') {
    ticket = { titulo: quando || '', sub: [pacote.nomes, precoTicket].filter(Boolean).join(' · '), acao: enviando ? 'Enviando...' : 'Confirmar', pode: !enviando, onClick: confirmar }
  }

  const titulos = {
    servicos: 'O que você quer fazer?',
    profissional: 'Com quem?',
    horario: 'Quando fica bom?',
    dados: 'Seus dados',
    revisao: 'Confira e confirme',
  }

  const filtrados = busca.trim()
    ? servicos.filter(s => s.name.toLowerCase().includes(busca.trim().toLowerCase()))
    : servicos

  return (
    <div className="bk" style={cores}>
      <Toaster position="top-center" />
      {cabecalho}

      <main className="bk-wrap">
        <div className="bk-steps" aria-hidden="true">
          {etapas.map((e, i) => <span key={e} className={i <= indice ? 'on' : ''} />)}
        </div>
        <div className="bk-step-title">
          {indice > 0 && (
            <button type="button" className="bk-back" onClick={voltar} aria-label="Voltar"><ArrowLeft size={18} /></button>
          )}
          <h2>{titulos[etapa]}</h2>
        </div>

        {/* ===== 1. Serviços ===== */}
        {etapa === 'servicos' && (
          <>
            {salva?.nome && salva.servicos.length > 0 && (
              <button type="button" className="bk-shortcut" onClick={repetirUltimo}>
                <RotateCcw size={22} color="#4f46e5" />
                <span className="bk-grow">
                  <strong>Oi, {salva.nome.split(' ')[0]}! Repetir o último?</strong>
                  <small>{salva.servicos.map(id => servicos.find(s => String(s.id) === id)?.name).filter(Boolean).join(' + ')}</small>
                </span>
                <ChevronRight size={18} />
              </button>
            )}
            {servicos.length > BUSCA_A_PARTIR_DE && (
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: 14, top: 15, color: '#94a3b8' }} />
                <input className="bk-search" style={{ paddingLeft: 38 }} placeholder="Buscar serviço" value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar serviço" />
              </div>
            )}
            <div className="bk-list" role="group" aria-label="Serviços">
              {filtrados.map(s => {
                const marcado = servicosIds.some(x => String(x) === String(s.id))
                return (
                  <button key={s.id} type="button" role="checkbox" aria-checked={marcado} className="bk-option" onClick={() => alternarServico(s.id)}>
                    <span className="bk-check">{marcado && <Check size={14} strokeWidth={3} />}</span>
                    <span className="bk-grow">
                      <strong>{s.name}</strong>
                      <small>{formatarDuracao(s.duration_minutes)}</small>
                    </span>
                    <span className="bk-price">{formatarPrecoServico(s)}</span>
                  </button>
                )
              })}
              {servicos.length === 0 && <div className="bk-empty"><p>Nenhum serviço disponível no momento.</p></div>}
              {servicos.length > 0 && filtrados.length === 0 && <div className="bk-empty"><p>Nada encontrado com “{busca}”.</p></div>}
            </div>
            {pacote.variavel && (
              <p className="bk-hint" style={{ marginTop: 12 }}>Preço “a partir de”: o valor final depende do comprimento e do volume, e é combinado no atendimento.</p>
            )}
          </>
        )}

        {/* ===== 2. Profissional ===== */}
        {etapa === 'profissional' && (
          <div className="bk-list" role="radiogroup" aria-label="Profissional">
            <button type="button" role="radio" aria-checked={!staffId} className="bk-option" onClick={() => setStaffId('')}>
              <span className="bk-avatar"><Zap size={20} /></span>
              <span className="bk-grow">
                <strong>Sem preferência</strong>
                <small>Mostra todos os horários livres</small>
              </span>
            </button>
            {equipe.map(p => (
              <button key={p.id} type="button" role="radio" aria-checked={String(staffId) === String(p.id)} className="bk-option" onClick={() => setStaffId(String(p.id))}>
                <span className="bk-avatar">{iniciais(p.name)}</span>
                <span className="bk-grow">
                  <strong>{p.name}</strong>
                  <small>Atende {textoDiasDeTrabalho(p.work_days)}</small>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* ===== 3. Horário ===== */}
        {etapa === 'horario' && (
          <>
            {disp.carregando ? (
              <div className="bk-empty"><p>Procurando horários livres...</p></div>
            ) : !disp.primeiro ? (
              <div className="bk-empty">
                <p>
                  {profissional
                    ? `${profissional.name} não tem horário livre nos próximos ${Math.min(regras.diasAbertos, 60)} dias.`
                    : `Não há horário livre nos próximos ${Math.min(regras.diasAbertos, 60)} dias.`}
                </p>
                {profissional && <button type="button" className="bk-link" onClick={() => { setStaffId(''); }}>Ver com qualquer profissional</button>}
              </div>
            ) : (
              <>
                {disp.primeiro && (
                  <button type="button" className="bk-shortcut" onClick={escolherPrimeiroLivre}>
                    <Zap size={22} color="#4f46e5" />
                    <span className="bk-grow">
                      <strong>Primeiro horário livre</strong>
                      <small>{maiuscula(dataPorExtenso(disp.primeiro.date))} às {disp.primeiro.slot.label}</small>
                    </span>
                    <ChevronRight size={18} />
                  </button>
                )}
                <DayStrip dias={disp.porDia} selecionado={disp.diaEscolhido} onSelect={disp.setDiaEscolhido} />
                {disp.slots.length > 0 ? (
                  <SlotPicker slots={disp.slots} selecionado={horaSelecionada} onSelect={setHoraSelecionada} />
                ) : (
                  <div className="bk-empty"><p>{disp.semDadosCompletos ? 'Conferindo este dia...' : 'Sem horário livre neste dia.'}</p></div>
                )}
              </>
            )}

            <div style={{ marginTop: 18 }}>
              {espera.enviada ? (
                <div className="bk-note ok">Você está na lista de espera. Avisamos no WhatsApp quando abrir um horário.</div>
              ) : espera.aberta ? (
                <div className="bk-card">
                  <strong style={{ display: 'block', marginBottom: 10 }}>Lista de espera</strong>
                  <div className="bk-field"><label htmlFor="esp-nome">Nome</label><input id="esp-nome" value={nome} onChange={e => setNome(e.target.value)} autoComplete="name" /></div>
                  <div className="bk-field"><label htmlFor="esp-fone">WhatsApp</label><input id="esp-fone" value={phone} onChange={e => setPhone(mascaraTelefone(e.target.value))} inputMode="tel" autoComplete="tel" placeholder="(00) 00000-0000" /></div>
                  <button type="button" className="bk-cta full" onClick={entrarEspera}>Me avise quando abrir</button>
                </div>
              ) : (
                <button type="button" className="bk-link" onClick={() => setEspera({ aberta: true, enviada: false })}>
                  Não achou um horário bom? Entre na lista de espera
                </button>
              )}
            </div>
          </>
        )}

        {/* ===== 4. Dados ===== */}
        {etapa === 'dados' && pedindoCodigo && (
          <div className="bk-card">
            <CodigoEmail email={email.trim()} codigo={codigo} onCodigo={v => { setCodigo(v); setErroConta('') }} onEnviar={validarCodigo} onReenviar={pedirCodigo}
              onTrocar={() => { setPedindoCodigo(false); setCodigo(''); setErroConta('') }} erro={erroConta} ocupado={ocupadoConta} mostrarBotao={false} />
            <p className="bk-hint" style={{ marginBottom: 0 }}>Na próxima vez, este aparelho já entra direto.</p>
          </div>
        )}
        {etapa === 'dados' && !pedindoCodigo && (
          <form onSubmit={e => { e.preventDefault(); ticket.onClick() }} noValidate>
            <div className="bk-field">
              <label htmlFor="bk-nome">Nome</label>
              <input id="bk-nome" value={nome} onChange={e => setNome(e.target.value)} autoComplete="name" placeholder="Como podemos te chamar?" maxLength={80} />
              {tentouAvancar && !nomeValido && <span className="bk-err">Digite seu nome.</span>}
            </div>
            <div className="bk-field">
              <label htmlFor="bk-fone">WhatsApp</label>
              <input id="bk-fone" value={phone} onChange={e => setPhone(mascaraTelefone(e.target.value))} inputMode="tel" autoComplete="tel" placeholder="(00) 00000-0000" />
              {tentouAvancar && !foneValido
                ? <span className="bk-err">Digite o WhatsApp com DDD.</span>
                : <span className="bk-hint">O salão usa para falar com você e mandar lembretes.</span>}
            </div>
            {conta ? (
              <div className="bk-field">
                <span style={{ fontWeight: 600, fontSize: 14 }}>E-mail confirmado</span>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', wordBreak: 'break-all' }}>
                  <CheckCircle2 size={18} color="#15803d" /> {conta.email}
                  <button type="button" className="bk-link" onClick={trocarConta}>Trocar</button>
                </span>
              </div>
            ) : (
              <div className="bk-field">
                <label htmlFor="bk-email">E-mail</label>
                <input id="bk-email" type="email" inputMode="email" value={email} onChange={e => { setEmail(e.target.value); setErroConta('') }} autoComplete="email" placeholder="voce@email.com" />
                {sugestaoEmail(email) && <button type="button" className="bk-link" style={{ textAlign: 'left', fontSize: 13 }} onClick={() => setEmail(sugestaoEmail(email))}>Quis dizer {sugestaoEmail(email)}?</button>}
                {erroConta
                  ? <span className="bk-err" role="alert">{erroConta}</span>
                  : tentouAvancar && !emailValido(email)
                    ? <span className="bk-err">Digite um e-mail válido.</span>
                    : <span className="bk-hint">Mandamos um código para confirmar. Confirmação, mudança e cancelamento chegam por aqui. Sem senha.</span>}
              </div>
            )}
            <label className="bk-inline" style={{ marginBottom: 16 }}>
              <input type="checkbox" checked={lembrar} onChange={e => setLembrar(e.target.checked)} />
              Lembrar meus dados neste aparelho
            </label>

            {mostrarCupom ? (
              <div className="bk-field">
                <label htmlFor="bk-cupom">Cupom</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input id="bk-cupom" value={cupomCodigo} onChange={e => { setCupomCodigo(e.target.value.toUpperCase()); setCupom(null) }} placeholder="CÓDIGO" />
                  <button type="button" className="bk-cta" onClick={aplicarCupom}>Aplicar</button>
                </div>
                {cupom?.valid && <span className="bk-hint" style={{ color: '#15803d' }}>Desconto de {reais(desconto)} aplicado.</span>}
              </div>
            ) : (
              <button type="button" className="bk-link" onClick={() => setMostrarCupom(true)}><Tag size={14} style={{ verticalAlign: -2 }} /> Tenho um cupom</button>
            )}
            <button type="submit" hidden aria-hidden="true" />
          </form>
        )}

        {/* ===== 5. Revisão ===== */}
        {etapa === 'revisao' && (
          <>
            <div className="bk-card">
              <div className="bk-row"><Calendar size={18} /><div className="bk-grow"><small>Quando</small><strong>{maiuscula(quando)}</strong></div><button type="button" className="bk-link" onClick={() => irPara('horario')}>Mudar</button></div>
              {temEquipe && <div className="bk-row"><User size={18} /><div className="bk-grow"><small>Com</small><strong>{profissional ? profissional.name : 'Primeira profissional livre'}</strong></div><button type="button" className="bk-link" onClick={() => irPara('profissional')}>Mudar</button></div>}
              <div className="bk-row"><MessageCircle size={18} /><div className="bk-grow"><small>Seus dados</small><strong>{nome.trim()}</strong> <span style={{ color: '#64748b' }}>· {phone}</span>{conta && <span style={{ display: 'block', color: '#64748b', wordBreak: 'break-all' }}>{conta.email}</span>}</div><button type="button" className="bk-link" onClick={() => irPara('dados')}>Mudar</button></div>
              <div className="bk-row" style={{ display: 'block' }}>
                {selecionados.map(s => (
                  <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0' }}>
                    <span>{s.name} <span style={{ color: '#64748b', fontSize: 13 }}>· {formatarDuracao(s.duration_minutes)}</span></span>
                    <span>{formatarPrecoServico(s)}</span>
                  </div>
                ))}
                {desconto > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', padding: '4px 0' }}>
                    <span>Cupom {cupomCodigo}</span><span>− {reais(desconto)}</span>
                  </div>
                )}
                {pacote.preco > 0 && (
                  <div className="bk-total"><span>Total{pacote.variavel ? ' (a partir de)' : ''}</span><span>{reais(totalFinal)}</span></div>
                )}
              </div>
            </div>

            {sinal > 0 && (
              <div className="bk-note info">
                <strong>Sinal para garantir o horário: {reais(sinal)}</strong>{'\n'}
                {pixCopyText({ pixKey: perfil?.pix_key, amount: sinal, businessName: nomeSalao })}{'\n'}
                Envie o comprovante no WhatsApp do salão.
              </div>
            )}
            {regras.politica && <div className="bk-note"><strong>Antes de confirmar</strong>{'\n'}{regras.politica}</div>}
            <p className="bk-hint">{textoPrazo(regras.cancelarAteHoras)} Ao confirmar, você recebe um link para ver o horário.</p>
          </>
        )}
      </main>

      {/* Ticket */}
      <div className="bk-ticket">
        <div className="bk-ticket-inner">
          <div className="bk-ticket-info">
            <strong>{ticket.titulo}</strong>
            {ticket.sub && <small>{ticket.sub}</small>}
          </div>
          <button type="button" className="bk-cta" disabled={!ticket.pode} onClick={ticket.onClick}>
            {ticket.acao} {etapa !== 'revisao' && <ChevronRight size={16} />}
          </button>
        </div>
      </div>
    </div>
  )
}
