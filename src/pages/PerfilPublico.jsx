import { useState, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import SiteSalao from '../components/site/SiteSalao'
import { normalizarSite } from '../utils/siteTema'

export default function PerfilPublico() {
  const { userId } = useParams()
  const [loading, setLoading] = useState(true)
  const [dados, setDados] = useState(null)

  useEffect(() => {
    let vivo = true
    supabase.rpc('get_perfil_publico', { p_user_id: userId }).then(({ data, error }) => {
      if (!vivo) return
      setDados(!error && data?.ok && data.profile ? data : null)
      setLoading(false)
    })
    return () => { vivo = false }
  }, [userId])

  const nome = dados?.profile?.business_name
  useEffect(() => {
    if (nome) document.title = nome
  }, [nome])

  if (loading || !dados) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', textAlign: 'center', color: '#64748b' }}>
        {loading ? 'Carregando...' : 'Página não encontrada ou indisponível.'}
      </div>
    )
  }

  return (
    <SiteSalao
      salaoId={userId}
      perfil={dados.profile}
      servicos={dados.services || []}
      fotos={dados.photos || []}
      avaliacoes={dados.reviews}
      site={normalizarSite(dados.site, { pro: dados.site?.pro === true })}
    />
  )
}
