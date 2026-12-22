import { useEffect, useState } from 'react'
import { supabase } from '../../supabaseClient'
import { normalizarSite, variaveisDoSite } from '../../utils/siteTema'

/** Cores do salão no agendamento e no "Meu horário". Falhou ou sem a 051: fica o padrão. */
export function useMarca(salaoId) {
  const [cores, setCores] = useState(undefined)
  useEffect(() => {
    if (!salaoId) return undefined
    let vivo = true
    supabase.rpc('get_marca_publica', { p_user_id: salaoId }).then(({ data }) => {
      if (vivo && data?.ok) setCores(variaveisDoSite(normalizarSite(data.site, { pro: data.site?.pro === true })))
    })
    return () => { vivo = false }
  }, [salaoId])
  return cores
}
