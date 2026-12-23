import type { Project, Skill } from '../contract.ts'

export type Revision = number
export type PlanningState = 'draft' | 'planning' | 'planned'
export type DraftWizardStep = 1 | 2 | 3 | 4
export type DesignState = 'pending' | 'ready' | 'deleting' | 'deleted'
export type DesignContentType = 'image/png' | 'image/jpeg' | 'image/webp'

export type ProjectRow = Project & {
  is_example: boolean
  description: string | null
  objective: string | null
  planning_state: PlanningState
  wizard_step: DraftWizardStep
  draft_request_id: string | null
  updated_at: string
  revision: Revision
  discard_revision: Revision | null
}

export type DraftMemberInput = {
  id: string
  worker_id?: string | null
  name: string
  skills: Skill[]
  availability_hours: number
}

export type ProjectMemberRow = DraftMemberInput & {
  project_id: string
  owner_id: string
  worker_id: string | null
  created_at: string
  updated_at: string
}

export type ProjectDesignRow = {
  id: string
  project_id: string
  owner_id: string
  upload_request_id: string
  position: 0 | 1 | 2 | 3 | 4
  original_name: string
  content_type: DesignContentType
  byte_size: number
  sha256: string
  object_path: string
  upload_state: DesignState
  created_at: string
  updated_at: string
  confirmed_at: string | null
  deleted_at: string | null
  reservation_expires_at: string
  lease_token: string | null
  lease_until: string | null
  lease_kind: 'upload' | 'reconcile' | 'delete' | null
  purge_after: string | null
}

export type DraftResponse = {
  project: ProjectRow & { planning_state: 'draft' | 'planning' }
  technologies: string[]
  members: ProjectMemberRow[]
  designs: ProjectDesignRow[]
}

type DraftInfoArgs = {
  p_title: string
  p_description: string | null
  p_objective: string | null
  p_wizard_step: DraftWizardStep
  p_technologies: string[]
  p_members: DraftMemberInput[]
}

export type CreateDraftArgs = { p_request_id: string; p_title: string } &
  Partial<Omit<DraftInfoArgs, 'p_title'>>
export type GetDraftArgs = { p_project_id: string }
export type DeleteDraftArgs = GetDraftArgs & { p_expected_revision: Revision }
export type UpdateDraftArgs = DeleteDraftArgs & DraftInfoArgs

export type DraftDeleted = {
  project_id: string
  revision: Revision
  deleted: true
}

export type DraftDeletionPending = {
  project_id: string
  deleted: false
  pending: true
}

export type DraftDiscardResult = DraftDeleted | DraftDeletionPending

export type ReserveDesignInput = {
  project_id: string
  request_id: string
  file: File
}

export type ReserveDesignRequest = {
  action: 'reserve'
  project_id: string
  request_id: string
  original_name: string
  content_type: DesignContentType
  byte_size: number
  sha256: string
}

export type DesignTarget = { project_id: string; design_id: string }
export type UploadDesignInput = DesignTarget & { image: File }
export type UploadDesignRequest = UploadDesignInput & { action: 'upload' }
export type DesignActionRequest = DesignTarget & { action: 'delete' | 'reconcile' }
export type DiscardDraftInput = { project_id: string; expected_revision: Revision }
export type DiscardDraftRequest = DiscardDraftInput & { action: 'delete_draft' }

export type ReadyDesign = ProjectDesignRow & { upload_state: 'ready' }
export type DeletedDesign = ProjectDesignRow & { upload_state: 'deleted' }
export type ReconciledDesign = ProjectDesignRow & { upload_state: 'ready' | 'pending' | 'deleted' }
export type DownloadDesignInput = Pick<ProjectDesignRow, 'object_path' | 'upload_state'>
