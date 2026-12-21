// Firebase es opcional: sin configuración la app funciona en "modo local" (datos en este navegador).
// La configuración web de Firebase NO es secreta (es pública por diseño); la seguridad la dan
// las reglas de Firestore (firestore.rules) y la verificación de tokens en el backend.
let cached = null

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  // En el sitio publicado, Google responde por este mismo dominio (Vercel reenvía /__/auth a Firebase):
  // así entrar con redirección funciona aunque el navegador bloquee ventanas emergentes.
  authDomain: typeof location !== 'undefined' && location.hostname.endsWith('.vercel.app') ? location.host : import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}
export const hasFirebase = () => !!firebaseConfig.apiKey && !!firebaseConfig.projectId

export async function getFirebase() {
  if (!hasFirebase()) return null
  if (cached) return cached
  const [{ initializeApp }, auth, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')])
  const app = initializeApp(firebaseConfig)
  // Caché local de Firestore: sin internet la app lee tus datos guardados y lo que hagas se sube al volver
  let db
  try { db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }) } catch { db = fs.getFirestore(app) }
  cached = { app, auth: auth.getAuth(app), authMod: auth, db, fs }
  return cached
}

export async function signIn() {
  const fb = await getFirebase()
  if (!fb) throw new Error('Firebase no está configurado (mira el README).')
  const provider = new fb.authMod.GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  try { return await fb.authMod.signInWithPopup(fb.auth, provider) }
  catch (e) {
    // Ventana bloqueada: entrar en la misma pestaña (Google vuelve aquí y la sesión se restaura sola)
    if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') return fb.authMod.signInWithRedirect(fb.auth, provider)
    throw e
  }
}
export async function signOut() { const fb = await getFirebase(); if (fb) await fb.authMod.signOut(fb.auth) }
export async function idToken() { const fb = await getFirebase(); return fb?.auth.currentUser ? fb.auth.currentUser.getIdToken() : null }
