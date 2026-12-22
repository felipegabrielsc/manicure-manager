import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { Link } from 'react-router-dom'
import { ArrowLeft, MapPin, Users, Plus, Trash2, Building2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'
import { precisaAtualizar } from '../utils/precisaAtualizar'
import { exemploComissao, lerComissao } from '../utils/comissao'
import Ajuda from '../components/Ajuda'

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const TODOS_OS_DIAS = [0, 1, 2, 3, 4, 5, 6]

function precisa047(error) {
  return /work_days|accepts_online/i.test(error?.message || '')
}

export default function Equipe() {
  const { profile } = useSessionProfile()
  const [userId, setUserId] = useState(null)
  const [locations, setLocations] = useState([])
  const [staff, setStaff] = useState([])

  const [locNome, setLocNome] = useState('')
  const [locEndereco, setLocEndereco] = useState('')
  const [staffNome, setStaffNome] = useState('')
  const [staffPhone, setStaffPhone] = useState('')
  const [staffLocation, setStaffLocation] = useState('')
  const [staffComissao, setStaffComissao] = useState('')

  useEffect(() => { init() }, [])

  async function init() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const ws = workspaceId(profile, user.id)
    setUserId(ws)

    const [{ data: locs }, { data: team }] = await Promise.all([
      supabase.from('locations').select('*').eq('user_id', ws).order('name'),
      supabase.from('staff_members').select('*, locations(name)').eq('user_id', ws).order('name'),
    ])
    setLocations(locs || [])
    setStaff(team || [])
  }

  async function addLocation(e) {
    e.preventDefault()
    if (!locNome) return toast.error('Informe o nome da unidade')
    const isFirst = locations.length === 0
    const { error } = await supabase.from('locations').insert({
      user_id: userId,
      name: locNome,
      address: locEndereco,
      is_default: isFirst,
    })
    if (error) toast.error('Não consegui adicionar a unidade. Tente de novo.')
    else { toast.success('Unidade adicionada!'); setLocNome(''); setLocEndereco(''); init() }
  }

  async function addStaff(e) {
    e.preventDefault()
    if (!staffNome) return toast.error('Informe o nome')
    const comissao = lerComissao(staffComissao)
    if (comissao === null) return toast.error('A comissão vai de 0 a 100%.')
    const { error } = await supabase.from('staff_members').insert({
      user_id: userId,
      name: staffNome,
      phone: staffPhone.replace(/\D/g, ''),
      location_id: staffLocation || null,
      commission_percent: comissao,
    })
    if (error) toast.error('Erro ao adicionar profissional')
    else { toast.success('Profissional adicionada!'); setStaffNome(''); setStaffPhone(''); setStaffComissao(''); init() }
  }

  async function removerLocation(id) {
    if (!window.confirm('Excluir unidade?')) return
    await supabase.from('locations').delete().eq('id', id)
    init()
  }

  async function convidarStaff(staffId) {
    const { data, error } = await supabase.rpc('criar_convite_staff', { p_staff_id: staffId, p_email: null })
    if (error || !data?.ok) return toast.error(data?.reason || 'Não consegui gerar o convite agora.')
    const link = `${window.location.origin}/cadastro-vip?token=${data.token}`
    await navigator.clipboard.writeText(link)
    toast.success('Link copiado. Envie para a pessoa criar a senha (vale 14 dias).')
  }

  async function salvarComissao(membro, valor) {
    const pct = lerComissao(valor)
    if (pct === null) return toast.error('A comissão vai de 0 a 100%.')
    if (pct === (Number(membro.commission_percent) || 0)) return
    const { error } = await supabase.from('staff_members').update({ commission_percent: pct }).eq('id', membro.id)
    if (error) return toast.error(error.message)
    toast.success(pct ? `Comissão de ${pct}% salva. Vale para os próximos atendimentos.` : 'Sem comissão daqui para frente.')
    init()
  }

  async function atualizarStaff(id, patch, okMsg) {
    const { error } = await supabase.from('staff_members').update(patch).eq('id', id)
    if (error) return toast.error(precisa047(error) ? precisaAtualizar('047') : error.message)
    if (okMsg) toast.success(okMsg)
    init()
  }

  function alternarDia(membro, dia) {
    const atuais = Array.isArray(membro.work_days) ? membro.work_days.map(Number) : TODOS_OS_DIAS
    const novos = atuais.includes(dia) ? atuais.filter(d => d !== dia) : [...atuais, dia].sort()
    if (novos.length === 0) return toast.error('Deixe pelo menos um dia. Para parar de atender, desative a profissional.')
    atualizarStaff(membro.id, { work_days: novos })
  }

  async function removerStaff(membro) {
    if (!window.confirm(`Excluir ${membro.name}?`)) return
    const { error } = await supabase.from('staff_members').delete().eq('id', membro.id)
    if (!error) {
      toast.success('Profissional excluída')
      return init()
    }
    // Tem atendimento ou comissão no histórico: não dá para apagar sem perder isso.
    if (window.confirm(`${membro.name} tem atendimentos no histórico e não pode ser excluída. Desativar? Ela some da agenda e do site, e o histórico fica.`)) {
      atualizarStaff(membro.id, { active: false }, 'Profissional desativada')
    }
  }

  async function setDefault(id) {
    await supabase.from('locations').update({ is_default: false }).eq('user_id', userId)
    await supabase.from('locations').update({ is_default: true }).eq('id', id)
    init()
  }

  return (
    <div style={{ paddingBottom: '50px', minHeight: '100%', background: '#f8fafc' }}>
      <div style={{ background: 'white', padding: '15px 20px', position: 'sticky', top: 0, zIndex: 10, boxShadow: '0 4px 6px rgba(0,0,0,0.05)', display: 'flex', alignItems: 'center', gap: '15px' }}>
        <Link to="/" style={{ color: '#000' }}><ArrowLeft size={28} /></Link>
        <h2 style={{ margin: 0, fontSize: '20px' }}>Equipe & Unidades</h2>
      </div>

      <div className="page-inner" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        <div style={card}>
          <h3 style={{ marginTop: 0, color: '#2563eb', display: 'flex', alignItems: 'center', gap: '8px' }}><Building2 size={20} /> Unidades</h3>
          <Ajuda style={{ margin: '0 0 12px' }}>Cadastre só se o salão tem mais de um endereço. A unidade padrão é a que já vem escolhida em um novo horário.</Ajuda>
          <form onSubmit={addLocation} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
            <input placeholder="Nome (ex: Studio Centro)" value={locNome} onChange={e => setLocNome(e.target.value)} style={inp} />
            <input placeholder="Endereço" value={locEndereco} onChange={e => setLocEndereco(e.target.value)} style={inp} />
            <button type="submit" style={btn}><Plus size={16} /> Adicionar unidade</button>
          </form>
          {locations.map(l => (
            <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', background: '#f8fafc', borderRadius: '8px', marginBottom: '6px' }}>
              <div>
                <strong>{l.name}</strong> {l.is_default && <span style={{ fontSize: '10px', background: '#2563eb', color: 'white', padding: '2px 6px', borderRadius: '4px', marginLeft: '6px' }}>PADRÃO</span>}
                {l.address && <span style={{ display: 'block', fontSize: '12px', color: '#64748b' }}><MapPin size={12} style={{ display: 'inline' }} /> {l.address}</span>}
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                {!l.is_default && <button onClick={() => setDefault(l.id)} style={btnMini}>Padrão</button>}
                <button onClick={() => removerLocation(l.id)} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer' }}><Trash2 size={16} /></button>
              </div>
            </div>
          ))}
        </div>

        <div style={card}>
          <h3 style={{ marginTop: 0, color: '#7c3aed', display: 'flex', alignItems: 'center', gap: '8px' }}><Users size={20} /> Profissionais</h3>
          <p style={{ marginTop: 0, fontSize: '13px', color: '#64748b' }}>
            Com profissionais cadastradas, a cliente escolhe com quem marcar no site (ou “qualquer uma”) e cada uma tem a própria agenda.
            Se você também atende, cadastre-se aqui: horário sem profissional ocupa a agenda de todas.
          </p>
          <form onSubmit={addStaff} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
            <input placeholder="Nome da profissional" value={staffNome} onChange={e => setStaffNome(e.target.value)} style={inp} />
            <input placeholder="WhatsApp (opcional)" value={staffPhone} onChange={e => setStaffPhone(e.target.value)} style={inp} />
            <div>
              <label htmlFor="nova-comissao" style={{ fontSize: 13, fontWeight: 700 }}>Comissão por atendimento (%)</label>
              <input id="nova-comissao" aria-describedby="nova-comissao-ajuda" placeholder="Ex.: 40" value={staffComissao} onChange={e => setStaffComissao(e.target.value)} style={{ ...inp, marginTop: 4 }} inputMode="decimal" />
              <Ajuda id="nova-comissao-ajuda">{exemploComissao(staffComissao)} O total a pagar aparece em Financeiro → Comissões.</Ajuda>
            </div>
            {locations.length > 0 && (
              <select value={staffLocation} onChange={e => setStaffLocation(e.target.value)} style={inp}>
                <option value="">Sem unidade vinculada</option>
                {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            )}
            <button type="submit" style={{ ...btn, background: '#7c3aed' }}><Plus size={16} /> Adicionar profissional</button>
          </form>
          {staff.length > 0 && <Ajuda style={{ margin: '0 0 10px' }}><strong>Convidar</strong> copia um link para a pessoa entrar com a própria senha: ela não vê Equipe, Planos nem Configurações. Um serviço pode ter comissão própria, em Serviços.</Ajuda>}
          {staff.length === 0 ? <p style={{ color: '#94a3b8' }}>Nenhuma profissional cadastrada.</p> : staff.map(s => {
            const dias = Array.isArray(s.work_days) ? s.work_days.map(Number) : TODOS_OS_DIAS
            const ativa = s.active !== false
            return (
            <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '10px', background: '#f8fafc', borderRadius: '8px', marginBottom: '6px', gap: '8px', opacity: ativa ? 1 : 0.6 }}>
              <div style={{ flex: 1 }}>
                <strong>{s.name}</strong>{!ativa && <span style={{ fontSize: '11px', color: '#dc2626' }}> (inativa)</span>}
                {s.locations?.name && <span style={{ display: 'block', fontSize: '12px', color: '#64748b' }}>{s.locations.name}</span>}
                {s.auth_user_id && <span style={{ display: 'block', fontSize: '11px', color: '#16a34a', fontWeight: 'bold' }}>Já tem acesso próprio</span>}
                <label htmlFor={`comissao-${s.id}`} style={{ display: 'block', marginTop: 8, fontSize: '12px', color: '#334155', fontWeight: 700 }}>Comissão por atendimento (%)</label>
                <input id={`comissao-${s.id}`} defaultValue={s.commission_percent || ''} placeholder="Sem comissão" onBlur={e => salvarComissao(s, e.target.value)} style={{ ...inp, padding: '6px', marginTop: '4px' }} inputMode="decimal" />
                <Ajuda>{exemploComissao(s.commission_percent)}</Ajuda>
                <label style={{ display: 'block', fontSize: '11px', color: '#64748b', marginTop: '8px' }}>Dias que atende</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' }}>
                  {DIAS.map((nome, dia) => (
                    <button
                      key={dia}
                      type="button"
                      onClick={() => alternarDia(s, dia)}
                      aria-pressed={dias.includes(dia)}
                      style={{ ...btnMini, background: dias.includes(dia) ? '#7c3aed' : 'white', color: dias.includes(dia) ? 'white' : '#334155' }}
                    >{nome}</button>
                  ))}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#334155', marginTop: '8px' }}>
                  <input type="checkbox" checked={s.accepts_online !== false} onChange={e => atualizarStaff(s.id, { accepts_online: e.target.checked })} />
                  Aparece para escolher no site
                </label>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <button type="button" onClick={() => convidarStaff(s.id)} title="Copia um link para a pessoa criar o próprio acesso" style={btnMini}>{s.auth_user_id ? 'Novo convite' : 'Convidar'}</button>
                <button type="button" onClick={() => atualizarStaff(s.id, { active: !ativa }, ativa ? 'Profissional desativada' : 'Profissional ativada')} style={btnMini}>{ativa ? 'Desativar' : 'Ativar'}</button>
                <button onClick={() => removerStaff(s)} aria-label={`Excluir ${s.name}`} style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer' }}><Trash2 size={16} /></button>
              </div>
            </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

const card = { background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd' }
const inp = { padding: '12px', borderRadius: '8px', border: '1px solid #ccc', fontSize: '16px', width: '100%', boxSizing: 'border-box' }
const btn = { padding: '14px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }
const btnMini = { padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', cursor: 'pointer', fontSize: '11px' }
