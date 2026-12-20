// Servidor MCP de MuMu (POST /api/mcp): Claude ve y maneja tus tareas y hábitos sin abrir la app.
// JSON-RPC 2.0 sobre HTTP sin sesiones. Solo entra quien trae un token de /api/oauth/token.
import { HERRAMIENTAS, ejecutar, listaPublica } from '../_lib/mcp/herramientas.js'
import { verificar, origen, json, cuerpo, correosPermitidos } from '../_lib/mcp/tokens.js'

const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05']
const INSTRUCCIONES = 'Conector de MuMu, la app personal de Aliz (tareas, proyectos, materias de la U y el SENA, hábitos). '
  + 'Fechas AAAA-MM-DD y horas HH:MM en hora de Bogotá. Antes de marcar hábitos de días pasados, confirma con Aliz. No guardes contraseñas ni llaves.'

export const deps = { almacen: async (uid) => (await import('../_lib/mcp/almacen.js')).almacenFirestore(uid) }

function quien(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')
  const c = m && verificar(m[1], 'acceso')
  return c && c.sub && correosPermitidos().includes(String(c.em).toLowerCase()) ? c : null
}

async function responder(msg, st) {
  const { id, method, params = {} } = msg || {}
  const ok = (result) => ({ jsonrpc: '2.0', id, result })
  const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return error(-32600, 'Petición inválida')
  if (id === undefined) return null
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: VERSIONES.includes(params.protocolVersion) ? params.protocolVersion : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mumu', title: 'MuMu', version: '1.0.0' },
        instructions: INSTRUCCIONES,
      })
    case 'ping': return ok({})
    case 'tools/list': return ok({ tools: listaPublica() })
    case 'tools/call':
      if (!HERRAMIENTAS.some((h) => h.name === params.name)) return error(-32602, `Herramienta desconocida: ${params.name}`)
      return ok(await ejecutar(params.name, params.arguments, await st()))
    default: return error(-32601, `Método no soportado: ${method}`)
  }
}

export default async function mcp(req, res) {
  const base = origen(req)
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Usa POST (MCP Streamable HTTP).' }) }
  const c = quien(req)
  if (!c) {
    return json(res, 401, { error: 'invalid_token', error_description: 'Falta un token válido de MuMu.' }, {
      'WWW-Authenticate': `Bearer realm="mumu", resource_metadata="${base}/.well-known/oauth-protected-resource"`,
    })
  }
  let almacen = null
  const st = async () => (almacen ||= await deps.almacen(c.sub))
  const b = cuerpo(req)
  const lote = Array.isArray(b) ? b : [b]
  const salidas = (await Promise.all(lote.map((m) => responder(m, st)))).filter(Boolean)
  if (!salidas.length) { res.statusCode = 202; return res.end() }
  return json(res, 200, Array.isArray(b) ? salidas : salidas[0])
}
