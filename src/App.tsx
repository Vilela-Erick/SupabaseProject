import { useEffect, useState } from 'react'
import {
  ChevronRight, CircleHelp, FlaskConical, FolderKanban, FolderOpen, House, Plus, ShieldCheck, UsersRound,
} from 'lucide-react'
import { api, describeError, isDemo } from './api'
import type { Board, Project, Worker } from './contract'
import { Analyze } from './Analyze'
import { ErrorNotice, Loading } from './components'
import { ProjectBoard } from './ProjectBoard'
import { ProjectLibrary } from './ProjectLibrary'
import { ProjectWizard } from './ProjectWizard'
import type { DraftLocation } from './projectDraftPersistence'
import { Team } from './Team'
import { Home } from './Home'
import { examples } from './examples'
import { getSupabaseClient } from './supabase'
import type { Session } from '@supabase/supabase-js'
import { AuthPanel } from './AuthPanel'

type Route = { view: 'projects'; projectId?: string } | { view: 'analyze'; exampleId?: string; draftLocation?: DraftLocation } | { view: 'home' | 'team' | 'account' }
type Workspace = { workers: Worker[]; projects: Project[] }

function getRoute(): Route {
  const [, section, id, draftId] = window.location.hash.split('/')
  if (section === 'equipo') return { view: 'team' }
  if (section === 'cuenta') return { view: 'account' }
  if (section === 'analizar') {
    if (id === 'borrador' || id === 'solicitud') {
      return { view: 'analyze', draftLocation: { kind: id === 'borrador' ? 'draft' : 'request', id: draftId ?? '' } }
    }
    return { view: 'analyze', exampleId: id }
  }
  if (section === 'proyectos') return { view: 'projects', projectId: id }
  return { view: 'home' }
}

export function App() {
  const [route, setRoute] = useState(getRoute)
  const [navigation, setNavigation] = useState(0)
  const [loadedWorkspace, setWorkspace] = useState<(Workspace & { owner?: string }) | null>(null)
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const workspace = isDemo || loadedWorkspace?.owner === session?.user.id ? loadedWorkspace : null
  const [freshBoard, setFreshBoard] = useState<Board>()
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (isDemo) return
    try {
      const { data: { subscription } } = getSupabaseClient().auth.onAuthStateChange((_event, next) => setSession(next))
      return () => subscription.unsubscribe()
    } catch (error) {
      setError(describeError(error, 'No se pudo configurar Supabase.'))
      setSession(null)
    }
  }, [])

  useEffect(() => {
    function navigate() {
      setRoute(getRoute())
      setNavigation(value => value + 1)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    let active = true
    if (!isDemo && !session) return
    async function load() {
      try {
        if (isDemo) await api.connect()
        const [workers, projects] = await Promise.all([api.listWorkers(), api.listProjects()])
        if (active) { setWorkspace({ workers, projects, owner: session?.user.id }); setError('') }
      } catch (error) {
        if (active) setError(describeError(error, 'No se pudo cargar el espacio de trabajo.'))
      }
    }
    void load()
    return () => { active = false }
  }, [reload, navigation, session?.user.id])

  const projects = workspace?.projects ?? []
  const project = route.view === 'projects' && route.projectId
    ? projects.find(item => item.id === route.projectId)
    : undefined
  const missingProject = route.view === 'projects' && route.projectId && !project
  const sectionLabel = { home: 'Inicio', team: 'Equipo', analyze: 'Nuevo proyecto', projects: 'Proyectos', account: 'Cuenta' }[route.view]
  const showNewProject = workspace && (route.view === 'team' || (route.view === 'projects' && Boolean(route.projectId)))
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
    setReload(value => value + 1)
    const currentView = getRoute().view
    if (currentView === 'home' || currentView === 'analyze') window.location.hash = `/proyectos/${board.project.id}`
  }

  const draftProject = project?.planning_state && project.planning_state !== 'planned' ? project : undefined
  const resumedId = route.view === 'analyze' && route.draftLocation?.kind === 'draft' ? route.draftLocation.id : undefined
  const resumedPlan = projects.find(item => item.id === resumedId && item.planning_state === 'planned')
  useEffect(() => {
    if (draftProject) window.location.hash = '/analizar/borrador/' + draftProject.id
    else if (resumedPlan) window.location.hash = '/proyectos/' + resumedPlan.id
  }, [draftProject?.id, resumedPlan?.id])

  const notice = error && <ErrorNotice retry={() => { setError(''); setReload(value => value + 1) }}>{error}</ErrorNotice>
  if (route.view === 'home') return <Home notice={notice} ready={Boolean(workspace)} onCreated={projectCreated} signedIn={Boolean(session)} />
  if (!isDemo && session === undefined) return <div className="page"><Loading>Comprobando sesión…</Loading></div>
  if (!isDemo && !session) return <main id="contenido"><AuthPanel /></main>

  async function signOut() {
    if (session?.user.is_anonymous && !window.confirm('Si cierras esta sesión invitada, perderás acceso a sus proyectos. Vincula una cuenta para conservarlos. ¿Continuar?')) return
    const { error } = await getSupabaseClient().auth.signOut()
    if (error) { setError(describeError(error, 'No se pudo cerrar sesión.')); return }
    setWorkspace(null)
    setFreshBoard(undefined)
    window.location.hash = '/inicio'
  }

  return (
    <div className="layout" key={session?.user.id ?? 'local'}>
      <aside className="sidebar">
        <a className="brand" href="#/inicio" aria-label="InWU, inicio">
          <span><strong>InWU<span aria-hidden="true">.</span></strong><small>Espacio de trabajo</small></span>
        </a>

        <nav className="workspace-nav" aria-label="Espacio de trabajo">
          <a className="nav-link" href="#/inicio">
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
            <a href={item.planning_state && item.planning_state !== 'planned' ? '#/analizar/borrador/' + item.id : '#/proyectos/' + item.id} className={`project-link${project?.id === item.id ? ' project-active' : ''}`} aria-current={project?.id === item.id ? 'page' : undefined} title={item.title}>
              <span className="project-dot" aria-hidden="true" /> <span>{item.title}{item.is_example ? ' · Ejemplo' : item.planning_state === 'draft' ? ' · Borrador' : ''}</span>
            </a>
          </li>)}</ul> : workspace && <p className="nav-empty">Todavía no hay proyectos.</p>}
        </nav>

        <div className="session">
          <span className="session-icon">{isDemo ? <FlaskConical size={17} /> : <ShieldCheck size={17} />}</span>
          <span><strong>{isDemo ? 'Modo local' : session?.user.is_anonymous ? 'Sesión invitada' : 'Cuenta personal'}</strong><small>{isDemo ? 'Datos guardados en este navegador' : 'Espacio privado de Supabase'}</small></span>
        </div>
        {!isDemo && <div className="auth-sidebar"><a className="button button-small" href="#/cuenta">{session?.user.is_anonymous ? 'Vincular cuenta' : 'Mi cuenta'}</a><button className="button button-small" onClick={() => void signOut()}>Cerrar sesión</button></div>}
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
          {error && <div className="page">{notice}</div>}
          {!error && !workspace && <div className="page"><Loading>{isDemo ? 'Cargando datos locales…' : 'Conectando con Supabase…'}</Loading></div>}
          {workspace && route.view === 'team' && <Team workers={workspace.workers} onSaved={workerSaved} onRemoved={workerRemoved} />}
          {!isDemo && route.view === 'account' && <AuthPanel user={session?.user} />}
          {workspace && route.view === 'analyze' && !route.exampleId && !resumedPlan && <ProjectWizard key={navigation} workers={workspace.workers} location={route.draftLocation ?? { kind: 'new' }} onCreated={projectCreated} />}
          {workspace && route.view === 'analyze' && route.exampleId && <Analyze key={example?.id ?? 'upload'} example={example} onCreated={projectCreated} />}
          {workspace && project && !draftProject && <ProjectBoard key={project.id} project={project} workers={workspace.workers} board={freshBoard?.project.id === project.id ? freshBoard : undefined} />}
          {workspace && route.view === 'projects' && !route.projectId && <ProjectLibrary projects={projects} onRemoved={id => setWorkspace(current => current && { ...current, projects: current.projects.filter(item => item.id !== id) })} />}
          {workspace && missingProject && <div className="page">
            <header className="project-heading"><span className="page-icon"><FolderKanban size={26} /></span><div><h1>Proyectos</h1></div></header>
            <section className="panel empty-projects">
              <CircleHelp size={27} />
              <h2>Proyecto no disponible</h2>
              <p>Selecciona un proyecto de tu espacio de trabajo.</p>
              <a className="button" href="#/proyectos">Ver mis proyectos</a>
            </section>
          </div>}
        </main>
      </div>
    </div>
  )
}
