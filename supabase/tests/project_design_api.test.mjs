import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'

const url = process.env.INWU_LOCAL_TEST_URL
const pub = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const service = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const bucket = 'inwu-project-designs'
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const bytes = await readFile('public/examples/dashboard.png')
const digest = b => createHash('sha256').update(b).digest('hex')
function ok(result) {
  assert.ifError(result.error)
  return result.data
}
function metadata(project_id, file = bytes, original_name = 'screen.png') {
  return { action: 'reserve', project_id, request_id: randomUUID(), original_name,
    content_type: 'image/png', byte_size: file.length, sha256: digest(file) }
}
test('private design lifecycle using real Auth, Edge, Storage and PostgreSQL', { timeout: 180000 }, async () => {
  assert.ok(['http://127.0.0.1:54321', 'http://localhost:54321'].includes(url))
  assert.ok(pub && service)
  const a = createClient(url, pub, options), b = createClient(url, pub, options)
  const admin = createClient(url, service, options)
  const users = [], projects = []
  async function call(client, body, expected = 200) {
    const session = ok(await client.auth.getSession()).session
    const headers = { apikey: pub, Authorization: 'Bearer ' + session.access_token }
    if (!(body instanceof FormData)) headers['Content-Type'] = 'application/json'
    const response = await fetch(url + '/functions/v1/project-designs', {
      method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, expected, JSON.stringify(data))
    return data
  }
  async function draft(client) {
    const p = ok(await client.rpc('create_project_draft', { p_request_id: randomUUID(), p_title: 'Storage integration' })).project
    projects.push([client, p.id])
    return p.id
  }
  function upload(project_id, d, payload = bytes, name = 'screen.png', type = 'image/png') {
    const form = new FormData()
    form.set('action', 'upload')
    form.set('project_id', project_id)
    form.set('design_id', d.id)
    form.set('image', new Blob([payload], { type }), name)
    return form
  }
  try {
    for (const client of [a, b]) users.push(ok(await client.auth.signInAnonymously()).user.id)
    // Legacy quick-analysis bucket still has its original authenticated flow.
    const legacyPath = users[0] + '/' + randomUUID() + '.png'
    ok(await a.storage.from('inwu-images').upload(legacyPath, bytes, { contentType: 'image/png' }))
    try {
      assert.equal(digest(Buffer.from(await ok(await a.storage.from('inwu-images').download(legacyPath)).arrayBuffer())), digest(bytes))
      assert.ok((await b.storage.from('inwu-images').download(legacyPath)).error)
    } finally {
      ok(await a.storage.from('inwu-images').remove([legacyPath]))
    }
    const demo = ok(await a.rpc('create_example_project'))
    assert.ok(demo.project.is_example && demo.tasks.length > 0)
    const project = await draft(a)
    const foreign = await draft(b)
    const request = metadata(project)
    const d = await call(a, { ...request, object_path: users[1] + "/forged.png", owner_id: users[1] })
    assert.equal(d.upload_state, 'pending')
    assert.equal(d.object_path, users[0] + '/' + project + '/' + d.id + '.png')
    assert.equal((await call(a, request)).id, d.id)
    await call(a, { ...request, original_name: 'other.png' }, 409)
    await call(b, request, 404)
    await call(a, { ...metadata(project), original_name: '../screen.png' }, 400)
    await call(a, { ...metadata(project), byte_size: 5242881 }, 413)
    assert.ok((await a.storage.from(bucket).upload(d.object_path, bytes, { contentType: 'image/png' })).error)
    assert.ok((await b.storage.from(bucket).download(d.object_path)).error)
    assert.ok((await a.rpc('claim_project_design', { p_owner: users[0], p_project: project, p_design: d.id, p_action: 'upload' })).error)
    assert.ok((await a.storage.from(bucket).download(d.object_path)).error)
    await call(b, upload(project, d), 404)
    await call(a, upload(foreign, d), 404)
    await call(a, upload(project, d, Buffer.alloc(5242881)), 413)
    await call(a, upload(project, d, Buffer.from('not an image')), 400)
    const fake = Buffer.from('not really a PNG')
    const fakeDesign = await call(a, metadata(project, fake))
    await call(a, upload(project, fakeDesign, fake), 400)
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: fakeDesign.id })).upload_state, 'deleted')
    const ready = await call(a, upload(project, d))
    assert.equal(ready.upload_state, 'ready')
    assert.equal((await call(a, upload(project, d))).upload_state, 'ready')
    const downloaded = ok(await a.storage.from(bucket).download(d.object_path))
    assert.equal(digest(Buffer.from(await downloaded.arrayBuffer())), digest(bytes))
    assert.ok((await b.storage.from(bucket).download(d.object_path)).error)
    assert.ok((await b.storage.from(bucket).createSignedUrl(d.object_path, 60)).error)
    assert.ok((await a.storage.from(bucket).createSignedUrl(d.object_path, 360000)).error)
    assert.ok((await a.storage.from(bucket).remove([d.object_path])).error ||
      !(await a.storage.from(bucket).download(d.object_path)).error)
    await call(b, { action: 'delete', project_id: project, design_id: d.id }, 404)

    for (const [name, type, encoded] of [["screen.jpg", "image/jpeg", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDMooorM4z/2Q=="], ["screen.webp", "image/webp", "UklGRiwAAABXRUJQVlA4ICAAAABQAQCdASoIAAgAAUAmJQBOgC6gAP7q00+R5tyLTK0AAA=="]]) {
      const file = Buffer.from(encoded, 'base64')
      const design = await call(a, { ...metadata(project, file, name), content_type: type })
      assert.equal((await call(a, upload(project, design, file, name, type))).upload_state, 'ready')
      assert.equal(digest(Buffer.from(await ok(await a.storage.from(bucket).download(design.object_path)).arrayBuffer())), digest(file))
      const lease = ok(await admin.rpc('claim_project_design', {
        p_owner: users[0], p_project: project, p_design: design.id, p_action: 'delete',
      }))
      ok(await admin.storage.from(bucket).remove([design.object_path]))
      // Physical deletion succeeded, but the metadata transition had to retry.
      ok(await admin.rpc('finish_project_design', {
        p_owner: users[0], p_project: project, p_design: design.id, p_token: lease.lease_token, p_result: 'retry',
      }))
      assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: design.id })).upload_state, 'deleted')
    }

    // An interrupted operation left a real object before confirmation.
    const interrupted = await call(a, metadata(project))
    ok(await admin.storage.from(bucket).upload(interrupted.object_path, bytes, { contentType: 'image/png' }))
    assert.ok((await a.storage.from(bucket).download(interrupted.object_path)).error)
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: interrupted.id })).upload_state, 'ready')
    const corrupt = Buffer.from(bytes)
    corrupt[Math.floor(corrupt.length / 2)] ^= 255
    const bad = await call(a, metadata(project, corrupt))
    ok(await admin.storage.from(bucket).upload(bad.object_path, corrupt, { contentType: 'image/png' }))
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: bad.id })).upload_state, 'deleted')
    assert.ok((await admin.storage.from(bucket).download(bad.object_path)).error)

    const pending = await call(a, metadata(project))
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: pending.id })).upload_state, 'pending')
    const concurrent = await Promise.all([1, 2, 3, 4].map(async () => {
      const session = ok(await a.auth.getSession()).session
      return fetch(url + '/functions/v1/project-designs', {
        method: 'POST', headers: { apikey: pub, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(metadata(project)),
      })
    }))
    assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 200, 409, 409])
    const current = ok(await a.rpc('get_project_draft', { p_project_id: project }))
    assert.equal(current.designs.length, 5)
    assert.equal((await a.rpc('delete_project_draft', { p_project_id: project, p_expected_revision: current.project.revision })).error.code, 'IW409')
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: d.id })).upload_state, 'deleted')
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: d.id })).upload_state, 'deleted')
    assert.ok((await a.storage.from(bucket).download(d.object_path)).error)
    const latest = ok(await a.rpc('get_project_draft', { p_project_id: project }))
    await call(a, { action: 'delete_draft', project_id: project, expected_revision: latest.project.revision })
    assert.equal((await a.rpc('get_project_draft', { p_project_id: project })).error.code, 'IW404')
    assert.ok((await admin.storage.from(bucket).download(interrupted.object_path)).error)
  } finally {
    for (const [client, project] of projects) {
      const result = await client.rpc('get_project_draft', { p_project_id: project })
      if (result.data) {
        try { await call(client, { action: 'delete_draft', project_id: project, expected_revision: result.data.project.revision }) }
        catch { console.warn('Test draft requires local reconciliation:', project) }
      }
    }
    for (const user of users) {
      // A failed cleanup retains its owning account and recoverable metadata.
      const client = user === users[0] ? a : b
      const result = await client.from('projects').select('id').eq('planning_state', 'draft')
      if (!result.error && result.data.length === 0) await admin.auth.admin.deleteUser(user)
    }
  }
})
