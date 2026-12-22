import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { createPlanningHandler } from '../functions/plan-project/handler.ts'

const url = process.env.INWU_LOCAL_TEST_URL
const pub = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const service = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const frontend = 'http://127.0.0.1:5173'
const chrome = process.env.INWU_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
const ok = result => { assert.ifError(result.error); return result.data }

test('browser MVP: real local Auth, wizard, Storage, board and library; provider response controlled', { timeout: 150000 }, async () => {
  assert.equal(url, 'http://127.0.0.1:54321')
  const profile = await mkdtemp(join(tmpdir(), 'inwu-mvp-'))
  const port = 9224
  const processHandle = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' })
  let ws, owner, project, extraDraft
  const email = 'browser-' + randomUUID() + '@example.com'
  const password = randomUUID()
  const title = 'MVP browser ' + randomUUID().slice(0, 8)
  const pending = new Map()
  let id = 0
  let intercepted = 0
  let interceptError
  const handler = createPlanningHandler({ supabaseUrl: url, anonKey: pub, serviceKey: service, geminiKey: 'browser-test' }, async (input, init) => {
    if (!String(input).startsWith('https://generativelanguage.googleapis.com/')) return fetch(input, init)
    intercepted++
    const parts = JSON.parse(init.body).contents[0].parts
    assert.equal(parts.length, 3)
    assert.match(parts[0].text, /React/)
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      title, tasks: [
        { ref: 'a', title: 'Construir interfaz', description: 'Implementar la vista', required_skills: ['frontend'], depends_on: [] },
        { ref: 'b', title: 'Revisar interfaz', description: 'Verificar la vista', required_skills: ['frontend'], depends_on: ['a'] },
      ],
    }) }] } }] })
  })
  function cdp(method, params = {}) {
    const next = ++id
    return new Promise((resolve, reject) => {
      pending.set(next, { resolve, reject })
      ws.send(JSON.stringify({ id: next, method, params }))
    })
  }
  async function evaluate(expression) {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'Browser expression failed')
    return result.result.value
  }
  async function waitFor(expression, label, timeout = 20000) {
    const until = Date.now() + timeout
    while (Date.now() < until) {
      if (await evaluate(expression).catch(() => false)) return
      if (interceptError) throw interceptError
      await delay(150)
    }
    throw new Error('Browser timeout: ' + label)
  }
  const hasText = value => 'document.body.innerText.includes(' + JSON.stringify(value) + ')'
  async function button(label) {
    const query = 'Array.from(document.querySelectorAll("button")).find(b => b.innerText.trim() === ' + JSON.stringify(label) + ' && !b.disabled)'
    await waitFor('Boolean(' + query + ')', label)
    await evaluate(query + '.click()')
  }
  async function input(selector, value) {
    await waitFor('Boolean(document.querySelector(' + JSON.stringify(selector) + '))', selector)
    await evaluate('(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');Object.getOwnPropertyDescriptor(e.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,"value").set.call(e,' + JSON.stringify(value) + ');e.dispatchEvent(new Event("input",{bubbles:true}));})()')
  }
  async function navigate(hash) {
    await evaluate('location.hash=' + JSON.stringify(hash))
  }
  try {
    let pages
    for (let i = 0; i < 80; i++) {
      try { pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json()); break } catch { await delay(150) }
    }
    assert.ok(pages)
    ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const waiter = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) waiter?.reject(new Error(message.error.message))
        else waiter?.resolve(message.result)
      }
      if (message.method === 'Fetch.requestPaused') {
        void (async () => {
          const { requestId, request } = message.params
          if (request.method === 'OPTIONS') { await cdp('Fetch.continueRequest', { requestId }); return }
          const response = await handler(new Request(request.url, { method: request.method, headers: request.headers, body: request.postData }))
          await cdp('Fetch.fulfillRequest', { requestId, responseCode: response.status,
            responseHeaders: [...response.headers].map(([name, value]) => ({ name, value })),
            body: Buffer.from(await response.arrayBuffer()).toString('base64') })
        })().catch(error => { interceptError = error })
      }
      if (message.method === 'Page.javascriptDialogOpening') void cdp('Page.handleJavaScriptDialog', { accept: true })
    })
    await cdp('Page.enable')
    await cdp('DOM.enable')
    await cdp('Page.navigate', { url: frontend + '/#/analizar' })
    await button('Crear una cuenta')
    await input('input[type=email]', email)
    await input('input[type=password]', password)
    await button('Registrarme')
    await waitFor(hasText('Nombre del proyecto') + '||' + hasText('Confirma tu correo'), 'registration')
    const testUser = ok(await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })).users.find(user => user.email === email)
    assert.ok(testUser)
    owner = testUser.id
    if (await evaluate(hasText('Confirma tu correo'))) {
      ok(await admin.auth.admin.updateUserById(owner, { email_confirm: true }))
      await button('Ya tengo una cuenta')
      await input('input[type=password]', password)
      await button('Entrar')
    }
    await input('#project-name', title)
    await input('#project-description', 'Prueba integral')
    await evaluate('Array.from(document.querySelectorAll("label")).find(l=>l.innerText.trim()==="React").querySelector("input").click()')
    await button('Continuar')
    await waitFor(hasText('Seleccionar imágenes'), 'design step')
    project = await evaluate('location.hash.split("/").at(-1)')
    const { root } = await cdp('DOM.getDocument')
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
    await cdp('DOM.setFileInputFiles', { nodeId, files: [resolve('public/examples/dashboard.png'), resolve('public/examples/reservas.png')] })
    await waitFor('document.querySelectorAll("[data-design-state=saved]").length===2', 'two confirmed designs', 30000)
    await button('Continuar')
    await button('Nuevo integrante')
    await input('input[id^=member-name-]', 'Frontend MVP')
    await evaluate('Array.from(document.querySelectorAll("label")).find(l=>l.innerText.trim()==="Frontend").querySelector("input").click()')
    await button('Continuar')
    await waitFor(hasText('Generar planificación'), 'review')
    await cdp('Page.reload')
    await waitFor('document.querySelectorAll(".wizard-design-preview img").length===2', 'private previews after reload')
    if (process.env.INWU_EXPECT_NO_GEMINI_KEY === '1') {
      await button('Generar planificación')
      await waitFor(hasText('Gemini no está configurado en el servidor'), 'real Edge reports missing provider configuration')
    }
    // Intercept only the planning request in this isolated test browser. The
    // real handler authenticates the browser token and calls the live local DB
    // and Storage; only the external Gemini response is substituted.
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/functions/v1/plan-project' }] })
    await button('Generar planificación')
    await waitFor(hasText('Tablero de tareas'), 'generated board', 30000)
    assert.equal(intercepted, 1)
    const taskButton = label => 'document.querySelector(' + JSON.stringify('button[aria-label="' + label + '"]:not(:disabled)') + ')'
    await waitFor('Boolean(' + taskButton('iniciar: Construir interfaz') + ')', 'initial task')
    await evaluate(taskButton('iniciar: Construir interfaz') + '.click()')
    await waitFor('Boolean(' + taskButton('completar: Construir interfaz') + ')', 'task started')
    await evaluate(taskButton('completar: Construir interfaz') + '.click()')
    await waitFor('Boolean(' + taskButton('iniciar: Revisar interfaz') + ')', 'dependency unlocked')
    await cdp('Page.reload')
    await waitFor(hasText('50%'), 'persistent progress')
    await navigate('/proyectos')
    await waitFor(hasText(title) + '&&' + hasText('50%'), 'library progress')
    await button('Cerrar sesión')
    await waitFor(hasText('Las grandes ideas'), 'signed out')
    await navigate('/proyectos')
    await button('Crear una cuenta')
    await button('Ya tengo una cuenta')
    await input('input[type=email]', email)
    await input('input[type=password]', password)
    await button('Entrar')
    await waitFor(hasText(title) + '&&' + hasText('50%'), 'permanent login restores project')
    await navigate('/analizar')
    await input('#project-name', 'MVP draft ' + title)
    await button('Continuar')
    await waitFor(hasText('Seleccionar imágenes'), 'second draft saved')
    extraDraft = await evaluate('location.hash.split("/").at(-1)')
    await navigate('/proyectos')
    await waitFor(hasText('MVP draft ' + title) + '&&' + hasText('Continuar borrador'), 'draft visible in library')
    await evaluate('document.querySelector(' + JSON.stringify('a.library-card-link[href="#/analizar/borrador/' + extraDraft + '"]') + ').click()')
    await waitFor(hasText('Seleccionar imágenes'), 'draft reopened at saved step')
    await navigate('/proyectos')
    await button('Descartar borrador')
    await waitFor('!(' + hasText('MVP draft ' + title) + ')', 'draft discarded')
    extraDraft = undefined
  } finally {
    ws?.close()
    processHandle.kill()
    await delay(400)
    if (resolve(profile).startsWith(resolve(tmpdir()) + sep + 'inwu-mvp-')) {
      await rm(profile, { recursive: true, force: true }).catch(() => {})
    }
    if (owner && project && /^[0-9a-f-]{36}$/.test(owner) && /^[0-9a-f-]{36}$/.test(project)) {
      const args = ['docker', 'exec', '-i', 'supabase_db_inwu', 'psql', '-X', '-qAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
      const read = "select object_path from public.project_designs where owner_id='" + owner + "';"
      const paths = execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', ...args], { input: read, encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
      if (paths.length) ok(await admin.storage.from('inwu-project-designs').remove(paths))
      const sql = "begin; delete from public.project_designs where owner_id='" + owner + "'; delete from auth.users where id='" + owner + "'; commit;"
      execFileSync('wsl.exe', ['-d', 'Ubuntu', '--', ...args], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] })
    } else if (owner) await admin.auth.admin.deleteUser(owner)
  }
})
