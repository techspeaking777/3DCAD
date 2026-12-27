// Recovery copy: the last model with work in it, kept in this browser's own
// storage (IndexedDB — a project with snapshots is too big for localStorage).
// Written a few seconds after every change, whether or not the project was
// ever saved, so a crashed tab or flat laptop doesn't lose a lesson's work.
// The start screen offers it back as CONTINUE. Never leaves the device.
// Every call fails quietly (private mode / storage blocked → no recovery).
// One copy PER TAB (key 'tab:<id>', id in sessionStorage — kept through a
// reload or the browser's crash restore), so two tabs never overwrite each
// other's work; the newest KEEP copies are kept. 'last' = the old single copy.

const DB = 'retrocad-recovery', STORE = 'kv', LEGACY_KEY = 'last', KEEP = 4

function tabId() {
  try {
    let id = sessionStorage.getItem('retrocad.tabId')
    if (!id) { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('retrocad.tabId', id) }
    return id
  } catch { return 'shared' }
}
const usable = rec => rec && typeof rec.text === 'string' && rec.features > 0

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
  const id = tabId()
  try {
    await run('readwrite', s => s.put({ ...rec, tab: id }, 'tab:' + id))
    // Keep only the newest KEEP tab copies (the legacy one ages out the same way).
    const all = await allRecords()
    for (const r of all.slice(KEEP)) await run('readwrite', s => s.delete(r.key))
  } catch { /* no storage — nothing to do */ }
}

async function allRecords() {
  const [keys, vals] = await Promise.all([run('readonly', s => s.getAllKeys()), run('readonly', s => s.getAll())])
  return keys.map((key, i) => ({ ...vals[i], key }))
    .filter(r => (r.key === LEGACY_KEY || String(r.key).startsWith('tab:')) && usable(r))
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
}

/** Up to two different copies for the start screen: this tab's own first (a
 *  reload / crash restore), else the newest; then the newest OTHER model. */
export async function loadRecoveries() {
  try {
    const all = await allRecords()
    if (!all.length) return []
    const id = tabId()
    const first = all.find(r => r.tab === id) || all[0]
    const other = all.find(r => r !== first && r.text !== first.text)
    return other ? [first, other] : [first]
  } catch { return [] }
}
