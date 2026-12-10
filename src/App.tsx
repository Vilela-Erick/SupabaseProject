import { useEffect, useState } from 'react'
import {
  ChevronRight, CircleHelp, FlaskConical, FolderKanban, FolderOpen, Layers3, Plus, ShieldCheck, UsersRound,
} from 'lucide-react'
import { api, describeError, isDemo } from './api'
import type { Board, Project, Worker } from './contract'
import { Analyze } from './Analyze'
import { ErrorNotice, Loading } from './components'
import { ProjectBoard } from './ProjectBoard'
import { Team } from './Team'

type Route = { view: 'projects'; projectId?: string } | { view: 'team' | 'analyze' }
type Workspace = { workers: Worker[]; projects: Project[] }

function getRoute(): Route {
  const [, section, projectId] = window.location.hash.split('/')
  if (section === 'equipo') return { view: 'team' }
  if (section === 'analizar') return { view: 'analyze' }
  return { view: 'projects', projectId: section === 'proyectos' ? projectId : undefined }
}

export function App() {
  const [route, setRoute] = useState(getRoute)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [freshBoard, setFreshBoard] = useState<Board>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    function navigate() { setRoute(getRoute()) }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      try {
        await api.connect()
        const [workers, projects] = await Promise.all([api.listWorkers(), api.listProjects()])
        if (active) setWorkspace({ workers, projects })
      } catch (error) {
        if (active) setError(describeError(error, 'No se pudo cargar el espacio de trabajo.'))
      }
    }
    void load()
    return () => { active = false }
  }, [reload])

  const projects = workspace?.projects ?? []
  const project = route.view !== 'projects' ? undefined : route.projectId
    ? projects.find(item => item.id === route.projectId)
    : projects[0]
  const missingProject = route.view === 'projects' && route.projectId && !project
  const sectionLabel = route.view === 'team' ? 'Equipo' : route.view === 'analyze' ? 'Nuevo proyecto' : 'Proyectos'
  const showNewProject = workspace && route.view !== 'analyze' && (route.view !== 'projects' || projects.length > 0)

  function workerRegistered(worker: Worker) {
    setWorkspace(current => current && { ...current, workers: [...current.workers, worker]
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) })
  }

  function projectCreated(board: Board) {
    setWorkspace(current => current && { ...current, projects: [board.project, ...current.projects]
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)) })
    setFreshBoard(board)
    if (getRoute().view === 'analyze') window.location.hash = `/proyectos/${board.project.id}`
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <a className="brand" href="#/proyectos" aria-label="InWU, inicio">
          <span className="brand-mark"><Layers3 size={21} strokeWidth={2.15} aria-hidden="true" /></span>
          <span><strong>InWU</strong><small>Espacio de trabajo</small></span>
        </a>

        <nav className="workspace-nav" aria-label="Espacio de trabajo">
          <a className={`nav-link${route.view !== 'team' ? ' nav-active' : ''}`} href="#/proyectos" aria-current={route.view === 'projects' && !route.projectId ? 'page' : undefined}>
            <FolderKanban size={18} aria-hidden="true" /> Proyectos
          </a>
          <a className={`nav-link${route.view === 'team' ? ' nav-active' : ''}`} href="#/equipo" aria-current={route.view === 'team' ? 'page' : undefined}>
            <UsersRound size={18} aria-hidden="true" /> Equipo
          </a>
        </nav>

        <nav className="project-nav" aria-label="Lista de proyectos">
          <h2>Mis proyectos</h2>
          {projects.length ? <ul>{projects.map(item => <li key={item.id}>
            <a href={`#/proyectos/${item.id}`} className={`project-link${project?.id === item.id ? ' project-active' : ''}`} aria-current={project?.id === item.id ? 'page' : undefined} title={item.title}>
              <span className="project-dot" aria-hidden="true" /> <span>{item.title}</span>
            </a>
          </li>)}</ul> : workspace && <p className="nav-empty">Todavía no hay proyectos.</p>}
        </nav>

        <div className="session">
          <span className="session-icon">{isDemo ? <FlaskConical size={17} /> : <ShieldCheck size={17} />}</span>
          <span><strong>{isDemo ? 'Modo demo' : 'Sesión anónima'}</strong><small>{isDemo ? 'Datos guardados en este navegador' : 'Espacio privado de Supabase'}</small></span>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb" aria-label="Ubicación actual">
            {route.view === 'team' ? <UsersRound size={17} /> : <FolderOpen size={17} />}
            <span>{sectionLabel}</span>
            {project && <><ChevronRight size={15} /><strong>{project.title}</strong></>}
          </div>
          <div className="topbar-actions">
            {isDemo && <span className="demo-pill"><span /> Demo</span>}
            {showNewProject && <a className="button button-primary" href="#/analizar"><Plus size={17} /> Nuevo proyecto</a>}
          </div>
        </header>

        <main id="contenido">
          {error && <div className="page"><ErrorNotice retry={() => { setError(''); setReload(value => value + 1) }}>{error}</ErrorNotice></div>}
          {!error && !workspace && <div className="page"><Loading>{isDemo ? 'Cargando datos de ejemplo…' : 'Conectando con Supabase…'}</Loading></div>}
          {workspace && route.view === 'team' && <Team workers={workspace.workers} onRegistered={workerRegistered} />}
          {workspace && route.view === 'analyze' && <Analyze onCreated={projectCreated} />}
          {workspace && project && <ProjectBoard key={project.id} project={project} workers={workspace.workers} board={freshBoard?.project.id === project.id ? freshBoard : undefined} />}
          {workspace && route.view === 'projects' && !project && <div className="page">
            <header className="project-heading"><span className="page-icon"><FolderKanban size={26} /></span><div><h1>Proyectos</h1></div></header>
            <section className="panel empty-projects">
              {missingProject ? <CircleHelp size={27} /> : <FolderOpen size={27} />}
              <h2>{missingProject ? 'Proyecto no disponible' : 'Crea tu primer proyecto'}</h2>
              <p>{missingProject ? 'Selecciona un proyecto de tu espacio de trabajo.' : 'Sube una captura de interfaz para generar el primer tablero de tareas.'}</p>
              {missingProject && projects.length ? <a className="button" href="#/proyectos">Ver mis proyectos</a> : <a className="button button-primary" href="#/analizar"><Plus size={17} /> Nuevo proyecto</a>}
            </section>
          </div>}
        </main>
      </div>
    </div>
  )
}
