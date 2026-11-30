// Filet de sécurité : une erreur dans un écran affiche un message et des boutons de sortie, plus jamais un écran blanc.
// Cas particulier : après une mise à jour publiée, un appareil resté sur l'ancienne version peut réclamer un morceau d'app qui
// n'existe plus (« Failed to fetch dynamically imported module ») : on recharge une fois, automatiquement.
import { Component, type ErrorInfo, type ReactNode } from 'react'

const RELOAD_KEY = 'mind.chunk-reload'
export const isChunkError = (e: unknown): boolean =>
  /dynamically imported module|importing a module script failed|loading chunk/i.test(String((e as Error)?.message ?? e))

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State { return { error } }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MIND] erreur d\'affichage', error, info.componentStack)
    if (isChunkError(error)) {
      let already = false
      try { already = sessionStorage.getItem(RELOAD_KEY) === '1'; sessionStorage.setItem(RELOAD_KEY, '1') } catch { /* stockage indisponible */ }
      if (!already) location.reload()
    }
  }

  componentDidMount(): void {
    // l'app a démarré correctement : un futur problème de version pourra de nouveau recharger
    setTimeout(() => { try { sessionStorage.removeItem(RELOAD_KEY) } catch { /* ok */ } }, 10_000)
  }

  private home = () => { location.hash = '#/'; location.reload() }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    const update = isChunkError(error)
    return (
      <div className="flex flex-col justify-center items-center text-center max-w-md mx-auto px-6 gap-4 bg-bg" style={{ minHeight: '100dvh' }}>
        <div className="w-16 h-16 rounded-[20px] flex items-center justify-center text-[30px]" style={{ background: 'color-mix(in srgb, var(--bad) 18%, transparent)' }} aria-hidden>!</div>
        <div className="t-title1">{update ? 'Nouvelle version disponible' : 'Oups, quelque chose a coincé'}</div>
        <p className="text-[15px] text-muted leading-snug">
          {update ? 'MIND a été mis à jour. Recharge pour continuer.' : 'Tes données sont en sécurité : ce qui a été enregistré n\'est pas perdu. Recharge l\'app, ou reviens à l\'accueil.'}
        </p>
        <div className="flex flex-col gap-2.5 w-full mt-2">
          <button type="button" className="h-[52px] rounded-full font-semibold text-[17px] w-full" style={{ background: 'var(--accent)', color: 'var(--on-accent)' }} onClick={() => location.reload()}>Recharger</button>
          {!update && <button type="button" className="h-[52px] rounded-full font-semibold text-[17px] w-full bg-surface" onClick={this.home}>Revenir à l'accueil</button>}
        </div>
        {!update && <details className="text-[12px] text-muted mt-3 max-w-full"><summary className="cursor-pointer">Détail technique</summary><pre className="whitespace-pre-wrap break-words text-left mt-2">{error.message}</pre></details>}
      </div>
    )
  }
}
