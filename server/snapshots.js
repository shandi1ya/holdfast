// Snapshot work runs in a worker. Publish the database last, after verifying all referenced files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const { isMainThread, workerData, parentPort } = require('node:worker_threads');

function references(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Database integrity check failed');
    if (!db.prepare("SELECT 1 FROM schema_info WHERE key='schema'").get()) throw new Error('Missing Holdfast schema');
    const files = [];
    for (const row of db.prepare("SELECT id,json FROM docs WHERE col='files'").iterate()) {
      if (!JSON.parse(row.json).onDisk) continue;
      if (!/^[a-z0-9]+$/i.test(row.id)) throw new Error('Unexpected attachment identifier');
      files.push(row.id);
    }
    return files;
  } finally { db.close(); }
}

function digest(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error('Expected a regular file');
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(65536);
  try {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null));) hash.update(buf.subarray(0, n));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function verify(file) {
  const manifest = JSON.parse(fs.readFileSync(file + '.json', 'utf8'));
  if (digest(file) !== manifest.db) throw new Error('Database checksum mismatch');
  const ids = references(file);
  for (const id of ids) {
    if (digest(path.join(path.dirname(file), 'files', id)) !== manifest.files[id]) throw new Error('Attachment checksum mismatch');
  }
  return ids;
}

function snapshots(dir) {
  return fs.readdirSync(dir).filter(n => /^holdfast-[0-9-]+\.db$/.test(n) && fs.existsSync(path.join(dir, n + '.json'))).sort();
}

async function capture({ dataDir, keep, remote }) {
  const root = path.join(dataDir, 'backups');
  const dst = path.join(root, 'files');
  fs.mkdirSync(dst, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '-').slice(0, -1);
  const file = path.join(root, 'holdfast-' + stamp + '.db');
  const temp = file + '.partial';
  const db = new DatabaseSync(path.join(dataDir, 'holdfast.db'), { readOnly: true });
  try { await backup(db, temp); } finally { db.close(); }
  try {
    const manifest = { db: digest(temp), files: {} };
    for (const id of references(temp)) {
      const source = path.join(dataDir, 'files', id), dest = path.join(dst, id);
      manifest.files[id] = digest(source);
      if (!fs.existsSync(dest)) {
        fs.copyFileSync(source, dest + '.partial');
        fs.renameSync(dest + '.partial', dest);
      }
      if (digest(dest) !== manifest.files[id]) throw new Error('Backup file mismatch');
    }
    fs.writeFileSync(file + '.json', JSON.stringify(manifest), { mode: 0o600 });
    fs.renameSync(temp, file);
    for (const old of snapshots(root).slice(0, -keep)) {
      fs.unlinkSync(path.join(root, old));
      fs.unlinkSync(path.join(root, old + '.json'));
    }
    if (remote) {
      // Authentication and repository settings are supplied by the host. Never log them.
      if (!process.env.RESTIC_REPOSITORY || !process.env.RESTIC_PASSWORD_FILE) throw new Error('Missing restic settings');
      execFileSync('restic', ['backup', '--tag', 'holdfast', path.basename(file), path.basename(file) + '.json', 'files'],
        { cwd: root, stdio: 'ignore', timeout: 1800000 });
    }
    return path.basename(file);
  } finally { fs.rmSync(temp, { force: true }); }
}

function restore(file, dir) {
  const ids = verify(file);
  fs.mkdirSync(dir, { mode: 0o700 }); // refuse all existing targets, including active services
  fs.mkdirSync(path.join(dir, 'files'), { mode: 0o700 });
  for (const id of ids) fs.copyFileSync(path.join(path.dirname(file), 'files', id), path.join(dir, 'files', id));
  fs.copyFileSync(file, path.join(dir, 'holdfast.db'));
  return ids.length;
}

if (!isMainThread && workerData?.holdfastSnapshot) {
  capture(workerData).then(name => parentPort.postMessage(name)).catch(() => { process.exitCode = 1; });
}
module.exports = { capture, snapshots, verify, restore };
