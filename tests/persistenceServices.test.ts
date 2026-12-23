import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient, AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import type { Database } from '../src/supabase.ts'
import { createDraftService } from '../src/services/draftService.ts'
import { createDesignService, sha256File } from '../src/services/designService.ts'
import type { PersistenceErrorKind } from '../src/services/persistenceClient.ts'
import { PersistenceError, toPersistenceError } from '../src/services/persistenceClient.ts'
import type {
  CreateDraftArgs, DraftResponse, ProjectDesignRow, UpdateDraftArgs,
} from '../src/services/persistenceTypes.ts'

const origin = 'http://supabase.test'
const owner = '11111111-1111-4111-8111-111111111111'
const project = '22222222-2222-4222-8222-222222222222'
const designId = '33333333-3333-4333-8333-333333333333'
const requestId = 'aaaaaaaa-4444-4444-8444-444444444444'
const memberId = '55555555-5555-4555-8555-555555555555'
const date = '2026-12-21T00:00:00Z'
const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const file = new File(['abc'], 'screen.png', { type: 'image/png' })
const target = { project_id: project, design_id: designId }
const createArgs: CreateDraftArgs = {
  p_request_id: requestId, p_title: 'InWU', p_description: null, p_objective: 'Diseñar',
  p_wizard_step: 2, p_technologies: ['React'],
  p_members: [{ id: memberId, worker_id: null, name: 'Ana', skills: ['frontend'], availability_hours: 24 }],
}
const updateArgs: UpdateDraftArgs = {
  p_project_id: project, p_expected_revision: 1, p_title: 'Actualizado',
  p_description: null, p_objective: null, p_wizard_step: 3, p_technologies: [], p_members: [],
}

function design(state: ProjectDesignRow['upload_state'] = 'pending'): ProjectDesignRow {
  return {
    id: designId, project_id: project, owner_id: owner, upload_request_id: requestId,
    position: 0, original_name: file.name, content_type: 'image/png',
    byte_size: file.size, sha256, object_path: owner + '/' + project + '/' + designId + '.png',
    upload_state: state, created_at: date, updated_at: date,
    confirmed_at: state === 'ready' ? date : null, deleted_at: state === 'deleted' ? date : null,
    reservation_expires_at: date, lease_token: null, lease_until: null, lease_kind: null, purge_after: null,
  }
}

function draft(revision = 1): DraftResponse {
  return {
    project: {
      id: project, owner_id: owner, title: revision > 1 ? 'Actualizado' : 'InWU', created_at: date,
      is_example: false, description: null, objective: null, planning_state: 'draft', wizard_step: 2,
      revision, updated_at: date, draft_request_id: requestId, discard_revision: null,
    },
    technologies: revision === 1 ? ['React'] : [], members: [], designs: [],
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function tokenFixture(): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const claims = Buffer.from(JSON.stringify({ sub: owner, role: 'authenticated', exp: Date.now() / 1000 + 3600 })).toString('base64url')
  return [header, claims, 'dGVzdA'].join('.')
}

type Handler = (request: Request) => Response | Promise<Response>

async function setup(authenticated = true) {
  const handlers: Handler[] = []
  const requests: Request[] = []
  const token = tokenFixture()
  const client = createClient<Database>(origin, 'test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init)
        if (new URL(request.url).pathname === '/auth/v1/user') {
          return json({ id: owner, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} })
        }
        requests.push(request)
        const handler = handlers.shift()
        assert.ok(handler, 'Unexpected request: ' + request.url)
        assert.equal(request.headers.get('apikey'), 'test-public-key')
        assert.equal(request.headers.get('authorization'), 'Bearer ' + token)
        return handler(request)
      },
    },
  })
  if (authenticated) {
    const result = await client.auth.setSession({ access_token: token, refresh_token: 'test-refresh-token' })
    assert.ifError(result.error)
    assert.ok(result.data.session)
  }
  return {
    draft: createDraftService(() => client),
    designs: createDesignService(() => client),
    requests,
    respond: (...next: Handler[]) => { handlers.push(...next) },
    done: () => assert.equal(handlers.length, 0, 'All expected requests were consumed'),
  }
}

function rpc(name: string, args: unknown, result: unknown, status = 200): Handler {
  return async request => {
    assert.equal(new URL(request.url).pathname, '/rest/v1/rpc/' + name)
    assert.equal(request.method, 'POST')
    assert.deepEqual(await request.json(), args)
    return json(result, status)
  }
}

function edge(args: unknown, result: unknown, status = 200): Handler {
  return async request => {
    assert.equal(new URL(request.url).pathname, '/functions/v1/project-designs')
    assert.equal(request.method, 'POST')
    assert.deepEqual(await request.json(), args)
    return json(result, status)
  }
}

function errorIs(kind: PersistenceErrorKind, code?: string) {
  return (error: unknown) => {
    assert.ok(error instanceof PersistenceError)
    assert.equal(error.kind, kind)
    if (code) assert.equal(error.code, code)
    return true
  }
}

test('draft RPCs preserve the exact arguments, idempotency key and revision', async () => {
  const api = await setup()
  const deleted = { project_id: project, revision: 2, deleted: true }
  api.respond(
    rpc('create_project_draft', createArgs, draft()),
    rpc('create_project_draft', createArgs, draft(2)),
    rpc('get_project_draft', { p_project_id: project }, draft()),
    rpc('update_project_draft', updateArgs, draft(2)),
    rpc('delete_project_draft', { p_project_id: project, p_expected_revision: 2 }, deleted),
  )
  assert.deepEqual(await api.draft.create(createArgs), draft())
  assert.deepEqual(await api.draft.create(createArgs), draft(2))
  assert.deepEqual(await api.draft.get({ p_project_id: project }), draft())
  assert.deepEqual(await api.draft.update(updateArgs), draft(2))
  assert.deepEqual(await api.draft.delete({ p_project_id: project, p_expected_revision: 2 }), deleted)
  api.done()
})

test('draft create forwards optional SQL defaults without synthesizing fields', async () => {
  const api = await setup()
  const args = { p_request_id: requestId, p_title: 'InWU' }
  api.respond(rpc('create_project_draft', args, draft()))
  await api.draft.create(args)
  api.done()
})

test('RPC errors retain SQLSTATE and structured conflicts even with generic HTTP status', async () => {
  const api = await setup()
  const conflict = { code: 'IW409', message: 'Conflict', details: JSON.stringify({ reason: 'revision_conflict', current_revision: 7 }) }
  const blocked = { code: 'IW409', message: 'Designs', details: '{"reason":"designs_associated","current_revision":2}' }
  api.respond(
    rpc('update_project_draft', updateArgs, conflict, 500),
    rpc('delete_project_draft', { p_project_id: project, p_expected_revision: 2 }, blocked, 500),
    rpc('create_project_draft', createArgs, { code: 'IW422', message: 'Invalid data' }, 500),
    rpc('get_project_draft', { p_project_id: project }, { code: 'IW404', message: 'Not found' }, 500),
    rpc('get_project_draft', { p_project_id: project }, { code: 'IW401', message: 'No session' }, 500),
  )
  await assert.rejects(api.draft.update(updateArgs), error => {
    errorIs('conflict', 'IW409')(error)
    const conflict = error as PersistenceError
    assert.equal(conflict.reason, 'revision_conflict')
    assert.equal(conflict.currentRevision, 7)
    assert.equal(conflict.status, 500)
    return true
  })
  await assert.rejects(api.draft.delete({ p_project_id: project, p_expected_revision: 2 }), error => {
    errorIs('conflict', 'IW409')(error)
    assert.equal((error as PersistenceError).reason, 'designs_associated')
    return true
  })
  await assert.rejects(api.draft.create(createArgs), errorIs('validation', 'IW422'))
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('not_found', 'IW404'))
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('authentication', 'IW401'))
  assert.equal(api.requests.length, 5, 'No automatic retry or deletion fallback')
  api.done()
})

test('missing session prevents RPC, Edge and Storage requests', async () => {
  const api = await setup(false)
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('authentication', 'IW401'))
  await assert.rejects(api.designs.reconcile(target), errorIs('authentication', 'IW401'))
  await assert.rejects(api.designs.download(design('ready')), errorIs('authentication', 'IW401'))
  assert.equal(api.requests.length, 0)
})

test('auth refresh and configuration errors stay distinguishable', async () => {
  assert.equal(toPersistenceError(new AuthApiError('Invalid refresh token', 400, 'refresh_token_not_found'), undefined, 'authentication').kind, 'authentication')
  assert.equal(toPersistenceError(new AuthRetryableFetchError('Offline', 0), undefined, 'authentication').kind, 'network')
  const service = createDraftService(() => { throw new Error('Missing configuration') })
  await assert.rejects(service.get({ p_project_id: project }), errorIs('configuration'))
})

test('unsafe expected revisions are rejected before making any request', async () => {
  const api = await setup()
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN]) {
    await assert.rejects(api.draft.update({ ...updateArgs, p_expected_revision: revision }), errorIs('validation', 'IW422'))
    await assert.rejects(api.draft.delete({ p_project_id: project, p_expected_revision: revision }), errorIs('validation', 'IW422'))
    await assert.rejects(api.designs.deleteDraft({ project_id: project, expected_revision: revision }), errorIs('validation', 'IW422'))
  }
  assert.equal(api.requests.length, 0)
})

test('SHA-256 uses the bytes and reservations retain the caller request ID', async () => {
  assert.equal(await sha256File(new Blob(['abc'])), sha256)
  const api = await setup()
  const uppercaseRequestId = requestId.toUpperCase()
  const request = {
    action: 'reserve', project_id: project, request_id: uppercaseRequestId,
    original_name: 'screen.png', content_type: 'image/png', byte_size: 3, sha256,
  }
  api.respond(edge(request, design()), edge(request, design('ready')), edge(request, design('deleted')))
  const input = { project_id: project, request_id: uppercaseRequestId, file }
  assert.deepEqual(await api.designs.reserve(input), design())
  assert.deepEqual(await api.designs.reserve(input), design('ready'))
  assert.deepEqual(await api.designs.reserve(input), design('deleted'))
  api.done()
})

test('upload sends the original filename, type and bytes via multipart', async () => {
  const api = await setup()
  api.respond(async request => {
    assert.equal(new URL(request.url).pathname, '/functions/v1/project-designs')
    assert.match(request.headers.get('content-type') ?? '', /^multipart\/form-data; boundary=/)
    const form = await request.formData()
    assert.deepEqual([...form.keys()], ['action', 'project_id', 'design_id', 'image'])
    assert.equal(form.get('action'), 'upload')
    assert.equal(form.get('project_id'), project)
    assert.equal(form.get('design_id'), designId)
    const uploaded = form.get('image')
    assert.ok(uploaded instanceof File)
    assert.equal(uploaded.name, file.name)
    assert.equal(uploaded.type, file.type)
    assert.equal(await uploaded.text(), 'abc')
    return json(design('ready'))
  })
  assert.deepEqual(await api.designs.upload({ ...target, image: file }), design('ready'))
  api.done()
})

test('reserve and upload reject empty, unsupported or oversized files before transport', async () => {
  const api = await setup()
  for (const invalid of [
    new File([], 'empty.png', { type: 'image/png' }),
    new File(['abc'], 'file.txt', { type: 'text/plain' }),
    new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }),
  ]) {
    await assert.rejects(api.designs.reserve({ project_id: project, request_id: requestId, file: invalid }), errorIs('validation'))
    await assert.rejects(api.designs.upload({ ...target, image: invalid }), errorIs('validation'))
  }
  assert.equal(api.requests.length, 0)
})

test('reconcile exposes pending, ready and deleted; delete returns the tombstone', async () => {
  const api = await setup()
  api.respond(
    edge({ ...target, action: 'reconcile' }, design()),
    edge({ ...target, action: 'reconcile' }, design('ready')),
    edge({ ...target, action: 'reconcile' }, design('deleted')),
    edge({ ...target, action: 'delete' }, design('deleted')),
  )
  for (const state of ['pending', 'ready', 'deleted'] as const) {
    assert.equal((await api.designs.reconcile(target)).upload_state, state)
  }
  assert.deepEqual(await api.designs.delete(target), design('deleted'))
  api.done()
})

test('HTTP 202 discard remains pending and the consumer may resume with the same revision', async () => {
  const api = await setup()
  const input = { project_id: project, expected_revision: 2 }
  const pending = { project_id: project, deleted: false, pending: true }
  const deleted = { project_id: project, deleted: true, revision: 6 }
  api.respond(edge({ ...input, action: 'delete_draft' }, pending, 202), edge({ ...input, action: 'delete_draft' }, deleted))
  assert.deepEqual(await api.designs.deleteDraft(input), pending)
  assert.equal(api.requests.length, 1, '202 must not trigger another deletion automatically')
  assert.deepEqual(await api.designs.deleteDraft(input), deleted)
  api.done()
})

test('Edge HTTP errors preserve conflict details, validation, authorization and server failures', async () => {
  const api = await setup()
  const request = { ...target, action: 'delete' }
  const details = { reason: 'revision_conflict', current_revision: 9 }
  api.respond(
    edge(request, { code: 'IW409', message: 'Conflict', details: JSON.stringify(details) }, 409),
    edge(request, { code: 'DESIGN_ERROR', message: 'Busy' }, 409),
    edge(request, { code: 'DESIGN_ERROR', message: 'Invalid image' }, 400),
    edge(request, { code: 'DESIGN_ERROR', message: 'Too large' }, 413),
    edge(request, { code: 'DESIGN_ERROR', message: 'Auth required' }, 401),
    edge(request, { code: 'IW404', message: 'Design not found' }, 404),
    () => new Response('Gateway unavailable', { status: 503 }),
  )
  await assert.rejects(api.designs.delete(target), error => {
    errorIs('conflict', 'IW409')(error)
    assert.deepEqual((error as PersistenceError).details, details)
    assert.equal((error as PersistenceError).currentRevision, 9)
    return true
  })
  await assert.rejects(api.designs.delete(target), errorIs('conflict', 'DESIGN_ERROR'))
  await assert.rejects(api.designs.delete(target), errorIs('validation'))
  await assert.rejects(api.designs.delete(target), errorIs('validation'))
  await assert.rejects(api.designs.delete(target), errorIs('authentication'))
  await assert.rejects(api.designs.delete(target), errorIs('not_found'))
  await assert.rejects(api.designs.delete(target), errorIs('server'))
  api.done()
})

test('network failures from RPC, Edge and Storage are classified without replaying mutations', async () => {
  const api = await setup()
  const offline = () => { throw new TypeError('Network unavailable') }
  api.respond(offline, offline, offline)
  await assert.rejects(api.draft.create(createArgs), errorIs('network'))
  await assert.rejects(api.designs.delete(target), errorIs('network'))
  await assert.rejects(api.designs.download(design('ready')), errorIs('network'))
  assert.equal(api.requests.length, 3)
  api.done()
})

test('download uses authenticated Storage and requires ready metadata', async () => {
  const api = await setup()
  await assert.rejects(api.designs.download(design()), errorIs('conflict', 'DESIGN_NOT_READY'))
  assert.equal(api.requests.length, 0)
  api.respond(
    request => {
      assert.equal(request.method, 'GET')
      assert.equal(new URL(request.url).pathname, '/storage/v1/object/inwu-project-designs/' + design().object_path)
      return new Response(file, { headers: { 'Content-Type': file.type } })
    },
    () => json({ statusCode: '404', message: 'Object not found' }, 400),
  )
  const image = await api.designs.download(design('ready'))
  assert.ok(image instanceof Blob)
  assert.equal(await sha256File(image), sha256)
  await assert.rejects(api.designs.download(design('ready')), errorIs('not_found'))
  api.done()
})

test('inconsistent success responses fail as protocol errors', async () => {
  const api = await setup()
  const input = { project_id: project, expected_revision: 2 }
  api.respond(
    rpc('get_project_draft', { p_project_id: project }, draft(Number.MAX_SAFE_INTEGER + 1)),
    edge({ ...input, action: 'delete_draft' }, { project_id: project, deleted: true, revision: 3 }, 202),
    edge({ ...input, action: 'delete_draft' }, { project_id: project, deleted: false, pending: true }, 200),
    edge({ ...target, action: 'delete' }, design('ready')),
  )
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('protocol'))
  await assert.rejects(api.designs.deleteDraft(input), errorIs('protocol'))
  await assert.rejects(api.designs.deleteDraft(input), errorIs('protocol'))
  await assert.rejects(api.designs.delete(target), errorIs('protocol'))
  api.done()
})

test('recover by request uses an owner-scoped project read and then the existing draft RPC', async () => {
  const api = await setup()
  const lookup = (rows: unknown[]) => (request: Request) => {
    const url = new URL(request.url)
    assert.equal(url.pathname, '/rest/v1/projects')
    assert.equal(request.method, 'GET')
    assert.equal(url.searchParams.get('select'), 'id')
    assert.equal(url.searchParams.get('draft_request_id'), 'eq.' + requestId)
    assert.equal(url.searchParams.get('planning_state'), 'eq.draft')
    return json(rows)
  }
  api.respond(
    lookup([]),
    lookup([{ id: project }]),
    rpc('get_project_draft', { p_project_id: project }, draft()),
  )
  assert.equal(await api.draft.findByRequest(requestId), null)
  assert.deepEqual(await api.draft.findByRequest(requestId), draft())
  api.done()
})
