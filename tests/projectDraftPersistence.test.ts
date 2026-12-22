import assert from 'node:assert/strict'
import test from 'node:test'
import { createWizardDraftSession, fromBackendStep, toBackendStep, wizardDraftHash } from '../src/projectDraftPersistence.ts'
import type { DraftLocation } from '../src/projectDraftPersistence.ts'
import type { ProjectDraft } from '../src/projectDraft.ts'
import type { CreateDraftArgs, DraftResponse, ProjectDesignRow, UpdateDraftArgs } from '../src/services/persistenceTypes.ts'
import { PersistenceError } from '../src/services/persistenceClient.ts'

const projectId = '11111111-1111-4111-8111-111111111111'
const ownerId = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'
const memberId = '44444444-4444-4444-8444-444444444444'
const workerId = '55555555-5555-4555-8555-555555555555'
const date = '2026-12-22T00:00:00Z'
const localFile = new File(['local'], 'design.png', { type: 'image/png' })
const readyDesign: ProjectDesignRow = {
  id: '66666666-6666-4666-8666-666666666666', project_id: projectId, owner_id: ownerId,
  upload_request_id: '77777777-7777-4777-8777-777777777777', position: 0,
  original_name: 'design.png', content_type: 'image/png', byte_size: localFile.size, sha256: 'a'.repeat(64),
  object_path: ownerId + '/' + projectId + '/design.png', upload_state: 'ready', created_at: date, updated_at: date,
  confirmed_at: date, deleted_at: null, reservation_expires_at: date,
  lease_token: null, lease_until: null, lease_kind: null, purge_after: null,
}
const info = { name: 'InWU', description: 'Descripción', objective: 'Objetivo', technologies: ['React', 'Supabase'] }
const team: ProjectDraft['members'] = [
  { id: memberId, workerId, name: 'Ana', skills: ['frontend', 'qa'], availability: '24' },
]

test('generation shares the save and design lock and recovers a failed lease', async () => {
  const api = setup(), session = api.session()
  session.edit(current => ({ ...current, ...info, members: team }))
  assert.equal(await session.goTo(1), true)
  await api.confirmDesign(session)
  assert.equal(await session.goTo(2), true)
  assert.equal(await session.goTo(3), true)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  const action = async () => {
    calls++
    await gate
    assert.ok(api.stored)
    api.stored.project.revision += 2
    throw networkError()
  }
  const generating = session.generate(action)
  assert.equal(session.getSnapshot().generating, true)
  assert.equal(await session.generate(action), undefined)
  assert.equal(await session.save(), false)
  await assert.rejects(session.runDesignOperation(async () => {}))
  release()
  assert.equal(await generating, undefined)
  assert.equal(calls, 1)
  assert.equal(session.getSnapshot().reference?.revision, api.stored?.project.revision)
  assert.equal(session.getSnapshot().draft.name, info.name)
  assert.equal(session.getSnapshot().generating, false)
})

test('explicit conflict recovery preserves local fields and uses latest revision on the next save', async () => {
  const api = setup(), session = api.session()
  session.edit(current => ({ ...current, ...info }))
  assert.equal(await session.save(), true)
  api.externalChange()
  session.edit(current => ({ ...current, name: 'Mi versión' }))
  assert.equal(await session.save(), false)
  assert.equal(session.getSnapshot().status, 'conflict')
  assert.equal(await session.keepLocalChanges(), true)
  assert.equal(session.getSnapshot().draft.name, 'Mi versión')
  assert.equal(session.getSnapshot().status, 'dirty')
  assert.equal(await session.save(), true)
  assert.equal(api.stored?.project.title, 'Mi versión')
})

test('a lost plan confirmation freezes edits until the same project is recovered', async () => {
  const api = setup(), session = api.session()
  session.edit(current => ({ ...current, ...info, members: team }))
  await session.goTo(1)
  await api.confirmDesign(session)
  await session.goTo(2)
  await session.goTo(3)
  const initialRevision = session.getSnapshot().reference!.revision
  api.transport.get = async () => { throw new PersistenceError('not_found', 'Plan terminado', 'IW404') }
  assert.equal(await session.generate(async () => { throw networkError() }), undefined)
  assert.equal(session.getSnapshot().planning, true)
  session.edit(current => ({ ...current, name: 'Cambio tardío' }))
  assert.equal(session.getSnapshot().draft.name, info.name)
  assert.equal(await session.save(), false)
  const board = await session.generate(async (id, revision) => {
    assert.equal(id, projectId)
    assert.equal(revision, initialRevision)
    return { project: { ...api.stored!.project, planning_state: 'planned' }, tasks: [] }
  })
  assert.equal(board?.project.planning_state, 'planned')
})

function response(args: CreateDraftArgs | UpdateDraftArgs, revision: number): DraftResponse {
  return {
    project: {
      id: projectId, owner_id: ownerId, title: args.p_title.trim(), description: args.p_description ?? null,
      objective: args.p_objective ?? null, planning_state: 'draft', wizard_step: args.p_wizard_step ?? 1,
      is_example: false, draft_request_id: requestId, discard_revision: null,
      revision, created_at: date, updated_at: date,
    },
    technologies: [...(args.p_technologies ?? [])].sort(),
    members: (args.p_members ?? []).map(member => ({
      ...member, worker_id: member.worker_id ?? null, project_id: projectId, owner_id: ownerId,
      name: member.name.trim(), created_at: date, updated_at: date,
    })),
    designs: [],
  }
}

function networkError() {
  return new PersistenceError('network', 'Sin conexión', 'NETWORK')
}

function revisionConflict(revision: number) {
  return new PersistenceError('conflict', 'Revisión obsoleta', 'IW409', 409,
    { reason: 'revision_conflict', current_revision: revision })
}

function setup() {
  let stored: DraftResponse | null = null
  const creates: CreateDraftArgs[] = []
  const updates: UpdateDraftArgs[] = []
  const gets: string[] = []
  const lookups: string[] = []
  const locations: DraftLocation[] = []
  let generatedIds = 0

  const transport = {
    async create(args: CreateDraftArgs) {
      creates.push(args)
      if (!stored) stored = response(args, 1)
      return structuredClone(stored)
    },
    async get(args: { p_project_id: string }) {
      gets.push(args.p_project_id)
      if (!stored) throw new PersistenceError('not_found', 'No disponible', 'IW404')
      return structuredClone(stored)
    },
    async update(args: UpdateDraftArgs) {
      updates.push(args)
      assert.ok(stored)
      if (stored.project.revision !== args.p_expected_revision) throw revisionConflict(stored.project.revision)
      const designs = stored.designs
      stored = { ...response(args, stored.project.revision + 1), designs }
      return structuredClone(stored)
    },
    async findByRequest(id: string) {
      lookups.push(id)
      return stored ? structuredClone(stored) : null
    },
  }

  function session(location: DraftLocation = { kind: 'new' }, persistent = true) {
    return createWizardDraftSession({
      location, persistent, transport, requestId: () => { generatedIds++; return requestId },
      onLocation: next => locations.push(next),
    })
  }

  return { transport, session, creates, updates, gets, lookups, locations,
    get stored() { return stored },
    get generatedIds() { return generatedIds },
    externalChange() { assert.ok(stored); stored.project.revision++; stored.project.title = 'Servidor' },
    async confirmDesign(controller: ReturnType<typeof createWizardDraftSession>) {
      await controller.runDesignOperation(async () => { assert.ok(stored); stored.designs = [readyDesign]; stored.project.revision += 2 })
    },
  }
}

test('wizard route identifiers and step mapping are stable', () => {
  assert.equal(wizardDraftHash({ kind: 'new' }), '#/analizar')
  assert.equal(wizardDraftHash({ kind: 'request', id: requestId }), '#/analizar/solicitud/' + requestId)
  assert.equal(wizardDraftHash({ kind: 'draft', id: projectId }), '#/analizar/borrador/' + projectId)
  for (const step of [0, 1, 2, 3] as const) assert.equal(fromBackendStep(toBackendStep(step)), step)
})

test('requires minimum information, then creates once and advances only after saving', async () => {
  const api = setup(), session = api.session()
  assert.equal(await session.goTo(1), false)
  assert.equal(api.creates.length, 0)
  session.edit(d => ({ ...d, ...info }))
  assert.equal(session.getSnapshot().status, 'dirty')
  assert.equal(await session.goTo(1), true)
  assert.equal(session.getSnapshot().step, 1)
  assert.deepEqual(session.getSnapshot().reference, { id: projectId, revision: 1 })
  assert.equal(session.getSnapshot().status, 'saved')
  assert.deepEqual(api.creates[0], {
    p_title: info.name, p_description: info.description, p_objective: info.objective,
    p_wizard_step: 2, p_technologies: info.technologies, p_members: [], p_request_id: requestId,
  })
  assert.deepEqual(api.locations, [{ kind: 'request', id: requestId }, { kind: 'draft', id: projectId }])
})

test('explicit save in step one persists general information without advancing', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  assert.equal(await session.save(), true)
  assert.equal(session.getSnapshot().step, 0)
  assert.equal(api.creates[0].p_wizard_step, 1)
})

test('double clicks and concurrent saves cannot send duplicate requests', async () => {
  const api = setup(), session = api.session()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const create = api.transport.create
  api.transport.create = async args => { await gate; return create(args) }
  session.edit(d => ({ ...d, ...info }))
  const first = session.goTo(1)
  assert.equal(session.getSnapshot().status, 'saving')
  assert.equal(await session.save(), false)
  assert.equal(await session.goTo(1), false)
  assert.equal(api.generatedIds, 1)
  release()
  assert.equal(await first, true)
  assert.equal(api.creates.length, 1)
})

test('lost create response preserves the request ID, input and step on retry', async () => {
  const api = setup(), session = api.session()
  const create = api.transport.create
  api.transport.create = async args => { await create(args); throw networkError() }
  session.edit(d => ({ ...d, ...info }))
  assert.equal(await session.goTo(1), false)
  assert.equal(session.getSnapshot().status, 'error')
  assert.equal(session.getSnapshot().draft.name, info.name)
  assert.equal(session.getSnapshot().step, 0)
  api.transport.create = create
  assert.equal(await session.goTo(1), true)
  assert.equal(api.creates.length, 2)
  assert.equal(api.creates[0].p_request_id, api.creates[1].p_request_id)
  assert.equal(api.generatedIds, 1)
  assert.equal(session.getSnapshot().reference?.id, projectId)
})

test('reload of a request URL recovers a committed creation without a second create', async () => {
  const api = setup(), first = api.session()
  const create = api.transport.create
  api.transport.create = async args => { await create(args); throw networkError() }
  first.edit(d => ({ ...d, ...info }))
  await first.goTo(1)
  const recovered = api.session({ kind: 'request', id: requestId })
  assert.equal(recovered.getSnapshot().status, 'loading')
  await recovered.load()
  assert.deepEqual(api.lookups, [requestId])
  assert.equal(recovered.getSnapshot().draft.name, info.name)
  assert.equal(recovered.getSnapshot().step, 1)
  assert.equal(api.creates.length, 1)
  assert.deepEqual(api.locations.at(-1), { kind: 'draft', id: projectId })
})

test('reload of a request that never committed reuses the existing key', async () => {
  const api = setup(), session = api.session({ kind: 'request', id: requestId })
  await session.load()
  assert.equal(session.getSnapshot().ready, true)
  session.edit(d => ({ ...d, ...info }))
  await session.save()
  assert.equal(api.generatedIds, 0)
  assert.equal(api.creates[0].p_request_id, requestId)
})

test('replayed creation with a different payload requires explicit recovery and preserves edits', async () => {
  const api = setup(), session = api.session()
  const create = api.transport.create
  api.transport.create = async args => { await create(args); throw networkError() }
  session.edit(d => ({ ...d, ...info }))
  await session.goTo(1)
  session.edit(d => ({ ...d, name: 'Cambios locales' }))
  api.transport.create = create
  assert.equal(await session.goTo(1), false)
  assert.equal(session.getSnapshot().status, 'conflict')
  assert.equal(session.getSnapshot().error?.reason, 'replayed_creation')
  assert.equal(session.getSnapshot().draft.name, 'Cambios locales')
  assert.equal(await session.save(), false)
  assert.equal(api.updates.length, 0)
})

test('advancing, updating team and reloading restores authoritative metadata and step', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.goTo(1)
  await api.confirmDesign(session)
  await session.goTo(2)
  session.edit(d => ({ ...d, members: team }))
  assert.equal(await session.goTo(3), true)
  assert.equal(api.updates[0].p_expected_revision, 3)
  assert.equal(api.updates[1].p_expected_revision, 4)
  assert.deepEqual(api.updates[1].p_members, [{ id: memberId, worker_id: workerId, name: 'Ana', skills: ['frontend', 'qa'], availability_hours: 24 }])
  assert.equal(api.stored?.project.wizard_step, 4)
  assert.deepEqual(session.getSnapshot().designRows, [readyDesign])
  const restored = api.session({ kind: 'draft', id: projectId })
  await restored.load()
  assert.equal(restored.getSnapshot().step, 3)
  assert.deepEqual(restored.getSnapshot().draft.technologies, info.technologies)
  assert.deepEqual(restored.getSnapshot().draft.members, team)
  assert.deepEqual(restored.getSnapshot().draft.designs, [])
  assert.equal(restored.getSnapshot().reference?.revision, 5)
  assert.deepEqual(restored.getSnapshot().designRows, [readyDesign])
  assert.equal(await restored.save(), true, 'persisted designs do not require local files')
  assert.equal(api.updates.at(-1)?.p_expected_revision, 5)
})

test('backward navigation saves the step and keeps local data and persisted designs', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.goTo(1)
  await api.confirmDesign(session)
  await session.goTo(2)
  session.edit(d => ({ ...d, members: team }))
  assert.equal(await session.goTo(1), true)
  assert.equal(session.getSnapshot().step, 1)
  assert.deepEqual(session.getSnapshot().draft.members, team)
  assert.deepEqual(session.getSnapshot().designRows, [readyDesign])
  assert.equal(api.stored?.project.wizard_step, 2)
})

test('incomplete team can navigate backward without sending invalid metadata', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.goTo(1)
  await api.confirmDesign(session)
  await session.goTo(2)
  const before = api.updates.length
  session.edit(d => ({ ...d, members: [{ ...team[0], name: '' }] }))
  assert.equal(await session.goTo(1), true)
  assert.equal(api.updates.length, before)
  assert.equal(session.getSnapshot().draft.members[0].name, '')
  assert.equal(session.getSnapshot().status, 'dirty')
})

test('network failure on update does not advance or change revision, retains edits and designs', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.goTo(1)
  await api.confirmDesign(session)
  session.edit(d => ({ ...d, description: 'Sin guardar' }))
  api.transport.update = async () => { throw networkError() }
  assert.equal(await session.goTo(2), false)
  assert.equal(session.getSnapshot().step, 1)
  assert.equal(session.getSnapshot().reference?.revision, 3)
  assert.equal(session.getSnapshot().draft.description, 'Sin guardar')
  assert.deepEqual(session.getSnapshot().designRows, [readyDesign])
  assert.equal(session.getSnapshot().status, 'error')
})

test('conflict preserves local data and does not retry using the server revision', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.save()
  api.externalChange()
  session.edit(d => ({ ...d, name: 'Local' }))
  assert.equal(await session.save(), false)
  assert.equal(session.getSnapshot().status, 'conflict')
  assert.equal(session.getSnapshot().draft.name, 'Local')
  assert.equal(session.getSnapshot().reference?.revision, 1)
  assert.equal(session.getSnapshot().error?.currentRevision, 2)
  assert.equal(await session.save(), false)
  assert.equal(api.updates.length, 1)
  await session.load()
  assert.equal(session.getSnapshot().draft.name, 'Servidor')
  assert.equal(session.getSnapshot().reference?.revision, 2)
})

test('a save response cannot overwrite subsequent local edits or advance their step', async () => {
  const api = setup(), session = api.session()
  session.edit(d => ({ ...d, ...info }))
  await session.save()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const update = api.transport.update
  api.transport.update = async args => { await gate; return update(args) }
  const pending = session.goTo(1)
  session.edit(d => ({ ...d, description: 'Edición posterior' }))
  assert.equal(await session.save(), false)
  release()
  assert.equal(await pending, false)
  assert.equal(session.getSnapshot().draft.description, 'Edición posterior')
  assert.equal(session.getSnapshot().step, 0)
  assert.equal(session.getSnapshot().reference?.revision, 2)
  assert.equal(session.getSnapshot().status, 'dirty')
  assert.equal(await session.save(), true)
  assert.equal(api.updates.at(-1)?.p_expected_revision, 2)
})

test('load failure remains recoverable and cannot accidentally create a different draft', async () => {
  const api = setup(), session = api.session({ kind: 'draft', id: projectId })
  await session.load()
  assert.equal(session.getSnapshot().status, 'error')
  assert.equal(session.getSnapshot().ready, false)
  assert.equal(await session.save(), false)
  assert.equal(api.creates.length, 0)
})

test('demo navigation remains local and does not call persistence', async () => {
  const api = setup(), session = api.session({ kind: 'new' }, false)
  session.edit(d => ({ ...d, ...info }))
  assert.equal(await session.goTo(1), true)
  assert.equal(session.getSnapshot().status, 'local')
  assert.equal(api.creates.length, 0)
  assert.deepEqual(api.locations, [])
})
