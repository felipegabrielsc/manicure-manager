import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, ImagePlus, Trash2 } from 'lucide-react'
import { supabase } from '../supabaseClient'
import toast from 'react-hot-toast'
import { maxFotos } from '../utils/siteTema'
import { precisaAtualizar } from '../utils/precisaAtualizar'

const MAX_BYTES = 2.5 * 1024 * 1024

export async function uploadPublicFile(userId, file) {
  if (!file || !userId) throw new Error('Arquivo inválido')
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error('Use JPG, PNG ou WEBP')
  if (file.size > MAX_BYTES) throw new Error('A foto precisa ter até 2,5 MB')
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${userId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('portfolio').upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw new Error(error.message.includes('Bucket') ? precisaAtualizar('027') : error.message)
  const { data: pub } = supabase.storage.from('portfolio').getPublicUrl(path)
  return { path, url: pub.publicUrl }
}

export default function PortfolioEditor({ userId, coverUrl, logoUrl, onBrandChange, pro = false, onFotos }) {
  const MAX = maxFotos(pro)
  const [fotos, setFotos] = useState([])
  const [subindo, setSubindo] = useState(false)

  useEffect(() => {
    if (!userId) return
    carregar()
  }, [userId])

  // A prévia da página mostra as mesmas fotos.
  useEffect(() => { onFotos?.(fotos) }, [fotos, onFotos])

  async function carregar() {
    const { data } = await supabase
      .from('portfolio_photos')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    // sort é estável: na mesma posição, a mais nova vem antes (igual à página).
    setFotos([...(data || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)))
  }

  async function enviarSimples(e, kind) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (fotos.length >= MAX) return toast.error(`No máximo ${MAX} itens`)
    setSubindo(true)
    try {
      const up = await uploadPublicFile(userId, file)
      const { error } = await supabase.from('portfolio_photos').insert({
        user_id: userId,
        public_url: up.url,
        storage_path: up.path,
        kind,
      })
      if (error) throw error
      toast.success('Foto adicionada')
      carregar()
    } catch (err) {
      toast.error(err.message?.includes('portfolio_photos') ? precisaAtualizar('027/028') : (err.message || 'Falha no upload'))
    }
    setSubindo(false)
  }

  async function enviarAntesDepois(e) {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (files.length < 2) return toast.error('Escolha 2 fotos: antes e depois')
    if (fotos.length >= MAX) return toast.error(`No máximo ${MAX} itens`)
    setSubindo(true)
    try {
      const antes = await uploadPublicFile(userId, files[0])
      const depois = await uploadPublicFile(userId, files[1])
      const { error } = await supabase.from('portfolio_photos').insert({
        user_id: userId,
        public_url: depois.url,
        extra_url: antes.url,
        storage_path: depois.path,
        kind: 'antes_depois',
      })
      if (error) throw error
      toast.success('Antes e depois salvos')
      carregar()
    } catch (err) {
      toast.error(err.message || 'Falha no upload')
    }
    setSubindo(false)
  }

  async function enviarMarca(e, campo) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setSubindo(true)
    try {
      const up = await uploadPublicFile(userId, file)
      onBrandChange?.(campo, up.url)
      toast(campo === 'logo_url' ? 'Logo pronta. Salve para publicar.' : 'Capa pronta. Salve para publicar.')
    } catch (err) {
      toast.error(err.message || 'Falha no upload')
    }
    setSubindo(false)
  }

  async function mover(i, passo) {
    const nova = [...fotos]
    ;[nova[i], nova[i + passo]] = [nova[i + passo], nova[i]]
    const mudou = nova.map((f, pos) => ({ ...f, position: pos + 1 })).filter((f, pos) => fotos[pos]?.id !== f.id || fotos[pos]?.position !== f.position)
    setFotos(nova.map((f, pos) => ({ ...f, position: pos + 1 })))
    const respostas = await Promise.all(mudou.map(f => supabase.from('portfolio_photos').update({ position: f.position }).eq('id', f.id)))
    if (respostas.some(r => r.error)) {
      toast.error('Não consegui mudar a ordem.')
      carregar()
    }
  }

  async function legendar(foto, texto) {
    const caption = texto.trim().slice(0, 80) || null
    if (caption === (foto.caption || null)) return
    const { error } = await supabase.from('portfolio_photos').update({ caption }).eq('id', foto.id)
    if (error) return toast.error('Não consegui salvar a legenda.')
    setFotos(prev => prev.map(f => (f.id === foto.id ? { ...f, caption } : f)))
    toast.success('Legenda salva')
  }

  async function remover(foto) {
    if (!window.confirm('Apagar esta foto da página?')) return
    await supabase.storage.from('portfolio').remove([foto.storage_path])
    const { error } = await supabase.from('portfolio_photos').delete().eq('id', foto.id)
    if (error) return toast.error('Não deu para apagar')
    setFotos(prev => prev.filter(f => f.id !== foto.id))
  }

  return (
    <div style={{ background: 'white', padding: '20px', borderRadius: '12px', border: '1px solid #ddd', marginBottom: '20px' }}>
      <h3 style={{ marginTop: 0, color: '#db2777' }}>Fotos do perfil</h3>
      <p style={{ color: '#64748b', fontSize: '13px', marginTop: 0 }}>
        Capa e logo entram quando você salvar as configurações. As fotos da galeria, as legendas e a ordem são gravadas na hora. {fotos.length} de {MAX} fotos{pro ? '' : ' (24 no plano Pro)'}.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
        <label className="ui-btn ui-btn-ghost" style={{ fontSize: 13, padding: '8px 10px', cursor: 'pointer' }}>
          Capa
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={subindo} onChange={e => enviarMarca(e, 'cover_url')} />
        </label>
        <label className="ui-btn ui-btn-ghost" style={{ fontSize: 13, padding: '8px 10px', cursor: 'pointer' }}>
          Logo
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={subindo} onChange={e => enviarMarca(e, 'logo_url')} />
        </label>
      </div>
      {(coverUrl || logoUrl) && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, alignItems: 'center' }}>
          {coverUrl && <img src={coverUrl} alt="" style={{ height: 48, width: 80, objectFit: 'cover', borderRadius: 8 }} />}
          {logoUrl && <img src={logoUrl} alt="" style={{ height: 48, width: 48, objectFit: 'cover', borderRadius: '50%' }} />}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <label className="ui-btn ui-btn-primary" style={{ fontSize: '13px', padding: '8px 12px', cursor: subindo ? 'wait' : 'pointer' }}>
          <ImagePlus size={16} /> Trabalho
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={subindo} onChange={e => enviarSimples(e, 'unha')} />
        </label>
        <label className="ui-btn ui-btn-ghost" style={{ fontSize: '13px', padding: '8px 12px', cursor: subindo ? 'wait' : 'pointer' }}>
          <ImagePlus size={16} /> Salão
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={subindo} onChange={e => enviarSimples(e, 'salao')} />
        </label>
        <label className="ui-btn ui-btn-ghost" style={{ fontSize: '13px', padding: '8px 12px', cursor: subindo ? 'wait' : 'pointer' }}>
          <ImagePlus size={16} /> Antes e depois
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden multiple disabled={subindo} onChange={enviarAntesDepois} />
        </label>
      </div>
      {fotos.length === 0 ? (
        <p style={{ color: '#94a3b8', fontSize: '13px', margin: 0 }}>Nenhuma foto ainda.</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
          {fotos.map((f, i) => (
            <div key={f.id}>
            <div style={{ position: 'relative', borderRadius: '10px', overflow: 'hidden' }}>
              {f.kind === 'antes_depois' && f.extra_url ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', aspectRatio: '2 / 1' }}>
                  <img src={f.extra_url} alt="Antes" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <img src={f.public_url} alt="Depois" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
              ) : (
                <div style={{ aspectRatio: '1' }}>
                  <img src={f.public_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
              )}
              <span style={{ position: 'absolute', left: 6, bottom: 6, background: 'rgba(15,23,42,0.7)', color: 'white', fontSize: 10, padding: '2px 6px', borderRadius: 6 }}>
                {f.kind === 'salao' ? 'Salão' : f.kind === 'antes_depois' ? 'Antes/depois' : 'Trabalho'}
              </span>
              <button type="button" onClick={() => remover(f)} aria-label="Apagar foto" style={{ position: 'absolute', top: 6, right: 6, background: '#fff', border: 'none', borderRadius: 8, width: 36, height: 36, cursor: 'pointer' }}>
                <Trash2 size={16} color="#dc2626" />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
              <button type="button" style={ordem} disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Mover para antes"><ArrowLeft size={16} /></button>
              <input key={f.caption || ''} defaultValue={f.caption || ''} maxLength={80} placeholder="Legenda" aria-label="Legenda da foto" onBlur={e => legendar(f, e.target.value)} style={{ flex: 1, minWidth: 0, padding: 8, borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 14 }} />
              <button type="button" style={ordem} disabled={i === fotos.length - 1} onClick={() => mover(i, 1)} aria-label="Mover para depois"><ArrowRight size={16} /></button>
            </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const ordem = { width: 34, border: '1px solid #e2e8f0', background: 'white', borderRadius: 8, cursor: 'pointer', color: '#334155', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }
