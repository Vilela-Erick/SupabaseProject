import { createClient, FunctionsHttpError } from '@supabase/supabase-js'
import type { Board, Project, Skill, TaskStatus, Worker } from './contract'
import { demoApi } from './demo'

export interface InwuApi {
  connect(): Promise<void>
  listWorkers(): Promise<Worker[]>
  registerWorker(name: string, skills: Skill[]): Promise<Worker>
  listProjects(): Promise<Project[]>
  getBoard(projectId: string): Promise<Board>
  analyze(image: File): Promise<Board>
  setStatus(taskId: string, status: TaskStatus): Promise<Board>
}

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const isDemo = !url && !key

type Table<Row, Insert = never> = { Row: Row; Insert: Insert; Update: never; Relationships: [] }
type Database = {
  public: {
    Tables: {
      workers: Table<Worker, { name: string; skills: Skill[] }>
      projects: Table<Project>
    }
    Views: Record<never, never>
    Functions: {
      get_project_board: { Args: { p_project_id: string }; Returns: Board }
      set_task_status: { Args: { p_task_id: string; p_status: TaskStatus }; Returns: Board }
    }
  }
}

const errorMessages: Record<string, string> = {
  invalid_image: 'El servicio rechazó la imagen. Usa un PNG, JPEG o WebP de hasta 5 MiB.',
  unauthenticated: 'La sesión no está disponible. Recarga la página e inténtalo de nuevo.',
  analysis_failed: 'Gemini no pudo generar un plan válido. Inténtalo de nuevo o elige otra imagen.',
  internal_error: 'El servicio no pudo guardar el análisis. Inténtalo de nuevo en unos minutos.',
  IW404: 'El proyecto o la tarea ya no está disponible.',
  IW409: 'Completa las dependencias antes de mover esta tarea.',
  IW422: 'El cambio de estado no está disponible. Revisa el estado actual de la tarea.',
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
}

export function describeError(error: unknown, fallback: string) {
  const code = errorCode(error)
  if (code && Object.hasOwn(errorMessages, code)) return errorMessages[code]
  return error instanceof Error ? error.message : fallback
}

function httpMessage(status: number) {
  switch (status) {
    case 400: return 'El servicio rechazó la solicitud de análisis (HTTP 400).'
    case 401:
    case 403: return 'El servicio rechazó la sesión. Recarga la página e inténtalo de nuevo.'
    case 404: return 'La función de análisis no está disponible (HTTP 404).'
    case 413: return 'El servicio rechazó el tamaño de la imagen (HTTP 413).'
    case 429: return 'El servicio recibió demasiadas solicitudes. Espera un momento y vuelve a intentarlo.'
    default: return `No se pudo completar el análisis (HTTP ${status}).`
  }
}

function createRemoteApi(): InwuApi {
  let client: ReturnType<typeof createClient<Database>> | undefined

  function supabase() {
    if (!url || !key) throw new Error('Configura la URL de Supabase y su clave publicable para conectarte.')
    return client ??= createClient<Database>(url, key)
  }

  return {
    async connect() {
      const { auth } = supabase()
      const { data, error } = await auth.getSession()
      if (error) throw error
      if (data.session) return

      const result = await auth.signInAnonymously()
      if (result.error || !result.data.session) {
        throw new Error('No se pudo iniciar la sesión anónima de Supabase. Comprueba la configuración de Auth.')
      }
    },

    async listWorkers() {
      const { data, error } = await supabase().from('workers').select()
        .order('created_at').order('id')
      if (error) throw error
      return data
    },

    async registerWorker(name, skills) {
      const { data, error } = await supabase().from('workers').insert({ name: name.trim(), skills })
        .select().single()
      if (error) throw error
      return data
    },

    async listProjects() {
      const { data, error } = await supabase().from('projects').select()
        .order('created_at', { ascending: false }).order('id')
      if (error) throw error
      return data
    },

    async getBoard(projectId) {
      const { data, error } = await supabase().rpc('get_project_board', { p_project_id: projectId })
      if (error) throw error
      return data
    },

    async analyze(image) {
      const { auth, functions } = supabase()
      const { data: { session }, error: sessionError } = await auth.getSession()
      if (sessionError || !session) throw { code: 'unauthenticated' }

      const body = new FormData()
      body.append('image', image)
      const { data, error } = await functions.invoke<Board>('analyze-interface', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      })
      if (error instanceof FunctionsHttpError) {
        const response: Response = error.context
        const payload: unknown = await response.json().catch(() => undefined)
        const code = errorCode(payload)
        if (code === 'analysis_failed' && payload && typeof payload === 'object' &&
          'message' in payload && typeof payload.message === 'string' && payload.message.trim()) {
          throw new Error(payload.message)
        }
        if (code && Object.hasOwn(errorMessages, code)) throw { code }
        throw new Error(httpMessage(response.status))
      }
      if (error || !data) throw new Error('No se pudo contactar con el servicio de análisis. Comprueba tu conexión.')
      return data
    },

    async setStatus(taskId, status) {
      const { data, error } = await supabase().rpc('set_task_status', { p_task_id: taskId, p_status: status })
      if (error) throw error
      return data
    },
  }
}

export const api = isDemo ? demoApi : createRemoteApi()
