import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { isDemo } from './supabase'
import { draftService } from './services/draftService'
import { createWizardDraftSession, wizardDraftHash } from './projectDraftPersistence'
import type { DraftLocation } from './projectDraftPersistence'

export function useProjectDraft(initialLocation: DraftLocation) {
  const active = useRef(false)
  const hash = useRef(window.location.hash)
  const [session] = useState(() => createWizardDraftSession({
    location: initialLocation,
    persistent: !isDemo,
    transport: draftService,
    requestId: () => crypto.randomUUID(),
    onLocation(location) {
      // Replacing the current wizard URL preserves selected local Files.
      // An old completion cannot redirect the user after ordinary navigation.
      if (!active.current || window.location.hash !== hash.current) return
      const next = wizardDraftHash(location)
      if (hash.current === next) return
      window.history.replaceState(window.history.state, '', next)
      hash.current = next
    },
  }))
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  useEffect(() => {
    active.current = true
    void session.load()
    return () => { active.current = false }
  }, [session])

  return { ...state, session, setDraft: session.edit, save: session.save, goTo: session.goTo, reload: session.load }
}
