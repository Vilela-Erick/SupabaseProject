import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createWizardDraftSession } from '../src/projectDraftPersistence.ts'
import { createProjectDesigns, designEntries } from '../src/projectDesigns.ts'
import { loadDesignPreview } from '../src/designPreview.ts'
import { sha256File } from '../src/services/designService.ts'
import { PersistenceError } from '../src/services/persistenceClient.ts'
import type { DraftResponse, ProjectDesignRow, UpdateDraftArgs, ReserveDesignInput, UploadDesignInput, DesignTarget, ReadyDesign, DeletedDesign, ReconciledDesign } from '../src/services/persistenceTypes.ts'

const projectId = '11111111-1111-4111-8111-111111111111'
const ownerId = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'
const date = '2026-12-22T00:00:00Z'
const file = (name = 'screen.png', content = 'image bytes', type = 'image/png') =>
  new File([content], name, { type })
const offline = () => new PersistenceError('network', 'Sin conexión', 'NETWORK')

function deferred() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

async function setup() {
  const stored: DraftResponse = {
    project: {
      id: projectId, owner_id: ownerId, title: 'InWU', description: '', objective: '',
      planning_state: 'draft', wizard_step: 2, is_example: false, draft_request_id: requestId,
      discard_revision: null, revision: 1, created_at: date, updated_at: date,
    }, technologies: ['React'], members: [], designs: [],
  }
  const rows: ProjectDesignRow[] = []
  const reserveCalls: string[] = [], uploadCalls: string[] = [], deleteCalls: string[] = [], reconcileCalls: string[] = []
  const updates: UpdateDraftArgs[] = []
  const intents = new Map<string, string>()
  const snapshot = () => structuredClone({ ...stored, designs: rows.filter(row => row.upload_state !== 'deleted') })
  const draftTransport = {
    async get() { return snapshot() },
    async create() { throw Error('Not expected') },
    async findByRequest() { return snapshot() },
    async update(args: UpdateDraftArgs) {
      updates.push(args)
      assert.equal(args.p_expected_revision, stored.project.revision)
      stored.project.title = args.p_title
      stored.project.description = args.p_description
      stored.project.objective = args.p_objective
      stored.project.wizard_step = args.p_wizard_step
      stored.project.revision++
      stored.technologies = args.p_technologies
      return snapshot()
    },
  }
  function find(id: string) {
    const row = rows.find(row => row.id === id)
    assert.ok(row)
    return row
  }
  const transport = {
    async reserve(input: ReserveDesignInput) {
      reserveCalls.push(input.request_id)
      let row = rows.find(row => row.upload_request_id === input.request_id)
      if (!row) {
        const position = ([0,1,2,3,4] as const).find(pos => !rows.some(row => row.position === pos && row.upload_state !== 'deleted'))
        assert.notEqual(position, undefined, 'backend capacity')
        const id = randomUUID()
        row = {
          id, project_id: projectId, owner_id: ownerId, upload_request_id: input.request_id,
          position: position!, original_name: input.file.name, content_type: input.file.type as ProjectDesignRow['content_type'],
          byte_size: input.file.size, sha256: await sha256File(input.file), object_path: ownerId + '/' + projectId + '/' + id + '.png',
          upload_state: 'pending', created_at: date, updated_at: date, confirmed_at: null, deleted_at: null,
          reservation_expires_at: date, lease_token: null, lease_until: null, lease_kind: null, purge_after: null,
        }
        rows.push(row); stored.project.revision++
      }
      return structuredClone(row)
    },
    async upload(input: UploadDesignInput): Promise<ReadyDesign> {
      uploadCalls.push(input.design_id)
      const row = find(input.design_id)
      assert.equal(await sha256File(input.image), row.sha256)
      assert.equal(input.image.name, row.original_name)
      if (row.upload_state === 'pending') { row.upload_state = 'ready'; row.confirmed_at = date; stored.project.revision++ }
      return { ...row, upload_state: 'ready' }
    },
    async delete(target: DesignTarget): Promise<DeletedDesign> {
      deleteCalls.push(target.design_id)
      const row = find(target.design_id)
      if (row.upload_state !== 'deleted') { stored.project.revision += row.upload_state === 'deleting' ? 1 : 2; row.upload_state = 'deleted'; row.deleted_at = date }
      return { ...row, upload_state: 'deleted' }
    },
    async reconcile(target: DesignTarget): Promise<ReconciledDesign> {
      reconcileCalls.push(target.design_id)
      const row = find(target.design_id)
      if (row.upload_state === 'deleting') return transport.delete(target)
      return { ...row, upload_state: row.upload_state }
    },
  }

  async function open() {
    const session = createWizardDraftSession({
      location: { kind: 'draft', id: projectId }, persistent: true, transport: draftTransport,
      requestId: randomUUID, onLocation() {},
    })
    await session.load()
    const manager = createProjectDesigns({
      coordinator: session, transport, hash: sha256File, requestId: randomUUID,
      intents: { getItem: key => intents.get(key) ?? null, setItem: (key, value) => { intents.set(key, value) }, removeItem: key => { intents.delete(key) } },
    })
    const entries = () => designEntries(session.getSnapshot().designRows, manager.getSnapshot().attempts)
    return { session, manager, entries }
  }

  return { ...(await open()), open, stored, rows, transport, draftTransport,
    reserveCalls, uploadCalls, deleteCalls, reconcileCalls, updates, intents }
}

test('valid PNG, JPEG and WebP reserve and upload individually, then refresh revision and review metadata', async () => {
  const api = await setup()
  await api.manager.add([file(), file('screen.jpg', 'jpeg', 'image/jpeg'), file('screen.webp', 'webp', 'image/webp')])
  assert.equal(api.reserveCalls.length, 3)
  assert.equal(api.uploadCalls.length, 3)
  assert.deepEqual(api.entries().map(entry => entry.phase), ['saved','saved','saved'])
  assert.equal(api.session.getSnapshot().reference?.revision, 7)
  assert.equal(await api.session.goTo(2), true)
  assert.equal(api.updates[0].p_expected_revision, 7)
  assert.equal(api.session.getSnapshot().designRows.length, 3)
})

test('invalid MIME, empty and oversized files do not reserve', async () => {
  const api = await setup()
  await api.manager.add([file('a.svg', '<svg/>', 'image/svg+xml'), file('empty.png',''),
    new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png',{type:'image/png'})])
  assert.equal(api.reserveCalls.length, 0)
  assert.equal(api.entries().length, 0)
  assert.equal(api.manager.getSnapshot().errors.length, 3)
})

test('five designs maximum, with byte-level duplicate detection across filenames and reloads', async () => {
  const api = await setup()
  await api.manager.add([file('a.png','a'),file('b.png','b'),file('copy.png','a')])
  assert.equal(api.reserveCalls.length, 2)
  assert.match(api.manager.getSnapshot().errors.join(' '), /mismo contenido/)
  await api.manager.add([file('c.png','c'),file('d.png','d'),file('e.png','e'),file('f.png','f')])
  assert.equal(api.entries().length, 5)
  assert.equal(api.reserveCalls.length, 5)
  await api.manager.add([file('extra.png','extra')])
  assert.equal(api.reserveCalls.length, 5)
  assert.match(api.manager.getSnapshot().errors.join(' '), /cinco/)
  const restored = await api.open()
  assert.equal(restored.entries().length, 5)
  assert.ok(restored.entries().every(item => item.phase === 'saved' && !item.hasFile))
})

test('a failed metadata read retains the selected file and blocks form saving until a successful refresh', async () => {
  const api = await setup()
  const get = api.draftTransport.get
  api.draftTransport.get = async () => { throw offline() }
  await api.manager.add([file()])
  assert.equal(api.entries()[0].phase, 'error')
  assert.equal(api.entries()[0].hasFile, true)
  assert.equal(api.reserveCalls.length, 0)
  assert.equal(api.session.getSnapshot().storageSyncRequired, true)
  api.session.edit(draft => ({ ...draft, description: 'local' }))
  assert.equal(api.session.getSnapshot().status, 'error')
  assert.equal(await api.session.save(), false)
  api.draftTransport.get = get
  await api.manager.retry(api.entries()[0].requestId)
  assert.equal(api.entries()[0].phase, 'saved')
  assert.equal(api.session.getSnapshot().draft.description, 'local')
  assert.equal(api.session.getSnapshot().status, 'dirty')
})

test('lost reserve response preserves the same idempotency key and recovers the pending row', async () => {
  const api = await setup()
  const reserve = api.transport.reserve
  api.transport.reserve = async input => { await reserve(input); throw offline() }
  await api.manager.add([file()])
  const id = api.entries()[0].requestId
  assert.equal(api.entries()[0].phase, 'error')
  assert.equal(api.rows[0].upload_request_id, id)
  assert.equal(api.session.getSnapshot().reference?.revision, 2)
  assert.equal(await api.session.goTo(2, true), false)
  api.transport.reserve = reserve
  await api.manager.retry(id)
  assert.equal(api.entries()[0].phase, 'saved')
  assert.deepEqual(api.reserveCalls, [id])
  assert.equal(api.reconcileCalls.length, 1)
})

test('an unconfirmed reserve request reuses its key on retry and same-tab reload', async () => {
  const api = await setup()
  const reserve = api.transport.reserve
  api.transport.reserve = async input => { api.reserveCalls.push(input.request_id); throw offline() }
  await api.manager.add([file()])
  const id = api.entries()[0].requestId
  assert.equal(api.intents.size, 1)
  api.transport.reserve = reserve
  const restored = await api.open()
  await restored.manager.add([file()])
  assert.deepEqual(api.reserveCalls, [id,id])
  assert.equal(api.rows.length, 1)
  assert.equal(restored.entries()[0].phase, 'saved')
  assert.equal(api.intents.size, 0)
})

test('lost upload response recovers the confirmed state without reuploading', async () => {
  const api = await setup()
  const upload = api.transport.upload
  api.transport.upload = async input => { await upload(input); throw offline() }
  await api.manager.add([file()])
  assert.equal(api.entries()[0].phase, 'saved')
  assert.equal(api.uploadCalls.length, 1)
  assert.equal(api.session.getSnapshot().reference?.revision, 3)
})

test('upload failure preserves reservation, file and request ID for explicit retry', async () => {
  const api = await setup()
  const upload = api.transport.upload
  api.transport.upload = async input => { api.uploadCalls.push(input.design_id); throw offline() }
  await api.manager.add([file()])
  const id = api.entries()[0].requestId
  assert.equal(api.entries()[0].phase, 'error')
  assert.equal(api.entries()[0].row?.upload_state, 'pending')
  assert.equal(api.entries()[0].hasFile, true)
  api.transport.upload = upload
  await api.manager.retry(id)
  assert.equal(api.entries()[0].phase, 'saved')
  assert.equal(api.reserveCalls.length, 1)
  assert.equal(api.uploadCalls.length, 2)
})

test('reload of pending metadata requires reconcile or selection of the original file', async () => {
  const api = await setup()
  const original = file('original.png','exact bytes')
  await api.transport.reserve({ project_id: projectId, request_id: requestId, file: original })
  const restored = await api.open()
  assert.equal(restored.entries()[0].phase, 'pending')
  assert.equal(restored.entries()[0].hasFile, false)
  assert.equal(await restored.session.goTo(2), false)
  await restored.manager.retry(requestId)
  assert.equal(restored.entries()[0].phase, 'error')
  assert.equal(api.uploadCalls.length, 0)
  await restored.manager.attach(requestId, file('original.png','wrong bytes'))
  assert.equal(restored.entries()[0].phase, 'error')
  assert.equal(api.uploadCalls.length, 0)
  await restored.manager.attach(requestId, original)
  assert.equal(restored.entries()[0].phase, 'saved')
  assert.equal(api.reserveCalls.length, 1)
})

test('deleting a saved design frees the slot and permits re-adding identical bytes with a new key', async () => {
  const api = await setup()
  await api.manager.add([file()])
  const first = api.entries()[0].requestId
  await api.manager.remove(first)
  assert.equal(api.entries().length, 0)
  assert.equal(api.rows[0].upload_state, 'deleted')
  assert.equal(api.session.getSnapshot().reference?.revision, 5)
  await api.manager.add([file()])
  assert.equal(api.entries().length, 1)
  assert.notEqual(api.entries()[0].requestId, first)
})

test('interrupted elimination stays visible and can be retried after reload', async () => {
  const api = await setup()
  await api.manager.add([file()])
  const id = api.entries()[0].requestId
  const del = api.transport.delete
  api.transport.delete = async target => {
    const row = api.rows.find(r => r.id === target.design_id)!
    row.upload_state = 'deleting'; api.stored.project.revision++
    throw offline()
  }
  await api.manager.remove(id)
  assert.equal(api.entries()[0].phase, 'error')
  assert.equal(api.entries()[0].row?.upload_state, 'deleting')
  api.transport.delete = del
  const restored = await api.open()
  assert.equal(restored.entries()[0].phase, 'deleting')
  await restored.manager.retry(id)
  assert.equal(restored.entries().length, 0)
})

test('a metadata save and design mutation share a single synchronous lock', async () => {
  const api = await setup()
  const gate = deferred()
  const upload = api.transport.upload
  api.transport.upload = async input => { await gate.promise; return upload(input) }
  const operation = api.manager.add([file()])
  while(!api.session.getSnapshot().storageBusy) await Promise.resolve()
  assert.equal(await api.session.save(), false)
  assert.equal(await api.session.goTo(0), false)
  assert.equal(api.updates.length, 0)
  gate.release()
  await operation
  const gate2 = deferred()
  const update = api.draftTransport.update
  api.draftTransport.update = async args => { await gate2.promise; return update(args) }
  const saving = api.session.save()
  await api.manager.add([file('b.png','other')])
  assert.equal(api.reserveCalls.length, 1)
  gate2.release()
  await saving
})

test('design revision refresh preserves unsaved local fields but detects concurrent server form edits', async () => {
  const api = await setup()
  api.session.edit(draft => ({ ...draft, description: 'Cambio local' }))
  await api.manager.add([file()])
  assert.equal(api.session.getSnapshot().draft.description, 'Cambio local')
  assert.equal(api.session.getSnapshot().status, 'dirty')
  assert.equal(api.session.getSnapshot().reference?.revision, 3)
  await api.session.save()
  assert.equal(api.updates.at(-1)?.p_expected_revision, 3)
  const before = api.session.getSnapshot().reference?.revision
  api.session.edit(draft => ({ ...draft, description: 'Otro cambio local' }))
  api.stored.project.title = 'Edición de otra sesión'; api.stored.project.revision++
  await api.manager.add([file('other.png','other')])
  assert.equal(api.reserveCalls.length, 1)
  assert.equal(api.session.getSnapshot().status, 'conflict')
  assert.equal(api.session.getSnapshot().draft.description, 'Otro cambio local')
  assert.equal(api.session.getSnapshot().reference?.revision, before)
  assert.equal(await api.session.save(), false)
})

test('failed follow-up revision refresh prevents save and an explicit refresh reconciles ready metadata', async () => {
  const api = await setup()
  const get = api.draftTransport.get
  let reads = 0
  api.draftTransport.get = async () => { if (++reads === 2) throw offline(); return get() }
  await api.manager.add([file()])
  assert.equal(api.rows[0].upload_state,'ready')
  assert.equal(api.entries()[0].phase,'error')
  assert.equal(api.session.getSnapshot().storageSyncRequired,true)
  assert.equal(await api.session.save(),false)
  api.draftTransport.get = get
  await api.manager.refresh()
  assert.equal(api.entries()[0].phase,'saved')
  assert.equal(api.session.getSnapshot().storageSyncRequired,false)
  assert.equal(api.session.getSnapshot().reference?.revision,3)
})

test('preview uses authenticated download callback and releases each Object URL on disposal', async () => {
  const api = await setup()
  await api.manager.add([file()])
  const row = api.entries()[0].row as ReadyDesign
  const created: Blob[] = [], revoked: string[] = [], results: string[] = []
  const urls = { createObjectURL: (blob: Blob) => { created.push(blob); return 'blob:test' }, revokeObjectURL: (url: string) => { revoked.push(url) } }
  const blob = new Blob(['preview'],{type:'image/png'})
  const stop = loadDesignPreview(row, async design => { assert.equal(design.object_path,row.object_path);return blob }, result => results.push(result.url), urls)
  await Promise.resolve()
  assert.deepEqual(created,[blob]);assert.deepEqual(results,['blob:test'])
  stop();assert.deepEqual(revoked,['blob:test'])
  const gate = deferred()
  const cleanup = loadDesignPreview(row, async () => { await gate.promise;return blob }, result=>results.push(result.url),urls)
  cleanup();gate.release()
  await Promise.resolve();await Promise.resolve()
  assert.equal(created.length,1,'late download must not create an Object URL')
})

test('a preview download rejection exposes a recoverable preview error without leaking a URL', async () => {
  const api = await setup()
  await api.manager.add([file()])
  const errors: string[]=[]
  const stop=loadDesignPreview(api.entries()[0].row as ReadyDesign, async()=>{throw offline()}, result=>errors.push(result.error), {
    createObjectURL:()=>{throw Error('No URL expected')}, revokeObjectURL:()=>{throw Error('No URL expected')},
  })
  await Promise.resolve();await Promise.resolve()
  assert.deepEqual(errors,['No se pudo descargar la vista previa.'])
  stop()
})

test('an external form mutation during a design upload does not adopt its revision or replace local edits', async () => {
  const api = await setup()
  api.session.edit(draft => ({ ...draft, description: 'Mi cambio local' }))
  const upload = api.transport.upload
  api.transport.upload = async input => {
    const row = await upload(input)
    api.stored.project.description = 'Cambio de otra sesión'
    api.stored.project.revision++
    return row
  }
  await api.manager.add([file()])
  assert.equal(api.session.getSnapshot().status, 'conflict')
  assert.equal(api.session.getSnapshot().reference?.revision, 1)
  assert.equal(api.session.getSnapshot().draft.description, 'Mi cambio local')
  assert.equal(api.session.getSnapshot().error?.currentRevision, 4)
  assert.equal(api.session.getSnapshot().designRows[0].upload_state, 'ready')
  assert.equal(await api.session.save(), false)
  assert.equal(api.updates.length, 0)
})

test('a duplicate add while another batch is active cannot trigger a parallel upload', async () => {
  const api = await setup()
  const gate = deferred()
  const reserve = api.transport.reserve
  api.transport.reserve = async input => { await gate.promise; return reserve(input) }
  const first = api.manager.add([file()])
  assert.equal(api.manager.getSnapshot().busy, true)
  await api.manager.add([file()])
  assert.equal(api.entries().length, 1)
  gate.release()
  await first
  assert.equal(api.reserveCalls.length, 1)
  assert.equal(api.uploadCalls.length, 1)
})

test('a definitive invalid reservation is removable without repeating a failed reserve', async () => {
  const api = await setup()
  api.transport.reserve = async input => {
    api.reserveCalls.push(input.request_id)
    throw new PersistenceError('validation', 'Nombre inválido', 'IW422', 400)
  }
  await api.manager.add([file('wrong.jpg','bytes','image/png')])
  assert.equal(api.entries()[0].phase, 'error')
  assert.equal(api.rows.length, 0)
  await api.manager.remove(api.entries()[0].requestId)
  assert.equal(api.entries().length, 0)
  assert.equal(api.reserveCalls.length, 1)
  assert.equal(api.intents.size, 0)
})
