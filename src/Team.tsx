import { Pencil, Save, Trash2, UserPlus, UsersRound } from 'lucide-react'
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, describeError } from './api'
import { skillLabels, skills } from './contract'
import type { Skill, Worker } from './contract'
import { Avatar, ErrorNotice, SkillBadge } from './components'

export function Team({ workers, onSaved, onRemoved }: {
  workers: Worker[]
  onSaved: (worker: Worker) => void
  onRemoved: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Skill[]>([])
  const [editing, setEditing] = useState<Worker | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const nameInput = useRef<HTMLInputElement>(null)

  function selectWorker(worker: Worker | null) {
    setEditing(worker)
    setName(worker?.name ?? '')
    setSelected(worker?.skills ?? [])
    setError('')
    setSuccess('')
    nameInput.current?.focus()
  }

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
      const workerSkills = skills.filter(skill => selected.includes(skill))
      const worker = editing
        ? await api.updateWorker(editing.id, trimmed, workerSkills)
        : await api.registerWorker(trimmed, workerSkills)
      onSaved(worker)
      setSuccess(editing ? `Se guardaron los cambios de ${worker.name}.` : `Se registró a ${worker.name}.`)
      setEditing(null)
      setName('')
      setSelected([])
    } catch (error) {
      setError(describeError(error, 'No se pudo guardar el trabajador.'))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!editing || saving) return
    const worker = editing
    if (!window.confirm(`¿Quitar a ${worker.name} del equipo? Sus tareas actuales quedarán sin asignar.`)) return
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      await api.removeWorker(worker.id)
      onRemoved(worker.id)
      selectWorker(null)
      setSuccess(`Se quitó a ${worker.name} del equipo.`)
    } catch (error) {
      setError(describeError(error, 'No se pudo quitar al trabajador.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <header className="project-heading">
        <span className="page-icon" aria-hidden="true"><UsersRound size={26} strokeWidth={1.8} /></span>
        <div><h1>Equipo</h1><p>Gestiona las personas y habilidades disponibles para los próximos análisis.</p></div>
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
                <button className="button button-small worker-edit" type="button" aria-label={`Editar a ${worker.name}`} disabled={saving} onClick={() => selectWorker(worker)}>
                  <Pencil size={14} aria-hidden="true" /> Editar
                </button>
              </li>)}
            </ul>
          )}
        </section>
        <form className="panel worker-form" onSubmit={submit} aria-labelledby="register-title">
          <div className="panel-heading"><h2 id="register-title">{editing ? 'Editar trabajador' : 'Registrar trabajador'}</h2></div>
          <label className="field" htmlFor="worker-name">Nombre
            <input ref={nameInput} id="worker-name" value={name} onChange={event => setName(event.target.value)} autoComplete="off" placeholder="Nombre completo" required disabled={saving} />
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
          <div className="worker-actions">
            <button className="button button-primary" type="submit" disabled={saving}>
              {editing ? <Save size={17} aria-hidden="true" /> : <UserPlus size={17} aria-hidden="true" />}
              {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Registrar trabajador'}
            </button>
            {editing && <>
              <button className="button" type="button" disabled={saving} onClick={() => selectWorker(null)}>Cancelar</button>
              <button className="button button-ghost worker-remove" type="button" disabled={saving} onClick={() => void remove()}><Trash2 size={16} aria-hidden="true" /> Quitar del equipo</button>
            </>}
          </div>
        </form>
      </div>
    </div>
  )
}
