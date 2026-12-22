import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Board, TaskStatus, Worker } from './contract.ts'
import type {
  CreateDraftArgs, DeleteDraftArgs, DraftDeleted, DraftResponse, GetDraftArgs,
  ProjectDesignRow, ProjectMemberRow, ProjectRow, UpdateDraftArgs,
} from './services/persistenceTypes.ts'

const url = typeof import.meta.env === 'undefined' ? undefined : import.meta.env.VITE_SUPABASE_URL?.trim()
const key = typeof import.meta.env === 'undefined' ? undefined : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const isDemo = !url && !key

type WorkerDetails = Pick<Worker, 'name' | 'skills'>
type Table<Row, Insert = never, Update = never> = { Row: Row; Insert: Insert; Update: Update; Relationships: [] }

export type Database = {
  public: {
    Tables: {
      workers: Table<Worker, WorkerDetails, WorkerDetails>
      projects: Table<ProjectRow>
      project_designs: Table<ProjectDesignRow>
      project_members: Table<ProjectMemberRow>
    }
    Views: Record<never, never>
    Functions: {
      get_project_board: { Args: { p_project_id: string }; Returns: Board }
      set_task_status: { Args: { p_task_id: string; p_status: TaskStatus }; Returns: Board }
      create_example_project: { Args: Record<never, never>; Returns: Board }
      create_project_draft: { Args: CreateDraftArgs; Returns: DraftResponse }
      get_project_draft: { Args: GetDraftArgs; Returns: DraftResponse }
      update_project_draft: { Args: UpdateDraftArgs; Returns: DraftResponse }
      delete_project_draft: { Args: DeleteDraftArgs; Returns: DraftDeleted }
    }
  }
}

let client: SupabaseClient<Database> | undefined

export function getSupabaseClient(): SupabaseClient<Database> {
  if (!url || !key) throw new Error('Configura la URL de Supabase y su clave publicable para conectarte.')
  return client ??= createClient<Database>(url, key)
}
