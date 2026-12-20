import { skills, validateImage } from './contract.ts'
import type { Skill } from './contract'

export const MAX_DESIGNS = 5
export const MAX_PROJECT_NAME = 100
export const MAX_PROJECT_DETAIL = 2000
export const MAX_TECHNOLOGY_NAME = 50

export const suggestedTechnologies = [
  'React', 'Vue', 'Angular', 'TypeScript', 'JavaScript', 'Node.js',
  'Python', 'PostgreSQL', 'Supabase', 'Tailwind CSS',
]

export type DraftMember = {
  id: string
  workerId?: string
  name: string
  skills: Skill[]
  availability: string
}

export type ProjectDraft = {
  name: string
  description: string
  objective: string
  technologies: string[]
  designs: File[]
  members: DraftMember[]
}

export type WizardStep = 0 | 1 | 2 | 3

export function newProjectDraft(): ProjectDraft {
  return { name: '', description: '', objective: '', technologies: [], designs: [], members: [] }
}

export function fileKey(file: File) {
  return JSON.stringify([file.name, file.size, file.type, file.lastModified])
}

export function addDesigns(current: File[], incoming: readonly File[]) {
  const files = [...current]
  const errors: string[] = []
  for (const file of incoming) {
    const issue = validateImage(file)
    if (issue) errors.push(`${file.name}: ${issue}`)
    else if (files.some(existing => fileKey(existing) === fileKey(file))) errors.push(`${file.name}: ya está incluida.`)
    else if (files.length >= MAX_DESIGNS) errors.push(`${file.name}: puedes añadir hasta ${MAX_DESIGNS} diseños.`)
    else files.push(file)
  }
  return { files, errors }
}

export function addTechnology(current: string[], value: string) {
  const trimmed = value.trim()
  const name = suggestedTechnologies.find(technology => technology.toLocaleLowerCase() === trimmed.toLocaleLowerCase()) ?? trimmed
  if (!name || name.length > MAX_TECHNOLOGY_NAME) {
    return { technologies: current, error: `Escribe una tecnología de entre 1 y ${MAX_TECHNOLOGY_NAME} caracteres.` }
  }
  if (current.some(technology => technology.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    return { technologies: current, error: 'Esta tecnología ya está seleccionada.' }
  }
  return { technologies: [...current, name], error: '' }
}

export function validateMember(member: DraftMember): string[] {
  const errors: string[] = []
  if (!member.name.trim() || Array.from(member.name.trim()).length > 100) errors.push('Escribe un nombre de entre 1 y 100 caracteres.')
  if (!member.skills.length || new Set(member.skills).size !== member.skills.length || member.skills.some(skill => !skills.includes(skill))) {
    errors.push('Selecciona al menos una habilidad válida, sin duplicados.')
  }
  const hours = Number(member.availability)
  if (!member.availability.trim() || !Number.isInteger(hours) || hours < 0 || hours > 168) {
    errors.push('Indica una disponibilidad de 0 a 168 horas semanales.')
  }
  return errors
}

export function validateStep(draft: ProjectDraft, step: WizardStep): string[] {
  switch (step) {
    case 0: {
      const errors: string[] = []
      if (!draft.name.trim() || draft.name.trim().length > MAX_PROJECT_NAME) errors.push(`Escribe un nombre de entre 1 y ${MAX_PROJECT_NAME} caracteres.`)
      if (draft.description.length > MAX_PROJECT_DETAIL || draft.objective.length > MAX_PROJECT_DETAIL) errors.push(`La descripción y el objetivo admiten hasta ${MAX_PROJECT_DETAIL} caracteres cada uno.`)
      return errors
    }
    case 1: {
      const { errors } = addDesigns([], draft.designs)
      if (!draft.designs.length) errors.push('Añade al menos una imagen de diseño.')
      return errors
    }
    case 2: {
      const errors = draft.members.flatMap((member, index) => validateMember(member).map(error => `${member.name.trim() || `Integrante ${index + 1}`}: ${error}`))
      const workerIds = draft.members.flatMap(member => member.workerId ? [member.workerId] : [])
      if (new Set(workerIds).size !== workerIds.length) errors.push('Un trabajador registrado solo puede incorporarse una vez.')
      return errors
    }
    case 3:
      return ([0, 1, 2] as const).flatMap(item => validateStep(draft, item))
  }
}
