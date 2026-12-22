import { validateImage } from './contract.ts'
import { MAX_DESIGNS } from './projectDraft.ts'
import type { createWizardDraftSession } from './projectDraftPersistence.ts'
import type { createDesignService } from './services/designService.ts'
import { toPersistenceError } from './services/persistenceClient.ts'
import type { ProjectDesignRow } from './services/persistenceTypes.ts'

export type DesignPhase = 'preparing' | 'uploading' | 'saved' | 'pending' | 'error' | 'deleting' | 'recovering'
type Intent = 'upload' | 'delete' | 'reconcile'
type Attempt = {
  requestId: string
  name: string
  size: number
  file?: File
  digest?: string
  row?: ProjectDesignRow
  attempted: boolean
  phase: DesignPhase
  intent: Intent
  error?: string
  completed?: boolean
}
export type DesignEntry = {
  requestId: string
  name: string
  size: number
  row?: ProjectDesignRow
  phase: DesignPhase
  error?: string
  hasFile: boolean
  intent: Intent
}
type Transport = Pick<ReturnType<typeof createDesignService>, 'reserve' | 'upload' | 'delete' | 'reconcile'>
type Coordinator = Pick<ReturnType<typeof createWizardDraftSession>, 'getSnapshot' | 'runDesignOperation'>
type Context = { projectId: string; designs: ProjectDesignRow[] }
type IntentStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function designEntries(rows: ProjectDesignRow[], attempts: Attempt[]): DesignEntry[] {
  const result = rows.map(row => {
    const attempt = attempts.find(item => item.requestId === row.upload_request_id)
    const phase: DesignPhase = row.upload_state === 'ready' ? 'saved' :
      row.upload_state === 'deleting' ? 'deleting' : 'pending'
    return {
      requestId: row.upload_request_id, name: row.original_name, size: row.byte_size, row,
      phase: attempt?.phase ?? phase, error: attempt?.error, hasFile: !!attempt?.file,
      intent: attempt?.intent ?? (row.upload_state === 'deleting' ? 'delete' : 'upload'),
    }
  })
  return [...result, ...attempts.filter(item => !rows.some(row => row.upload_request_id === item.requestId))
    .map(item => ({
      requestId: item.requestId, name: item.name, size: item.size, row: undefined,
      phase: item.phase, error: item.error, hasFile: !!item.file, intent: item.intent,
    }))]
}

function sameFile(row: ProjectDesignRow, file: File, digest: string): boolean {
  return row.original_name === file.name && row.content_type === file.type &&
    row.byte_size === file.size && row.sha256 === digest
}

export function createProjectDesigns(options: {
  coordinator: Coordinator
  transport: Transport
  hash: (file: File) => Promise<string>
  requestId: () => string
  intents?: IntentStorage
}) {
  let state = { attempts: [] as Attempt[], busy: false, errors: [] as string[] }
  const listeners = new Set<() => void>()
  function change(patch: Partial<typeof state>) {
    state = { ...state, ...patch }
    listeners.forEach(listener => listener())
  }
  function set(item: Attempt) {
    change({ attempts: [...state.attempts.filter(previous => previous.requestId !== item.requestId), item] })
  }
  function drop(id: string) {
    change({ attempts: state.attempts.filter(item => item.requestId !== id) })
  }
  function issue(message: string) {
    change({ errors: [...state.errors, message] })
  }
  function intentKey(projectId: string, digest: string) {
    return 'inwu-design-request:' + projectId + ':' + digest
  }
  function remember(projectId: string, digest: string, id: string): string {
    try {
      const key = intentKey(projectId, digest)
      const previous = options.intents?.getItem(key)
      if (previous && /^[0-9a-f-]{36}$/i.test(previous)) return previous
      options.intents?.setItem(key, id)
    } catch { /* The in-memory request ID still works if session storage is unavailable. */ }
    return id
  }
  function forget(projectId: string, digest?: string) {
    if (!digest) return
    try { options.intents?.removeItem(intentKey(projectId, digest)) } catch { /* optional storage */ }
  }
  function rowFor(context: Context, id: string) {
    return context.designs.find(row => row.upload_request_id === id)
  }
  function observe(context: Context, row: ProjectDesignRow) {
    const index = context.designs.findIndex(item => item.id === row.id)
    if (row.upload_state === 'deleted') {
      if (index >= 0) context.designs.splice(index, 1)
    } else if (index >= 0) context.designs[index] = row
    else context.designs.push(row)
  }
  function fail(item: Attempt, error: unknown) {
    set({ ...item, phase: 'error', error: toPersistenceError(error).message })
  }
  function settle() {
    const draft = options.coordinator.getSnapshot()
    const projectId = draft.reference?.id
    if (draft.storageSyncRequired || !projectId) return
    for (const item of state.attempts) {
      const row = draft.designRows.find(itemRow => itemRow.upload_request_id === item.requestId)
      if ((row?.upload_state === 'ready' && item.intent !== 'delete') ||
          (!row && item.completed)) {
        forget(projectId, item.digest ?? item.row?.sha256)
        drop(item.requestId)
      }
    }
  }
  async function run(action?: (context: Context) => Promise<void>, errors: string[] = []) {
    if (state.busy) return
    change({ busy: true, errors })
    try {
      await options.coordinator.runDesignOperation(action)
      settle()
    } catch (error) {
      issue(toPersistenceError(error).message)
      settle()
    } finally {
      for (const item of state.attempts) {
        if (item.phase !== 'error') {
          fail(item, new Error('Operación pendiente de comprobar. Reintenta o actualiza los diseños.'))
        }
      }
      change({ busy: false })
    }
  }

  async function transfer(context: Context, initial: Attempt, existing?: ProjectDesignRow) {
    let item = initial
    try {
      set(item)
      let row = existing
      if (row && row.upload_state !== 'ready') {
        item = { ...item, phase: 'recovering', row }
        set(item)
        row = await options.transport.reconcile({ project_id: context.projectId, design_id: row.id })
        observe(context, row)
      }
      if (!row && item.file) {
        const file = item.file
        item = { ...item, attempted: true, phase: 'preparing' }
        set(item)
        try {
          row = await options.transport.reserve({ project_id: context.projectId, request_id: item.requestId, file })
        } catch (error) {
          // A definitive validation rejection cannot have created a reservation.
          // It must remain removable without attempting the same invalid call.
          if (toPersistenceError(error).kind === 'validation') {
            item = { ...item, attempted: false }
            forget(context.projectId, item.digest)
          }
          throw error
        }
        observe(context, row)
      }
      if (!row) throw new Error('Selecciona nuevamente el archivo original.')
      item = { ...item, row, attempted: true }
      set(item)
      if (row.upload_state === 'deleted') {
        forget(context.projectId, item.digest ?? row.sha256)
        set({ ...item, completed: true })
        issue('La reserva de ' + item.name + ' terminó. Selecciona la imagen nuevamente para crear otra reserva.')
        return
      }
      if (row.upload_state === 'pending') {
        if (!item.file) throw new Error('Selecciona nuevamente el archivo original para completar la subida.')
        const file = item.file
        item = { ...item, phase: 'uploading' }
        set(item)
        row = await options.transport.upload({ project_id: context.projectId, design_id: row.id, image: file })
        observe(context, row)
        set({ ...item, row, completed: true })
      } else if (row.upload_state !== 'ready') {
        throw new Error('El diseño está pendiente de eliminación. Reintenta la eliminación.')
      }
    } catch (error) { fail(item, error) }
  }

  async function prepare(context: Context, initial: Attempt) {
    if (!initial.file) return
    let item = initial
    const file = initial.file
    try {
      const digest = item.digest ?? await options.hash(file)
      const row = context.designs.find(design => design.sha256 === digest)
      const duplicate = state.attempts.find(other => other.requestId !== item.requestId && other.digest === digest)
      if (row?.upload_state === 'pending' && sameFile(row, file, digest)) {
        drop(item.requestId)
        item = { ...item, requestId: row.upload_request_id, digest, row, attempted: true }
        await transfer(context, item, row)
        return
      }
      if (row || duplicate) {
        drop(item.requestId); issue(file.name + ': ya hay un diseño con el mismo contenido.'); return
      }
      const occupied = designEntries(context.designs, state.attempts.filter(other => other.requestId !== item.requestId)).length
      if (occupied >= MAX_DESIGNS) {
        drop(item.requestId); issue(file.name + ': puedes añadir hasta cinco diseños.'); return
      }
      const stableId = remember(context.projectId, digest, item.requestId)
      drop(item.requestId)
      item = { ...item, requestId: stableId, digest }
      await transfer(context, item)
    } catch (error) { fail(item, error) }
  }

  async function add(files: readonly File[]) {
    if (state.busy) return
    const pending: Attempt[] = []
    const errors: string[] = []
    const rows = options.coordinator.getSnapshot().designRows
    for (const file of files) {
      const invalid = validateImage(file)
      if (invalid) { errors.push(file.name + ': ' + invalid); continue }
      const reserved = rows.find(row => row.upload_state === 'pending' && row.original_name === file.name &&
        row.byte_size === file.size && row.content_type === file.type)
      if (!reserved && designEntries(rows, [...state.attempts, ...pending]).length >= MAX_DESIGNS) {
        errors.push(file.name + ': puedes añadir hasta cinco diseños.'); continue
      }
      const item: Attempt = {
        requestId: reserved?.upload_request_id ?? options.requestId(), name: file.name, size: file.size,
        file, row: reserved, attempted: !!reserved, phase: 'preparing', intent: 'upload',
      }
      if (pending.some(previous => previous.requestId === item.requestId)) {
        errors.push(file.name + ': ya está seleccionada.'); continue
      }
      pending.push(item)
    }
    if (!pending.length) { change({ errors }); return }
    for (const item of pending) set(item)
    // Keep selected Files even if the initial database read fails.
    await run(async context => {
      for (const item of pending) {
        const row = rowFor(context, item.requestId)
        if (row && item.file) {
          try {
            const digest = await options.hash(item.file)
            if (!sameFile(row, item.file, digest)) throw new Error('Selecciona el archivo original, con el mismo nombre y contenido.')
            await transfer(context, { ...item, digest }, row)
          } catch (error) { fail({ ...item, file: undefined }, error) }
        } else await prepare(context, item)
      }
    }, errors)
  }

  function getAttempt(context: Context, id: string): Attempt | undefined {
    const row = rowFor(context, id)
    return state.attempts.find(item => item.requestId === id) ?? (row ? {
      requestId: id, name: row.original_name, size: row.byte_size,
      row, attempted: true, digest: row.sha256, phase: 'recovering', intent: 'upload',
    } : undefined)
  }

  async function remove(id: string) {
    if (state.busy) return
    const local = state.attempts.find(item => item.requestId === id)
    if (local && !local.attempted && !local.row) { drop(id); return }
    await run(async context => {
      const existing = getAttempt(context, id)
      if (!existing) return
      let item: Attempt = { ...existing, row: rowFor(context, id) ?? existing.row, phase: 'deleting', intent: 'delete', error: undefined }
      set(item)
      try {
        let row = item.row
        // A reservation whose response was lost may still exist. Reuse that
        // exact request before deleting; never silently drop its local intent.
        if (!row && item.attempted && item.file) {
          row = await options.transport.reserve({ project_id: context.projectId, request_id: id, file: item.file })
          item = { ...item, row }
          set(item)
        }
        if (row && row.upload_state !== 'deleted') {
          row = await options.transport.delete({ project_id: context.projectId, design_id: row.id })
          observe(context, row)
        }
        if (!row && item.attempted) throw new Error('Actualiza los diseños para recuperar la reserva antes de eliminarla.')
        forget(context.projectId, item.digest ?? row?.sha256)
        set({ ...item, row, completed: true })
      } catch (error) { fail(item, error) }
    })
  }

  async function retry(id: string) {
    if (state.attempts.find(item => item.requestId === id)?.intent === 'delete') return remove(id)
    await run(async context => {
      const item = getAttempt(context, id)
      if (!item) return
      const row = rowFor(context, id) ?? item.row
      if (!row && item.file) {
        await prepare(context, { ...item, intent: 'upload', phase: 'preparing', error: undefined })
      } else await transfer(context, { ...item, phase: 'recovering', intent: 'reconcile', error: undefined }, row)
    })
  }

  async function attach(id: string, file: File) {
    await run(async context => {
      const row = rowFor(context, id)
      if (!row || row.upload_state !== 'pending') { issue('La reserva ya no está pendiente. Actualiza los diseños.'); return }
      const invalid = validateImage(file)
      if (invalid) { issue(invalid); return }
      let item: Attempt = { requestId: id, name: row.original_name, size: row.byte_size, row,
        digest: row.sha256, attempted: true, phase: 'preparing', intent: 'upload' }
      set(item)
      try {
        const digest = await options.hash(file)
        if (!sameFile(row, file, digest)) throw new Error('Selecciona el archivo original, con el mismo nombre y contenido.')
        item = { ...item, file }
        await transfer(context, item, row)
      } catch (error) { fail(item, error) }
    })
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    add, remove, retry, attach, refresh: () => run(), reconcileLocal: () => { if (!state.busy) settle() },
  }
}
