import type { ReactNode } from 'react'
import { useState } from 'react'
import { ArrowRight, LoaderCircle, Play } from 'lucide-react'
import { api, describeError, isDemo } from './api'
import type { Board } from './contract'
import { ErrorNotice } from './components'
import { ProcessDiagram } from './ProcessDiagram'

export function Home({ notice, ready, onCreated, signedIn }: { notice?: ReactNode; ready: boolean; onCreated: (board: Board) => void; signedIn: boolean }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')

  async function openDemo() {
    if (opening) return
    if (!ready) { window.location.hash = '/analizar/dashboard'; return }
    setOpening(true)
    setError('')
    try {
      onCreated(await api.createExampleProject())
    } catch (error) {
      setError(describeError(error, 'No se pudo abrir el tablero de ejemplo.'))
    } finally {
      setOpening(false)
    }
  }

  return (
    <div className="landing">
      <header className="landing-header">
        <a className="landing-logo" href="#/inicio" aria-label="InWU, inicio">InWU<span aria-hidden="true">.</span></a>
        <nav className="landing-nav" aria-label="Navegación principal">
          <a href="#/inicio" aria-current="page">Inicio</a>
          <a href="#/proyectos">Proyectos</a>
          {!isDemo && <a href="#/cuenta">{signedIn ? 'Cuenta' : 'Iniciar sesión'}</a>}
        </nav>
      </header>
      <main className="landing-main" id="contenido">
        {notice}
        <section className="landing-hero" aria-labelledby="home-title">
          <div className="landing-copy">
            <h1 id="home-title">
              <span className="headline-line">Las grandes ideas</span>{' '}
              <span className="headline-line">no se construyen</span>{' '}
              <span className="headline-line landing-emphasis">solas</span>
            </h1>
            <p>Transforma tus diseños en planes de desarrollo y conecta cada tarea con la persona adecuada.</p>
            <div className="landing-actions">
              <a className="landing-cta" href="#/analizar">Crear proyecto <ArrowRight size={22} aria-hidden="true" /></a>
              <button type="button" className="landing-demo" disabled={opening} onClick={() => void openDemo()}>
                {opening ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
                {opening ? 'Abriendo demo…' : 'Ver demo'}
              </button>
            </div>
            {error && <ErrorNotice>{error}</ErrorNotice>}
          </div>
          <ProcessDiagram />
        </section>
      </main>
    </div>
  )
}
