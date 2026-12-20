// Almacén del conector: lee y cambia users/{uid}/data/{coleccion} = { items, updatedAt },
// el mismo formato que usa la app. Los cambios van en transacción y la app abierta los recibe en vivo
// (sync.js escucha cada documento), igual que si los hubieras hecho desde otro dispositivo.
import { initDb, secrets } from '../firebase.js'

// Las únicas colecciones que el conector puede tocar. Nada de correo, finanzas, secretos, etc.
export const PERMITIDAS = new Set(['tasks', 'projects', 'subjects', 'habits', 'habitLogs'])

export function almacenFirestore(uid) {
  const ref = async (k) => {
    if (!PERMITIDAS.has(k)) throw new Error(`Colección no permitida: ${k}`)
    return (await initDb()).collection('users').doc(uid).collection('data').doc(k)
  }
  return {
    async leer(k) { const s = await (await ref(k)).get(); return s.exists ? s.data().items : null },
    // fn recibe los items actuales y devuelve { items, resultado }
    async cambiar(k, fn) {
      const db = await initDb(), r = await ref(k)
      return db.runTransaction(async (tx) => {
        const s = await tx.get(r)
        if (!s.exists) throw new Error(`No encontré tus ${k} en MuMu`)
        const { items, resultado } = fn(s.data().items)
        tx.set(r, { items, updatedAt: Date.now() })
        return resultado
      })
    },
    // Códigos de un solo uso: viven en /secrets, que el navegador nunca puede leer.
    async reservar(id) {
      await initDb()
      try { await secrets('_mcp').collection('codigos').doc(String(id)).create({ t: Date.now() }); return true }
      catch (e) { if (e.code === 6 || /already exists/i.test(e.message)) return false; throw e }
    },
  }
}
