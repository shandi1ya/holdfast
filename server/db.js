/*
 * Storage. Keeps the whole app state in memory (fast) and writes only what changed to a
 * SQLite database file (data/holdfast.db) in one transaction after every change.
 * SQLite ships inside Node.js 22+, so there is nothing to install. If it is missing,
 * it falls back to a single JSON file written atomically.
 */
const fs = require('fs');
const path = require('path');

// Node prints a one-time "experimental" notice for SQLite; it is stable enough for this use.
const origEmit = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  if (String(w && w.message ? w.message : w).includes('SQLite')) return;
  return origEmit.call(process, w, ...rest);
};

const OBJECTS = ['users', 'sessions', 'contracts', 'files', 'reports', 'tokens', 'oauthPending', 'visits'];
const ARRAYS = ['notifications', 'txns', 'outbox'];
const META = ['version', 'clock', 'seq', 'emailQueue'];

function open(dataDir, emptyStore, log) {
  fs.mkdirSync(dataDir, { recursive: true });
  let sqlite = null;
  try { sqlite = require('node:sqlite'); } catch (e) { sqlite = null; }
  const dbFile = path.join(dataDir, 'holdfast.db');
  const legacy = path.join(dataDir, 'db.json');

  if (!sqlite) {
    log('warn', 'SQLite not available in this Node.js version; using a JSON file. Upgrade to Node 22+ for SQLite.');
    let store;
    try { store = JSON.parse(fs.readFileSync(legacy, 'utf8')); } catch (e) { store = emptyStore(); }
    return {
      kind: 'json', file: legacy, store,
      save() { const tmp = legacy + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(store)); fs.renameSync(tmp, legacy); },
      backup(dir) { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, 'holdfast-' + stamp() + '.json'); fs.copyFileSync(legacy, f); return f; },
      close() {}
    };
  }

  const db = new sqlite.DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  db.exec('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, json TEXT NOT NULL, PRIMARY KEY (col, id))');
  db.exec('CREATE TABLE IF NOT EXISTS schema_info (key TEXT PRIMARY KEY, value TEXT)');
  db.prepare('INSERT OR IGNORE INTO schema_info (key, value) VALUES (?, ?)').run('schema', '1');

  const cache = new Map();  // "col/id" -> json string last written
  let ord = 0;
  const ordOf = new Map();

  // ---- load ----
  let store = emptyStore();
  const count = db.prepare('SELECT COUNT(*) AS n FROM docs').get().n;
  if (count === 0 && fs.existsSync(legacy)) {
    try { store = Object.assign(emptyStore(), JSON.parse(fs.readFileSync(legacy, 'utf8'))); log('info', 'Imported existing data from db.json into SQLite'); }
    catch (e) { log('error', 'Could not read old db.json: ' + e.message); }
  } else {
    for (const row of db.prepare('SELECT col, id, ord, json FROM docs ORDER BY col, ord').iterate()) {
      const val = JSON.parse(row.json);
      cache.set(row.col + '/' + row.id, row.json);
      if (row.ord > ord) ord = row.ord;
      if (row.col === 'meta') store[row.id] = val;
      else if (ARRAYS.includes(row.col)) { (store[row.col] = store[row.col] || []).push(val); ordOf.set(row.col + '/' + row.id, row.ord); }
      else (store[row.col] = store[row.col] || {})[row.id] = val;
    }
  }

  const upsert = db.prepare('INSERT INTO docs (col, id, ord, json) VALUES (?, ?, ?, ?) ON CONFLICT(col, id) DO UPDATE SET json = excluded.json');
  const del = db.prepare('DELETE FROM docs WHERE col = ? AND id = ?');

  function save() {
    const seen = new Set();
    const writes = [];
    const visit = (col, id, val) => {
      const key = col + '/' + id;
      seen.add(key);
      const json = JSON.stringify(val);
      if (cache.get(key) !== json) writes.push([col, id, json, key]);
    };
    for (const col of OBJECTS) for (const id of Object.keys(store[col] || {})) visit(col, id, store[col][id]);
    for (const col of ARRAYS) for (const item of store[col] || []) visit(col, String(item.id), item);
    for (const k of META) if (store[k] !== undefined) visit('meta', k, store[k]);
    const gone = [...cache.keys()].filter((k) => !seen.has(k));
    if (!writes.length && !gone.length) return 0;
    db.exec('BEGIN');
    try {
      for (const [col, id, json, key] of writes) {
        let o = ordOf.get(key);
        if (o === undefined) { o = ++ord; ordOf.set(key, o); }
        upsert.run(col, id, o, json);
        cache.set(key, json);
      }
      for (const key of gone) { const i = key.indexOf('/'); del.run(key.slice(0, i), key.slice(i + 1)); cache.delete(key); ordOf.delete(key); }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return writes.length + gone.length;
  }

  function backup(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'holdfast-' + stamp() + '.db');
    if (fs.existsSync(f)) fs.unlinkSync(f);
    db.exec("VACUUM INTO '" + f.replace(/'/g, "''") + "'");
    return f;
  }

  if (count === 0 && fs.existsSync(legacy)) { save(); fs.renameSync(legacy, legacy + '.imported'); }
  return { kind: 'sqlite', file: dbFile, store, save, backup, close() { try { db.close(); } catch (e) { /* already closed */ } } };
}

function stamp() { return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'); }

function pruneBackups(dir, keep) {
  try {
    const files = fs.readdirSync(dir).filter((f) => f.startsWith('holdfast-')).sort();
    files.slice(0, Math.max(0, files.length - keep)).forEach((f) => fs.unlinkSync(path.join(dir, f)));
  } catch (e) { /* no backups yet */ }
}

module.exports = { open, pruneBackups };
