// src/pages/Servicos.jsx
import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { ArrowLeft, Save, Trash2, Scissors, DollarSign, Clock, Pencil, Eye, EyeOff, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import Modal from '../components/Modal'
import toast from 'react-hot-toast'
import { useSessionProfile } from '../context/SessionProfile'
import { workspaceId } from '../utils/workspace'
import { formatarDuracao, formatarPrecoServico } from '../utils/serviceBundle'
import { precisaAtualizar } from '../utils/precisaAtualizar'

const DURACOES = [15, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 300, 360]
const RETORNOS = [15, 21, 30, 45, 60, 90]

const FORM_VAZIO = { nome: '', preco: '', precoMax: '', duracao: '60', manutencao: '', pausaDepois: '', pausa: '', comissao: '' }

function numero(v) {
  const n = parseFloat(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Erro de coluna nova: o banco ainda não tem a 047. */
function colunaAusente(error) {
  return /price_max|pause_|commission_percent|active/i.test(error?.message || '')
}

export default function Servicos() {
  const { profile } = useSessionProfile()
  const [servicos, setServicos] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(FORM_VAZIO)
  const [editandoId, setEditandoId] = useState(null)
  const [avancado, setAvancado] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [modalConfig, setModalConfig] = useState({ type: 'info', title: '', message: '' })
  const [idParaExcluir, setIdParaExcluir] = useState(null)

  useEffect(() => { fetchServicos() }, [])

  async function fetchServicos() {
    setLoading(true)
    const { data, error } = await supabase.from('services').select('*').order('name')
    if (error) toast.error('Erro ao carregar serviços')
    else setServicos(data || [])
    setLoading(false)
  }

  const campo = (k) => (e) => setForm(prev => ({ ...prev, [k]: e.target.value }))
  const campoNumero = (k) => (e) => setForm(prev => ({ ...prev, [k]: e.target.value.replace(/[^0-9.,]/g, '') }))

  function editar(s) {
    setEditandoId(s.id)
    setForm({
      nome: s.name || '',
      preco: s.default_price != null ? String(s.default_price) : '',
      precoMax: s.price_max != null ? String(s.price_max) : '',
      duracao: String(s.duration_minutes ?? 60),
      manutencao: s.maintenance_days ? String(s.maintenance_days) : '',
      pausaDepois: s.pause_after_minutes ? String(s.pause_after_minutes) : '',
      pausa: s.pause_minutes ? String(s.pause_minutes) : '',
      comissao: s.commission_percent != null ? String(s.commission_percent) : '',
    })
    setAvancado(Boolean(s.price_max || s.pause_minutes || s.commission_percent != null))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelarEdicao() {
    setEditandoId(null)
    setForm(FORM_VAZIO)
    setAvancado(false)
  }

  const confirmarExclusao = (id, nomeServico) => {
    setIdParaExcluir(id)
    setModalConfig({ type: 'confirm', title: 'Excluir Serviço?', message: `Tem certeza que deseja apagar "${nomeServico}"?` })
    setModalOpen(true)
  }

  async function handleConfirmarModal() {
    if (modalConfig.type === 'confirm' && idParaExcluir) {
      const { count } = await supabase
        .from('appointments')
        .select('*', { count: 'exact', head: true })
        .eq('service_id', idParaExcluir)

      if ((count || 0) > 0) {
        setModalOpen(false)
        toast.error(`Este serviço tem ${count} agendamentos. Use "Ocultar" para tirar do site sem perder o histórico.`, { duration: 6000 })
        return
      }

      const { error } = await supabase.from('services').delete().eq('id', idParaExcluir)
      setModalOpen(false)
      if (!error) {
        toast.success('Serviço excluído!')
        if (editandoId === idParaExcluir) cancelarEdicao()
        fetchServicos()
      } else {
        toast.error('Erro ao excluir: ' + error.message)
      }
    } else {
      setModalOpen(false)
      setIdParaExcluir(null)
    }
  }

  async function alternarAtivo(s) {
    const ativo = s.active !== false
    const { error } = await supabase.from('services').update({ active: !ativo }).eq('id', s.id)
    if (error) return toast.error(colunaAusente(error) ? precisaAtualizar('047') : error.message)
    toast.success(ativo ? 'Serviço oculto no site' : 'Serviço visível no site')
    fetchServicos()
  }

  async function handleSalvar(e) {
    e.preventDefault()
    const preco = numero(form.preco)
    if (!form.nome.trim() || preco == null) return toast.error('Preencha nome e preço!')
    const duracaoNum = parseInt(form.duracao, 10)
    if (!duracaoNum || duracaoNum < 15) return toast.error('Duração mínima: 15 minutos.')

    const precoMax = numero(form.precoMax)
    if (precoMax != null && precoMax < preco) return toast.error('O preço máximo não pode ser menor que o preço inicial.')

    const pausaDepois = numero(form.pausaDepois)
    const pausa = numero(form.pausa)
    const temPausa = (pausa || 0) > 0
    if (temPausa && (!(pausaDepois > 0) || pausaDepois + pausa >= duracaoNum)) {
      return toast.error('A pausa precisa começar depois do início e terminar antes do fim do serviço.')
    }

    const comissao = numero(form.comissao)
    if (comissao != null && (comissao < 0 || comissao > 100)) return toast.error('Comissão entre 0 e 100%.')

    const { data: { user } } = await supabase.auth.getUser()

    const basico = {
      name: form.nome.trim(),
      default_price: preco,
      duration_minutes: duracaoNum,
      maintenance_days: form.manutencao ? Number(form.manutencao) : null,
    }
    const novos = {
      price_max: precoMax != null && precoMax > preco ? precoMax : null,
      pause_after_minutes: temPausa ? pausaDepois : null,
      pause_minutes: temPausa ? pausa : null,
      commission_percent: comissao,
    }
    const usaNovos = novos.price_max != null || novos.pause_minutes != null || novos.commission_percent != null

    const salvar = (dados) => editandoId
      ? supabase.from('services').update(dados).eq('id', editandoId)
      : supabase.from('services').insert({ ...dados, user_id: workspaceId(profile, user.id) })

    let { error } = await salvar({ ...basico, ...novos })
    if (error && colunaAusente(error)) {
      if (usaNovos) return toast.error(precisaAtualizar('047'))
      ;({ error } = await salvar(basico))
    }

    if (error) {
      toast.error(/maintenance_days/i.test(error.message) ? precisaAtualizar('032') : error.message)
      return
    }
    toast.success(editandoId ? 'Serviço atualizado!' : 'Serviço salvo!')
    cancelarEdicao()
    fetchServicos()
  }

  return (
    <div style={{ paddingBottom: '50px' }}>
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} type={modalConfig.type} title={modalConfig.title} message={modalConfig.message} onConfirm={handleConfirmarModal} />

      <div className="header-safe-area" style={{ background: 'white', padding: '15px 20px', position: 'sticky', top: 0, zIndex: 10, boxShadow: '0 4px 6px rgba(0,0,0,0.1)', display: 'flex', alignItems: 'center', gap: '15px' }}>
        <Link to="/" style={{ color: '#000' }}><ArrowLeft size={28} /></Link>
        <h2 style={{ margin: 0, fontSize: '20px', color: '#000' }}>Meus Serviços</h2>
      </div>

      <div className="page-inner" style={{ padding: '20px' }}>
        <div style={{ background: 'white', padding: '20px', borderRadius: '12px', boxShadow: '0 2px 4px rgba(0,0,0,0.1)', border: editandoId ? '2px solid #2563eb' : '1px solid #ddd', marginBottom: '30px' }}>
          <h3 style={{ marginTop: 0, color: '#2563eb', display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Scissors size={20} /> {editandoId ? 'Editar serviço' : 'Novo serviço'}
            {editandoId && (
              <button type="button" onClick={cancelarEdicao} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', display: 'flex', alignItems: 'center', gap: 4 }}>
                <X size={16} /> Cancelar
              </button>
            )}
          </h3>

          <form onSubmit={handleSalvar} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
            <div>
              <label style={lbl}>Nome do serviço</label>
              <input placeholder="Ex: Corte, Pé e mão, Escova" value={form.nome} onChange={campo('nome')} style={inputStyle} />
            </div>

            <div>
              <label style={lbl}>Preço (R$)</label>
              <div style={{ position: 'relative' }}>
                <DollarSign size={16} color="#666" style={{ position: 'absolute', left: '10px', top: '14px' }} />
                <input placeholder="0.00" value={form.preco} onChange={campoNumero('preco')} inputMode="decimal" style={{ ...inputStyle, paddingLeft: '30px' }} />
              </div>
            </div>

            <div>
              <label style={lbl}>Duração</label>
              <div style={{ position: 'relative' }}>
                <Clock size={16} color="#666" style={{ position: 'absolute', left: '10px', top: '14px' }} />
                <select value={form.duracao} onChange={campo('duracao')} style={{ ...inputStyle, paddingLeft: '30px' }}>
                  {DURACOES.map(d => <option key={d} value={d}>{formatarDuracao(d)}</option>)}
                  {!DURACOES.includes(Number(form.duracao)) && <option value={form.duracao}>{formatarDuracao(form.duracao)}</option>}
                </select>
              </div>
            </div>

            <div>
              <label style={lbl}>Retorno automático</label>
              <select value={form.manutencao} onChange={campo('manutencao')} style={inputStyle}>
                <option value="">Sem aviso de retorno</option>
                {RETORNOS.map(d => <option key={d} value={d}>Avisar a cliente em {d} dias</option>)}
                {form.manutencao && !RETORNOS.includes(Number(form.manutencao)) && <option value={form.manutencao}>Avisar a cliente em {form.manutencao} dias</option>}
              </select>
              <small style={hint}>Depois desse prazo, quem fez este serviço recebe um convite para voltar pelo WhatsApp.</small>
            </div>

            <button type="button" onClick={() => setAvancado(v => !v)} style={{ background: 'none', border: 'none', color: '#2563eb', textAlign: 'left', padding: 0, cursor: 'pointer', fontWeight: 'bold' }}>
              {avancado ? '− Menos opções' : '+ Preço variável, pausa e comissão'}
            </button>

            {avancado && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '15px', background: '#f8fafc', borderRadius: '10px', padding: '12px' }}>
                <div>
                  <label style={lbl}>Preço máximo (R$) — opcional</label>
                  <input placeholder="Ex: 300 (vira “a partir de”)" value={form.precoMax} onChange={campoNumero('precoMax')} inputMode="decimal" style={inputStyle} />
                  <small style={hint}>Para serviço que muda com comprimento ou volume. O site mostra “a partir de” e o valor final é combinado no atendimento.</small>
                </div>
                <div>
                  <label style={lbl}>Pausa no meio — opcional</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input placeholder="Começa após (min)" value={form.pausaDepois} onChange={campoNumero('pausaDepois')} inputMode="numeric" style={inputStyle} />
                    <input placeholder="Dura (min)" value={form.pausa} onChange={campoNumero('pausa')} inputMode="numeric" style={inputStyle} />
                  </div>
                  <small style={hint}>Ex.: coloração — aplica em 40 min e deixa agir 40 min. Nesse intervalo a agenda fica livre para outra cliente.</small>
                </div>
                <div>
                  <label style={lbl}>Comissão deste serviço (%) — opcional</label>
                  <input placeholder="Vazio = usa o % da profissional" value={form.comissao} onChange={campoNumero('comissao')} inputMode="decimal" style={inputStyle} />
                  <small style={hint}>Parte do valor que fica com quem atendeu. Preenchido aqui, vale no lugar do percentual cadastrado em Equipe.</small>
                </div>
              </div>
            )}

            <button type="submit" style={btnSalvar}>
              <Save size={20} style={{ marginRight: '10px' }} /> {editandoId ? 'Salvar alterações' : 'Salvar serviço'}
            </button>
          </form>
        </div>

        <h3 style={{ color: '#000' }}>Lista ({servicos.length})</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {loading ? <p style={{ textAlign: 'center' }}>Carregando...</p> : servicos.map(s => {
            const ativo = s.active !== false
            return (
              <div key={s.id} style={{ background: 'white', padding: '15px', borderRadius: '8px', border: '1px solid #ddd', display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: ativo ? 1 : 0.6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                  <div style={{ background: '#eff6ff', padding: '10px', borderRadius: '8px' }}><Scissors size={20} color="#2563eb" /></div>
                  <div>
                    <strong style={{ fontSize: '16px', display: 'block' }}>{s.name}{!ativo && <span style={{ fontSize: '12px', color: '#64748b' }}> (oculto no site)</span>}</strong>
                    <span style={{ fontSize: '14px', color: '#16a34a', fontWeight: 'bold' }}>{formatarPrecoServico(s)}</span>
                    <span style={{ fontSize: '12px', color: '#64748b', display: 'block' }}>
                      {formatarDuracao(s.duration_minutes ?? 60)}
                      {s.pause_minutes ? ` · pausa ${s.pause_minutes} min` : ''}
                      {s.maintenance_days ? ` · retorno ${s.maintenance_days}d` : ''}
                      {s.commission_percent != null ? ` · comissão ${s.commission_percent}%` : ''}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex' }}>
                  <button onClick={() => editar(s)} aria-label={`Editar ${s.name}`} style={iconBtn('#2563eb')}><Pencil size={18} /></button>
                  <button onClick={() => alternarAtivo(s)} aria-label={ativo ? `Ocultar ${s.name}` : `Mostrar ${s.name}`} title={ativo ? 'Ocultar do site' : 'Mostrar no site'} style={iconBtn('#64748b')}>
                    {ativo ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                  <button onClick={() => confirmarExclusao(s.id, s.name)} aria-label={`Excluir ${s.name}`} style={iconBtn('#dc2626')}><Trash2 size={18} /></button>
                </div>
              </div>
            )
          })}

          {servicos.length === 0 && !loading && (
            <p style={{ textAlign: 'center', color: '#999', marginTop: '20px' }}>Nenhum serviço cadastrado.</p>
          )}
        </div>
      </div>
    </div>
  )
}

const inputStyle = { padding: '12px', borderRadius: '8px', border: '1px solid #999', fontSize: '16px', width: '100%', boxSizing: 'border-box' }
const btnSalvar = { padding: '15px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '8px', fontSize: '16px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center' }
const lbl = { display: 'block', fontSize: '12px', fontWeight: 'bold', marginBottom: '5px' }
const hint = { display: 'block', marginTop: '4px', color: '#64748b', fontSize: '12px' }
const iconBtn = (color) => ({ background: 'none', border: 'none', color, cursor: 'pointer', padding: '10px' })
