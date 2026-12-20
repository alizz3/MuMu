// Firmas del conector MCP (sin librerías): tokens tipo JWT firmados con HMAC-SHA256.
// Llave: MCP_SECRET si existe; si no, se deriva de TOKEN_ENC_KEY (que MuMu ya tiene en Vercel).
// Para desconectar a Claude de golpe: crea o cambia MCP_SECRET en Vercel y vuelve a desplegar.
import { createHmac, createHash, timingSafeEqual, randomBytes } from 'node:crypto'

const b64 = (b) => Buffer.from(b).toString('base64url')
const deB64 = (s) => Buffer.from(s, 'base64url').toString('utf8')

function llave() {
  const propia = process.env.MCP_SECRET || ''
  if (propia.length >= 32) return propia
  const base = process.env.TOKEN_ENC_KEY || ''
  if (base.length < 16) throw new Error('Falta MCP_SECRET (o TOKEN_ENC_KEY) en Vercel')
  return createHmac('sha256', base).update('mumu-mcp-v1').digest('hex')
}
const firma = (datos) => createHmac('sha256', llave()).update(datos).digest('base64url')

// typ: cliente | codigo | acceso | renovacion. ttl en segundos (0 = no vence).
export function firmar(typ, carga, ttl = 0) {
  const ahora = Math.floor(Date.now() / 1000)
  const cuerpo = { ...carga, typ, iat: ahora, jti: randomBytes(12).toString('base64url') }
  if (ttl) cuerpo.exp = ahora + ttl
  const datos = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(cuerpo))}`
  return `${datos}.${firma(datos)}`
}

export function verificar(token, typ) {
  if (typeof token !== 'string') return null
  const p = token.split('.')
  if (p.length !== 3) return null
  const esperada = Buffer.from(firma(`${p[0]}.${p[1]}`)), recibida = Buffer.from(p[2])
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null
  let c
  try { c = JSON.parse(deB64(p[1])) } catch { return null }
  if (c.typ !== typ) return null
  if (c.exp && c.exp < Math.floor(Date.now() / 1000)) return null
  return c
}

export const pkce = (v) => createHash('sha256').update(String(v)).digest('base64url')

// --- utilidades HTTP del conector ---
export function origen(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost'
  const proto = req.headers['x-forwarded-proto'] || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https')
  return `${proto}://${host}`
}
export function json(res, estado, cuerpo, cabeceras = {}) {
  res.statusCode = estado
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  for (const [k, v] of Object.entries(cabeceras)) res.setHeader(k, v)
  res.end(JSON.stringify(cuerpo))
}
export function cuerpo(req) {
  const b = req.body
  if (!b) return {}
  if (typeof b === 'string') { try { return JSON.parse(b) } catch { return Object.fromEntries(new URLSearchParams(b)) } }
  return b
}
// Solo las direcciones de regreso de Claude (web/app) y de Claude Code en este computador.
export function redirectPermitido(uri) {
  if (typeof uri !== 'string' || uri.length > 300) return false
  return /^https:\/\/(claude\.ai|claude\.com)\/api\/mcp\/auth_callback$/.test(uri)
    || /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/[\w\-/]*$/.test(uri)
}
export const correosPermitidos = () => (process.env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
