import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'
import { OPCOES_SEGMENTO, segmento } from '../config/segmentos'
import { formatarDuracao } from '../utils/serviceBundle'

function sugestoes(tipo) {
  return segmento(tipo).servicos.map(item => ({ ...item, marcado: true, precoTexto: String(item.default_price) }))
}

const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']

export default function Onboarding() {
  const navigate = useNavigate()
  const { profile, refreshProfile } = useSessionProfile()
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [nome, setNome] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [abre, setAbre] = useState('09:00')
  const [fecha, setFecha] = useState('18:00')
  const [tipo, setTipo] = useState('manicure')
  const [servicosSugeridos, setServicosSugeridos] = useState(() => sugestoes('manicure'))
  const [linkPublico, setLinkPublico] = useState('')

  async function copiarLink() {
    if (!linkPublico) return
    try {
      await navigator.clipboard.writeText(linkPublico)
      toast.success('Link copiado')
    } catch {
      toast.error('Não deu para copiar. Selecione o texto.')
    }
  }

  function escolherTipo(novo) {
    setTipo(novo)
    setServicosSugeridos(sugestoes(novo))
  }

  function ajustarServico(i, patch) {
    setServicosSugeridos(prev => prev.map((item, j) => (j === i ? { ...item, ...patch } : item)))
  }

  async function concluir() {
    if (!nome.trim()) return toast.error('Informe o nome do salão')
    if (whatsapp.replace(/\D/g, '').length < 10) return toast.error('Informe o WhatsApp')
    const escolhidos = servicosSugeridos.filter(item => item.marcado && item.name.trim())
    if (escolhidos.length === 0) return toast.error('Escolha pelo menos um serviço')
    setSaving(true)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setSaving(false)
      return toast.error('Sessão expirada')
    }

    const ws = workspaceId(profile, user.id)

    const perfilBase = {
      business_name: nome.trim(),
      whatsapp: whatsapp.replace(/\D/g, ''),
    }
    let { error: perfilErr } = await supabase.from('profiles').update({ ...perfilBase, business_type: tipo }).eq('id', user.id)
    // Banco sem a 046: salva sem o tipo de negócio.
    if (perfilErr && /business_type/i.test(perfilErr.message || '')) {
      ({ error: perfilErr } = await supabase.from('profiles').update(perfilBase).eq('id', user.id))
    }
    if (perfilErr) {
      setSaving(false)
      return toast.error(perfilErr.message || 'Não foi possível salvar o perfil.')
    }

    const rows = []
    for (let d = 0; d < 7; d++) {
      const fechado = d === 0
      rows.push({
        user_id: ws,
        day_of_week: d,
        open_time: abre,
        close_time: fecha,
        is_closed: fechado,
      })
    }
    const { error: delErr } = await supabase.from('business_hours').delete().eq('user_id', ws)
    if (delErr) {
      setSaving(false)
      return toast.error(delErr.message || 'Não foi possível limpar o expediente.')
    }
    const { error: horasErr } = await supabase.from('business_hours').insert(rows)
    if (horasErr) {
      setSaving(false)
      return toast.error(horasErr.message || 'Não foi possível salvar o expediente.')
    }

    const { count, error: countErr } = await supabase.from('services').select('*', { count: 'exact', head: true }).eq('user_id', ws)
    if (countErr) {
      setSaving(false)
      return toast.error(countErr.message || 'Não foi possível ler os serviços.')
    }
    if (!count) {
      const linhas = escolhidos.map(item => ({
        user_id: ws,
        name: item.name.trim(),
        default_price: parseFloat(String(item.precoTexto).replace(',', '.')) || item.default_price,
        duration_minutes: item.duration_minutes || 60,
        maintenance_days: item.maintenance_days || null,
        price_max: item.price_max || null,
        pause_after_minutes: item.pause_after_minutes || null,
        pause_minutes: item.pause_minutes || null,
      }))
      let { error: servErr } = await supabase.from('services').insert(linhas)
      // Banco sem a 047 (ou sem a 032): grava só nome, preço e duração.
      if (servErr && /price_max|pause_|maintenance_days/i.test(servErr.message || '')) {
        ({ error: servErr } = await supabase.from('services').insert(
          linhas.map(({ user_id, name, default_price, duration_minutes }) => ({ user_id, name, default_price, duration_minutes })),
        ))
      }
      if (servErr) {
        setSaving(false)
        return toast.error(servErr.message || 'Não foi possível salvar o serviço.')
      }
    }

    const { error: doneErr } = await supabase.from('profiles').update({
      booking_active: true,
      onboarding_done: true,
    }).eq('id', user.id)
    if (doneErr) {
      setSaving(false)
      return toast.error(doneErr.message || 'Não foi possível concluir o onboarding.')
    }

    await refreshProfile()
    setSaving(false)
    setLinkPublico(`${window.location.origin}/agendar/${ws}`)
    toast.success('Pronto! Copie o link da sua agenda.')
  }

  const passos = [
    {
      title: 'Qual é o seu negócio?',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
          {OPCOES_SEGMENTO.map(o => (
            <button
              key={o.value}
              type="button"
              onClick={() => escolherTipo(o.value)}
              aria-pressed={tipo === o.value}
              style={{ ...inp, marginTop: 0, textAlign: 'left', cursor: 'pointer', background: tipo === o.value ? '#eff6ff' : 'white', borderColor: tipo === o.value ? '#2563eb' : '#cbd5e1', fontWeight: tipo === o.value ? 'bold' : 'normal' }}
            >{o.label}</button>
          ))}
        </div>
      ),
    },
    {
      title: 'Nome do salão',
      body: (
        <input value={nome} onChange={e => setNome(e.target.value)} placeholder={segmento(tipo).exemploNome} style={inp} />
      ),
    },
    {
      title: 'Seu WhatsApp',
      body: (
        <input value={whatsapp} onChange={e => setWhatsapp(e.target.value)} placeholder="(00) 00000-0000" style={inp} />
      ),
    },
    {
      title: 'Horário de atendimento',
      body: (
        <div>
          <p style={{ color: '#64748b', fontSize: '13px' }}>Segunda a sábado. Domingo fica fechado — você muda depois em Configurações.</p>
          <label style={lbl}>Abre</label>
          <input type="time" value={abre} onChange={e => setAbre(e.target.value)} style={inp} />
          <label style={lbl}>Fecha</label>
          <input type="time" value={fecha} onChange={e => setFecha(e.target.value)} style={inp} />
          <p style={{ fontSize: '12px', color: '#94a3b8' }}>{DIAS.filter((_, i) => i !== 0).join(', ')}</p>
        </div>
      ),
    },
    {
      title: 'Seus serviços',
      body: (
        <div>
          <p style={{ color: '#64748b', fontSize: '13px' }}>Sugestões para começar. Ajuste o preço e desmarque o que você não faz. Dá para mudar tudo depois em Serviços.</p>
          {servicosSugeridos.map((item, i) => (
            <div key={item.name + i} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
              <input type="checkbox" checked={item.marcado} onChange={e => ajustarServico(i, { marcado: e.target.checked })} style={{ width: 18, height: 18 }} aria-label={`Usar ${item.name}`} />
              <span style={{ flex: 1, fontSize: '14px' }}>
                {item.name}
                <span style={{ display: 'block', fontSize: '12px', color: '#94a3b8' }}>{formatarDuracao(item.duration_minutes)}{item.price_max ? ' · preço variável' : ''}</span>
              </span>
              <input value={item.precoTexto} onChange={e => ajustarServico(i, { precoTexto: e.target.value.replace(/[^0-9.,]/g, '') })} inputMode="decimal" style={{ ...inp, marginTop: 0, width: '90px' }} aria-label={`Preço de ${item.name}`} />
            </div>
          ))}
        </div>
      ),
    },
  ]

  const atual = passos[step]

  if (linkPublico) {
    return (
      <div style={{ minHeight: '100vh', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
        <div className="ui-card" style={{ padding: '28px', width: '100%', maxWidth: '420px' }}>
          <p style={{ margin: 0, fontSize: '12px', color: '#2563eb', fontWeight: 'bold' }}>ÚLTIMO PASSO</p>
          <h2 style={{ marginTop: '8px' }}>Seu link de agendamento</h2>
          <p style={{ color: '#64748b', fontSize: '14px', lineHeight: 1.5 }}>
            Envie este link no WhatsApp, Instagram ou bio. A cliente escolhe o horário e você só confirma.
          </p>
          <input readOnly value={linkPublico} style={{ ...inp, background: '#f8fafc' }} onFocus={e => e.target.select()} />
          <div style={{ display: 'flex', gap: '8px', marginTop: '20px' }}>
            <button type="button" className="ui-btn ui-btn-ghost" style={{ flex: 1 }} onClick={copiarLink}>Copiar link</button>
            <button type="button" className="ui-btn ui-btn-primary" style={{ flex: 1 }} onClick={() => navigate('/')}>Ir para a agenda</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
      <div className="ui-card" style={{ padding: '28px', width: '100%', maxWidth: '420px' }}>
        <p style={{ margin: 0, fontSize: '12px', color: '#2563eb', fontWeight: 'bold' }}>PASSO {step + 1} DE {passos.length}</p>
        <h2 style={{ marginTop: '8px' }}>{atual.title}</h2>
        {atual.body}
        <div style={{ display: 'flex', gap: '8px', marginTop: '20px' }}>
          {step > 0 && (
            <button type="button" onClick={() => setStep(s => s - 1)} style={{ ...btn, background: 'white', color: '#2563eb', border: '1px solid #2563eb' }}>Voltar</button>
          )}
          {step < passos.length - 1 ? (
            <button type="button" onClick={() => setStep(s => s + 1)} style={btn}>Continuar</button>
          ) : (
            <button type="button" disabled={saving} onClick={concluir} style={btn}>{saving ? 'Salvando...' : 'Começar a usar'}</button>
          )}
        </div>
      </div>
    </div>
  )
}

const inp = { width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '16px', boxSizing: 'border-box', marginTop: '8px' }
const lbl = { display: 'block', fontSize: '12px', fontWeight: 'bold', marginTop: '12px' }
const btn = { flex: 1, padding: '12px', borderRadius: '8px', border: 'none', background: '#2563eb', color: 'white', fontWeight: 'bold', cursor: 'pointer' }
