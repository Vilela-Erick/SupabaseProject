import { useEffect, useState } from 'react'
import { ArrowUpRight, FolderOpen, ListChecks, Plus, Search, UsersRound, X } from 'lucide-react'
import { api, describeError, errorCode, isDemo } from './api'
import { getSupabaseClient } from './supabase'
import { draftService } from './services/draftService'
import { designService } from './services/designService'
import type { DraftResponse } from './services/persistenceTypes'
import { getBoardMetrics } from './boardMetrics'
import { ErrorNotice, Loading } from './components'
import type { Board, Project } from './contract'
import { examples } from './examples'
import { getProjectPreview } from './projectPreviews'

const dashboardExample = examples.find(example => example.id === 'dashboard')

function ProjectPreview({ project }: { project: Project }) {
  const [source, setSource] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (project.is_example) return
    let active = true
    let url: string | undefined
    async function loadPreview() {
      if (!isDemo) {
        const { data, error } = await getSupabaseClient().from('project_designs').select()
          .eq('project_id', project.id).eq('upload_state', 'ready').order('position').limit(1).maybeSingle()
        if (error) throw error
        if (data) return designService.download(data)
      }
      return getProjectPreview(project.id)
    }
    void loadPreview().then(preview => {
      if (active && preview) {
        url = URL.createObjectURL(preview)
        setSource(url)
      }
    }).catch(() => { if (active) setFailed(true) })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [project.id, project.is_example])

  const image = project.is_example ? dashboardExample?.image : source
  return (
    <div className="library-preview">
      {image && !failed ? <img src={image} alt={project.is_example ? dashboardExample?.alt : `Interfaz de referencia de ${project.title}`} loading="lazy" onError={() => setFailed(true)} /> :
        <div className="library-preview-empty">
          <svg viewBox="0 0 120 76" width="120" height="76" fill="none" aria-hidden="true">
            <rect x="1" y="1" width="118" height="74" rx="2" stroke="currentColor" />
            <path d="M1 17h118M26 17v58M33 25h38v18H33zM78 25h33v18H78zM33 50h78v17H33zM8 9h2m5 0h2m5 0h2" stroke="currentColor" strokeDasharray="2 3" />
          </svg>
          <span>Sin imagen de referencia</span>
        </div>}
      {project.is_example && <span className="library-example-label">Demo</span>}
    </div>
  )
}

function ProjectCard({ project }: { project: Project }) {
  const [board, setBoard] = useState<Board>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [memberCount, setMemberCount] = useState<number>()

  useEffect(() => {
    let active = true
    api.getBoard(project.id).then(
      result => { if (active) setBoard(result) },
      error => { if (active) setError(describeError(error, 'No se pudieron cargar los datos del proyecto.')) },
    )
    if (!isDemo) void getSupabaseClient().from('project_members').select('id', { count: 'exact', head: true })
      .eq('project_id', project.id).then(result => { if (active && result.count) setMemberCount(result.count) })
    return () => { active = false }
  }, [project.id, retry])

  const metrics = board && getBoardMetrics(board.tasks)
  return (
    <article className="library-card" aria-labelledby={`library-project-${project.id}`}>
      <ProjectPreview project={project} />
      <div className="library-card-body">
        <h2 id={`library-project-${project.id}`}>{project.title}</h2>
        {metrics ? <>
          <div className="library-card-metrics">
            <span><ListChecks size={16} aria-hidden="true" /> <strong>{metrics.total}</strong> {metrics.total === 1 ? 'tarea' : 'tareas'}</span>
            <span><UsersRound size={16} aria-hidden="true" /> <strong>{memberCount ?? metrics.memberCount}</strong> {(memberCount ?? metrics.memberCount) === 1 ? 'integrante' : 'integrantes'}</span>
          </div>
          <div className="library-card-progress">
            <div><span>Progreso</span><strong>{metrics.progress}%</strong></div>
            <progress value={metrics.progress} max={100} aria-label={`Progreso de ${project.title}`} />
            <small>{metrics.completed} de {metrics.total} tareas completadas</small>
          </div>
        </> : error ? <ErrorNotice retry={() => { setError(''); setRetry(value => value + 1) }}>{error}</ErrorNotice> :
          <Loading>Cargando avance…</Loading>}
        <a className="library-card-link" href={`#/proyectos/${project.id}`} aria-label={`Abrir espacio de trabajo de ${project.title}`}>
          Abrir espacio de trabajo <ArrowUpRight size={18} aria-hidden="true" />
        </a>
      </div>
    </article>
  )
}

function DraftCard({ project, onRemoved }: { project: Project; onRemoved: (id: string) => void }) {
  const [draft, setDraft] = useState<DraftResponse>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    void draftService.get({ p_project_id: project.id }).then(value => {
      if (active) { setDraft(value); setPending(value.project.discard_revision !== null) }
    }).catch(error => { if (active) setError(describeError(error, 'No se pudo cargar el borrador.')) })
    return () => { active = false }
  }, [project.id, reload])
  async function discard() {
    if (!draft || busy || draft.project.planning_state === 'planning') return
    if (!pending && !window.confirm('¿Descartar este borrador y eliminar sus diseños privados?')) return
    setBusy(true)
    setError('')
    try {
      const result = await designService.deleteDraft({ project_id: project.id, expected_revision: draft.project.discard_revision ?? draft.project.revision })
      if (result.deleted) onRemoved(project.id)
      else setPending(true)
    } catch (error) {
      if (errorCode(error) === 'IW404') {
        const result = await getSupabaseClient().from('projects').select('id').eq('id', project.id).maybeSingle()
        if (!result.error && !result.data) { onRemoved(project.id); return }
      }
      setError(error instanceof Error ? error.message : 'No se pudo completar el descarte.')
      setReload(value => value + 1)
    } finally { setBusy(false) }
  }
  const planning = (draft?.project.planning_state ?? project.planning_state) === 'planning'
  return <article className="library-card">
    <ProjectPreview project={project} />
    <div className="library-card-body">
      <h2>{project.title}</h2>
      <span className="subtle-pill">{pending ? 'Eliminación pendiente' : planning ? 'Planificación en curso' : 'Borrador'}</span>
      {draft && <p>Paso {draft.project.wizard_step} de 4 · {draft.designs.filter(d => d.upload_state === 'ready').length} diseños · {draft.members.length} integrantes</p>}
      {error && <ErrorNotice retry={() => { setError(''); setReload(value => value + 1) }}>{error}</ErrorNotice>}
      {!pending && <a className="library-card-link" href={'#/analizar/borrador/' + project.id}>{planning ? 'Consultar planificación' : 'Continuar borrador'} <ArrowUpRight size={18} /></a>}
      {!planning && <button type="button" className="button button-small" disabled={busy || !draft} onClick={() => void discard()}>{busy ? 'Eliminando…' : pending ? 'Completar eliminación' : 'Descartar borrador'}</button>}
    </div>
  </article>
}

function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es')
}

export function ProjectLibrary({ projects, onRemoved }: { projects: Project[]; onRemoved: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const filtered = projects.filter(project => searchText(project.title).includes(searchText(query.trim())))

  return (
    <section className="page library-page" aria-labelledby="library-title">
      <header className="library-heading">
        <div>
          <h1 id="library-title">Proyectos<span>.</span></h1>
          <p>Organiza tus interfaces, planes de desarrollo y equipos.</p>
        </div>
        <a className="button button-primary library-create" href="#/analizar"><Plus size={19} aria-hidden="true" /> Crear proyecto</a>
      </header>
      <div className="library-toolbar">
        <div className="library-search" role="search">
          <Search size={19} aria-hidden="true" />
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar proyectos…" aria-label="Buscar proyectos" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Limpiar búsqueda"><X size={17} aria-hidden="true" /></button>}
        </div>
        <p className="library-count" role="status">{filtered.length} {filtered.length === 1 ? 'proyecto' : 'proyectos'}{query.trim() && ` de ${projects.length}`}</p>
      </div>
      {filtered.length ? <div className="library-grid">
        {filtered.map(project => project.planning_state && project.planning_state !== 'planned'
          ? <DraftCard key={project.id} project={project} onRemoved={onRemoved} />
          : <ProjectCard key={project.id} project={project} />)}
      </div> : <div className="library-empty">
        <div className="library-empty-icon"><FolderOpen size={42} strokeWidth={1.2} aria-hidden="true" /></div>
        <h2>{projects.length ? 'No encontramos coincidencias' : 'Tu próximo proyecto comienza aquí'}</h2>
        <p>{projects.length ? 'Prueba con otro nombre para encontrar tu proyecto.' : 'Carga una interfaz para generar las tareas y organizar el trabajo de tu equipo.'}</p>
        {projects.length ? <button type="button" className="button" onClick={() => setQuery('')}>Limpiar búsqueda</button> : <a className="button button-primary" href="#/analizar"><Plus size={17} aria-hidden="true" /> Crear proyecto</a>}
      </div>}
    </section>
  )
}
