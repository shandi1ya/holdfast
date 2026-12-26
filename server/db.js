/*
 * Storage. Keeps the whole app state in memory (fast) and writes only what changed to a
 * SQLite database file (data/holdfast.db) in one transaction after every change.
 * SQLite ships inside Node.js 22+, so there is nothing to install. Legacy JSON is imported once. The service requires SQLite.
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
  const sqlite = require('node:sqlite');
  const dbFile = path.join(dataDir, 'holdfast.db');
  const legacy = path.join(dataDir, 'db.json');
  const db = new sqlite.DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
  try { require('./migrations').migrate(db); }
  catch (err) { db.close(); throw err; }
  // Dead letters deliberately exclude addresses, message bodies and login links.
  function deadLetter(id,attempts,reason) {
    db.prepare('INSERT OR REPLACE INTO mail_failures(id,failed_at,attempts,reason) VALUES (?,?,?,?)')
      .run(id,Date.now(),attempts,reason);
    db.exec('DELETE FROM mail_failures WHERE rowid IN (SELECT rowid FROM mail_failures ORDER BY rowid DESC LIMIT -1 OFFSET 500)');
  }
  function failedMail() {
    return db.prepare('SELECT reason,COUNT(*) AS count,MAX(failed_at) AS lastAt FROM mail_failures GROUP BY reason').all();
  }

  const cache = new Map();  // "col/id" -> json string last written
  let ord = 0;
  const ordOf = new Map();

  // ---- load ----
  let store = emptyStore();
  const count = db.prepare('SELECT COUNT(*) AS n FROM docs').get().n;
  if (count === 0 && fs.existsSync(legacy)) {
    try { store = Object.assign(emptyStore(), JSON.parse(fs.readFileSync(legacy, 'utf8'))); log('info', 'Imported existing data from db.json into SQLite'); }
    catch (e) { db.close(); throw new Error('Legacy import failed', { cause: e }); }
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
    let next = ord;
    const staged = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [col, id, json, key] of writes) {
        const o = ordOf.get(key) ?? ++next;
        upsert.run(col, id, o, json);
        staged.push([key, json, o]);
      }
      for (const key of gone) {
        const i = key.indexOf('/');
        del.run(key.slice(0, i), key.slice(i + 1));
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* SQLite may already have rolled back */ }
      throw e;
    }
    // The cache describes only durable rows. Retries must see every uncommitted change.
    ord = next;
    for (const [key, json, o] of staged) { cache.set(key, json); ordOf.set(key, o); }
    for (const key of gone) { cache.delete(key); ordOf.delete(key); }
    return writes.length + gone.length;
  }

  if (count === 0 && fs.existsSync(legacy)) { save(); fs.renameSync(legacy, legacy + '.imported'); }
  const probe = db.prepare("INSERT OR REPLACE INTO schema_info(key,value) VALUES ('lastProbe',?)");
  function checkWrite() { probe.run(String(Date.now())); }
  return { checkWrite, deadLetter, failedMail, kind: 'sqlite', file: dbFile, store, save, close() { try { db.close(); } catch (e) { /* already closed */ } } };
}

module.exports = { open };
