import { ArrowRight, ImagePlus, LoaderCircle, Play } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, describeError, isDemo } from './api'
import { ErrorNotice } from './components'
import type { Board } from './contract'
import { examples } from './examples'

export function Home({ ready, onCreated }: { ready: boolean; onCreated: (board: Board) => void }) {
  const gallery = useRef<HTMLHeadingElement>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')

  async function openDemo() {
    if (opening) return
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
    <div className="page home-page">
      <section className="home-intro" aria-labelledby="home-title">
        <div>
          <h1 id="home-title">Una imagen. Todo un plan de desarrollo.</h1>
          <p>InWU convierte una interfaz en tareas, asigna responsables según sus habilidades y desbloquea cada tarea cuando se completan sus dependencias.</p>
          <div className="home-actions">
            <a className="button button-primary" href="#/analizar"><ImagePlus size={17} aria-hidden="true" /> Cargar una imagen</a>
            <button className="button" type="button" onClick={() => gallery.current?.focus()}>Usar un diseño de ejemplo <ArrowRight size={16} aria-hidden="true" /></button>
          </div>
        </div>
        <aside className="instant-demo" aria-labelledby="instant-title">
          <div>
            <h2 id="instant-title">Demo instantánea</h2>
            <p>Explora un Kanban con tareas, responsables y bloqueos a partir de un análisis de ejemplo ya preparado.</p>
          </div>
          <button className="button" type="button" disabled={!ready || opening} onClick={() => void openDemo()}>
            {opening ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {opening ? 'Abriendo tablero…' : 'Abrir tablero de ejemplo'}
          </button>
          {error && <ErrorNotice>{error}</ErrorNotice>}
        </aside>
      </section>
      <section className="examples-section" aria-labelledby="examples-title">
        <div className="examples-heading">
          <h2 ref={gallery} id="examples-title" tabIndex={-1}>Diseños de ejemplo</h2>
          <p>{isDemo ? 'Elige una captura para probar el flujo local.' : 'Elige una captura y analízala con Gemini.'}</p>
        </div>
        <ul className="example-grid">
          {examples.map(example => (
            <li key={example.id}>
              <a className="example-card" href={`#/analizar/${example.id}`}>
                <img src={example.image} alt={example.alt} width={900} height={560} />
                <div><h3>{example.title}</h3><ArrowRight size={18} aria-hidden="true" /></div>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
