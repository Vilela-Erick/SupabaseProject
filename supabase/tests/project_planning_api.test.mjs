import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { createPlanningHandler } from '../functions/plan-project/handler.ts'

const url = process.env.INWU_LOCAL_TEST_URL
const pub = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const service = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const bucket = 'inwu-project-designs'
const image = await readFile('public/examples/dashboard.png')
const digest = createHash('sha256').update(image).digest('hex')
function ok(result) { assert.ifError(result.error); return result.data }

test('real local Auth, private Storage and plan transactions; Gemini response injected', { timeout: 120000 }, async () => {
  assert.ok(['http://127.0.0.1:54321', 'http://localhost:54321'].includes(url))
  const admin = createClient(url, service, opts)
  const a = createClient(url, pub, opts), b = createClient(url, pub, opts)
  const email = 'planning-' + randomUUID() + '@example.com'
  const password = randomUUID()
  let owner, other, project, design
  let providerCalls = 0
  let providerFailure = true
  let providerGate
  const provider = async (input, init) => {
    if (!String(input).startsWith('https://generativelanguage.googleapis.com/')) return fetch(input, init)
    providerCalls++
    const parts = JSON.parse(init.body).contents[0].parts
    assert.match(parts[0].text, /React/)
    assert.equal(parts[1].inlineData.data, image.toString('base64'))
    if (providerFailure) return Response.json({}, { status: 429 })
    if (providerGate) await providerGate
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      title: 'Ignored title', tasks: [
        { ref: 'a', title: 'Layout', description: 'Implement layout', required_skills: ['frontend'], depends_on: [] },
        { ref: 'b', title: 'Review', description: 'Review the interface', required_skills: ['frontend'], depends_on: ['a'] },
      ],
    }) }] } }] })
  }
  const handler = createPlanningHandler({ supabaseUrl: url, anonKey: pub, serviceKey: service, geminiKey: 'test-only' }, provider)
  async function call(client, body) {
    const session = ok(await client.auth.getSession()).session
    return handler(new Request(url + '/functions/v1/plan-project', {
      method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }))
  }
  async function storage(body) {
    const session = ok(await a.auth.getSession()).session
    const headers = { apikey: pub, Authorization: 'Bearer ' + session.access_token }
    if (!(body instanceof FormData)) headers['Content-Type'] = 'application/json'
    const result = await fetch(url + '/functions/v1/project-designs', { method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body) })
    const data = await result.json()
    assert.equal(result.status, 200, JSON.stringify(data))
    return data
  }
  try {
    const unauthenticated = await fetch(url + '/functions/v1/plan-project', { method: 'POST', headers: { apikey: pub } })
    assert.equal(unauthenticated.status, 401)
    const signup = ok(await a.auth.signUp({ email, password }))
    owner = signup.user.id
    if (!signup.session) ok(await admin.auth.admin.updateUserById(owner, { email_confirm: true }))
    ok(await a.auth.signOut())
    assert.equal(ok(await a.auth.signInWithPassword({ email, password })).user.id, owner)
    other = ok(await b.auth.signInAnonymously()).user.id
    const draft = ok(await a.rpc('create_project_draft', {
      p_request_id: randomUUID(), p_title: 'Plan integration', p_wizard_step: 4,
      p_technologies: ['React'], p_members: [{ id: randomUUID(), name: 'Frontend', skills: ['frontend'], availability_hours: 40 }],
    }))
    project = draft.project.id
    assert.equal((await call(b, { project_id: project, expected_revision: 1 })).status, 404)
    assert.equal((await call(a, { project_id: project, expected_revision: 1 })).status, 422)
    design = await storage({ action: 'reserve', project_id: project, request_id: randomUUID(), original_name: 'screen.png', content_type: 'image/png', byte_size: image.length, sha256: digest })
    const form = new FormData()
    form.set('action', 'upload'); form.set('project_id', project); form.set('design_id', design.id)
    form.set('image', new Blob([image], { type: 'image/png' }), 'screen.png')
    assert.equal((await storage(form)).upload_state, 'ready')
    const latest = () => a.rpc('get_project_draft', { p_project_id: project }).then(ok)
    const first = await latest()
    assert.equal((await call(a, { project_id: project, expected_revision: first.project.revision })).status, 429)
    const recovered = await latest()
    assert.equal(recovered.project.planning_state, 'draft')
    assert.ok(recovered.project.revision > first.project.revision)
    assert.equal((await call(a, { project_id: project, expected_revision: first.project.revision })).status, 409)
    providerFailure = false
    let release
    providerGate = new Promise(resolve => { release = resolve })
    const started = call(a, { project_id: project, expected_revision: recovered.project.revision })
    try {
      for (let i = 0; i < 100 && providerCalls < 2; i++) await new Promise(resolve => setTimeout(resolve, 50))
      const active = await latest()
      assert.equal(active.project.planning_state, 'planning')
      assert.equal((await call(a, { project_id: project, expected_revision: active.project.revision })).status, 409)
    } finally { release() }
    const result = await started
    assert.equal(result.status, 201)
    const board = await result.json()
    assert.equal(board.project.id, project)
    assert.equal(board.project.planning_state, 'planned')
    assert.equal(board.tasks.length, 2)
    assert.ok(board.tasks[0].assignee_id && board.tasks[1].is_blocked)
    assert.equal(providerCalls, 2)
    assert.equal((await call(a, { project_id: project, expected_revision: 1 })).status, 200)
    assert.equal(providerCalls, 2)
    assert.equal((await b.rpc('get_project_board', { p_project_id: project })).error.code, 'IW404')
    assert.equal((await a.rpc('set_task_status', { p_task_id: board.tasks[1].id, p_status: 'in_progress' })).error.code, 'IW409')
    ok(await a.rpc('set_task_status', { p_task_id: board.tasks[0].id, p_status: 'in_progress' }))
    const updated = ok(await a.rpc('set_task_status', { p_task_id: board.tasks[0].id, p_status: 'done' }))
    assert.equal(updated.tasks[1].is_blocked, false)
    await a.auth.signOut()
    ok(await a.auth.signInWithPassword({ email, password }))
    assert.equal(ok(await a.rpc('get_project_board', { p_project_id: project })).tasks[0].status, 'done')
    const guestDraft = ok(await b.rpc('create_project_draft', { p_request_id: randomUUID(), p_title: 'Guest upgrade' }))
    const guestEmail = 'guest-' + randomUUID() + '@example.com'
    const linked = ok(await b.auth.updateUser({ email: guestEmail }))
    assert.equal(linked.user.id, other)
    assert.equal(linked.user.is_anonymous, false)
    ok(await b.auth.updateUser({ password }))
    ok(await b.auth.signOut())
    assert.equal(ok(await b.auth.signInWithPassword({ email: guestEmail, password })).user.id, other)
    const sameDraft = ok(await b.rpc('get_project_draft', { p_project_id: guestDraft.project.id }))
    assert.equal(sameDraft.project.owner_id, other)
    ok(await b.rpc('delete_project_draft', { p_project_id: guestDraft.project.id, p_expected_revision: sameDraft.project.revision }))
  } finally {
    // Remove only the fixtures created in this test, physical file first.
    if (design) ok(await admin.storage.from(bucket).remove([design.object_path]))
    if (project && owner) {
      // The test runner targets the isolated Docker database. Service-role
      // metadata deletes are deliberately forbidden in the application.
      assert.match(project, /^[0-9a-f-]{36}$/)
      assert.match(owner, /^[0-9a-f-]{36}$/)
      const sql = "begin; delete from public.project_designs where project_id='" + project + "' and owner_id='" + owner + "'; delete from auth.users where id='" + owner + "'; commit;"
      const args = ['docker', 'exec', '-i', 'supabase_db_inwu', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
      if (process.platform === 'win32') execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', ...args], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] })
      else execFileSync(args[0], args.slice(1), { input: sql, stdio: ['pipe', 'pipe', 'pipe'] })
    }
    if (other) await admin.auth.admin.deleteUser(other)
    if (owner && !project) await admin.auth.admin.deleteUser(owner)
  }
})
