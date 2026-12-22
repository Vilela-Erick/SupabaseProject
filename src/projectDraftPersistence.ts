import { newProjectDraft, validateStep } from './projectDraft.ts'
import type { ProjectDraft, WizardStep } from './projectDraft.ts'
import { PersistenceError, sameUuid, toPersistenceError } from './services/persistenceClient.ts'
import type { createDraftService } from './services/draftService.ts'
import type { DraftResponse, DraftWizardStep, ProjectDesignRow, Revision, UpdateDraftArgs } from './services/persistenceTypes.ts'
import type { Board } from './contract.ts'

export type DraftLocation = { kind: 'new' } | { kind: 'request' | 'draft'; id: string }
export type WizardSaveStatus = 'local' | 'loading' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict'
type DraftReference = { id: string; revision: Revision }
type DraftInformation = Omit<UpdateDraftArgs, 'p_project_id' | 'p_expected_revision'>
type DraftTransport = Pick<ReturnType<typeof createDraftService>, 'create' | 'get' | 'update' | 'findByRequest'>
type Edit = ProjectDraft | ((draft: ProjectDraft) => ProjectDraft)

export type WizardDraftState = {
  draft: ProjectDraft
  step: WizardStep
  visited: WizardStep
  reference: DraftReference | null
  designRows: ProjectDesignRow[]
  storageBusy: boolean
  storageSyncRequired: boolean
  planning: boolean
  generating: boolean
  status: WizardSaveStatus
  ready: boolean
  errors: string[]
  error: PersistenceError | null
}

export function wizardDraftHash(location: DraftLocation): string {
  if (location.kind === 'new') return '#/analizar'
  return '#/analizar/' + (location.kind === 'draft' ? 'borrador/' : 'solicitud/') + location.id
}

export function toBackendStep(step: WizardStep): DraftWizardStep {
  return (step + 1) as DraftWizardStep
}

export function fromBackendStep(step: DraftWizardStep): WizardStep {
  if (!Number.isInteger(step) || step < 1 || step > 4) {
    throw new PersistenceError('protocol', 'El borrador contiene un paso inválido.', 'INVALID_RESPONSE')
  }
  return (step - 1) as WizardStep
}

export function toDraftInformation(draft: ProjectDraft, step: WizardStep): DraftInformation {
  return {
    p_title: draft.name.trim(),
    p_description: draft.description,
    p_objective: draft.objective,
    p_wizard_step: toBackendStep(step),
    p_technologies: draft.technologies.map(name => name.trim()),
    p_members: draft.members.map(member => ({
      id: member.id,
      worker_id: member.workerId ?? null,
      name: member.name.trim(),
      skills: [...member.skills],
      availability_hours: Number(member.availability),
    })),
  }
}

export function restoreDraft(response: DraftResponse, localFiles: File[] = []): ProjectDraft {
  return {
    name: response.project.title,
    description: response.project.description ?? '',
    objective: response.project.objective ?? '',
    technologies: [...response.technologies],
    members: response.members.map(member => ({
      id: member.id,
      workerId: member.worker_id ?? undefined,
      name: member.name,
      skills: [...member.skills],
      availability: String(member.availability_hours),
    })),
    designs: localFiles,
  }
}

// PostgreSQL may normalize the title, reorder technologies and members, and
// represent empty optional text as null. Compare the data that was sent, not
// the order of relation rows returned by the server.
function fingerprint(draft: ProjectDraft, step: WizardStep): string {
  const payload = toDraftInformation(draft, step)
  return JSON.stringify({
    ...payload,
    p_technologies: [...payload.p_technologies].sort(),
    p_members: payload.p_members.map(member => ({
      ...member, id: member.id.toLowerCase(), worker_id: member.worker_id?.toLowerCase() ?? null,
      skills: [...member.skills].sort(),
    })).sort((a, b) => a.id.localeCompare(b.id)),
  })
}

function validateInformation(draft: ProjectDraft): string[] {
  return [...validateStep(draft, 0), ...validateStep(draft, 2)]
}

function discardError(): PersistenceError {
  return new PersistenceError('conflict', 'Este borrador está en proceso de eliminación.', 'IW409',
    undefined, { reason: 'discard_in_progress' })
}

export function createWizardDraftSession(options: {
  location: DraftLocation
  persistent: boolean
  transport: DraftTransport
  requestId: () => string
  onLocation: (location: DraftLocation) => void
}) {
  let location = options.persistent ? options.location : { kind: 'new' } as DraftLocation
  let state: WizardDraftState = {
    draft: newProjectDraft(), step: 0, visited: 0, reference: null,
    designRows: [], storageBusy: false, storageSyncRequired: false, planning: false, generating: false,
    status: options.persistent ? (location.kind === 'new' ? 'dirty' : 'loading') : 'local',
    ready: !options.persistent || location.kind === 'new',
    errors: [], error: null,
  }
  let busy = false
  let version = 0
  let saved = ''
  const listeners = new Set<() => void>()

  function change(patch: Partial<WizardDraftState>) {
    state = { ...state, ...patch }
    listeners.forEach(listener => listener())
  }

  function changeLocation(next: DraftLocation) {
    location = next
    options.onLocation(next)
  }

  function resetFromServer(response: DraftResponse, files: File[] = []) {
    const canonical = restoreDraft(response, files)
    const step = fromBackendStep(response.project.wizard_step)
    saved = fingerprint(canonical, step)
    change({
      draft: canonical, step, visited: step, reference: { id: response.project.id, revision: response.project.revision },
      designRows: response.designs, storageSyncRequired: false,
      planning: response.project.planning_state === 'planning',
      ready: true, status: response.project.discard_revision === null ? 'saved' : 'conflict',
      error: response.project.discard_revision === null ? null : discardError(), errors: [],
    })
    changeLocation({ kind: 'draft', id: response.project.id })
  }

  async function load(): Promise<void> {
    if (!options.persistent || location.kind === 'new' || busy) return
    busy = true
    const previous = state
    change({ status: 'loading', error: null, errors: [] })
    try {
      const response = location.kind === 'draft'
        ? await options.transport.get({ p_project_id: location.id })
        : await options.transport.findByRequest(location.id)
      if (response) resetFromServer(response, previous.draft.designs)
      else change({ ready: true, status: 'dirty', error: null })
    } catch (error) {
      change({ status: previous.status === 'conflict' ? 'conflict' : 'error', error: toPersistenceError(error) })
    } finally {
      busy = false
    }
  }

  function edit(update: Edit): void {
    if (!state.ready || state.status === 'loading' || state.planning || state.generating) return
    const draft = typeof update === 'function' ? update(state.draft) : update
    if (draft === state.draft) return
    version++
    const dirty = fingerprint(draft, state.step) !== saved
    change({
      draft, errors: [],
      status: !options.persistent ? 'local' : busy || state.status === 'conflict' || state.storageSyncRequired ? state.status : dirty ? 'dirty' : 'saved',
      error: busy || state.status === 'conflict' || state.storageSyncRequired ? state.error : null,
    })
  }

  async function persist(target: WizardStep = state.step): Promise<boolean> {
    if (busy || !state.ready || state.status === 'conflict' || state.storageSyncRequired || state.planning || !options.persistent) return false
    const errors = validateInformation(state.draft)
    if (errors.length) {
      change({ errors })
      return false
    }
    busy = true
    const previous = state
    const sentVersion = version
    const payload = toDraftInformation(previous.draft, target)
    const sentFingerprint = fingerprint(previous.draft, target)
    change({ status: 'saving', error: null, errors: [] })
    try {
      let response: DraftResponse
      if (previous.reference) {
        response = await options.transport.update({ ...payload, p_project_id: previous.reference.id, p_expected_revision: previous.reference.revision })
      } else {
        if (location.kind === 'new') {
          // Put the key in the URL before the first write. A lost response or
          // reload can recover the same operation without creating a new ID.
          changeLocation({ kind: 'request', id: options.requestId() })
        }
        if (location.kind !== 'request') {
          throw new PersistenceError('protocol', 'No se pudo identificar la solicitud de creación.', 'INVALID_RESPONSE')
        }
        response = await options.transport.create({ ...payload, p_request_id: location.id })
        if (!sameUuid(response.project.draft_request_id, location.id)) {
          throw new PersistenceError('protocol', 'El servidor devolvió otra solicitud de creación.', 'INVALID_RESPONSE')
        }
      }
      const canonical = restoreDraft(response, state.draft.designs)
      const persistedStep = fromBackendStep(response.project.wizard_step)
      const canonicalFingerprint = fingerprint(canonical, persistedStep)
      const reference = { id: response.project.id, revision: response.project.revision }
      if (previous.reference && !sameUuid(response.project.id, previous.reference.id)) {
        throw new PersistenceError('protocol', 'El servidor devolvió otro borrador.', 'INVALID_RESPONSE')
      }
      changeLocation({ kind: 'draft', id: reference.id })
      saved = canonicalFingerprint
      change({ designRows: response.designs })
      // A retried create can return a previous write or a newer version.
      // Do not overwrite the form with that result or automatically save again.
      if (!previous.reference && canonicalFingerprint !== sentFingerprint) {
        change({
          reference, status: 'conflict',
          error: new PersistenceError('conflict', 'Se recuperó una versión distinta del borrador. Tus cambios locales siguen disponibles.', 'IW409',
            undefined, { reason: 'replayed_creation', current_revision: reference.revision }),
        })
        return false
      }
      if (response.project.discard_revision !== null) {
        change({ reference, status: 'conflict', error: discardError() })
        return false
      }
      if (version !== sentVersion) {
        change({ reference, status: 'dirty', error: null })
        return false
      }
      change({
        draft: canonical, reference, step: persistedStep,
        visited: Math.max(previous.visited, persistedStep) as WizardStep,
        status: 'saved', error: null,
      })
      return true
    } catch (error) {
      const normalized = toPersistenceError(error)
      change({ status: normalized.kind === 'conflict' ? 'conflict' : 'error', error: normalized })
      return false
    } finally {
      busy = false
    }
  }

  // Storage owns its own transactions. Adopt its new revision only when
  // the persisted form still matches our last acknowledged server snapshot.
  function syncDesignSnapshot(response: DraftResponse) {
    if (!state.reference || !sameUuid(response.project.id, state.reference.id)) {
      throw new PersistenceError('protocol', 'El servidor devolvió otro borrador.', 'INVALID_RESPONSE')
    }
    if (response.project.revision < state.reference.revision) {
      throw new PersistenceError('protocol', 'La revisión recibida es anterior a la conocida.', 'INVALID_RESPONSE')
    }
    const canonical = fingerprint(restoreDraft(response), fromBackendStep(response.project.wizard_step))
    if (response.project.discard_revision !== null || canonical !== saved) {
      const error = response.project.discard_revision !== null ? discardError() :
        new PersistenceError('conflict', 'La información guardada cambió mientras se gestionaban los diseños.', 'IW409',
          undefined, { reason: 'revision_conflict', current_revision: response.project.revision })
      change({ designRows: response.designs, status: 'conflict', error, storageSyncRequired: false })
      throw error
    }
    change({
      reference: { id: response.project.id, revision: response.project.revision },
      planning: response.project.planning_state === 'planning',
      designRows: response.designs, storageSyncRequired: false,
      status: fingerprint(state.draft, state.step) === saved ? 'saved' : 'dirty',
      error: null,
    })
  }

  async function runDesignOperation<T>(action?: (context: { projectId: string; designs: ProjectDesignRow[] }) => Promise<T>): Promise<T | undefined> {
    if (!options.persistent || !state.reference || !state.ready || busy || state.status === 'conflict' || state.planning) {
      throw new PersistenceError('conflict', 'El borrador todavía no está disponible para gestionar diseños.', 'DESIGN_BUSY')
    }
    busy = true
    const projectId = state.reference.id
    change({ storageBusy: true })
    let started = false
    async function refresh() {
      try {
        syncDesignSnapshot(await options.transport.get({ p_project_id: projectId }))
      } catch (error) {
        const normalized = toPersistenceError(error)
        if (state.status !== 'conflict') {
          change({ storageSyncRequired: true, status: 'error',
            error: new PersistenceError(normalized.kind, 'No se pudo sincronizar la revisión del borrador. Actualiza los diseños antes de guardar.', normalized.code, normalized.status) })
        }
        throw normalized
      }
    }
    try {
      await refresh()
      if (!action) return
      started = true
      return await action({ projectId, designs: [...state.designRows] })
    } finally {
      try {
        // Even an interrupted or rejected mutation may have changed metadata.
        if (started) await refresh()
      } finally {
        busy = false
        change({ storageBusy: false })
      }
    }
  }

  function localStep(target: WizardStep) {
    change({
      step: target, visited: Math.max(state.visited, target) as WizardStep, errors: [],
      status: !options.persistent ? 'local' : state.status === 'conflict' || state.status === 'error' ? state.status
        : fingerprint(state.draft, target) === saved ? 'saved' : 'dirty',
    })
  }

  async function goTo(target: WizardStep, hasUnconfirmedDesigns = false): Promise<boolean> {
    if (busy || !state.ready || state.planning) return false
    if (target === state.step) return true
    if (target > state.step) {
      if (options.persistent && target > 1 && (hasUnconfirmedDesigns || !state.designRows.length ||
          state.designRows.some(design => design.upload_state !== 'ready'))) {
        change({ errors: ['Añade al menos un diseño y confirma la persistencia de todos los archivos antes de continuar.'] })
        return false
      }
      // A restored step may be past the local-only image step. Validate the
      // steps actually traversed, and independently validate persisted fields.
      for (let index = options.persistent ? state.step : 0; index < target; index++) {
        if (options.persistent && index === 1) continue
        const errors = validateStep(state.draft, index as WizardStep)
        if (errors.length) {
          if (!options.persistent) localStep(index as WizardStep)
          change({ errors })
          return false
        }
      }
      if (options.persistent) return persist(target)
    } else if (options.persistent && state.status !== 'conflict' && !validateInformation(state.draft).length) {
      if (await persist(target)) return true
      // Going back is useful even while offline or correcting invalid data.
      // The local step and edits remain unsaved if persistence failed.
      localStep(target)
      return true
    }
    localStep(target)
    return true
  }

  async function generate(action: (id: string, revision: number) => Promise<Board>): Promise<Board | undefined> {
    const hasConflict = () => state.status === 'conflict'
    if (busy || !state.reference || !state.ready || state.step !== 3 || state.status === 'conflict' ||
        state.storageSyncRequired || !state.designRows.length || state.designRows.some(row => row.upload_state !== 'ready')) return
    // Save only dirty metadata. A replay after a lost response uses the same project.
    if (!state.planning && fingerprint(state.draft, state.step) !== saved && !await persist()) return
    if (busy || !state.reference || hasConflict()) return
    busy = true
    const { id, revision } = state.reference
    change({ generating: true, error: null })
    try {
      return await action(id, revision)
    } catch (error) {
      const failure = toPersistenceError(error)
      try {
        syncDesignSnapshot(await options.transport.get({ p_project_id: id }))
      } catch (refreshError) {
        // A committed plan can no longer be read as a draft. Retry generation
        // with the same project to recover the already committed board.
        if (!hasConflict() && toPersistenceError(refreshError).kind !== 'not_found') {
          change({ planning: true })
        }
      }
      if (!hasConflict()) change({ error: failure, status: 'error' })
      return undefined
    } finally {
      busy = false
      change({ generating: false })
    }
  }

  // Explicit conflict resolution preserves the edited form and adopts a fresh
  // revision only after the user chooses to keep their local version.
  async function keepLocalChanges(): Promise<boolean> {
    if (busy || state.status !== 'conflict' || !state.reference) return false
    busy = true
    change({ status: 'saving' })
    try {
      const response = await options.transport.get({ p_project_id: state.reference.id })
      if (response.project.discard_revision !== null || response.project.planning_state !== 'draft') {
        throw new PersistenceError('conflict', 'El proyecto ya no admite cambios de borrador.', 'IW409')
      }
      saved = fingerprint(restoreDraft(response), fromBackendStep(response.project.wizard_step))
      change({
        reference: { id: response.project.id, revision: response.project.revision },
        designRows: response.designs, storageSyncRequired: false,
        status: 'dirty', error: null,
      })
      return true
    } catch (error) {
      change({ status: 'conflict', error: toPersistenceError(error) })
      return false
    } finally { busy = false }
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    load, edit, save: () => persist(), goTo, runDesignOperation, generate, keepLocalChanges,
    refreshDesigns: () => runDesignOperation(),
  }
}
