import { describe, expect, it } from 'vitest'
import { montarAuditoria } from './auditoria'

const base = { id: '1', created_at: '2026-12-20T15:00:00Z', actor_kind: 'usuario', actor_is_owner: true, actor_name: 'Studio Aurora', client_name: 'Maria' }
const linha = (extra) => ({ ...base, ...extra })

describe('montarAuditoria', () => {
  it('diz quem mudou, o quê e o antes e depois', () => {
    const [a] = montarAuditoria([linha({
      entity: 'staff_members', action: 'UPDATE', actor_is_owner: false, actor_name: 'Bia', client_name: null,
      before_data: { name: 'Ana', commission_percent: 0 }, after_data: { name: 'Ana', commission_percent: 40 },
    })])
    expect(a.autor).toEqual({ nome: 'Bia', papel: 'equipe' })
    expect(a.titulo).toBe('Alterou Ana na equipe')
    expect(a.mudancas).toEqual([{ campo: 'Comissão', de: '0%', para: '40%' }])
  })

  it('remarcação feita pela cliente mostra os dois horários', () => {
    const [a] = montarAuditoria([linha({
      entity: 'appointments', action: 'UPDATE', actor_kind: 'cliente', actor_name: null,
      before_data: { start_time: '2026-12-22T13:00:00Z', status: 'AGENDADO' }, after_data: { start_time: '2026-12-23T18:30:00Z', status: 'AGENDADO' },
    })])
    expect(a.autor.papel).toBe('cliente, pelo link')
    expect(a.titulo).toBe('Remarcou o horário de Maria')
    expect(a.mudancas).toEqual([{ campo: 'Horário', de: '22/12 às 10:00', para: '23/12 às 15:30' }])
  })

  it('concluir vira uma linha só, com o dinheiro como detalhe', () => {
    const r = montarAuditoria([
      linha({ id: 'c', entity: 'commission_entries', action: 'INSERT', after_data: { staff_name: 'Ana', amount_due: 40, status: 'PENDENTE' } }),
      linha({ id: 'p', entity: 'financial_payments', action: 'INSERT', after_data: { amount: 100, entry_type: 'RECEBIMENTO' } }),
      linha({ id: 'h', entity: 'appointments', action: 'UPDATE', before_data: { start_time: '2026-12-20T13:00:00Z', status: 'AGENDADO' }, after_data: { start_time: '2026-12-20T13:00:00Z', status: 'CONCLUIDO' } }),
    ])
    expect(r).toHaveLength(1)
    expect(r[0].titulo).toBe('Concluiu o atendimento de Maria (20/12 às 10:00)')
    expect(r[0].mudancas).toEqual([])
    expect(r[0].outros[0]).toMatch(/recebimento de R\$\s100,00 de Maria/)
    expect(r[0].grupos).toEqual(['agenda', 'dinheiro'])
  })

  it('ignora regravação sem diferença e não quebra com tabela desconhecida', () => {
    expect(montarAuditoria([linha({ entity: 'financial_charges', action: 'UPDATE', before_data: { original_amount: 50, updated_at: 'a' }, after_data: { original_amount: 50, updated_at: 'b' } })])).toEqual([])
    expect(montarAuditoria([linha({ entity: 'nova', action: 'INSERT', after_data: {} })])[0].titulo).toBe('Alterou um registro')
    expect(montarAuditoria(null)).toEqual([])
  })

  it('distingue sistema de conta removida', () => {
    const f = (x) => montarAuditoria([linha({ entity: 'services', action: 'DELETE', before_data: { name: 'Corte' }, actor_name: null, actor_is_owner: false, ...x })])[0]
    expect(f({ actor_kind: 'sistema' }).autor.nome).toBe('Sistema')
    expect(f({}).autor.nome).toBe('Usuário removido')
    expect(f({}).titulo).toBe('Excluiu o serviço Corte')
  })
})
