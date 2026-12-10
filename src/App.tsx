import { useEffect, useState } from 'react'
import {
  ChevronRight, CircleHelp, FlaskConical, FolderKanban, FolderOpen, House, Layers3, Plus, ShieldCheck, UsersRound,
} from 'lucide-react'
import { api, describeError, isDemo } from './api'
import type { Board, Project, Worker } from './contract'
import { Analyze } from './Analyze'
import { ErrorNotice, Loading } from './components'
import { ProjectBoard } from './ProjectBoard'
import { Team } from './Team'
import { Home } from './Home'
import { examples } from './examples'

type Route = { view: 'projects'; projectId?: string } | { view: 'analyze'; exampleId?: string } | { view: 'home' | 'team' }
type Workspace = { workers: Worker[]; projects: Project[] }

function getRoute(): Route {
  const [, section, id] = window.location.hash.split('/')
  if (section === 'equipo') return { view: 'team' }
  if (section === 'analizar') return { view: 'analyze', exampleId: id }
  if (section === 'proyectos') return { view: 'projects', projectId: id }
  return { view: 'home' }
}

export function App() {
  const [route, setRoute] = useState(getRoute)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [freshBoard, setFreshBoard] = useState<Board>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    function navigate() {
      setRoute(getRoute())
      window.scrollTo(0, 0)
    }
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
  const sectionLabel = { home: 'Inicio', team: 'Equipo', analyze: 'Nuevo proyecto', projects: 'Proyectos' }[route.view]
  const showNewProject = workspace && (route.view === 'team' || (route.view === 'projects' && projects.length > 0))
  const example = route.view === 'analyze' ? examples.find(item => item.id === route.exampleId) : undefined

  function workerSaved(worker: Worker) {
    setWorkspace(current => current && { ...current, workers: [...current.workers.filter(item => item.id !== worker.id), worker]
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) })
  }

  function workerRemoved(id: string) {
    setWorkspace(current => current && { ...current, workers: current.workers.filter(worker => worker.id !== id) })
    setFreshBoard(undefined)
  }

  function projectCreated(board: Board) {
    setWorkspace(current => current && { ...current, projects: [board.project, ...current.projects.filter(item => item.id !== board.project.id)]
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id)) })
    setFreshBoard(board)
    const currentView = getRoute().view
    if (currentView === 'home' || currentView === 'analyze') window.location.hash = `/proyectos/${board.project.id}`
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <a className="brand" href="#/inicio" aria-label="InWU, inicio">
          <span className="brand-mark"><Layers3 size={21} strokeWidth={2.15} aria-hidden="true" /></span>
          <span><strong>InWU</strong><small>Espacio de trabajo</small></span>
        </a>

        <nav className="workspace-nav" aria-label="Espacio de trabajo">
          <a className={`nav-link${route.view === 'home' ? ' nav-active' : ''}`} href="#/inicio" aria-current={route.view === 'home' ? 'page' : undefined}>
            <House size={18} aria-hidden="true" /> Inicio
          </a>
          <a className={`nav-link${route.view === 'projects' ? ' nav-active' : ''}`} href="#/proyectos" aria-current={route.view === 'projects' && !route.projectId ? 'page' : undefined}>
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
              <span className="project-dot" aria-hidden="true" /> <span>{item.title}{item.is_example ? ' · Ejemplo' : ''}</span>
            </a>
          </li>)}</ul> : workspace && <p className="nav-empty">Todavía no hay proyectos.</p>}
        </nav>

        <div className="session">
          <span className="session-icon">{isDemo ? <FlaskConical size={17} /> : <ShieldCheck size={17} />}</span>
          <span><strong>{isDemo ? 'Modo local' : 'Sesión anónima'}</strong><small>{isDemo ? 'Datos guardados en este navegador' : 'Espacio privado de Supabase'}</small></span>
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
            {isDemo && <span className="demo-pill"><span /> Modo local</span>}
            {showNewProject && <a className="button button-primary" href="#/analizar"><Plus size={17} /> Nuevo proyecto</a>}
          </div>
        </header>

        <main id="contenido">
          {error && <div className="page"><ErrorNotice retry={() => { setError(''); setReload(value => value + 1) }}>{error}</ErrorNotice></div>}
          {!error && !workspace && route.view !== 'home' && <div className="page"><Loading>{isDemo ? 'Cargando datos locales…' : 'Conectando con Supabase…'}</Loading></div>}
          {route.view === 'home' && <Home ready={Boolean(workspace)} onCreated={projectCreated} />}
          {workspace && route.view === 'team' && <Team workers={workspace.workers} onSaved={workerSaved} onRemoved={workerRemoved} />}
          {workspace && route.view === 'analyze' && <Analyze key={example?.id ?? 'upload'} example={example} onCreated={projectCreated} />}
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
