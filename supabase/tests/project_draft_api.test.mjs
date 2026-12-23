import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'

const url = process.env.INWU_LOCAL_TEST_URL
const publicKey = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const serviceKey = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const authOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }

function dataOf(result, label) {
  assert.equal(result.error?.code ?? null, null, label)
  return result.data
}

function conflict(result, revision, reason = 'revision_conflict') {
  assert.equal(result.error?.code, 'IW409')
  assert.deepEqual(JSON.parse(result.error.details), { reason, current_revision: revision })
}

test('local Auth and PostgREST: concurrent draft creation/save, isolation and safe deletion', { timeout: 90000 }, async () => {
  assert.ok(url === 'http://127.0.0.1:54321' || url === 'http://localhost:54321',
    'Only the isolated local Supabase URL is accepted.')
  assert.ok(publicKey && serviceKey, 'Local test credentials are required.')

  const a = createClient(url, publicKey, authOptions)
  const b = createClient(url, publicKey, authOptions)
  const unauthenticated = createClient(url, publicKey, authOptions)
  const admin = createClient(url, serviceKey, authOptions)
  const users = []
  try {
    for (const client of [a, b]) {
      const account = dataOf(await client.auth.signInAnonymously(), 'anonymous sign-in')
      assert.ok(account.user?.id)
      users.push(account.user.id)
    }
    assert.notEqual(users[0], users[1])

    const workers = dataOf(await a.from('workers').select('id,name,skills').limit(1), 'list own workers')
    assert.equal(workers.length, 1)
    const worker = workers[0]
    const key = randomUUID()
    const members = [{ id: randomUUID(), worker_id: worker.id, name: worker.name, skills: worker.skills, availability_hours: 24 }]
    const create = {
      p_request_id: key, p_title: 'RPC HTTP test', p_description: 'Contexto',
      p_objective: 'Objetivo', p_wizard_step: 2, p_technologies: ['React'], p_members: members,
    }
    const simultaneousCreates = await Promise.all([
      a.rpc('create_project_draft', create),
      a.rpc('create_project_draft', create),
    ])
    const draft = dataOf(simultaneousCreates[0], 'create one draft')
    assert.deepEqual(dataOf(simultaneousCreates[1], 'idempotent create'), draft)
    assert.equal(draft.project.revision, 1)
    assert.equal(draft.project.owner_id, users[0])
    assert.deepEqual(draft.technologies, ['React'])
    const id = draft.project.id
    const ownList = dataOf(await a.from('projects').select('id,revision').eq('planning_state', 'draft'), 'list drafts')
    assert.deepEqual(ownList, [{ id, revision: 1 }])
    const foreignDraft = dataOf(await b.rpc('create_project_draft', { p_request_id: key, p_title: 'Otro usuario' }), 'same key, different owner')
    assert.notEqual(foreignDraft.project.id, id)
    assert.equal(foreignDraft.project.owner_id, users[1])
    assert.deepEqual(dataOf(await b.from('projects').select('id').eq('id', id), 'foreign SELECT'), [])
    assert.equal((await b.rpc('get_project_draft', { p_project_id: id })).error?.code, 'IW404')
    assert.equal((await b.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 1 })).error?.code, 'IW404')
    assert.ok((await unauthenticated.rpc('get_project_draft', { p_project_id: id })).error)
    assert.ok((await b.from('projects').update({ title: 'Prohibido' }).eq('id', id)).error)

    const save = {
      p_project_id: id, p_expected_revision: 1, p_title: 'Editado', p_description: null,
      p_objective: 'Objetivo actualizado', p_wizard_step: 4, p_technologies: ['TypeScript'],
      p_members: [{ ...members[0], skills: ['frontend', 'qa'], availability_hours: 16 }],
    }
    assert.equal((await b.rpc('update_project_draft', save)).error?.code, 'IW404')
    const saves = await Promise.all([
      a.rpc('update_project_draft', save),
      a.rpc('update_project_draft', { ...save, p_title: 'Edición concurrente' }),
    ])
    const succeeded = saves.filter(result => !result.error)
    const rejected = saves.filter(result => result.error)
    assert.equal(succeeded.length, 1)
    assert.equal(rejected.length, 1)
    conflict(rejected[0], 2)
    const saved = succeeded[0].data
    assert.equal(saved.project.revision, 2)
    assert.deepEqual(saved.technologies, ['TypeScript'])
    assert.equal(saved.members[0].availability_hours, 16)
    assert.deepEqual(dataOf(await a.rpc('get_project_draft', { p_project_id: id }), 'retrieve saved'), saved)
    assert.deepEqual(dataOf(await a.rpc('create_project_draft', create), 'replay after edit'), saved)

    const badSave = {
      ...save, p_project_id: foreignDraft.project.id, p_expected_revision: 1,
      p_members: [{ ...members[0], id: randomUUID() }],
    }
    assert.equal((await b.rpc('update_project_draft', badSave)).error?.code, 'IW422')
    assert.deepEqual(dataOf(await b.rpc('get_project_draft', { p_project_id: foreignDraft.project.id }), 'foreign rollback'), foreignDraft)
    conflict(await a.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 1 }), 2)
    assert.deepEqual(dataOf(await a.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 2 }), 'delete own draft'),
      { project_id: id, revision: 2, deleted: true })
    assert.equal((await a.rpc('get_project_draft', { p_project_id: id })).error?.code, 'IW404')
    assert.deepEqual(dataOf(await a.from('projects').select('id').eq('planning_state', 'draft'), 'list after deletion'), [])
    assert.equal(dataOf(await a.from('workers').select('id').eq('id', worker.id), 'worker remains').length, 1)
  } finally {
    // Admin credentials are used exclusively to remove these newly-created local
    // Auth fixtures; neither the keys nor the session tokens are logged.
    for (const id of users) {
      const result = await admin.auth.admin.deleteUser(id)
      assert.equal(result.error?.code ?? null, null, 'clean up local Auth fixture')
    }
  }
})
