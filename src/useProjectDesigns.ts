import { useEffect, useState, useSyncExternalStore } from 'react'
import { designService, sha256File } from './services/designService'
import { createProjectDesigns, designEntries } from './projectDesigns'
import type { createWizardDraftSession } from './projectDraftPersistence'

export function useProjectDesigns(coordinator: ReturnType<typeof createWizardDraftSession>) {
  const [manager] = useState(() => {
    let intents: Storage | undefined
    try { intents = window.sessionStorage } catch { /* optional idempotency hints */ }
    return createProjectDesigns({
      coordinator, transport: designService, hash: sha256File,
      requestId: () => crypto.randomUUID(), intents,
    })
  })
  const local = useSyncExternalStore(manager.subscribe, manager.getSnapshot)
  const draft = useSyncExternalStore(coordinator.subscribe, coordinator.getSnapshot)
  useEffect(() => { manager.reconcileLocal() }, [manager, draft.designRows, draft.storageSyncRequired, local.busy])
  const entries = designEntries(draft.designRows, local.attempts)
  return {
    entries, errors: local.errors, busy: local.busy || draft.storageBusy,
    unconfirmed: entries.some(entry => entry.phase !== 'saved'),
    add: manager.add, remove: manager.remove, retry: manager.retry,
    attach: manager.attach, refresh: manager.refresh,
  }
}
