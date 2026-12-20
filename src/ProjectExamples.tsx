import { ArrowRight, LoaderCircle, Play } from 'lucide-react'
import { isDemo } from './api'
import { examples } from './examples'

export function ProjectExamples({ opening, onOpen }: { opening: boolean; onOpen: () => void }) {
  return (
    <div className="project-examples">
      <aside className="instant-demo" aria-labelledby="instant-title">
        <div>
          <h2 id="instant-title">Demo instantánea</h2>
          <p>Explora un Kanban con tareas, responsables y bloqueos a partir de un análisis de ejemplo ya preparado.</p>
        </div>
        <button className="button" type="button" disabled={opening} onClick={onOpen}>
          {opening ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          {opening ? 'Abriendo tablero…' : 'Abrir tablero de ejemplo'}
        </button>
      </aside>
      <section className="examples-section" aria-labelledby="examples-title">
        <div className="examples-heading">
          <h2 id="examples-title">Diseños de ejemplo</h2>
          <p>{isDemo ? 'Elige una captura para probar el flujo local.' : 'Elige una captura y analízala con Gemini.'}</p>
        </div>
        <ul className="example-grid">
          {examples.map(example => (
            <li key={example.id}>
              <a className="example-card" href={opening ? undefined : `#/analizar/${example.id}`} aria-disabled={opening || undefined}>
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
