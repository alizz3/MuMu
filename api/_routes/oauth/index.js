// Inicio de sesión del conector MCP (OAuth 2.1 + PKCE), igual a "Iniciar sesión con Google" de otros conectores.
// meta: lo que Claude lee para saber cómo conectarse. register: registro sin base de datos (client_id firmado).
// authorize: pantalla de permiso con tu cuenta de Google. token: entrega y renueva los tokens.
import { firmar, verificar, pkce, origen, json, cuerpo, redirectPermitido } from '../../_lib/mcp/tokens.js'

export const deps = {
  // Verifica el token de Google con Firebase y devuelve { uid (dueña de los datos), email } o lanza error
  usuario: async (idToken) => (await import('../../_lib/firebase.js')).requireUser({ headers: { authorization: `Bearer ${idToken}` } }),
  almacen: async () => (await import('../../_lib/mcp/almacen.js')).almacenFirestore('_'),
}

// En Vercel los parámetros de una ruta reescrita llegan en req.query; en local, en la URL.
const params = (req) => ({ ...Object.fromEntries(new URL(req.url, 'http://x').searchParams), ...(req.query || {}) })

export function meta(req, res) {
  const base = origen(req)
  if (params(req).tipo === 'recurso') {
    return json(res, 200, { resource: `${base}/api/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'], resource_name: 'MuMu' })
  }
  return json(res, 200, {
    issuer: base,
    authorization_endpoint: `${base}/api/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mumu'],
  })
}

export function register(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' })
  const b = cuerpo(req)
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : []
  if (!uris.length || uris.length > 5 || !uris.every(redirectPermitido)) return json(res, 400, { error: 'invalid_redirect_uri', error_description: 'Solo se permiten las direcciones de regreso de Claude.' })
  const nombre = String(b.client_name || 'Claude').slice(0, 60)
  return json(res, 201, { client_id: firmar('cliente', { ru: uris, n: nombre }), client_name: nombre, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] })
}

export function revisar(q) {
  const p = { response_type: q.response_type, client_id: q.client_id, redirect_uri: q.redirect_uri, code_challenge: q.code_challenge, code_challenge_method: q.code_challenge_method || 'S256', state: q.state || '' }
  if (p.response_type !== 'code') return { error: 'response_type debe ser code' }
  const cli = verificar(p.client_id, 'cliente')
  if (!cli) return { error: 'client_id desconocido' }
  if (!redirectPermitido(p.redirect_uri) || !cli.ru.includes(p.redirect_uri)) return { error: 'redirect_uri no permitida' }
  if (p.code_challenge_method !== 'S256' || !/^[\w-]{43,128}$/.test(p.code_challenge || '')) return { error: 'falta PKCE (S256)' }
  if (String(p.state).length > 500) return { error: 'state demasiado largo' }
  return { p, nombre: cli.n || 'Claude' }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fbConfig = () => ({ apiKey: process.env.VITE_FIREBASE_API_KEY, authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN, projectId: process.env.VITE_FIREBASE_PROJECT_ID, appId: process.env.VITE_FIREBASE_APP_ID })

function pagina(nombre, p, error) {
  const datos = JSON.stringify({ p, fb: fbConfig() }).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Conectar ${esc(nombre)} · MuMu</title><link rel="icon" href="/favicon-32.png">
<style>*{box-sizing:border-box;margin:0}body{min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F6F1FA;color:#2E2436}
.c{max-width:420px;width:100%;background:#fff;border-radius:22px;padding:28px;box-shadow:0 12px 40px rgba(46,36,54,.08);display:grid;gap:14px}
h1{font-size:21px}p,li{font-size:14px;line-height:1.5;color:#6D6072}ul{padding-left:18px;display:grid;gap:4px}b{color:#2E2436}.no{color:#8A3B57}
button{font:inherit;font-weight:600;padding:13px 18px;border-radius:14px;border:0;background:#2E2436;color:#fff;cursor:pointer}button:disabled{opacity:.6}
.err{background:#FBE6E8;color:#A12E3F;padding:10px 12px;border-radius:10px;font-size:14px}</style></head><body><main class="c">
<img src="/apple-touch-icon.png" alt="" width="44" height="44" style="border-radius:12px">
<h1>Conectar ${esc(nombre)} con MuMu</h1>
${error ? `<p class="err">${esc(error)}</p>` : `<p>${esc(nombre)} podrá, desde cualquier dispositivo:</p>
<ul><li>Ver tus tareas, crearlas, completarlas y agregar subtareas</li><li>Ver tus proyectos, materias y hábitos, y marcar hábitos</li></ul>
<p class="no"><b>No podrá</b> leer tu correo, finanzas ni llaves guardadas, ni borrar nada.</p>
<button id="ir">Entrar con Google y permitir</button><p id="msg" class="err" hidden></p>`}
</main>${error ? '' : `<script type="module">
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
const D = ${datos};
if (location.hostname.endsWith(".vercel.app")) D.fb.authDomain = location.host; // Google responde por este dominio
const auth = getAuth(initializeApp(D.fb));
const b = document.getElementById("ir"), m = document.getElementById("msg");
/* Si ya tienes MuMu abierto con tu sesión en este navegador (mismo sitio), se usa esa: no hace falta
   la ventana de Google, que algunos navegadores bloquean en esta página. */
await auth.authStateReady();
if (auth.currentUser) b.textContent = "Permitir como " + (auth.currentUser.email || "tu cuenta");
b.onclick = async () => {
  b.disabled = true; m.hidden = true;
  try {
    const u = auth.currentUser || (await signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => {
      if (String(e && e.code).includes("popup")) { signInWithRedirect(auth, new GoogleAuthProvider()); throw new Error("Abriendo Google en esta pestaña…"); }
      throw e;
    })).user;
    const x = await fetch(location.pathname, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...D.p, idToken: await u.getIdToken() }) });
    const j = await x.json();
    if (!x.ok) throw new Error(j.error_description || j.error || "No se pudo autorizar");
    location.href = j.ir;
  } catch (e) { m.textContent = e.message || String(e); m.hidden = false; b.disabled = false; }
};
</script>`}</body></html>`
}

export async function authorize(req, res) {
  const base = origen(req)
  if (req.method === 'GET') {
    const r = revisar(params(req))
    res.statusCode = r.error ? 400 : 200
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Frame-Options', 'DENY')
    return res.end(pagina(r.nombre || 'Claude', r.p || {}, r.error && `La petición de conexión no es válida: ${r.error}.`))
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' })
  const b = cuerpo(req)
  const r = revisar(b)
  if (r.error) return json(res, 400, { error: 'invalid_request', error_description: r.error })
  let u
  try { u = await deps.usuario(String(b.idToken || '')) }
  catch (e) { return json(res, e.status === 403 ? 403 : 401, { error: 'access_denied', error_description: e.expose ? e.message : 'No se pudo verificar tu sesión de Google.' }) }
  const code = firmar('codigo', { sub: u.uid, em: u.email, cid: r.p.client_id, ru: r.p.redirect_uri, cc: r.p.code_challenge }, 300)
  const ir = new URL(r.p.redirect_uri)
  ir.searchParams.set('code', code)
  if (r.p.state) ir.searchParams.set('state', r.p.state)
  ir.searchParams.set('iss', base)
  return json(res, 200, { ir: ir.toString() })
}

const ACCESO = 3600, RENOVACION = 60 * 24 * 3600
const malo = (res, error, d) => json(res, 400, { error, error_description: d })
const emitir = (res, c) => json(res, 200, {
  access_token: firmar('acceso', { sub: c.sub, em: c.em, cid: c.cid }, ACCESO), token_type: 'Bearer', expires_in: ACCESO,
  refresh_token: firmar('renovacion', { sub: c.sub, em: c.em, cid: c.cid }, RENOVACION), scope: 'mumu',
})

export async function token(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'invalid_request' })
  const b = cuerpo(req)
  if (b.grant_type === 'authorization_code') {
    const c = verificar(b.code, 'codigo')
    if (!c) return malo(res, 'invalid_grant', 'Código inválido o vencido.')
    if (c.cid !== b.client_id || c.ru !== b.redirect_uri) return malo(res, 'invalid_grant', 'El código no es de este cliente.')
    if (!b.code_verifier || pkce(b.code_verifier) !== c.cc) return malo(res, 'invalid_grant', 'PKCE no coincide.')
    if (!(await (await deps.almacen()).reservar(c.jti))) return malo(res, 'invalid_grant', 'Ese código ya se usó.')
    return emitir(res, c)
  }
  if (b.grant_type === 'refresh_token') {
    const c = verificar(b.refresh_token, 'renovacion')
    if (!c) return malo(res, 'invalid_grant', 'Token de renovación inválido o vencido.')
    if (b.client_id && b.client_id !== c.cid) return malo(res, 'invalid_grant', 'No es de este cliente.')
    return emitir(res, c)
  }
  return malo(res, 'unsupported_grant_type', 'Solo authorization_code y refresh_token.')
}
