// Herramientas del conector MCP de MuMu: lo que Claude puede hacer sin abrir la app.
// Solo tareas, proyectos, materias y hábitos. Nunca: correo, finanzas, secretos ni borrar nada.
import { randomBytes } from 'node:crypto'

const TZ = process.env.APP_TIMEZONE || 'America/Bogota'
const ESTADOS = ['pendiente', 'progreso', 'completada']
const PRIORIDADES = ['alta', 'media', 'baja']
const PESO = { alta: 0, media: 1, baja: 2 }
const SECRETO = /(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(password|contraseña|clave|api[_-]?key|token)\s*[:=]\s*\S{6,})/i

export class ErrorUso extends Error {}
const falla = (m) => { throw new ErrorUso(m) }

export const hoy = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const masDias = (n) => hoy(new Date(Date.now() + n * 864e5))
const ahoraHM = () => new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
const nuevoId = (p) => `${p}_${randomBytes(4).toString('hex').slice(0, 6)}${Date.now().toString(36).slice(-3)}`
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const esHora = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

function texto(v, max, campo, { obligatorio = false } = {}) {
  if (v === undefined || v === null || v === '') { if (obligatorio) falla(`Falta "${campo}".`); return null }
  const t = String(v).trim()
  if (obligatorio && !t) falla(`Falta "${campo}".`)
  if (t.length > max) falla(`"${campo}" pasa de ${max} caracteres.`)
  if (SECRETO.test(t)) falla(`"${campo}" parece una contraseña o llave: no la guardes en MuMu.`)
  return t
}
const deLista = (v, lista, campo) => {
  if (v === undefined || v === null || v === '') return null
  if (!lista.includes(v)) falla(`"${campo}" debe ser uno de: ${lista.join(', ')}.`)
  return v
}
const fecha = (v, campo) => (v === null || v === '' ? null : esFecha(v) ? v : falla(`"${campo}" debe ser AAAA-MM-DD.`))
const hora = (v, campo) => (v === null || v === '' ? null : esHora(v) ? v : falla(`"${campo}" debe ser HH:MM (24 h).`))

const abierta = (t) => t.status !== 'completada' && t.status !== 'cancelada'
const visible = (t) => !t.demo
const ordenar = (a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')) || String(a.dueTime || '99').localeCompare(String(b.dueTime || '99')) || (PESO[a.priority] ?? 1) - (PESO[b.priority] ?? 1)

async function contexto(st) {
  const [projects, subjects] = await Promise.all([st.leer('projects'), st.leer('subjects')])
  return { proyectos: new Map((projects || []).map((p) => [p.id, p.name])), materias: new Map((subjects || []).map((s) => [s.id, s.short || s.name])) }
}
const resumen = (t, cx) => ({
  id: t.id, titulo: t.title, estado: t.status, prioridad: t.priority || 'media',
  vence: t.due || null, hora: t.dueTime || null, atrasada: !!(t.due && abierta(t) && t.due < hoy()),
  proyecto: t.projectId ? (cx.proyectos.get(t.projectId) || t.projectId) : null,
  materia: t.subjectId ? (cx.materias.get(t.subjectId) || t.subjectId) : null,
  subtareas: t.subtasks?.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}` : null,
})

async function tareas(st) { return ((await st.leer('tasks')) || []).filter(visible) }
async function existe(st, k, id, nombre) {
  if (!id) return null
  if (!((await st.leer(k)) || []).some((x) => x.id === id)) falla(`No existe ${nombre} ${id}. Usa listar_${k === 'projects' ? 'proyectos' : 'materias'}.`)
  return id
}

export const HERRAMIENTAS = [
  {
    name: 'resumen_del_dia',
    title: 'Resumen del día en MuMu',
    description: 'Lo de hoy en MuMu (la app personal de Aliz): tareas atrasadas, las que vencen hoy (con hora), las en progreso, lo que viene en 7 días y los hábitos de hoy. Úsala cuando pregunte qué tiene o qué hacer ahora.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async run(_a, st) {
      const [ts, cx, habits, logs] = await Promise.all([tareas(st), contexto(st), st.leer('habits'), st.leer('habitLogs')])
      const h = hoy(), semana = masDias(7)
      const ab = ts.filter(abierta).sort(ordenar).map((t) => resumen(t, cx))
      return {
        hoy: h, hora: ahoraHM(),
        atrasadas: ab.filter((t) => t.atrasada),
        vencen_hoy: ab.filter((t) => t.vence === h),
        en_progreso: ab.filter((t) => t.estado === 'progreso' && t.vence !== h && !t.atrasada),
        proximos_7_dias: ab.filter((t) => t.vence > h && t.vence <= semana),
        habitos_hoy: (habits || []).map((x) => ({ id: x.id, nombre: x.name, cuando: x.when || null, hecho: !!logs?.[x.id]?.[h]?.done })),
      }
    },
  },
  {
    name: 'listar_tareas',
    title: 'Listar tareas de MuMu',
    description: 'Tareas de MuMu ordenadas por fecha. Por defecto las pendientes.',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        vista: { type: 'string', enum: ['pendientes', 'hoy', 'semana', 'atrasadas', 'hechas', 'todas'] },
        buscar: { type: 'string', description: 'Texto en título o notas' },
        proyecto_id: { type: 'string' }, materia_id: { type: 'string' },
        limite: { type: 'integer', minimum: 1, maximum: 200, description: '60 por defecto' },
      },
    },
    annotations: { readOnlyHint: true },
    async run(a, st) {
      const [ts, cx] = await Promise.all([tareas(st), contexto(st)])
      const h = hoy(), sem = masDias(7), q = String(a.buscar || '').toLowerCase()
      const vista = {
        pendientes: abierta, hoy: (t) => abierta(t) && t.due === h, semana: (t) => abierta(t) && t.due && t.due <= sem,
        atrasadas: (t) => abierta(t) && t.due && t.due < h, hechas: (t) => t.status === 'completada', todas: () => true,
      }[a.vista || 'pendientes'] || abierta
      const lista = ts.filter(vista)
        .filter((t) => !a.proyecto_id || t.projectId === a.proyecto_id)
        .filter((t) => !a.materia_id || t.subjectId === a.materia_id)
        .filter((t) => !q || `${t.title} ${t.notes || ''}`.toLowerCase().includes(q))
      if (a.vista === 'hechas') lista.sort((x, y) => String(y.completedAt || '').localeCompare(String(x.completedAt || '')))
      else lista.sort(ordenar)
      return lista.slice(0, Math.min(Number(a.limite) || 60, 200)).map((t) => resumen(t, cx))
    },
  },
  {
    name: 'ver_tarea',
    title: 'Ver una tarea de MuMu',
    description: 'Detalle de una tarea: notas, enlace, subtareas (con su id) y etiquetas.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' } } },
    annotations: { readOnlyHint: true },
    async run(a, st) {
      const [ts, cx] = await Promise.all([tareas(st), contexto(st)])
      const t = ts.find((x) => x.id === a.id) || falla(`No existe la tarea ${a.id}.`)
      return { ...resumen(t, cx), notas: t.notes || '', enlace: t.link || null, etiquetas: t.tags || [], minutos: t.estimate || null, hecha_el: t.completedAt || null, subtareas: (t.subtasks || []).map((s) => ({ id: s.id, titulo: s.title, hecha: !!s.done })) }
    },
  },
  {
    name: 'crear_tarea',
    title: 'Crear tarea en MuMu',
    description: "Crea una tarea en MuMu (también llega a Google Tasks cuando se abre la app). Úsala cuando Aliz diga 'anótame', 'agrégame', 'recuérdame hacer'. Fechas AAAA-MM-DD y horas HH:MM, hora de Bogotá.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['titulo'],
      properties: {
        titulo: { type: 'string', maxLength: 200 },
        notas: { type: 'string', maxLength: 5000 },
        prioridad: { type: 'string', enum: PRIORIDADES },
        vence: { type: 'string', description: 'AAAA-MM-DD' },
        hora: { type: 'string', description: 'HH:MM, hora límite' },
        proyecto_id: { type: 'string', description: 'de listar_proyectos' },
        materia_id: { type: 'string', description: 'de listar_materias' },
        subtareas: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 40 },
        enlace: { type: 'string', maxLength: 500 },
        minutos: { type: 'integer', minimum: 5, maximum: 600, description: 'Duración estimada (30 por defecto)' },
      },
    },
    async run(a, st) {
      const t = {
        id: nuevoId('t'), title: texto(a.titulo, 200, 'titulo', { obligatorio: true }), status: 'pendiente',
        priority: deLista(a.prioridad, PRIORIDADES, 'prioridad') || 'media', tags: [],
        subtasks: (a.subtareas || []).slice(0, 40).map((s, i) => ({ id: nuevoId('st'), title: texto(s, 200, `subtareas[${i}]`, { obligatorio: true }), done: false })),
        notes: texto(a.notas, 5000, 'notas') || '', postponed: 0, createdAt: hoy(), source: 'claude',
        estimate: Number(a.minutos) || 30, category: a.materia_id ? 'universidad' : 'personal',
        due: a.vence ? fecha(a.vence, 'vence') : null,
      }
      if (a.hora) { if (!t.due) falla('Para poner hora necesito también la fecha (vence).'); t.dueTime = hora(a.hora, 'hora') }
      if (a.enlace) { const l = texto(a.enlace, 500, 'enlace'); if (!/^https?:\/\//.test(l)) falla('"enlace" debe empezar por http(s)://'); t.link = l }
      if (a.proyecto_id) t.projectId = await existe(st, 'projects', a.proyecto_id, 'el proyecto')
      if (a.materia_id) t.subjectId = await existe(st, 'subjects', a.materia_id, 'la materia')
      await st.cambiar('tasks', (items) => ({ items: [t, ...items] }))
      return { id: t.id, titulo: t.title, vence: t.due, hora: t.dueTime || null, prioridad: t.priority }
    },
  },
  {
    name: 'actualizar_tarea',
    title: 'Actualizar tarea de MuMu',
    description: "Cambia una tarea: estado ('completada' para marcarla hecha, 'progreso', o 'pendiente' para reabrirla), fecha, hora, prioridad, título o notas; agrega subtareas o marca subtareas hechas. No borra.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: {
        id: { type: 'string' },
        estado: { type: 'string', enum: ESTADOS },
        prioridad: { type: 'string', enum: PRIORIDADES },
        vence: { type: ['string', 'null'], description: 'AAAA-MM-DD o null para quitarla' },
        hora: { type: ['string', 'null'], description: 'HH:MM o null' },
        titulo: { type: 'string', maxLength: 200 },
        notas: { type: 'string', maxLength: 5000 },
        agregar_subtareas: { type: 'array', items: { type: 'string', maxLength: 200 } },
        marcar_subtareas: { type: 'array', items: { type: 'string' }, description: 'ids de subtareas (de ver_tarea) que quedan hechas' },
      },
    },
    async run(a, st) {
      const c = {}
      if (a.estado !== undefined) c.status = deLista(a.estado, ESTADOS, 'estado')
      if (a.prioridad !== undefined) c.priority = deLista(a.prioridad, PRIORIDADES, 'prioridad')
      if (a.vence !== undefined) c.due = fecha(a.vence, 'vence')
      if (a.hora !== undefined) c.dueTime = hora(a.hora, 'hora')
      if (a.titulo !== undefined) c.title = texto(a.titulo, 200, 'titulo', { obligatorio: true })
      if (a.notas !== undefined) c.notes = texto(a.notas, 5000, 'notas') || ''
      const nuevas = (a.agregar_subtareas || []).map((s, i) => ({ id: nuevoId('st'), title: texto(s, 200, `agregar_subtareas[${i}]`, { obligatorio: true }), done: false }))
      if (!Object.keys(c).length && !nuevas.length && !a.marcar_subtareas?.length) falla('No dijiste qué cambiar.')
      return st.cambiar('tasks', (items) => {
        const i = items.findIndex((x) => x.id === a.id)
        if (i < 0 || items[i].demo) falla(`No existe la tarea ${a.id}.`)
        const t = { ...items[i], ...c }
        if (c.status === 'completada' && items[i].status !== 'completada') t.completedAt = hoy()
        if (c.status && c.status !== 'completada') t.completedAt = null
        if (c.due === null) t.dueTime = null
        if (t.dueTime && !t.due) falla('Para poner hora necesito también la fecha (vence).')
        let subs = [...(t.subtasks || [])]
        for (const sid of a.marcar_subtareas || []) {
          const j = subs.findIndex((s) => s.id === sid)
          if (j < 0) falla(`No hay subtarea ${sid}. Mira los ids con ver_tarea.`)
          subs[j] = { ...subs[j], done: true }
        }
        subs = [...subs, ...nuevas]
        if (subs.length > 60) falla('Demasiadas subtareas.')
        t.subtasks = subs
        const out = [...items]; out[i] = t
        return { items: out, resultado: { id: t.id, titulo: t.title, estado: t.status, vence: t.due || null, hora: t.dueTime || null, subtareas: `${subs.filter((s) => s.done).length}/${subs.length}` } }
      })
    },
  },
  {
    name: 'listar_proyectos',
    title: 'Listar proyectos de MuMu',
    description: 'Proyectos de MuMu con su avance (tareas hechas / total) y cuántas faltan.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { todos: { type: 'boolean', description: 'true para incluir los completados' } } },
    annotations: { readOnlyHint: true },
    async run(a, st) {
      const [ps, subs, ts] = await Promise.all([st.leer('projects'), st.leer('subjects'), tareas(st)])
      return (ps || []).filter((p) => !p.demo && (a.todos || p.status !== 'completado')).map((p) => {
        const mats = new Set((subs || []).filter((s) => s.projectId === p.id).map((s) => s.id))
        const suyas = ts.filter((t) => (t.projectId === p.id || (t.subjectId && mats.has(t.subjectId))) && t.status !== 'cancelada')
        const hechas = suyas.filter((t) => t.status === 'completada').length
        return { id: p.id, nombre: p.name, estado: p.status, area: p.area || null, vence: p.due || null, avance: suyas.length ? Math.round((hechas / suyas.length) * 100) : 0, faltan: suyas.length - hechas }
      })
    },
  },
  {
    name: 'listar_materias',
    title: 'Listar materias de MuMu',
    description: 'Materias (U. Tolima, SENA, Classroom…) para asociar tareas de estudio.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true },
    async run(_a, st) {
      return ((await st.leer('subjects')) || []).filter((s) => !s.demo).map((s) => ({ id: s.id, nombre: s.name, corto: s.short || null, institucion: s.institution || null }))
    },
  },
  {
    name: 'listar_habitos',
    title: 'Hábitos de MuMu',
    description: 'Hábitos con si ya están hechos hoy y cuántos días van esta semana (de lunes a hoy).',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true },
    async run(_a, st) {
      const [hs, logs] = await Promise.all([st.leer('habits'), st.leer('habitLogs')])
      const h = hoy(), dow = (new Date(`${h}T12:00:00Z`).getUTCDay() + 6) % 7
      const dias = Array.from({ length: dow + 1 }, (_, i) => masDias(-i))
      return (hs || []).filter((x) => !x.demo).map((x) => ({ id: x.id, nombre: x.name, cuando: x.when || null, meta_semana: x.target || null, hecho_hoy: !!logs?.[x.id]?.[h]?.done, esta_semana: dias.filter((d) => logs?.[x.id]?.[d]?.done).length }))
    },
  },
  {
    name: 'marcar_habito',
    title: 'Marcar hábito en MuMu',
    description: "Marca (o desmarca) un hábito como hecho en un día. Por defecto hoy. Úsala cuando Aliz diga 'ya hice ejercicio' o 'el lunes sí leí'. Si no es claro qué día, pregúntale antes.",
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: { id: { type: 'string' }, fecha: { type: 'string', description: 'AAAA-MM-DD (hoy por defecto)' }, hecho: { type: 'boolean', description: 'false para desmarcar' }, nota: { type: 'string', maxLength: 300 } },
    },
    async run(a, st) {
      const habits = (await st.leer('habits')) || []
      const hab = habits.find((x) => x.id === a.id) || falla(`No existe el hábito ${a.id}. Usa listar_habitos.`)
      const dia = a.fecha ? fecha(a.fecha, 'fecha') : hoy()
      if (dia > hoy()) falla('No se puede marcar un día que no ha llegado.')
      const nota = texto(a.nota, 300, 'nota') || ''
      const hecho = a.hecho !== false
      await st.cambiar('habitLogs', (logs) => {
        const out = { ...(logs || {}) }
        const suyo = { ...(out[hab.id] || {}) }
        if (hecho) suyo[dia] = { done: true, note: nota, at: dia === hoy() ? ahoraHM() : '12:00' }
        else delete suyo[dia]
        out[hab.id] = suyo
        return { items: out }
      })
      return { habito: hab.name, fecha: dia, hecho }
    },
  },
]

export async function ejecutar(nombre, args, st) {
  const h = HERRAMIENTAS.find((x) => x.name === nombre)
  if (!h) return { content: [{ type: 'text', text: `No conozco la herramienta "${nombre}".` }], isError: true }
  try {
    const r = await h.run(args || {}, st)
    return { content: [{ type: 'text', text: JSON.stringify(r, null, 2) }], structuredContent: Array.isArray(r) ? { items: r } : r }
  } catch (e) {
    if (e instanceof ErrorUso) return { content: [{ type: 'text', text: e.message }], isError: true }
    console.error('[mcp] herramienta', nombre, String(e?.message).slice(0, 160))
    return { content: [{ type: 'text', text: 'Error interno del servidor al usar la herramienta.' }], isError: true }
  }
}
export const listaPublica = () => HERRAMIENTAS.map(({ run, ...h }) => h)
