import type { InwuApi } from './api'
import { availableTransitions, validateImage } from './contract'
import type { Board, Project, Skill, Worker } from './contract'

const storageKey = 'inwu-demo-v1'
const ownerId = '6c043785-8da5-4c66-8c82-ecd0149fb035'
const sampleDate = '2026-12-01T14:00:00.000Z'

type DemoState = { workers: Worker[]; boards: Board[] }
type SampleTask = {
  title: string
  description: string
  skills: Skill[]
  dependencies: number[]
}

const sampleTasks: SampleTask[] = [
  { title: 'Definir la estructura del dashboard', description: 'Diseñar la jerarquía de navegación y la estructura base de la interfaz.', skills: ['ui_ux'], dependencies: [] },
  { title: 'Configurar el esquema de datos', description: 'Crear las entidades para clientes, pedidos y actividad reciente.', skills: ['database', 'backend'], dependencies: [] },
  { title: 'Construir la navegación lateral', description: 'Implementar el menú principal y sus estados activos.', skills: ['frontend', 'ui_ux'], dependencies: [0] },
  { title: 'Crear los indicadores del resumen', description: 'Implementar las tarjetas con ventas, pedidos y clientes.', skills: ['frontend'], dependencies: [0, 1] },
  { title: 'Construir la tabla de pedidos', description: 'Mostrar pedidos recientes con su estado y fecha.', skills: ['frontend', 'backend'], dependencies: [1] },
  { title: 'Integrar el gráfico de actividad', description: 'Conectar el gráfico con las métricas del proyecto.', skills: ['frontend', 'backend'], dependencies: [3] },
  { title: 'Configurar el entorno de despliegue', description: 'Preparar el entorno donde se validará la primera versión.', skills: ['devops'], dependencies: [] },
  { title: 'Validar el flujo de pedidos', description: 'Comprobar la navegación y los estados de la tabla.', skills: ['qa'], dependencies: [2, 4] },
]

function recalculate(board: Board): Board {
  const done = new Set(board.tasks.filter(task => task.status === 'done').map(task => task.id))
  return {
    ...board,
    tasks: board.tasks.map(task => ({ ...task, is_blocked: task.dependency_ids.some(id => !done.has(id)) })),
  }
}

function makeBoard(project: Project, workers: Worker[], existing: Board[]): Board {
  const taskIds = sampleTasks.map(() => crypto.randomUUID())
  const loads = new Map(workers.map(worker => [worker.id, 0]))
  for (const board of existing) {
    for (const task of board.tasks) {
      if (task.assignee_id && task.status !== 'done') {
        loads.set(task.assignee_id, (loads.get(task.assignee_id) ?? 0) + 1)
      }
    }
  }

  const tasks = sampleTasks.map((task, position) => {
    const candidates = workers.map(worker => ({
      id: worker.id,
      matches: task.skills.filter(skill => worker.skills.includes(skill)).length,
      load: loads.get(worker.id) ?? 0,
    })).filter(candidate => candidate.matches > 0)
      .sort((a, b) => b.matches - a.matches || a.load - b.load || a.id.localeCompare(b.id))
    const assignee = candidates[0]
    if (assignee) loads.set(assignee.id, assignee.load + 1)

    return {
      id: taskIds[position],
      project_id: project.id,
      title: task.title,
      description: task.description,
      required_skills: task.skills,
      status: 'todo' as const,
      assignee_id: assignee?.id ?? null,
      position,
      created_at: project.created_at,
      dependency_ids: task.dependencies.map(index => taskIds[index]),
      is_blocked: false,
    }
  })
  return recalculate({ project, tasks })
}

function seed(): DemoState {
  const team: [string, Skill[]][] = [
    ['Alex', ['frontend']],
    ['Daniel', ['backend']],
    ['Sofía', ['ui_ux']],
    ['Miguel', ['database']],
    ['Valentina', ['qa']],
    ['Lucas', ['devops']],
  ]
  const workers = team.map(([name, skills], index) => ({
    id: crypto.randomUUID(), owner_id: ownerId, name, skills,
    created_at: new Date(Date.parse(sampleDate) + index).toISOString(),
  }))
  return { workers, boards: [] }
}

function save(state: DemoState) {
  localStorage.setItem(storageKey, JSON.stringify(state))
}

function read(): DemoState {
  const saved = localStorage.getItem(storageKey)
  if (saved) return JSON.parse(saved) as DemoState
  const state = seed()
  save(state)
  return state
}

export const demoApi: InwuApi = {
  async connect() { read() },
  async listWorkers() {
    return read().workers.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  },
  async registerWorker(name, skills) {
    const state = read()
    const worker: Worker = { id: crypto.randomUUID(), owner_id: ownerId, name: name.trim(), skills, created_at: new Date().toISOString() }
    state.workers.push(worker)
    save(state)
    return worker
  },
  async updateWorker(id, name, skills) {
    const state = read()
    const worker = state.workers.find(item => item.id === id)
    if (!worker) throw { code: 'IW404' }
    worker.name = name.trim()
    worker.skills = skills
    save(state)
    return worker
  },
  async removeWorker(id) {
    const state = read()
    state.workers = state.workers.filter(worker => worker.id !== id)
    for (const board of state.boards) {
      for (const task of board.tasks) {
        if (task.assignee_id === id) task.assignee_id = null
      }
    }
    save(state)
  },
  async listProjects() {
    return read().boards.map(board => board.project)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))
  },
  async getBoard(projectId) {
    const board = read().boards.find(board => board.project.id === projectId)
    if (!board) throw { code: 'IW404' }
    return board
  },
  async analyze(image) {
    if (validateImage(image)) throw { code: 'invalid_image' }
    return demoApi.createExampleProject()
  },
  async createExampleProject() {
    const state = read()
    const saved = state.boards.find(board => board.project.is_example)
    if (saved) return saved
    const project = { id: crypto.randomUUID(), owner_id: ownerId, title: 'Dashboard administrativo', created_at: new Date().toISOString(), is_example: true }
    const board = makeBoard(project, state.workers, state.boards)
    state.boards.push(board)
    save(state)
    return board
  },
  async setStatus(taskId, status) {
    const state = read()
    const index = state.boards.findIndex(board => board.tasks.some(task => task.id === taskId))
    if (index < 0) throw { code: 'IW404' }
    const board = state.boards[index]
    const task = board.tasks.find(task => task.id === taskId)!
    if (task.status === status) return board
    if (!availableTransitions(task.status).includes(status)) throw { code: 'IW422' }
    if (task.is_blocked) throw { code: 'IW409' }

    const updated = recalculate({ ...board, tasks: board.tasks.map(task => task.id === taskId ? { ...task, status } : task) })
    state.boards[index] = updated
    save(state)
    return updated
  },
}
