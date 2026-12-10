import { AlertCircle, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { skillLabels } from './contract'
import type { Skill } from './contract'

export function SkillBadge({ skill }: { skill: Skill }) {
  return <span className={`skill skill-${skill}`}>{skillLabels[skill]}</span>
}

export function Avatar({ name, id }: { name: string; id: string }) {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('es')
  const color = parseInt(id.slice(0, 2), 16) % 5
  return <span className={`avatar avatar-${color}`} aria-hidden="true">{initials}</span>
}

export function ErrorNotice({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return (
    <div className="error-notice" role="alert">
      <AlertCircle size={17} />
      <span>{children}</span>
      {retry && <button type="button" className="button button-small" onClick={retry}>Reintentar</button>}
    </div>
  )
}

export function Loading({ children }: { children: ReactNode }) {
  return <div className="loading" role="status"><LoaderCircle className="spin" size={19} />{children}</div>
}
