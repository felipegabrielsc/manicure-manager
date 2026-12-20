import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../supabaseClient'
import { fetchPublicAgenda, fetchPublicOccupation } from '../../utils/scheduling'
import {
  chaveDia,
  disponibilidadePorDia,
  horariosLivres,
  listaDeDias,
  primeiroHorarioLivre,
  semOProprioHorario,
} from '../../utils/publicBooking'

const DIAS_NA_FAIXA_MAX = 60

/**
 * Dias e horários livres para a página pública e para remarcar.
 * Carrega a ocupação de todos os dias numa chamada (050). Sem a 050, a faixa usa
 * só o expediente e o dia escolhido é conferido com get_agenda_publica.
 */
export function useDisponibilidade({
  salonId,
  businessHours,
  regras,
  duracao,
  pausaInicio = null,
  pausa = null,
  profissional = null,
  equipe = [],
  proprio = null, // { inicio, duracaoMin, staffId } ao remarcar
  ativo = true,
}) {
  const totalDias = Math.min(regras?.diasAbertos || 30, DIAS_NA_FAIXA_MAX)
  const [ocupacao, setOcupacao] = useState(null) // { ok, appointments, blockedSlots }
  const [diaEscolhido, setDiaEscolhido] = useState('')
  const [diaExato, setDiaExato] = useState(null) // fallback sem 050
  const [versao, setVersao] = useState(0)
  // Cada leitura guarda a chave do pedido; "carregando" é derivado dela, sem setState no efeito.
  const chaveLeitura = `${salonId}|${totalDias}|${versao}`

  const recarregar = useCallback(() => setVersao(v => v + 1), [])

  useEffect(() => {
    if (!ativo || !salonId) return
    let cancelado = false
    fetchPublicOccupation(supabase, salonId, new Date(), totalDias + 1).then(r => {
      if (!cancelado) setOcupacao({ ...r, chave: chaveLeitura })
    })
    return () => { cancelado = true }
  }, [salonId, totalDias, ativo, chaveLeitura])
  const carregando = Boolean(ativo && salonId && ocupacao?.chave !== chaveLeitura)

  const dias = useMemo(() => listaDeDias(new Date(), totalDias), [totalDias])

  const contexto = useMemo(() => {
    if (!ocupacao) return null
    const appointments = proprio ? semOProprioHorario(ocupacao.appointments, proprio) : ocupacao.appointments
    return { businessHours: businessHours || [], appointments, blockedSlots: ocupacao.blockedSlots }
  }, [ocupacao, businessHours, proprio])

  const opcoes = useMemo(() => ({
    contexto, duracao, pausaInicio, pausa, profissional, equipe, regras,
  }), [contexto, duracao, pausaInicio, pausa, profissional, equipe, regras])

  const porDia = useMemo(() => (contexto && duracao ? disponibilidadePorDia(dias, opcoes) : []), [contexto, duracao, dias, opcoes])

  const primeiro = useMemo(() => (contexto && duracao ? primeiroHorarioLivre(dias, opcoes) : null), [contexto, duracao, dias, opcoes])

  // Dia em uso: o escolhido se ainda tem vaga, senão o primeiro com vaga.
  const diaEmUso = useMemo(() => {
    if (porDia.length === 0) return diaEscolhido
    const atual = porDia.find(d => d.chave === diaEscolhido)
    if (atual && atual.livres > 0) return diaEscolhido
    return porDia.find(d => d.livres > 0)?.chave || ''
  }, [porDia, diaEscolhido])

  // Sem 050: confere o dia em uso com a ocupação real daquele dia.
  const diaParaConferir = ocupacao && !ocupacao.ok ? diaEmUso : ''
  useEffect(() => {
    if (!diaParaConferir || !salonId) return
    let cancelado = false
    fetchPublicAgenda(supabase, salonId, new Date(`${diaParaConferir}T12:00:00`)).then(ctx => {
      if (!cancelado && ctx.ok) setDiaExato({ chave: `${diaParaConferir}|${versao}`, appointments: ctx.appointments, blockedSlots: ctx.blockedSlots })
    })
    return () => { cancelado = true }
  }, [diaParaConferir, salonId, versao])

  const slots = useMemo(() => {
    if (!diaEmUso || !contexto || !duracao) return []
    const date = new Date(`${diaEmUso}T12:00:00`)
    let ctx = contexto
    if (ocupacao && !ocupacao.ok) {
      if (!diaExato || diaExato.chave !== `${diaEmUso}|${versao}`) return []
      const appointments = proprio ? semOProprioHorario(diaExato.appointments, proprio) : diaExato.appointments
      ctx = { ...contexto, appointments, blockedSlots: diaExato.blockedSlots }
    }
    return horariosLivres({ ...opcoes, contexto: ctx, date })
  }, [diaEmUso, contexto, duracao, ocupacao, diaExato, opcoes, proprio, versao])

  return {
    carregando,
    porDia,
    diaEscolhido: diaEmUso,
    setDiaEscolhido,
    slots,
    primeiro: primeiro ? { ...primeiro, chave: chaveDia(primeiro.date) } : null,
    recarregar,
    semDadosCompletos: Boolean(ocupacao && !ocupacao.ok),
  }
}
