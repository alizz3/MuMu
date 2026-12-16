<script setup>
// Evidencias SENA: tablero de todas las evidencias del tecnólogo, por fase y competencia.
// Los datos NO viven en el código (el repo es público): se cargan desde el archivo que arma
// el script del PC (mumu_sena.json) y quedan en tus datos de MuMu (state.sena).
import { computed, ref } from 'vue'
import { state } from '../store'
import { toast } from '../engine/game'
import { Icon } from '../components/ui'

if (state.sena === undefined) state.sena = null
const data = computed(() => state.sena)
const EV = computed(() => data.value?.evidencias || [])

const EST = {
  A: { txt: 'Calificada · A', corto: 'A', tono: 'a' },
  D: { txt: 'Calificada · D', corto: 'D', tono: 'd' },
  entregada: { txt: 'Entregada · sin calificar', corto: 'Sin calificar', tono: 'lav' },
  borrador: { txt: 'Borrador sin enviar', corto: 'Borrador', tono: 'warn' },
  pendiente: { txt: 'Pendiente · abierta', corto: 'Abierta', tono: 'pink' },
  cerrada: { txt: 'No entregada · cerrada', corto: 'Cerrada', tono: 'gray' },
}
const ORDEN = ['A', 'entregada', 'pendiente', 'borrador', 'cerrada', 'D']
const MOD = { assign: 'Evidencia', quiz: 'Cuestionario', forum: 'Foro' }
const clave = (e) => (e.estado === 'calificada' ? e.nota : e.estado)
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
function fecha(iso, hora = true) {
  if (!iso) return ''
  const [d, t] = iso.split('T'); const [a, m, dd] = d.split('-')
  return `${+dd} ${MESES[+m - 1]} ${a}` + (hora && t ? `, ${t}` : '')
}
const dias = (iso) => (iso ? Math.ceil((new Date(iso) - new Date()) / 864e5) : null)
const zajuna = (e) => `https://zajuna.sena.edu.co/zajuna/mod/${e.mod}/view.php?id=${e.cmid}`
const leido = computed(() => { const d = data.value?.leidoEnZajuna; if (!d) return ''; const x = new Date(d); return `${x.getDate()} ${MESES[x.getMonth()]} ${x.getFullYear()}, ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}` })

const cuenta = computed(() => { const c = {}; EV.value.forEach((e) => { const k = clave(e); c[k] = (c[k] || 0) + 1 }); return c })
const listas = computed(() => (cuenta.value.A || 0) + (cuenta.value.entregada || 0))
const abiertas = computed(() => EV.value.filter((e) => e.estado === 'pendiente' || e.estado === 'borrador').sort((a, b) => (a.cierre || '9999').localeCompare(b.cierre || '9999')))
function cuando(e) {
  if (!e.cierre) return 'Sin fecha'
  const d = dias(e.cierre)
  return d < 0 ? `Venció ${fecha(e.cierre, false)}` : d === 0 ? 'Vence hoy' : `Vence en ${d} día${d === 1 ? '' : 's'}`
}

// Filtros (se recuerdan)
const filtro = computed({ get: () => state.settings.senaFiltro || '', set: (v) => (state.settings.senaFiltro = v) })
const q = ref('')
const sinTilde = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const visibles = computed(() => EV.value.filter((e) =>
  (!filtro.value || clave(e) === filtro.value) &&
  (!q.value.trim() || sinTilde(`${e.nombre} ${e.codigo} ${e.compCorto} ${e.compNombre} ${e.cmid}`).includes(sinTilde(q.value.trim())))))
const fases = computed(() => {
  const out = []
  ;[...new Set(EV.value.map((e) => e.fase))].forEach((f) => {
    const de = visibles.value.filter((e) => e.fase === f)
    if (!de.length) return
    const comps = [...new Set(de.map((e) => e.comp))].map((c) => {
      const v = de.filter((e) => e.comp === c); const cc = {}
      v.forEach((e) => { const k = clave(e); cc[k] = (cc[k] || 0) + 1 })
      return { c, nombre: v[0].compCorto, v, cc, accion: v.some((e) => e.estado === 'pendiente' || e.estado === 'borrador') }
    })
    out.push({ f, n: de.length, comps })
  })
  return out
})
const filtrando = computed(() => !!filtro.value || !!q.value.trim())
const plegado = computed(() => (state.settings.senaPlegado ||= {}))
const abierto = (fa, co) => filtrando.value || (plegado.value[fa + co] ?? co.accion)
function alternar(fa, co) { plegado.value[fa + co.c] = !abierto(fa, co) }
// Cuánto tarde se entregó (cierre vs. última modificación; coincide con lo que dice Zajuna)
function tarde(e) {
  const h = e.horasTarde
  if (h == null) return ''
  if (h === 0) return 'Entregada a tiempo'
  if (h < 24) return `Entregada ${h} h tarde`
  const d = Math.floor(h / 24)
  return `Entregada ${d} día${d === 1 ? '' : 's'} tarde`
}
function pie(e) {
  if (tarde(e)) return tarde(e)
  if (e.estado === 'calificada') return e.mod === 'assign' ? 'Con nota del grupo' : 'Con nota'
  return e.cierre ? `Cierre ${fecha(e.cierre, false)}` : 'Sin fecha de cierre'
}

// Detalle
const sel = ref(null)
const det = computed(() => EV.value.find((e) => e.cmid === sel.value))
// Ruta de la carpeta en el PC (la raíz viene en el archivo, no en el código)
const rutaPC = (e) => decodeURIComponent(String(data.value?.raizLocal || '').replace(/^file:\/\/\/?/, '')).replaceAll('/', '\\') + '\\' + e.carpeta.replaceAll('/', '\\')
async function copiar(t) { try { await navigator.clipboard.writeText(t); toast('Copiado') } catch { toast(t) } }

// Cargar el archivo del PC
const archivo = ref(null)
async function cargar(ev) {
  const f = ev.target.files?.[0]; ev.target.value = ''
  if (!f) return
  try {
    const j = JSON.parse(await f.text())
    if (!Array.isArray(j.evidencias) || !j.evidencias.length || !j.evidencias.every((e) => e.cmid && e.estado)) throw new Error('formato')
    state.sena = j
    toast(`Listo: ${j.evidencias.length} evidencias al día`)
  } catch { toast('Ese archivo no es el de evidencias (mumu_sena.json)') }
}
</script>

<template>
  <div class="stack sena">
    <input ref="archivo" type="file" accept="application/json,.json" hidden @change="cargar" />

    <div v-if="!data" class="card empty">
      <Icon name="cap" :size="28" />
      <b>Tus evidencias del SENA</b>
      <span class="tiny muted">Carga el archivo <code>mumu_sena.json</code> que arma el tablero de tu PC. Se guarda en tu MuMu y lo ves también en el celular.</span>
      <button class="btn primary sm" @click="archivo.click()"><Icon name="download" :size="14" />Cargar archivo</button>
    </div>

    <template v-else>
      <div class="row between wrap" style="gap:8px">
        <p class="small muted" style="margin:0"><template v-if="data.ficha">Ficha {{ data.ficha }} · </template>Leído en Zajuna: {{ leido }}</p>
        <button class="btn sm ghost" @click="archivo.click()"><Icon name="refresh" :size="14" />Actualizar</button>
      </div>

      <div class="kpis">
        <button class="card kpi2" :class="{ on: !filtro }" @click="filtro = ''"><b>{{ EV.length }}</b><span class="tiny muted">Todas</span></button>
        <button v-for="k in ORDEN.filter((x) => cuenta[x])" :key="k" class="card kpi2" :class="['t-' + EST[k].tono, { on: filtro === k }]" @click="filtro = filtro === k ? '' : k"><b>{{ cuenta[k] }}</b><span class="tiny muted">{{ EST[k].txt }}</span></button>
      </div>
      <div class="barra" role="img" :aria-label="`${listas} de ${EV.length} con A o entregadas`">
        <span v-for="k in ORDEN.filter((x) => cuenta[x])" :key="k" :class="'t-' + EST[k].tono" :style="{ width: (cuenta[k] / EV.length * 100) + '%' }"></span>
      </div>
      <p class="tiny muted" style="margin:-4px 0 0">{{ listas }} de {{ EV.length }} ya tienen A o están entregadas ({{ Math.round(listas / EV.length * 100) }} %).</p>

      <section v-if="abiertas.length" class="card">
        <h3 class="wi"><Icon name="bell" :size="16" />Abiertas: todavía puedes entregarlas ({{ abiertas.length }})</h3>
        <button v-for="e in abiertas" :key="e.cmid" class="lrow" @click="sel = e.cmid">
          <span class="dot"></span>
          <span class="grow" style="min-width:0"><span class="small b" style="display:block">{{ e.nombre }}</span><span class="tiny muted">{{ cuando(e) }} · {{ e.compCorto }}{{ e.mod === 'forum' ? ' · foro: revisa si ya participaste' : '' }}</span></span>
          <Icon name="chev" :size="14" class="muted" />
        </button>
      </section>

      <div class="srch"><Icon name="search" :size="16" class="muted" /><input v-model="q" class="input" type="search" placeholder="Buscar por nombre, código o competencia" aria-label="Buscar evidencia" /></div>

      <section v-for="fa in fases" :key="fa.f" class="stack" style="gap:8px">
        <h2 class="fase">{{ fa.f }} <span class="tiny muted">{{ fa.n }}</span></h2>
        <div v-for="co in fa.comps" :key="co.c" class="card comp">
          <button class="chead" :aria-expanded="abierto(fa.f, co)" @click="alternar(fa.f, co)">
            <Icon name="chev" :size="14" class="muted rot" :class="{ open: abierto(fa.f, co) }" />
            <b class="small">{{ co.nombre }}</b>
            <span class="tiny muted">{{ co.c === 'IND' ? '' : co.c }}</span>
            <span class="mini"><span v-for="k in ORDEN.filter((x) => co.cc[x])" :key="k" class="chip-st" :class="'t-' + EST[k].tono">{{ co.cc[k] }} {{ EST[k].corto }}</span></span>
          </button>
          <div v-if="abierto(fa.f, co)" class="rejilla">
            <button v-for="e in co.v" :key="e.cmid" class="ev" :class="'b-' + EST[clave(e)].tono" @click="sel = e.cmid">
              <span class="tiny muted row between"><span>{{ e.codigo }}</span><span>{{ MOD[e.mod] }}</span></span>
              <span class="small nom">{{ e.nombre }}</span>
              <span class="row between tiny muted" style="gap:6px"><span>{{ pie(e) }}</span><span class="chip-st" :class="'t-' + EST[clave(e)].tono">{{ EST[clave(e)].corto }}</span></span>
            </button>
          </div>
        </div>
      </section>
      <div v-if="!fases.length" class="card empty"><Icon name="search" :size="24" /><b>Nada con ese filtro</b></div>
    </template>

    <div v-if="det" class="pv" role="dialog" aria-modal="true" :aria-label="det.nombre" @click.self="sel = null">
      <div class="pbox">
        <div class="row between" style="align-items:flex-start;gap:8px">
          <div style="min-width:0"><div class="tiny muted">{{ det.codigo }} · {{ MOD[det.mod] || det.tipo }}</div><h2 style="margin:2px 0 6px;font-size:18px">{{ det.nombre }}</h2>
            <span class="chip-st" :class="'t-' + EST[clave(det)].tono">{{ EST[clave(det)].txt }}</span>
            <span v-if="det.abierta && det.estado !== 'pendiente'" class="chip-st t-pink" style="margin-left:6px">Aún acepta cambios</span>
          </div>
          <button class="iconbtn" aria-label="Cerrar" @click="sel = null"><Icon name="x" :size="18" /></button>
        </div>
        <div class="row wrap" style="gap:6px">
          <a class="btn sm primary" :href="zajuna(det)" target="_blank" rel="noopener">Abrir en Zajuna ↗</a>
          <a v-if="det.drive" class="btn sm ghost" :href="det.drive" target="_blank" rel="noopener">Carpeta en Drive ↗</a>
        </div>
        <dl class="dl">
          <dt>Competencia</dt><dd>{{ det.compCorto }}<template v-if="det.comp !== 'IND'"> · {{ det.comp }}</template><div class="tiny muted">{{ det.compNombre }}</div></dd>
          <dt>Fase</dt><dd>{{ det.fase }}<div v-if="det.proyecto" class="tiny muted">{{ det.proyecto }} · {{ det.guia }}</div></dd>
          <template v-if="det.apertura"><dt>Apertura</dt><dd>{{ fecha(det.apertura) }}</dd></template>
          <dt>Cierre</dt><dd>{{ det.cierre ? fecha(det.cierre) : 'Sin fecha' }}<span v-if="det.estado === 'pendiente' && det.cierre" class="tiny muted"> · {{ cuando(det) }}</span></dd>
          <template v-if="det.entrega"><dt>Entrega</dt><dd><b v-if="tarde(det)" style="display:block">{{ tarde(det) }}</b>{{ det.entrega }}</dd></template>
          <dt>Calificación</dt><dd><b v-if="det.nota">{{ det.nota }}</b><template v-else>{{ det.estadoCalif || 'Sin calificar' }}</template></dd>
          <template v-if="det.ultimaMod"><dt>Última modificación</dt><dd>{{ fecha(det.ultimaMod) }}</dd></template>
          <template v-if="det.intento"><dt>Intento</dt><dd>{{ det.intento }}</dd></template>
          <template v-if="det.grupo"><dt>Grupo</dt><dd>{{ det.grupo }}</dd></template>
          <dt>Id en Zajuna</dt><dd>{{ det.cmid }}</dd>
        </dl>
        <div v-if="det.archivos?.length"><h3 class="sub">Archivo entregado</h3><ul class="ul"><li v-for="a in det.archivos" :key="a" class="small">{{ a }}</li></ul></div>
        <div v-if="det.carpeta"><h3 class="sub">En tu PC</h3>
          <button class="btn sm ghost" @click="copiar(rutaPC(det))"><Icon name="copy" :size="14" />Copiar ruta</button>
          <ul class="ul"><li v-for="a in det.archivosLocales" :key="a" class="small">{{ a }}</li></ul></div>
        <div v-if="det.retro"><h3 class="sub">Retroalimentación</h3><p class="small retro">{{ det.retro }}</p></div>
        <div v-if="det.notas?.length"><h3 class="sub">Notas de la bitácora</h3><ul class="ul"><li v-for="(n, i) in det.notas" :key="i" class="tiny">{{ n }}</li></ul></div>
        <p v-if="det.estado === 'calificada' && !det.archivos?.length && det.mod === 'assign'" class="tiny aviso">Tiene nota sin archivo tuyo: se aprobó con la entrega del grupo o por otra vía. No hay que tocarla.</p>
        <p v-if="det.estado === 'pendiente' && det.mod === 'forum'" class="tiny aviso">Los foros no muestran si ya participaste: revísalo en Zajuna.</p>
        <p v-if="det.estado === 'cerrada'" class="tiny aviso">Ya no recibe entregas: hay que pedirle al instructor que la habilite.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
.kpi2 { display: flex; flex-direction: column; gap: 2px; padding: 12px; text-align: left; font: inherit; color: inherit; cursor: pointer; border: 1px solid transparent; }
.kpi2 b { font-size: 22px; }
.kpi2.on { border-color: var(--pink-300); background: var(--pink-50); }
.barra { display: flex; height: 8px; border-radius: 99px; overflow: hidden; background: var(--track); }
.barra span { display: block; height: 100%; }
.barra .t-a { background: var(--lav-700); } .barra .t-lav { background: var(--lav-300); } .barra .t-pink { background: var(--pink-300); }
.barra .t-warn { background: var(--warn); } .barra .t-gray { background: var(--line); } .barra .t-d { background: var(--danger); }
.lrow { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 0; border: 0; border-bottom: 1px solid var(--line); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: var(--pink-500); }
.srch { display: flex; align-items: center; gap: 8px; } .srch .input { flex: 1; }
.fase { font-size: 17px; margin: 8px 0 0; display: flex; gap: 8px; align-items: baseline; }
.comp { padding: 0; overflow: hidden; }
.chead { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; width: 100%; padding: 12px 14px; border: 0; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.rot { transition: transform .15s; } .rot.open { transform: rotate(90deg); }
.mini { display: flex; gap: 4px; flex-wrap: wrap; margin-left: auto; }
.rejilla { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; padding: 0 12px 12px; }
.ev { display: grid; gap: 4px; text-align: left; padding: 10px 12px; border-radius: var(--r-sm); border: 1px solid var(--line); border-left: 5px solid var(--line); background: var(--surface-2); font: inherit; color: inherit; cursor: pointer; }
.ev:hover { border-color: var(--pink-300); }
.ev .nom { font-weight: 500; line-height: 1.35; }
.b-a { border-left-color: var(--lav-700); } .b-lav { border-left-color: var(--lav-300); } .b-pink { border-left-color: var(--pink-500); }
.b-warn { border-left-color: var(--warn); } .b-d { border-left-color: var(--danger); } .b-gray { border-left-color: var(--line); }
.chip-st { font-size: 11.5px; font-weight: 600; padding: 2px 9px; border-radius: 999px; white-space: nowrap; background: var(--lav-100); color: var(--lav-700); }
.chip-st.t-a { background: var(--lav-700); color: #fff; } .chip-st.t-pink { background: var(--pink-100); color: var(--pink-700); }
.chip-st.t-warn { background: color-mix(in srgb, var(--warn) 18%, var(--surface)); color: var(--warn); }
.chip-st.t-d { background: color-mix(in srgb, var(--danger) 16%, var(--surface)); color: var(--danger); }
.chip-st.t-gray { background: var(--surface-3); color: var(--muted); }
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px; padding: 24px 16px; color: var(--muted); } .empty b { color: var(--ink); }
.pv { position: fixed; inset: 0; z-index: 80; background: rgba(20, 12, 24, .5); display: grid; place-items: center; padding: 12px; }
.pbox { width: min(560px, 100%); max-height: 92dvh; overflow-y: auto; background: var(--surface); border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.dl { display: grid; grid-template-columns: 118px 1fr; gap: 6px 10px; margin: 0; font-size: 13.5px; }
.dl dt { color: var(--muted); font-size: 12.5px; } .dl dd { margin: 0; }
.sub { font-size: 13.5px; margin: 4px 0; }
.ul { margin: 4px 0 0; padding-left: 18px; }
.retro { background: var(--surface-3); border-radius: 12px; padding: 8px 10px; margin: 0; }
.aviso { background: var(--pink-50); color: var(--pink-700); border-radius: 12px; padding: 8px 10px; margin: 0; }
code { font-size: 12px; background: var(--lav-100); padding: 1px 5px; border-radius: 5px; }
@media (max-width: 520px) { .dl { grid-template-columns: 1fr; } .dl dt { margin-top: 6px; } }
</style>
