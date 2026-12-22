// Área da cliente: próximos horários, histórico, avaliações e dados. Entra com
// e-mail e código. ?horario=<token> guarda na conta um horário marcado pelo salão.
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { CalendarHeart, ChevronRight, LogOut, Star, UserRound } from 'lucide-react'
import { supabase } from '../supabaseClient'
import { dataPorExtenso, horaCurta, maiuscula, mascaraTelefone, telefoneValido } from '../utils/publicBooking'
import EntrarComCodigo from '../components/conta/EntrarComCodigo'
import AvaliarForm from '../components/conta/AvaliarForm'
import '../components/booking/booking.css'

const STATUS = {
  PENDENTE: ['Aguardando confirmação', '#92400e', '#fef3c7'],
  AGENDADO: ['Confirmado', '#166534', '#dcfce7'],
  CONCLUIDO: ['Concluído', '#334155', '#f1f5f9'],
  CANCELADO: ['Cancelado', '#991b1b', '#fee2e2'],
  FALTOU: ['Não realizado', '#991b1b', '#fee2e2'],
}

async function buscarTudo(user) {
  const [horarios, conta] = await Promise.all([
    supabase.rpc('meus_horarios'),
    supabase.from('client_accounts').select('name, phone').eq('user_id', user.id).maybeSingle(),
  ])
  return { erro: Boolean(horarios.error), horarios: horarios.data || [], conta: conta.data || null }
}

export default function MinhaConta() {
  const [params, setParams] = useSearchParams()
  const tokenLink = params.get('horario')
  const [user, setUser] = useState(undefined) // undefined carregando, null sem login
  const [dados, setDados] = useState(null)
  const [avaliando, setAvaliando] = useState(null)
  const [editando, setEditando] = useState(false)
  const [agora] = useState(() => Date.now())

  useEffect(() => {
    document.title = 'Meus horários'
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null))
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setUser(s?.user || null))
    return () => subscription.unsubscribe()
  }, [])

  const uid = user?.id
  const recarregar = useCallback(async () => {
    if (uid) setDados(await buscarTudo({ id: uid }))
  }, [uid])

  useEffect(() => {
    if (!uid) return undefined
    let vivo = true
    async function abrir() {
      if (tokenLink) {
        const { data, error } = await supabase.rpc('vincular_horario', { p_token: tokenLink })
        if (!vivo) return
        if (error || !data?.ok) toast.error(data?.reason || 'Não consegui abrir este horário.')
      }
      const tudo = await buscarTudo({ id: uid })
      if (!vivo) return
      setDados(tudo)
      const alvo = tudo.horarios.find(h => h.token === tokenLink)
      if (alvo?.can_review && !alvo.rating) setAvaliando(alvo.token)
    }
    abrir()
    return () => { vivo = false }
  }, [uid, tokenLink])

  async function sair() {
    await supabase.auth.signOut({ scope: 'local' })
    setDados(null)
    setParams({}, { replace: true })
  }

  async function excluir() {
    if (!window.confirm('Excluir sua conta? Seus dados de acesso e suas avaliações são apagados e isso não tem volta. Os horários já marcados continuam valendo no salão.')) return
    const { data, error } = await supabase.rpc('excluir_minha_conta')
    if (error || !data?.ok) return toast.error(data?.reason || 'Não consegui excluir agora.')
    await supabase.auth.signOut({ scope: 'local' })
    toast.success('Conta excluída.')
  }

  if (user === undefined) return <div className="bk bk-center"><p style={{ color: '#64748b' }}>Carregando...</p></div>

  if (!user) {
    return (
      <div className="bk" style={{ paddingBottom: 32 }}>
        <main className="bk-wrap">
          <div className="bk-hero">
            <div className="bk-badge" style={{ background: '#eef4ff' }}><CalendarHeart size={34} color="#2563eb" /></div>
            <h2>Meus horários</h2>
            <p>{tokenLink ? 'Entre para guardar este horário na sua conta e avaliar depois do atendimento.' : 'Veja, remarque e avalie seus atendimentos em um lugar só.'}</p>
          </div>
          <div className="bk-card"><EntrarComCodigo /></div>
          <p className="bk-hint" style={{ textAlign: 'center' }}>Tem um salão? <Link to="/login">Entre no painel</Link></p>
        </main>
      </div>
    )
  }

  const lista = dados?.horarios || []
  const ativo = h => ['PENDENTE', 'AGENDADO'].includes(h.status) && new Date(h.start_time).getTime() > agora
  const proximos = lista.filter(ativo).reverse()
  const passados = lista.filter(h => !ativo(h))

  function cartao(h) {
    const [rotulo, cor, fundo] = STATUS[h.status] || STATUS.PENDENTE
    const inicio = new Date(h.start_time)
    return (
      <article key={h.token} className="bk-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
          <strong>{h.business_name || 'Salão'}</strong>
          <span style={{ background: fundo, color: cor, fontSize: 12, fontWeight: 700, padding: '3px 8px', borderRadius: 999, whiteSpace: 'nowrap' }}>{rotulo}</span>
        </div>
        <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>{maiuscula(dataPorExtenso(inicio))} às {horaCurta(inicio)}</p>
        <p style={{ margin: 0, color: '#64748b', fontSize: 14 }}>{[h.service, h.staff && `com ${h.staff}`].filter(Boolean).join(' · ')}</p>
        {h.rating && avaliando !== h.token && (
          <div style={{ marginTop: 10, fontSize: 14 }}>
            <span aria-label={`Sua nota: ${h.rating} de 5`}>{[1, 2, 3, 4, 5].map(n => <Star key={n} size={16} color="#f59e0b" fill={n <= h.rating ? '#f59e0b' : 'none'} style={{ verticalAlign: -3 }} />)}</span>
            {h.comment && <p style={{ margin: '4px 0 0' }}>{h.comment}</p>}
            {h.reply && <p style={{ margin: '6px 0 0', paddingLeft: 10, borderLeft: '3px solid #e2e8f0', color: '#475569' }}>Resposta: {h.reply}</p>}
          </div>
        )}
        {avaliando === h.token ? (
          <AvaliarForm horario={h} onFechar={() => setAvaliando(null)} onSalvo={() => { setAvaliando(null); recarregar() }} />
        ) : (
          <div style={{ display: 'flex', gap: 16, marginTop: 12, flexWrap: 'wrap' }}>
            {ativo(h) && <Link className="bk-link" to={`/resumo/${h.token}`} style={{ textDecoration: 'none' }}>Ver, remarcar ou cancelar</Link>}
            {h.can_review && <button type="button" className="bk-link" onClick={() => setAvaliando(h.token)}>{h.rating ? 'Mudar avaliação' : 'Avaliar'}</button>}
            {!ativo(h) && <Link className="bk-link" to={`/agendar/${h.salon_id}`} style={{ textDecoration: 'none' }}>Marcar de novo</Link>}
          </div>
        )}
      </article>
    )
  }

  return (
    <div className="bk" style={{ paddingBottom: 32 }}>
      <header className="bk-head">
        <div className="bk-wrap">
          <div className="bk-logo"><UserRound size={24} /></div>
          <div className="bk-grow" style={{ minWidth: 0, flex: 1 }}>
            <h1>{dados?.conta?.name || 'Meus horários'}</h1>
            <p style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.email}</p>
          </div>
          <button type="button" className="bk-back" onClick={sair} aria-label="Sair" title="Sair"><LogOut size={18} /></button>
        </div>
      </header>
      <main className="bk-wrap" style={{ paddingTop: 16 }}>
        {!dados && <p style={{ color: '#64748b' }}>Carregando seus horários...</p>}
        {dados?.erro && (
          <div className="bk-note">Não consegui carregar seus horários. <button type="button" className="bk-link" onClick={recarregar}>Tentar de novo</button></div>
        )}
        {dados && !dados.erro && (
          <>
            <h2 style={{ fontSize: 18 }}>Próximos</h2>
            {proximos.length ? proximos.map(cartao) : (
              <div className="bk-empty" style={{ marginBottom: 14 }}><p style={{ margin: 0 }}>Nenhum horário marcado. Para marcar, abra o link do seu salão.</p></div>
            )}
            {passados.length > 0 && <h2 style={{ fontSize: 18 }}>Histórico</h2>}
            {passados.map(cartao)}
          </>
        )}
        {dados && (
          <section style={{ marginTop: 20 }}>
            <button type="button" className="bk-option" aria-expanded={editando} onClick={() => setEditando(v => !v)}>
              <span className="bk-grow"><strong>Meus dados</strong><small>Nome, WhatsApp e exclusão da conta</small></span><ChevronRight size={18} />
            </button>
            {editando && <MeusDados conta={dados.conta} onSalvo={recarregar} onExcluir={excluir} />}
          </section>
        )}
      </main>
    </div>
  )
}

function MeusDados({ conta, onSalvo, onExcluir }) {
  const [nome, setNome] = useState(conta?.name || '')
  const [fone, setFone] = useState(mascaraTelefone(conta?.phone || ''))
  const [salvando, setSalvando] = useState(false)

  async function salvar(e) {
    e.preventDefault()
    if (nome.trim().length < 2 || !telefoneValido(fone)) return toast.error('Preencha nome e WhatsApp com DDD.')
    setSalvando(true)
    const { data, error } = await supabase.rpc('salvar_conta_cliente', { p_nome: nome.trim(), p_whatsapp: fone })
    setSalvando(false)
    if (error || !data?.ok) return toast.error(data?.reason || 'Não consegui salvar agora.')
    toast.success('Dados salvos.')
    onSalvo()
  }

  return (
    <form className="bk-card" style={{ marginTop: 10 }} onSubmit={salvar}>
      <div className="bk-field"><label htmlFor="mc-nome">Nome</label><input id="mc-nome" value={nome} maxLength={80} autoComplete="name" onChange={e => setNome(e.target.value)} /></div>
      <div className="bk-field"><label htmlFor="mc-fone">WhatsApp</label><input id="mc-fone" value={fone} inputMode="tel" autoComplete="tel" onChange={e => setFone(mascaraTelefone(e.target.value))} /></div>
      <button type="submit" className="bk-cta full" disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar dados'}</button>
      <button type="button" className="bk-link" style={{ color: '#b91c1c', marginTop: 16 }} onClick={onExcluir}>Excluir minha conta</button>
    </form>
  )
}
