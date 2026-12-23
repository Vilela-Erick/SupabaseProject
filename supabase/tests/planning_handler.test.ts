import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { createPlanningHandler } from '../functions/plan-project/handler.ts'

const owner = '15000000-0000-4000-8000-000000000001'
const project = '35000000-0000-4000-8000-000000000001'
const config = { supabaseUrl: 'https://local.test', anonKey: 'public', serviceKey: 'service', geminiKey: 'test' }
const bytes = new Uint8Array(5 * 1024 * 1024)
const sha256 = createHash('sha256').update(bytes).digest('hex')
const plan = { title: 'Test', tasks: [{ ref: 'a', title: 'Task', description: 'Implement', required_skills: ['frontend'], depends_on: [] }] }
const input = () => new Request('https://local.test', { method: 'POST', headers: { Authorization: 'Bearer user', 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: project, expected_revision: 1 }) })

test('large aggregate uses private provider file uploads and deletes temporary provider objects', async () => {
  let uploaded = 0
  const deleted: string[] = []
  const handler = createPlanningHandler(config, async (input, init) => {
    const url = String(input)
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: owner, role: 'authenticated' })
    if (url.endsWith('/begin_project_planning')) return Response.json({ token: 'lease', project: { title: 'Test' }, technologies: [], members: [], designs: [0, 1, 2].map(i => ({ object_path: owner + '/' + project + '/' + i, sha256, byte_size: bytes.length, content_type: 'image/png' })) })
    if (url.includes('/storage/v1/')) return new Response(new Blob([bytes]))
    if (url.endsWith('/upload/v1beta/files')) return new Response('', { headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/session/' + uploaded } })
    if (url.includes('/upload/session/')) {
      const name = 'files/' + ++uploaded
      return Response.json({ file: { name, uri: 'https://generativelanguage.googleapis.com/v1beta/' + name, state: 'ACTIVE' } })
    }
    if (url.includes(':generateContent')) {
      const body = JSON.parse(String(init?.body))
      assert.equal(body.contents[0].parts.filter((part: { fileData?: unknown }) => part.fileData).length, 3)
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(plan) }] } }] })
    }
    if (url.endsWith('/finish_project_planning')) return Response.json({ project: { id: project }, tasks: plan.tasks })
    if (init?.method === 'DELETE') { deleted.push(url); return new Response(null, { status: 204 }) }
    throw new Error('Unexpected request')
  })
  assert.equal((await handler(input())).status, 201)
  assert.equal(uploaded, 3)
  assert.equal(deleted.length, 3)
})

test('a changed confirmed object is rejected and the planning lease is released', async () => {
  let failed = false
  const handler = createPlanningHandler(config, async (input) => {
    const url = String(input)
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: owner, role: 'authenticated' })
    if (url.endsWith('/begin_project_planning')) return Response.json({ token: 'lease', project: { title: 'Test' }, technologies: [], members: [], designs: [{ object_path: 'image', sha256, byte_size: bytes.length, content_type: 'image/png' }] })
    if (url.includes('/storage/v1/')) return new Response('different contents')
    if (url.endsWith('/fail_project_planning')) { failed = true; return Response.json(true) }
    assert.fail('Provider or plan persistence must not be invoked')
  })
  assert.equal((await handler(input())).status, 409)
  assert.ok(failed)
})
