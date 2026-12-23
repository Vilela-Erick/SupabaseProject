import { useEffect, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Check, ChevronDown, Circle, CircleCheck, CircleDot,
  FolderKanban, Layers3, Link2, LoaderCircle, LockKeyhole, UserRound,
} from 'lucide-react'
import { api, describeError, errorCode, isDemo } from './api'
import { availableTransitions } from './contract'
import type { Board, BoardTask, Project, TaskStatus, Worker } from './contract'
import { Avatar, ErrorNotice, Loading, SkillBadge } from './components'
import { getBoardMetrics } from './boardMetrics'
import { getSupabaseClient } from './supabase'
import type { ProjectMemberRow } from './services/persistenceTypes'

const columns = [
  { status: 'todo', title: 'Por hacer', icon: Circle },
  { status: 'in_progress', title: 'En progreso', icon: CircleDot },
  { status: 'done', title: 'Completado', icon: CircleCheck },
] as const

const transitions = {
  todo: { label: 'Volver', description: 'volver a Por hacer', icon: ArrowLeft },
  in_progress: { label: 'Iniciar', description: 'iniciar', icon: ArrowRight },
  done: { label: 'Completar', description: 'completar', icon: Check },
}

type CardProps = {
  task: BoardTask
  dependencies: BoardTask[]
  worker?: Worker
  busy: boolean
  sending: boolean
  move: (task: BoardTask, status: TaskStatus) => void
}

function TaskCard({ task, dependencies, worker, busy, sending, move }: CardProps) {
  const blockedCount = dependencies.filter(dependency => dependency.status !== 'done').length

  return (
    <article className={`task-card${task.is_blocked ? ' task-blocked' : ''}`} aria-labelledby={`task-${task.id}`}>
      <div className="task-heading">
        <h4 id={`task-${task.id}`}>{task.title}</h4>
        {task.is_blocked && <LockKeyhole className="lock-icon" size={15} aria-hidden="true" />}
      </div>
      <p className="task-description">{task.description}</p>
      <div className="badges" aria-label="Habilidades requeridas">
        {task.required_skills.map(skill => <SkillBadge key={skill} skill={skill} />)}
      </div>
      {dependencies.length > 0 && (
        <details className={`dependencies${task.is_blocked ? ' dependencies-pending' : ''}`}>
          <summary>
            <Link2 size={14} aria-hidden="true" />
            <span>{task.is_blocked ? `Bloqueada · ${blockedCount} ${blockedCount === 1 ? 'pendiente' : 'pendientes'}` : `${dependencies.length} ${dependencies.length === 1 ? 'dependencia' : 'dependencias'}`}</span>
            <ChevronDown className="dependency-chevron" size={14} aria-hidden="true" />
          </summary>
          <ul>
            {dependencies.map(dependency => (
              <li key={dependency.id}>
                {dependency.status === 'done' ? <CircleCheck size={14} /> : <Circle size={14} />}
                <span>{dependency.title}<small>{dependency.status === 'done' ? 'Completada' : 'Pendiente'}</small></span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="task-footer">
        <div className="assignee" title={worker?.name ?? 'Sin asignar'}>
          {worker ? <Avatar name={worker.name} id={worker.id} /> : <span className="avatar avatar-empty"><UserRound size={13} /></span>}
          <span>{worker?.name ?? 'Sin asignar'}</span>
        </div>
        <div className="task-actions">
          {sending && <LoaderCircle size={14} className="spin" role="status" aria-label="Actualizando tarea" />}
          {availableTransitions(task.status).map(status => {
            const action = transitions[status]
            return (
              <button key={status} type="button" className={`task-action${status === 'todo' ? ' task-action-back' : ''}`}
                title={action.label} aria-label={`${action.description}: ${task.title}`}
                disabled={busy || task.is_blocked} onClick={() => move(task, status)}>
                <action.icon size={14} aria-hidden="true" />
                {status !== 'todo' && <span>{action.label}</span>}
              </button>
            )
          })}
        </div>
      </div>
    </article>
  )
}

export function ProjectBoard({ project, workers, board: initialBoard }: { project: Project; workers: Worker[]; board?: Board }) {
  const [board, setBoard] = useState<Board | null>(initialBoard ?? null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [moveError, setMoveError] = useState('')
  const [movingId, setMovingId] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [members, setMembers] = useState<ProjectMemberRow[]>([])
  const [membersError, setMembersError] = useState('')

  useEffect(() => {
    let active = true
    api.getBoard(project.id).then(
      result => { if (active) setBoard(result) },
      error => { if (active) setLoadError(describeError(error, 'No se pudo cargar el tablero.')) },
    ).finally(() => { if (active) setLoading(false) })
    if (!isDemo) void getSupabaseClient().from('project_members').select().eq('project_id', project.id).order('created_at')
      .then(result => {
        if (!active) return
        if (result.error) setMembersError('No se pudo cargar el equipo del proyecto.')
        else { setMembers(result.data); setMembersError('') }
      })
    return () => { active = false }
  }, [project.id, reload])

  function refresh() {
    setLoading(true)
    setLoadError('')
    setReload(value => value + 1)
  }

  async function move(task: BoardTask, status: TaskStatus) {
    if (movingId || loading || task.is_blocked || !availableTransitions(task.status).includes(status)) return
    setMoveError('')
    setMovingId(task.id)
    try {
      setBoard(await api.setStatus(task.id, status))
    } catch (error) {
      setMoveError(describeError(error, 'No se pudo guardar el cambio de estado.'))
      if (['IW404', 'IW409', 'IW422'].includes(errorCode(error) ?? '')) refresh()
    } finally {
      setMovingId(null)
    }
  }

  const tasks = board?.tasks ?? []
  const taskById = new Map(tasks.map(task => [task.id, task]))
  const workerById = new Map(workers.map(worker => [worker.id, worker]))
  for (const member of members) {
    if (member.worker_id) workerById.set(member.worker_id, { id: member.worker_id, owner_id: member.owner_id, name: member.name, skills: member.skills, created_at: member.created_at })
  }
  const { completed, inProgress, blocked, progress } = getBoardMetrics(tasks)

  return (
    <div className="page dashboard-page">
      <header className="project-heading">
        <span className="page-icon" aria-hidden="true"><FolderKanban size={26} strokeWidth={1.8} /></span>
        <div>
          <div className="board-title">
            <h1>{project.title}</h1>
            {project.is_example && <span className="subtle-pill">Análisis de ejemplo</span>}
          </div>
          <p>{project.is_example || isDemo ? 'Tablero basado en un análisis preparado del dashboard.' : 'Plan de desarrollo generado a partir de la interfaz.'}</p>
        </div>
      </header>
      {loadError && <ErrorNotice retry={refresh}>{loadError}</ErrorNotice>}
      {!board && loading && <Loading>Cargando el tablero…</Loading>}
      {board && <>
        {membersError && <ErrorNotice retry={refresh}>{membersError}</ErrorNotice>}
        {members.length > 0 && <section className="panel board-team" aria-label="Integrantes del proyecto">
          <h2>Equipo del proyecto</h2>
          <ul className="wizard-review-team">{members.map(member => <li key={member.id}>
            <div><strong>{member.name}</strong><div className="badges">{member.skills.map(skill => <SkillBadge key={skill} skill={skill} />)}</div></div>
            <span>{member.availability_hours} h/semana</span>
          </li>)}</ul>
        </section>}
        <section className="overview" aria-label="Resumen del proyecto">
          <div className="metric metric-progress">
            <div className="metric-label"><Layers3 size={15} /> Progreso general</div>
            <div className="progress-details"><strong>{progress}%</strong><span>{completed} de {tasks.length} completadas</span></div>
            <progress max={100} value={progress} aria-label="Progreso general" />
          </div>
          <div className="metric">
            <div className="metric-label"><CircleDot size={15} className="in_progress" /> En progreso</div>
            <strong>{inProgress}</strong>
            <span className="metric-caption">{inProgress === 1 ? 'Tarea en curso' : 'Tareas en curso'}</span>
          </div>
          <div className="metric">
            <div className="metric-label"><LockKeyhole size={15} className="lock-icon" /> Bloqueadas</div>
            <strong>{blocked}</strong>
            <span className="metric-caption">{blocked === 1 ? 'Tarea con dependencias pendientes' : 'Tareas con dependencias pendientes'}</span>
          </div>
        </section>
        <section aria-labelledby="board-title" aria-busy={loading || !!movingId}>
          <header className="section-heading">
            <div><h2 id="board-title">Tablero de tareas</h2><p>Consulta los responsables y las dependencias de cada tarea.</p></div>
            <span className="subtle-pill">{tasks.length} {tasks.length === 1 ? 'tarea' : 'tareas'}</span>
          </header>
          {moveError && <ErrorNotice>{moveError}</ErrorNotice>}
          <div className="kanban">
            {columns.map(({ status, title, icon: Icon }) => {
              const columnTasks = tasks.filter(task => task.status === status)
              return (
                <section className="kanban-column" key={status} aria-labelledby={`column-${status}`}>
                  <header className="column-header">
                    <Icon size={17} strokeWidth={2} className={status} aria-hidden="true" />
                    <h3 id={`column-${status}`}>{title}</h3>
                    <span className="column-count">{columnTasks.length}</span>
                  </header>
                  <div className="task-list">
                    {columnTasks.length === 0 && <p className="empty-column">No hay tareas en esta columna.</p>}
                    {columnTasks.map(task => (
                      <TaskCard key={task.id} task={task} worker={task.assignee_id ? workerById.get(task.assignee_id) : undefined}
                        dependencies={task.dependency_ids.flatMap(id => taskById.get(id) ?? [])}
                        sending={movingId === task.id} busy={!!movingId || loading} move={move} />
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        </section>
      </>}
    </div>
  )
}
