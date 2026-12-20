// Conector MCP de MuMu: recorrido completo con un almacén en memoria (sin Firebase real).
// Correr: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'

process.env.TOKEN_ENC_KEY = randomBytes(32).toString('base64')
delete process.env.MCP_SECRET
process.env.ALLOWED_EMAILS = 'duena@example.com,u@example.edu'
const router = (await import('../api/router.js')).default
const mcp = await import('../api/_routes/mcp.js')
const oauth = await import('../api/_routes/oauth/index.js')
const { hoy } = await import('../api/_lib/mcp/herramientas.js')

const H = hoy()
const datos = {
  tasks: [
    { id: 't1', title: 'Taller POO', status: 'pendiente', priority: 'alta', due: '2020-01-01', subjectId: 's1', subtasks: [{ id: 'st1', title: 'Leer', done: false }] },
    { id: 't2', title: 'Hoy', status: 'progreso', priority: 'media', due: H, dueTime: '18:00', projectId: 'p1', subtasks: [] },
    { id: 't3', title: 'Demo', status: 'pendiente', demo: true, subtasks: [] },
  ],
  projects: [{ id: 'p1', name: 'Portafolio', status: 'progreso' }],
  subjects: [{ id: 's1', name: 'Programación', short: 'POO' }],
  habits: [{ id: 'h1', name: 'Ejercicio', when: 'mañana', target: 5 }],
  habitLogs: { h1: {} },
  secretos: 'no',
}
const usados = new Set()
const st = {
  async leer(k) { return structuredClone(datos[k]) ?? null },
  async cambiar(k, fn) { const { items, resultado } = fn(structuredClone(datos[k])); datos[k] = items; return resultado },
  async reservar(id) { if (usados.has(id)) return false; usados.add(id); return true },
}
mcp.deps.almacen = async (uid) => { assert.equal(uid, 'uid-duena'); return st }
oauth.deps.almacen = async () => st

async function llamar(path, { method = 'GET', query = '', body, headers = {} } = {}) {
  const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v }, end(b) { this.body = b }, status(c) { this.statusCode = c; return this }, json(o) { this.body = JSON.stringify(o) } }
  const url = `/api/router?path=${path}${query ? '&' + query : ''}`
  await router({ method, url, query: { path }, body, headers: { host: 'mumu.vercel.app', 'x-forwarded-proto': 'https', ...headers } }, res)
  let j = null; try { j = JSON.parse(res.body) } catch {}
  return { status: res.statusCode, h: res.h, body: res.body, j }
}

const REDIR = 'https://claude.ai/api/mcp/auth_callback'
const ver = randomBytes(32).toString('base64url')
const cc = createHash('sha256').update(ver).digest('base64url')
let cid, acceso

test('descubrimiento por el router', async () => {
  const r = await llamar('oauth/meta', { query: 'tipo=recurso' })
  assert.equal(r.j.resource, 'https://mumu.vercel.app/api/mcp')
  const s = await llamar('oauth/meta', { query: 'tipo=servidor' })
  assert.equal(s.j.registration_endpoint, 'https://mumu.vercel.app/api/oauth/register')
  const no = await llamar('mcp', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })
  assert.equal(no.status, 401)
  assert.match(no.h['www-authenticate'], /oauth-protected-resource/)
})

test('registro, permiso y token con PKCE', async () => {
  assert.equal((await llamar('oauth/register', { method: 'POST', body: { redirect_uris: ['https://evil.com/cb'] } })).status, 400)
  cid = (await llamar('oauth/register', { method: 'POST', body: { redirect_uris: [REDIR] } })).j.client_id
  const q = { response_type: 'code', client_id: cid, redirect_uri: REDIR, code_challenge: cc, code_challenge_method: 'S256', state: 's' }
  const pag = await llamar('oauth/authorize', { query: new URLSearchParams(q).toString() })
  assert.equal(pag.status, 200); assert.match(pag.body, /Conectar Claude con MuMu/)

  oauth.deps.usuario = async () => { const e = new Error('Esta cuenta no tiene acceso'); e.status = 403; e.expose = true; throw e }
  assert.equal((await llamar('oauth/authorize', { method: 'POST', body: { ...q, idToken: 'x' } })).status, 403)
  oauth.deps.usuario = async () => ({ uid: 'uid-duena', email: 'u@example.edu' })
  const si = await llamar('oauth/authorize', { method: 'POST', body: { ...q, idToken: 'x' } })
  const code = new URL(si.j.ir).searchParams.get('code')
  const base = { grant_type: 'authorization_code', code, client_id: cid, redirect_uri: REDIR }
  assert.equal((await llamar('oauth/token', { method: 'POST', body: { ...base, code_verifier: 'malo' } })).j.error, 'invalid_grant')
  const t = await llamar('oauth/token', { method: 'POST', body: { ...base, code_verifier: ver } })
  acceso = t.j.access_token
  assert.ok(acceso)
  assert.equal((await llamar('oauth/token', { method: 'POST', body: { ...base, code_verifier: ver } })).j.error_description, 'Ese código ya se usó.')
  assert.ok((await llamar('oauth/token', { method: 'POST', body: { grant_type: 'refresh_token', refresh_token: t.j.refresh_token } })).j.access_token)
})

const rpc = (method, params) => llamar('mcp', { method: 'POST', headers: { authorization: `Bearer ${acceso}` }, body: { jsonrpc: '2.0', id: 1, method, params } })
const usar = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).j.result

test('initialize y lista de herramientas', async () => {
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).j.result.serverInfo.name, 'mumu')
  const n = (await rpc('tools/list')).j.result.tools.map((t) => t.name)
  assert.equal(n.length, 9)
  assert.ok(!n.some((x) => /borrar|correo|gmail|finan/.test(x)))
})

test('resumen y listas (sin tareas de ejemplo)', async () => {
  const r = (await usar('resumen_del_dia')).structuredContent
  assert.deepEqual(r.atrasadas.map((t) => t.id), ['t1'])
  assert.equal(r.vencen_hoy[0].hora, '18:00')
  assert.equal(r.vencen_hoy[0].proyecto, 'Portafolio')
  assert.equal(r.habitos_hoy[0].hecho, false)
  const todas = (await usar('listar_tareas', { vista: 'todas' })).structuredContent.items
  assert.ok(!todas.some((t) => t.id === 't3'))
  assert.equal((await usar('listar_proyectos')).structuredContent.items[0].avance, 0)
})

test('crear, completar y subtareas', async () => {
  const c = await usar('crear_tarea', { titulo: 'Entregar taller', vence: H, hora: '20:00', materia_id: 's1', subtareas: ['Revisar'], prioridad: 'alta' })
  assert.ok(!c.isError, c.content[0].text)
  const t = datos.tasks[0]
  assert.equal(t.title, 'Entregar taller'); assert.equal(t.source, 'claude'); assert.equal(t.category, 'universidad'); assert.equal(t.dueTime, '20:00')
  const u = await usar('actualizar_tarea', { id: 't1', estado: 'completada', marcar_subtareas: ['st1'], agregar_subtareas: ['Subir'] })
  assert.ok(!u.isError, u.content[0].text)
  const t1 = datos.tasks.find((x) => x.id === 't1')
  assert.equal(t1.status, 'completada'); assert.equal(t1.completedAt, H); assert.equal(t1.subtasks[0].done, true); assert.equal(t1.subtasks.length, 2)
  assert.equal((await usar('actualizar_tarea', { id: 't1', estado: 'pendiente' })).isError, undefined)
  assert.equal(datos.tasks.find((x) => x.id === 't1').completedAt, null)
  assert.equal(datos.tasks.length, 4, 'no se borra nada')
})

test('validaciones', async () => {
  for (const a of [{ titulo: '' }, { titulo: 'x', vence: 'mañana' }, { titulo: 'x', hora: '20:00' }, { titulo: 'x', proyecto_id: 'nada' }, { titulo: 'clave del banco: password=12345678' }, { titulo: 'x', enlace: 'javascript:alert(1)' }]) {
    assert.equal((await usar('crear_tarea', a)).isError, true, JSON.stringify(a))
  }
  assert.equal((await usar('actualizar_tarea', { id: 't3', estado: 'completada' })).isError, true, 'las de ejemplo no se tocan')
  assert.equal((await usar('marcar_habito', { id: 'h1', fecha: '2999-01-01' })).isError, true)
})

test('hábitos', async () => {
  await usar('marcar_habito', { id: 'h1' })
  assert.equal(datos.habitLogs.h1[H].done, true)
  assert.equal((await usar('listar_habitos')).structuredContent.items[0].hecho_hoy, true)
  await usar('marcar_habito', { id: 'h1', hecho: false })
  assert.equal(datos.habitLogs.h1[H], undefined)
})

test('un token de otra cuenta que ya no está permitida no entra', async () => {
  process.env.ALLOWED_EMAILS = 'duena@example.com'
  assert.equal((await rpc('ping')).status, 401)
  process.env.ALLOWED_EMAILS = 'duena@example.com,u@example.edu'
})
