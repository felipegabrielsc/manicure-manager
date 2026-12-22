// Transforma o registro técnico (listar_auditoria, 051) em frase: quem, o quê, antes → depois.
const FUSO = 'America/Sao_Paulo'

const reais = (v) => `R$ ${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (v) => (v === null || v === undefined || v === '' ? 'padrão da equipe' : `${Number(v)}%`)
const simNao = (v) => (v === false ? 'não' : 'sim')
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

function dataHora(v) {
  const d = new Date(v)
  if (!v || Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d).replace(',', ' às')
}
function dia(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}

const STATUS_HORARIO = { PENDENTE: 'aguardando confirmação', AGENDADO: 'confirmado', CONCLUIDO: 'concluído', CANCELADO: 'cancelado', FALTOU: 'falta' }
const STATUS_COBRANCA = { PENDENTE: 'em aberto', PARCIAL: 'paga em parte', PAGO: 'paga', ESTORNADO: 'estornada', CANCELADO: 'cancelada' }
const minusc = (mapa) => (v) => mapa[v] || String(v ?? '—').toLowerCase()

/** Campos que interessam por tabela: [chave, rótulo, formato]. O resto do registro é ignorado. */
const CAMPOS = {
  appointments: [['start_time', 'Horário', dataHora], ['status', 'Situação', minusc(STATUS_HORARIO)], ['agreed_price', 'Valor', reais], ['staff_id', 'Profissional', null], ['service_id', 'Serviço', null]],
  services: [['name', 'Nome', String], ['default_price', 'Preço', reais], ['price_max', 'Preço máximo', (v) => (v == null ? 'sem' : reais(v))], ['duration_minutes', 'Duração', (v) => `${v ?? 60} min`], ['commission_percent', 'Comissão', pct], ['active', 'No site', simNao]],
  staff_members: [['name', 'Nome', String], ['commission_percent', 'Comissão', (v) => `${Number(v) || 0}%`], ['active', 'Atendendo', simNao], ['accepts_online', 'Aparece no site', simNao], ['work_days', 'Dias que atende', (v) => (Array.isArray(v) ? v.map((d) => DIAS[d]).join(', ') : 'todos')]],
  transactions: [['type', 'Tipo', (v) => (v === 'DESPESA' ? 'despesa' : 'receita')], ['amount', 'Valor', reais], ['description', 'Descrição', (v) => v || '—'], ['date', 'Data', dia]],
  financial_charges: [['original_amount', 'Valor', reais], ['discount_amount', 'Desconto', reais], ['status', 'Situação', minusc(STATUS_COBRANCA)], ['due_date', 'Vencimento', dia]],
  financial_payments: [['amount', 'Valor', reais], ['method', 'Forma', (v) => v || '—'], ['received_at', 'Recebido em', dataHora]],
  commission_entries: [['amount_due', 'Comissão', reais], ['status', 'Situação', (v) => ({ PENDENTE: 'a pagar', PAGO: 'paga', CANCELADO: 'cancelada' }[v] || '—')]],
}

export const GRUPOS = { agenda: 'Agenda', dinheiro: 'Dinheiro', cadastro: 'Equipe e serviços' }
const GRUPO = { appointments: 'agenda', services: 'cadastro', staff_members: 'cadastro' }
// Em uma ação só (ex.: concluir), a linha que dá o título é a de menor número.
const PESO = { appointments: 0, staff_members: 1, services: 1, financial_payments: 2, transactions: 3, financial_charges: 4, commission_entries: 5 }

function valor(item, lado, chave, formato) {
  const depois = lado === 'after_data'
  if (chave === 'staff_id') return (depois ? item.staff_name : item.staff_name_before) || (item[lado]?.staff_id ? 'profissional excluída' : 'sem profissional')
  if (chave === 'service_id') return (depois ? item.service_name : item.service_name_before) || 'outro serviço'
  return formato(item[lado]?.[chave])
}

function mudancasDe(item) {
  if (item.action !== 'UPDATE') return []
  const a = item.before_data || {}
  const d = item.after_data || {}
  return (CAMPOS[item.entity] || [])
    .filter(([k]) => JSON.stringify(a[k] ?? null) !== JSON.stringify(d[k] ?? null))
    .map(([k, campo, formato]) => ({ campo, de: valor(item, 'before_data', k, formato), para: valor(item, 'after_data', k, formato) }))
    .filter((m) => m.de !== m.para)
}

function tituloDe(item, mudancas) {
  const a = item.before_data || {}
  const d = item.after_data || {}
  const x = item.after_data || item.before_data || {}
  const de = item.client_name ? ` de ${item.client_name}` : ''
  const novo = item.action === 'INSERT'
  const apagou = item.action === 'DELETE'
  const status = !novo && !apagou && a.status !== d.status ? d.status : null
  switch (item.entity) {
    case 'appointments': {
      const quando = ` (${dataHora(x.start_time)})`
      if (apagou) return `Apagou o horário${de}${quando}`
      if (status === 'CONCLUIDO') return `Concluiu o atendimento${de}${quando}`
      if (status === 'CANCELADO') return `Cancelou o horário${de}${quando}`
      if (status === 'FALTOU') return `Registrou a falta${de}${quando}`
      if (status && a.status === 'CONCLUIDO') return `Reabriu o atendimento${de}${quando}`
      if (mudancas.some((m) => m.campo === 'Horário')) return `Remarcou o horário${de}`
      if (status === 'AGENDADO') return `Confirmou o horário${de}${quando}`
      return `Alterou o horário${de}${quando}`
    }
    case 'services': return `${novo ? 'Criou' : apagou ? 'Excluiu' : 'Alterou'} o serviço ${x.name || ''}`.trim()
    case 'staff_members': return `${novo ? 'Cadastrou' : apagou ? 'Excluiu' : 'Alterou'} ${x.name || 'profissional'} na equipe`
    case 'transactions': {
      const nome = x.type === 'DESPESA' ? 'a despesa' : 'a receita'
      return `${novo ? 'Lançou' : apagou ? 'Apagou' : 'Alterou'} ${nome}${x.description ? ` “${x.description}”` : ''} de ${reais(x.amount)}`
    }
    case 'financial_payments': {
      if (apagou) return `Apagou o recebimento de ${reais(x.amount)}${de && ` (${item.client_name})`}`
      if (!novo) return `Alterou um recebimento${de}`
      return `${x.entry_type === 'ESTORNO' ? 'Estornou' : 'Registrou o recebimento de'} ${reais(x.amount)}${de}`
    }
    case 'financial_charges': {
      if (status === 'CANCELADO') return `Cancelou a cobrança${de} de ${reais(x.original_amount)}`
      return `${novo ? 'Criou' : apagou ? 'Apagou' : 'Alterou'} a cobrança${de}${novo || apagou ? ` de ${reais(x.original_amount)}` : ''}`
    }
    case 'commission_entries': {
      const quem = x.staff_name ? ` de ${x.staff_name}` : ''
      if (status === 'PAGO') return `Pagou a comissão${quem} de ${reais(x.amount_due)}`
      return `${novo ? 'Gerou' : apagou ? 'Apagou' : 'Alterou'} a comissão${quem}${novo || apagou ? ` de ${reais(x.amount_due)}` : ''}`
    }
    default: return 'Alterou um registro'
  }
}

export function quemFez(item) {
  if (item.actor_kind === 'cliente') return { nome: item.client_name || item.actor_name || 'Cliente', papel: 'cliente, pelo link' }
  if (item.actor_kind === 'sistema') return { nome: 'Sistema', papel: 'automático' }
  if (item.actor_is_owner) return { nome: item.actor_name || 'Conta principal', papel: 'conta principal' }
  return { nome: item.actor_name || 'Usuário removido', papel: 'equipe' }
}

/**
 * Lista pronta para a tela. Linhas da mesma ação (mesmo instante e autor) viram
 * uma: concluir um atendimento mexe em horário, cobrança, pagamento e comissão.
 */
export function montarAuditoria(linhas) {
  const acoes = new Map()
  for (const item of linhas || []) {
    const mudancas = mudancasDe(item)
    // Regravação sem diferença visível não é notícia.
    if (item.action === 'UPDATE' && mudancas.length === 0) continue
    const autor = quemFez(item)
    const chave = `${item.created_at}|${item.actor_kind}|${autor.nome}`
    if (!acoes.has(chave)) acoes.set(chave, { quando: item.created_at, autor, itens: [] })
    acoes.get(chave).itens.push({ id: item.id, entity: item.entity, titulo: tituloDe(item, mudancas), mudancas, grupo: GRUPO[item.entity] || 'dinheiro' })
  }
  return [...acoes.values()].map(({ quando, autor, itens }) => {
    itens.sort((a, b) => (PESO[a.entity] ?? 9) - (PESO[b.entity] ?? 9))
    const [principal, ...outros] = itens
    return {
      id: principal.id, quando, autor, titulo: principal.titulo,
      // Situação já está dita no título de concluir, cancelar, confirmar.
      mudancas: principal.mudancas.filter((m) => !(principal.entity === 'appointments' && m.campo === 'Situação' && !/^(Alterou|Remarcou)/.test(principal.titulo))),
      outros: outros.map((o) => (o.mudancas.length ? `${o.titulo} (${o.mudancas.map((m) => `${m.campo.toLowerCase()}: ${m.de} → ${m.para}`).join('; ')})` : o.titulo)),
      grupos: [...new Set(itens.map((i) => i.grupo))],
    }
  })
}

export const quandoFoi = dataHora
