import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'
import { Save, TriangleAlert } from 'lucide-react'

/**
 * Barra fixa que só aparece quando há algo para salvar. Também segura a saída:
 * menu e botão voltar abrem a pergunta; fechar a aba usa o aviso do navegador.
 */
export default function AlteracoesNaoSalvas({ alterado, salvando, onSalvar, onDescartar }) {
  const bloqueio = useBlocker(({ currentLocation, nextLocation }) => alterado && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    if (!alterado) return undefined
    const avisar = (e) => { e.preventDefault() }
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [alterado])

  async function salvarESair() {
    if (await onSalvar()) bloqueio.proceed()
    else bloqueio.reset()
  }

  return (
    <>
      {alterado && (
        <div className="save-bar" role="region" aria-label="Alterações não salvas">
          <span><TriangleAlert size={18} aria-hidden="true" /> Alterações não salvas</span>
          <div>
            <button type="button" className="ui-btn ui-btn-ghost" onClick={onDescartar} disabled={salvando}>Descartar</button>
            <button type="button" className="ui-btn ui-btn-primary" onClick={onSalvar} disabled={salvando}><Save size={18} /> {salvando ? 'Salvando...' : 'Salvar'}</button>
          </div>
        </div>
      )}
      {bloqueio.state === 'blocked' && (
        <div className="save-ask" role="dialog" aria-modal="true" aria-labelledby="save-ask-t">
          <div className="ui-card">
            <h3 id="save-ask-t">Salvar antes de sair?</h3>
            <p>Você mudou algo nas configurações e ainda não salvou.</p>
            <button type="button" autoFocus className="ui-btn ui-btn-primary" onClick={salvarESair} disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar e sair'}</button>
            <button type="button" className="ui-btn ui-btn-ghost" onClick={() => bloqueio.reset()} disabled={salvando}>Continuar editando</button>
            <button type="button" className="ui-btn ui-btn-ghost" style={{ color: '#b91c1c' }} onClick={() => bloqueio.proceed()} disabled={salvando}>Sair sem salvar</button>
          </div>
        </div>
      )}
    </>
  )
}
