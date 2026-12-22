import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { ArrowLeft, ArrowRight, Plus, X } from 'lucide-react'
import { isDemo } from './api'
import { useProjectDraft } from './useProjectDraft'
import { useProjectDesigns } from './useProjectDesigns'
import { PrivateDesignCard, ProjectDesignsStep } from './ProjectDesignsStep'
import type { DesignEntry } from './projectDesigns'
import type { DraftLocation, WizardSaveStatus } from './projectDraftPersistence'
import { imageTypes, skills, skillLabels } from './contract'
import type { Board, Worker } from './contract'
import { planningService } from './services/planningService'
import { ErrorNotice, Loading, SkillBadge } from './components'
import {
  addDesigns, addTechnology, fileKey, MAX_DESIGNS, MAX_PROJECT_DETAIL, MAX_PROJECT_NAME,
  MAX_TECHNOLOGY_NAME, suggestedTechnologies,
} from './projectDraft'
import type { DraftMember, ProjectDraft, WizardStep } from './projectDraft'

const steps = ['Información', 'Diseños', 'Equipo', 'Revisión'] as const
type DraftProps = { draft: ProjectDraft; setDraft: Dispatch<SetStateAction<ProjectDraft>> }

function InformationStep({ draft, setDraft }: DraftProps) {
  const [technology, setTechnology] = useState('')
  const [technologyError, setTechnologyError] = useState('')
  const updateTechnologies = (technologies: string[]) => setDraft(current => ({ ...current, technologies }))

  function addCustomTechnology() {
    const result = addTechnology(draft.technologies, technology)
    setTechnologyError(result.error)
    if (!result.error) {
      updateTechnologies(result.technologies)
      setTechnology('')
    }
  }

  return (
    <div className="wizard-fields">
      <label className="field" htmlFor="project-name">Nombre del proyecto <span className="wizard-required">*</span>
        <input id="project-name" value={draft.name} maxLength={MAX_PROJECT_NAME} required placeholder="Ej. Plataforma de reservas" onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} />
      </label>
      <div className="wizard-field-grid">
        <label className="field" htmlFor="project-description">Descripción
          <textarea id="project-description" rows={4} value={draft.description} maxLength={MAX_PROJECT_DETAIL} placeholder="Describe el producto y su contexto." onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} />
        </label>
        <label className="field" htmlFor="project-objective">Objetivo
          <textarea id="project-objective" rows={4} value={draft.objective} maxLength={MAX_PROJECT_DETAIL} placeholder="¿Qué debe lograr el proyecto?" onChange={event => setDraft(current => ({ ...current, objective: event.target.value }))} />
        </label>
      </div>
      <fieldset className="wizard-technologies">
        <legend>Tecnologías previstas</legend>
        <p className="field-hint">Selecciona las que quieras utilizar o añade una personalizada.</p>
        <div className="skill-options wizard-options">
          {suggestedTechnologies.map(item => <label key={item}>
            <input type="checkbox" checked={draft.technologies.includes(item)} onChange={event => {
              updateTechnologies(event.target.checked ? [...draft.technologies, item] : draft.technologies.filter(value => value !== item))
            }} />
            {item}
          </label>)}
        </div>
        <form className="wizard-inline" onSubmit={event => { event.preventDefault(); addCustomTechnology() }}>
          <label className="field" htmlFor="custom-technology">Tecnología personalizada
            <input id="custom-technology" value={technology} maxLength={MAX_TECHNOLOGY_NAME} onChange={event => { setTechnology(event.target.value); setTechnologyError('') }} placeholder="Ej. Astro" />
          </label>
          <button type="submit" className="button" disabled={!technology.trim()}><Plus size={16} aria-hidden="true" /> Añadir</button>
        </form>
        {technologyError && <ErrorNotice>{technologyError}</ErrorNotice>}
        <div className="wizard-chips" aria-label="Tecnologías personalizadas seleccionadas">
          {draft.technologies.filter(item => !suggestedTechnologies.includes(item)).map(item =>
            <span className="wizard-chip" key={item}>{item}<button type="button" aria-label={`Quitar tecnología ${item}`} onClick={() => updateTechnologies(draft.technologies.filter(value => value !== item))}><X size={14} aria-hidden="true" /></button></span>
          )}
        </div>
      </fieldset>
    </div>
  )
}

function DesignCard({ file, onRemove }: { file: File; onRemove?: () => void }) {
  const [preview, setPreview] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  return (
    <li className="wizard-design">
      <div className="wizard-design-preview">
        {preview && !failed ? <img src={preview} alt={`Vista previa de ${file.name}`} onError={() => setFailed(true)} /> : <span>Vista previa no disponible</span>}
      </div>
      <div className="wizard-design-details">
        <div><strong>{file.name}</strong><small>{Math.max(1, Math.round(file.size / 1024))} KiB</small></div>
        {onRemove && <button type="button" className="button button-small icon-button" aria-label={`Quitar ${file.name}`} onClick={onRemove}><X size={17} aria-hidden="true" /></button>}
      </div>
    </li>
  )
}

function DesignsStep({ draft, setDraft }: DraftProps) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [fileErrors, setFileErrors] = useState<string[]>([])

  function acceptFiles(files: FileList | readonly File[]) {
    const result = addDesigns(draft.designs, Array.from(files))
    setDraft(current => ({ ...current, designs: result.files }))
    setFileErrors(result.errors)
  }

  return (
    <div className="wizard-fields">
      <input ref={input} type="file" accept={imageTypes.join(',')} multiple hidden onChange={event => {
        if (event.currentTarget.files) acceptFiles(event.currentTarget.files)
        event.currentTarget.value = ''
      }} />
      <div className={`dropzone wizard-dropzone${dragging ? ' is-dragging' : ''}`}
        onDragOver={event => { event.preventDefault(); setDragging(true) }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => { event.preventDefault(); setDragging(false); acceptFiles(event.dataTransfer.files) }}>
        <strong>Arrastra tus diseños aquí</strong>
        <p>Hasta {MAX_DESIGNS} imágenes PNG, JPEG o WebP, de 5 MiB como máximo cada una.</p>
        <button type="button" className="button" disabled={draft.designs.length >= MAX_DESIGNS} onClick={() => input.current?.click()}><Plus size={17} aria-hidden="true" /> Seleccionar imágenes</button>
      </div>
      <p className="field-hint">Los archivos se conservan durante esta sesión. Todavía no se guardan en Storage; vuelve a seleccionarlos al recargar.</p>
      <div className="wizard-list-heading">
        <h3>Diseños locales añadidos</h3>
        <span className="wizard-count" role="status">{draft.designs.length} / {MAX_DESIGNS}</span>
      </div>
      {draft.designs.length ? <ul className="wizard-design-grid">
        {draft.designs.map(file => <DesignCard key={fileKey(file)} file={file} onRemove={() => {
          setDraft(current => ({ ...current, designs: current.designs.filter(item => fileKey(item) !== fileKey(file)) }))
          setFileErrors([])
        }} />)}
      </ul> : <p className="wizard-empty">Añade al menos una imagen para continuar.</p>}
      {fileErrors.length > 0 && <ErrorNotice><ul className="wizard-errors">{fileErrors.map((error, index) => <li key={index}>{error}</li>)}</ul></ErrorNotice>}
    </div>
  )
}

function TeamStep({ draft, setDraft, workers }: DraftProps & { workers: Worker[] }) {
  const [workerId, setWorkerId] = useState('')
  const availableWorkers = workers.filter(worker => !draft.members.some(member => member.workerId === worker.id))

  function addMember(worker?: Worker) {
    setDraft(current => ({
      ...current,
      members: [...current.members, {
        id: crypto.randomUUID(), workerId: worker?.id, name: worker?.name ?? '',
        skills: worker ? [...worker.skills] : [], availability: '40',
      }],
    }))
    setWorkerId('')
  }

  function updateMember(id: string, patch: Partial<DraftMember>) {
    setDraft(current => ({ ...current, members: current.members.map(member => member.id === id ? { ...member, ...patch } : member) }))
  }

  return (
    <div className="wizard-fields">
      <div className="wizard-team-actions">
        <div className="wizard-inline">
          <label className="field" htmlFor="reuse-worker">Trabajador existente
            <select id="reuse-worker" value={workerId} disabled={!availableWorkers.length} onChange={event => setWorkerId(event.target.value)}>
              <option value="">{availableWorkers.length ? 'Seleccionar trabajador' : 'No hay trabajadores disponibles'}</option>
              {availableWorkers.map(worker => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
            </select>
          </label>
          <button type="button" className="button" disabled={!workerId} onClick={() => {
            const worker = availableWorkers.find(item => item.id === workerId)
            if (worker) addMember(worker)
          }}>Añadir</button>
        </div>
        <button type="button" className="button button-primary" onClick={() => addMember()}><Plus size={17} aria-hidden="true" /> Nuevo integrante</button>
      </div>
      <div className="wizard-list-heading"><h3>Integrantes del proyecto</h3><span className="wizard-count" role="status">{draft.members.length}</span></div>
      <p className="field-hint">Los cambios de habilidades y disponibilidad se aplican al borrador del proyecto.</p>
      {draft.members.length ? <div className="wizard-member-list">
        {draft.members.map((member, index) => <fieldset className="wizard-member" key={member.id}>
          <legend>Integrante {index + 1}{member.workerId ? ' · Registrado' : ''}</legend>
          <div className="wizard-member-row">
            <label className="field" htmlFor={`member-name-${member.id}`}>Nombre
              <input id={`member-name-${member.id}`} required maxLength={100} value={member.name} onChange={event => updateMember(member.id, { name: event.target.value })} placeholder="Nombre completo" />
            </label>
            <label className="field" htmlFor={`member-hours-${member.id}`}>Disponibilidad (h/semana)
              <input id={`member-hours-${member.id}`} type="number" required min={0} max={168} step={1} value={member.availability} onChange={event => updateMember(member.id, { availability: event.target.value })} />
            </label>
            <button type="button" className="button wizard-remove-member" aria-label={`Quitar integrante ${member.name || index + 1}`} onClick={() => setDraft(current => ({ ...current, members: current.members.filter(item => item.id !== member.id) }))}>Quitar</button>
          </div>
          <fieldset>
            <legend>Habilidades</legend>
            <div className="skill-options wizard-options">
              {skills.map(skill => <label key={skill}>
                <input type="checkbox" checked={member.skills.includes(skill)} onChange={event => updateMember(member.id, {
                  skills: event.target.checked ? [...member.skills, skill] : member.skills.filter(item => item !== skill),
                })} />
                {skillLabels[skill]}
              </label>)}
            </div>
          </fieldset>
        </fieldset>)}
      </div> : <div className="wizard-empty">Aún no hay integrantes. Puedes preparar el proyecto y definir el equipo más adelante.</div>}
    </div>
  )
}

function ReviewStep({ draft, designs, onEdit }: { draft: ProjectDraft; designs: DesignEntry[]; onEdit: (step: WizardStep) => void }) {
  return (
    <div className="wizard-review">
      <section className="wizard-review-section">
        <header><h3>01 · Información</h3><button type="button" className="button button-small" onClick={() => onEdit(0)}>Editar información</button></header>
        <dl className="wizard-summary">
          <div><dt>Nombre</dt><dd>{draft.name.trim()}</dd></div>
          <div><dt>Descripción</dt><dd>{draft.description.trim() || 'Sin descripción'}</dd></div>
          <div><dt>Objetivo</dt><dd>{draft.objective.trim() || 'Sin objetivo definido'}</dd></div>
          <div><dt>Tecnologías</dt><dd><div className="wizard-chips">{draft.technologies.length ? draft.technologies.map(item => <span className="wizard-chip" key={item}>{item}</span>) : 'Sin tecnologías seleccionadas'}</div></dd></div>
        </dl>
      </section>
      <section className="wizard-review-section">
        <header><h3>02 · {isDemo ? 'Diseños locales' : 'Diseños'} ({isDemo ? draft.designs.length : designs.filter(entry => entry.phase === 'saved').length})</h3><button type="button" className="button button-small" onClick={() => onEdit(1)}>Editar diseños</button></header>
        {isDemo
          ? <ul className="wizard-design-grid">{draft.designs.map(file => <DesignCard key={fileKey(file)} file={file} />)}</ul>
          : designs.length
            ? <ul className="wizard-design-grid">{designs.map(entry => <PrivateDesignCard key={entry.requestId} entry={entry} />)}</ul>
            : <p className="wizard-empty">Sin diseños confirmados.</p>}
        {!isDemo && designs.some(entry => entry.phase !== 'saved') && <p className="field-hint">Hay diseños pendientes. Regresa a Diseños para completar sus operaciones.</p>}
      </section>
      <section className="wizard-review-section">
        <header><h3>03 · Equipo ({draft.members.length})</h3><button type="button" className="button button-small" onClick={() => onEdit(2)}>Editar equipo</button></header>
        {draft.members.length ? <ul className="wizard-review-team">{draft.members.map(member => <li key={member.id}>
          <div><strong>{member.name}</strong><div className="badges">{member.skills.map(skill => <SkillBadge key={skill} skill={skill} />)}</div></div>
          <span>{member.availability} h/semana</span>
        </li>)}</ul> : <p className="wizard-empty">Sin integrantes seleccionados.</p>}
      </section>
      <aside className="wizard-integration-note" id="planning-note">
        <h3>{isDemo ? 'Modo local' : 'Planificación del proyecto'}</h3>
        <p>{isDemo
          ? 'Puedes explorar el tablero de ejemplo desde el flujo anterior.'
          : 'Gemini analizará los diseños confirmados y el contexto del proyecto. Las tareas se asignarán según las habilidades, disponibilidad y carga del equipo.'}</p>
        <a className="wizard-text-link" href="#/analizar/imagen">Abrir análisis de una imagen y demo <ArrowRight size={15} aria-hidden="true" /></a>
      </aside>
    </div>
  )
}

const saveLabels: Record<WizardSaveStatus, string> = {
  local: 'Modo local',
  loading: 'Cargando borrador…',
  dirty: 'Cambios sin guardar',
  saving: 'Guardando cambios…',
  saved: 'Cambios guardados',
  error: 'Error al guardar',
  conflict: 'Conflicto de revisión',
}

export function ProjectWizard({ workers, location, onCreated }: { workers: Worker[]; location: DraftLocation; onCreated: (board: Board) => void }) {
  const wizard = useProjectDraft(location)
  const designs = useProjectDesigns(wizard.session)
  const { draft, setDraft, step, visited, errors, status, ready, error, reference } = wizard
  const heading = useRef<HTMLHeadingElement>(null)
  const active = useRef(false)
  const busy = status === 'loading' || status === 'saving' || designs.busy || wizard.generating
  const locked = busy || wizard.planning
  const conflict = status === 'conflict'
  const errorMessage = error?.reason === 'revision_conflict'
    ? 'El borrador cambió desde tu última lectura. Conservamos tus cambios locales.'
    : error?.message

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [step, ready])

  function goTo(target: WizardStep) {
    void wizard.goTo(target, designs.unconfirmed)
  }

  function reloadSaved() {
    if (!window.confirm('Se reemplazarán los cambios de información y equipo sin guardar por la versión del servidor. ¿Continuar?')) return
    void wizard.reload()
  }

  async function generate() {
    const board = await wizard.session.generate(planningService.generate)
    if (board && active.current) onCreated(board)
  }

  return (
    <div className="page wizard-page">
      <header className="wizard-heading">
        <div><h1>Crear proyecto<span>.</span></h1><p>Prepara la información, los diseños y el equipo de tu proyecto.</p></div>
        <a className="button wizard-legacy" href="#/analizar/imagen">Análisis rápido <ArrowRight size={16} aria-hidden="true" /></a>
      </header>
      <nav aria-label="Pasos de creación">
        <ol className="wizard-stepper">
          {steps.map((label, index) => <li key={label}>
            <button className={`wizard-step${index === step ? ' wizard-step-active' : ''}${index < step ? ' wizard-step-complete' : ''}`} type="button" aria-current={index === step ? 'step' : undefined}
              disabled={!ready || index > visited || locked || (conflict && index > step)} onClick={() => goTo(index as WizardStep)}>
              <span className="wizard-step-number">{String(index + 1).padStart(2, '0')}</span><span>{label}</span>
            </button>
          </li>)}
        </ol>
      </nav>
      <section className="panel wizard-panel" aria-labelledby="wizard-step-title" aria-busy={busy}>
        <header className="wizard-panel-heading">
          <h2 id="wizard-step-title" ref={heading} tabIndex={-1}>{steps[step]}</h2>
          <span className="wizard-count">Paso {step + 1} de 4</span>
        </header>
        {!isDemo && <div className="wizard-persistence">
          <div className={`wizard-save-status wizard-save-${status}`} role="status" aria-live="polite">
            <span className="wizard-save-dot" aria-hidden="true" /> {wizard.generating ? 'Generando planificación…' : wizard.planning ? 'Planificación en curso · puedes volver a consultar' : designs.busy ? 'Sincronizando diseños…' : status === 'error' && !ready ? 'Error al cargar borrador' : status === 'saved' && designs.unconfirmed ? 'Información guardada · diseños pendientes' : saveLabels[status]}
            {reference && <small>Rev. {reference.revision}</small>}
          </div>
          {ready && <button type="button" className="button button-small" disabled={locked || conflict || wizard.storageSyncRequired} onClick={() => void wizard.save()}>Guardar borrador</button>}
        </div>}
        {status === 'loading' && <Loading>Cargando borrador…</Loading>}
        {ready && status !== 'loading' && <fieldset className="wizard-step-content" disabled={locked}>
          {step === 0 && <InformationStep draft={draft} setDraft={setDraft} />}
          {step === 1 && (isDemo ? <DesignsStep draft={draft} setDraft={setDraft} /> : <ProjectDesignsStep designs={designs} blocked={conflict} />)}
          {step === 2 && <TeamStep draft={draft} setDraft={setDraft} workers={workers} />}
          {step === 3 && <ReviewStep draft={draft} designs={designs.entries} onEdit={goTo} />}
        </fieldset>}
        {errors.length > 0 && <ErrorNotice><ul className="wizard-errors">{errors.map((issue, index) => <li key={index}>{issue}</li>)}</ul></ErrorNotice>}
        {error && <ErrorNotice retry={!ready ? () => void wizard.reload() : undefined}>
          {errorMessage}
          {wizard.storageSyncRequired && <button type="button" className="button button-small" disabled={busy} onClick={() => void designs.refresh()}>Actualizar diseños</button>}
          {conflict && <div className="wizard-conflict-actions">
            <p>Revisa o copia tus cambios antes de cargar la versión guardada.</p>
            <button type="button" className="button button-small" disabled={busy} onClick={reloadSaved}>Cargar versión guardada</button>
            <button type="button" className="button button-small" disabled={busy} onClick={() => {
              if (window.confirm('Se conservará tu formulario. Al guardarlo, reemplazarás la información, tecnologías y equipo de la versión actual del servidor. Los diseños guardados se conservarán. ¿Continuar?')) {
                void wizard.session.keepLocalChanges()
              }
            }}>Conservar mi versión</button>
          </div>}
        </ErrorNotice>}
        {ready && <footer className="wizard-footer">
          {step > 0
            ? <button type="button" className="button" disabled={locked} onClick={() => goTo((step - 1) as WizardStep)}><ArrowLeft size={17} aria-hidden="true" /> Anterior</button>
            : <a className="button button-ghost" href="#/proyectos"><ArrowLeft size={17} aria-hidden="true" /> Proyectos</a>}
          {step === 3
            ? <button type="button" className="button button-primary" disabled={isDemo || busy || conflict || wizard.storageSyncRequired || designs.unconfirmed || !designs.entries.length} aria-describedby="planning-note" onClick={() => void generate()}>{wizard.generating ? 'Generando…' : wizard.planning ? 'Consultar o reintentar planificación' : 'Generar planificación'} <ArrowRight size={17} aria-hidden="true" /></button>
            : <button type="button" className="button button-primary" disabled={busy || conflict || wizard.storageSyncRequired || (!isDemo && step >= 1 && designs.unconfirmed)} onClick={() => goTo((step + 1) as WizardStep)}>Continuar <ArrowRight size={17} aria-hidden="true" /></button>}
        </footer>}
      </section>
    </div>
  )
}
