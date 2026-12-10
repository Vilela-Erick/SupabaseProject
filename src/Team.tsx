import { UserPlus, UsersRound } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, describeError } from './api'
import { skillLabels, skills } from './contract'
import type { Skill, Worker } from './contract'
import { Avatar, ErrorNotice, SkillBadge } from './components'

export function Team({ workers, onRegistered }: { workers: Worker[]; onRegistered: (worker: Worker) => void }) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Skill[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setSuccess('')
    setError('')
    const trimmed = name.trim()
    if (!trimmed || Array.from(trimmed).length > 100) {
      setError('Escribe un nombre de entre 1 y 100 caracteres.')
      return
    }
    if (!selected.length) {
      setError('Selecciona al menos una habilidad.')
      return
    }

    setSaving(true)
    try {
      const worker = await api.registerWorker(trimmed, skills.filter(skill => selected.includes(skill)))
      onRegistered(worker)
      setSuccess(`Se registró a ${worker.name}.`)
      setName('')
      setSelected([])
    } catch (error) {
      setError(describeError(error, 'No se pudo registrar al trabajador.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <header className="project-heading">
        <span className="page-icon" aria-hidden="true"><UsersRound size={26} strokeWidth={1.8} /></span>
        <div><h1>Equipo</h1><p>Registra a las personas que podrán recibir tareas en los próximos análisis.</p></div>
      </header>
      <div className="team-layout">
        <section className="panel" aria-labelledby="team-title">
          <div className="panel-heading">
            <h2 id="team-title">Trabajadores</h2>
            <span className="subtle-pill">{workers.length} {workers.length === 1 ? 'persona' : 'personas'}</span>
          </div>
          {workers.length === 0 ? <p className="team-empty">Registra al primer trabajador para asignarle tareas según sus habilidades.</p> : (
            <ul className="worker-list">
              {workers.map(worker => <li key={worker.id}>
                <Avatar name={worker.name} id={worker.id} />
                <div><strong>{worker.name}</strong><div className="badges">{worker.skills.map(skill => <SkillBadge key={skill} skill={skill} />)}</div></div>
              </li>)}
            </ul>
          )}
        </section>
        <form className="panel worker-form" onSubmit={submit} aria-labelledby="register-title">
          <div className="panel-heading"><h2 id="register-title">Registrar trabajador</h2></div>
          <label className="field" htmlFor="worker-name">Nombre
            <input id="worker-name" value={name} onChange={event => setName(event.target.value)} autoComplete="off" placeholder="Nombre completo" required disabled={saving} />
          </label>
          <fieldset disabled={saving}>
            <legend>Habilidades</legend>
            <p className="field-hint">Selecciona al menos una.</p>
            <div className="skill-options">
              {skills.map(skill => <label key={skill}>
                <input type="checkbox" checked={selected.includes(skill)} onChange={event => {
                  const checked = event.target.checked
                  setSelected(current => checked ? [...current, skill] : current.filter(item => item !== skill))
                }} />
                {skillLabels[skill]}
              </label>)}
            </div>
          </fieldset>
          {error && <ErrorNotice>{error}</ErrorNotice>}
          {success && <p className="success" role="status">{success}</p>}
          <button className="button button-primary" type="submit" disabled={saving}><UserPlus size={17} />{saving ? 'Registrando…' : 'Registrar trabajador'}</button>
        </form>
      </div>
    </div>
  )
}
