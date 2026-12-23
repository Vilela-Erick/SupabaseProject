import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addDesigns, addTechnology, MAX_DESIGNS, MAX_PROJECT_NAME, newProjectDraft,
  validateMember, validateStep,
} from '../src/projectDraft.ts'
import type { DraftMember } from '../src/projectDraft.ts'

const image = (name: string, type = 'image/png', size = 128) =>
  new File([new Uint8Array(size)], name, { type, lastModified: 1 })

const member: DraftMember = { id: 'local-1', name: 'Ana', skills: ['frontend', 'qa'], availability: '40' }

test('validates project name and retains optional information', () => {
  const draft = newProjectDraft()
  assert.equal(validateStep(draft, 0).length, 1)
  assert.equal(validateStep({ ...draft, name: '   ' }, 0).length, 1)
  assert.equal(validateStep({ ...draft, name: 'a'.repeat(MAX_PROJECT_NAME + 1) }, 0).length, 1)
  assert.deepEqual(validateStep({ ...draft, name: '  InWU  ', description: 'App', objective: 'Organizar tareas' }, 0), [])
})

test('accepts supported image types, including the exact size limit', () => {
  const files = [image('a.png'), image('b.jpg', 'image/jpeg'), image('c.webp', 'image/webp', 5 * 1024 * 1024)]
  assert.deepEqual(addDesigns([], files), { files, errors: [] })
})

test('rejects invalid type, empty file and oversized image without dropping valid files', () => {
  const accepted = image('a.png')
  const valid = image('b.jpg', 'image/jpeg')
  const result = addDesigns([accepted], [image('x.pdf', 'application/pdf'), image('empty.png', 'image/png', 0), image('large.png', 'image/png', 5 * 1024 * 1024 + 1), valid])
  assert.deepEqual(result.files, [accepted, valid])
  assert.equal(result.errors.length, 3)
})

test('enforces maximum designs across separate upload batches', () => {
  const first = Array.from({ length: MAX_DESIGNS - 1 }, (_, index) => image(`first-${index}.png`))
  const result = addDesigns(first, [image('last.png'), image('extra.png')])
  assert.equal(result.files.length, MAX_DESIGNS)
  assert.equal(result.errors.length, 1)
  assert.equal(first.length, MAX_DESIGNS - 1)
})

test('duplicate selection preserves existing images and does not consume capacity', () => {
  const original = image('same.png')
  const second = image('different.png')
  const result = addDesigns([original], [image('same.png'), second])
  assert.deepEqual(result.files, [original, second])
  assert.match(result.errors[0], /ya está incluida/)
})

test('requires at least one image and revalidates the design list at review', () => {
  assert.equal(validateStep(newProjectDraft(), 1).length, 1)
  const valid = { ...newProjectDraft(), name: 'App', designs: [image('a.png')] }
  assert.deepEqual(validateStep(valid, 3), [])
  assert.equal(validateStep({ ...valid, designs: [image('bad.txt', 'text/plain')] }, 3).length, 1)
})

test('normalizes custom technologies, rejects blank and duplicate names', () => {
  assert.deepEqual(addTechnology([], '  Astro  '), { technologies: ['Astro'], error: '' })
  assert.deepEqual(addTechnology([], 'react'), { technologies: ['React'], error: '' })
  assert.ok(addTechnology(['Astro'], ' astro ').error)
  assert.ok(addTechnology([], '  ').error)
  assert.ok(addTechnology([], 'a'.repeat(51)).error)
})

test('validates members with multiple skills and whole hours within a week', () => {
  assert.deepEqual(validateMember(member), [])
  for (const availability of ['0', '168']) assert.deepEqual(validateMember({ ...member, availability }), [])
  for (const availability of ['', '-1', '169', '3.5', 'NaN']) assert.ok(validateMember({ ...member, availability }).length)
  assert.ok(validateMember({ ...member, name: ' ' }).length)
  assert.ok(validateMember({ ...member, skills: [] }).length)
  assert.ok(validateMember({ ...member, skills: ['qa', 'qa'] }).length)
})

test('allows an empty team but rejects a worker reused more than once', () => {
  const draft = newProjectDraft()
  assert.deepEqual(validateStep(draft, 2), [])
  const members = [{ ...member, workerId: 'worker-a' }, { ...member, id: 'local-2', workerId: 'worker-a' }]
  assert.ok(validateStep({ ...draft, members }, 2).length)
})
