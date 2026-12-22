export const skillLabels = {
  frontend: 'Frontend',
  backend: 'Backend',
  ui_ux: 'UI/UX',
  database: 'Base de datos',
  qa: 'QA',
  devops: 'DevOps',
} as const

export type Skill = keyof typeof skillLabels
export const skills = Object.keys(skillLabels) as Skill[]

export type TaskStatus = 'todo' | 'in_progress' | 'done'

export type Project = {
  id: string
  owner_id: string
  title: string
  created_at: string
  is_example?: boolean
  planning_state?: 'draft' | 'planning' | 'planned'
  revision?: number
  discard_revision?: number | null
  wizard_step?: number
}

export type Worker = {
  id: string
  owner_id: string
  name: string
  skills: Skill[]
  created_at: string
}

export interface Task {
  id: string
  project_id: string
  title: string
  description: string
  required_skills: Skill[]
  status: TaskStatus
  assignee_id: string | null
  position: number
  created_at: string
}

export interface BoardTask extends Task {
  dependency_ids: string[]
  is_blocked: boolean
}

export interface Board {
  project: Project
  tasks: BoardTask[]
}

export function availableTransitions(status: TaskStatus): TaskStatus[] {
  switch (status) {
    case 'todo': return ['in_progress']
    case 'in_progress': return ['todo', 'done']
    case 'done': return []
  }
}

export const imageTypes = ['image/png', 'image/jpeg', 'image/webp']

export function validateImage(image: File) {
  if (!imageTypes.includes(image.type)) return 'Selecciona una imagen PNG, JPEG o WebP.'
  if (!image.size) return 'El archivo está vacío.'
  if (image.size > 5 * 1024 * 1024) return 'La imagen no puede superar los 5 MiB.'
  return null
}
