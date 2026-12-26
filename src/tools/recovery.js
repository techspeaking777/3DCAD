// Recovery copy: the last model with work in it, kept in this browser's own
// storage (IndexedDB — a project with snapshots is too big for localStorage).
// Written a few seconds after every change, whether or not the project was
// ever saved, so a crashed tab or flat laptop doesn't lose a lesson's work.
// The start screen offers it back as CONTINUE. Never leaves the device.
// Every call fails quietly (private mode / storage blocked → no recovery).

const DB = 'retrocad-recovery', STORE = 'kv', KEY = 'last'

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run(mode, fn) {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req?.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

/** rec = { text (project file text), name, savedAt (ms), features (count) } */
export async function saveRecovery(rec) {
  try { await run('readwrite', s => s.put(rec, KEY)) } catch { /* no storage — nothing to do */ }
}

export async function loadRecovery() {
  try {
    const rec = await run('readonly', s => s.get(KEY))
    return rec && typeof rec.text === 'string' && rec.features > 0 ? rec : null
  } catch { return null }
}
