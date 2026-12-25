const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { emptyStore, createApp } = require('../public/core');
const storage = require('../server/db');
const { deployment, proxyHops, hasSpace } = require('../server/deployment');
const { capture, restore, verify } = require('../server/snapshots');
const { createFileStore } = require('../server/files');
const { minimise } = require('../server/ai');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-drill-'));

async function run() {
  const prod = { NODE_ENV: 'production', PUBLIC_URL: 'https://example.com', SMTP_HOST: 'mail.example.com', DATA_DIR: root, TRUST_PROXY: '2' };
  assert.equal(deployment(prod).demo, false);
  assert.equal(deployment(prod).hops, 2);
  assert.equal(deployment({}).host, '127.0.0.1');
  assert.equal(proxyHops('true'), 1);
  assert.throws(() => proxyHops('-1'));
  assert.throws(() => deployment({ ...prod, DEMO_MODE: 'true' }), /DEMO_MODE/);
  assert.throws(() => deployment({ ...prod, DATA_DIR: './data', HOLDFAST_CONTAINER: '1' }), /DATA_DIR/);
  assert.throws(() => deployment({ ...prod, HOLDFAST_CONTAINER: '1' }), /Docker/);
  assert.throws(() => deployment({ ...prod, PUBLIC_URL: '' }), /HTTPS/);
  assert.throws(() => deployment({ ...prod, VIRUS_SCAN: 'off' }), /VIRUS_SCAN/);
  assert.equal(hasSpace(root, Number.MAX_SAFE_INTEGER), false);
  assert.equal(hasSpace(root, 1), true);

  const adapter = storage.open(root, emptyStore, () => {});
  adapter.checkWrite();
  const { store } = adapter;
  store.users.u1 = { id: 'u1', name: 'Before' };
  store.users.u2 = { id: 'u2' };
  adapter.save();
  store.users.u1.name = 'After';
  delete store.users.u2;
  const exec = DatabaseSync.prototype.exec;
  try {
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === 'COMMIT') throw new Error('simulated commit failure');
      return exec.call(this, sql);
    };
    assert.throws(() => adapter.save(), /simulated/);
  } finally { DatabaseSync.prototype.exec = exec; }
  const old = storage.open(root, emptyStore, () => {});
  assert.equal(old.store.users.u1.name, 'Before');
  assert(old.store.users.u2);
  old.close();
  assert.equal(adapter.save(), 2);
  const files = path.join(root, 'files');
  fs.mkdirSync(files);
  fs.writeFileSync(path.join(files, 'f1'), 'example');
  store.files.f1 = { id: 'f1', onDisk: true, ownerId: 'u1' };
  adapter.save();
  const snapshot = path.join(root, 'backups', await capture({ dataDir: root, keep: 2 }));
  adapter.close();
  const dir = path.join(root, 'restore');
  assert.equal(restore(snapshot, dir), 1);
  assert.throws(() => restore(snapshot, dir), /EEXIST/);
  const copy = storage.open(dir, emptyStore, () => {});
  assert.equal(copy.store.users.u1.name, 'After');
  assert.equal(copy.store.users.u2, undefined);
  assert.equal(fs.readFileSync(path.join(dir, 'files/f1'), 'utf8'), 'example');
  copy.close();
  fs.writeFileSync(path.join(root, 'backups/files/f1'), 'broken');
  assert.throws(() => verify(snapshot), /checksum/);

  const restricted = createFileStore(files, () => {}, 'disabled-uploads');
  assert.equal(await restricted.inspect('dGVzdA=='), false);
  const app = createApp(emptyStore(), { demo: true, fileStore: createFileStore(files, () => {}, 'off'), storageQuota: 4 });
  app.seedDemo();
  const token = app.handle('POST', '/api/login', { email: 'client@demo.in', password: 'demo123' }).body.token;
  const add = () => app.handle('POST', '/api/files', { name: 'note.txt', data: 'YWJj' }, token).status;
  assert.equal(add(), 200);
  assert.equal(add(), 413);
  const record = minimise({ messages: ['private'], checklist: ['private'], submissions: [{ note: 'private' }], checkins: [], revisionNotes: [], dispute: { offers: [] } });
  assert(!JSON.stringify(record).includes('private'));

  const out = path.join(root, 'static');
  const build = env => spawnSync(process.execPath, [path.join(__dirname, '../scripts/build-static.js'), out], { env: { ...env, REQUIRE_GOOGLE: 'true' }, encoding: 'utf8' });
  const id = '1234567890-abcdefgh12.apps.googleusercontent.com';
  assert.notEqual(build({}).status, 0);
  assert.notEqual(build({ GOOGLE_CLIENT_ID: 'invalid' }).status, 0);
  assert.equal(build({ GOOGLE_CLIENT_ID: ' ' + id + ' ' }).status, 0);
  assert(fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('name="hf-google-client" content="' + id + '"'));
  console.log('Deployment defaults, commit retry, restore, storage limits, AI privacy and Google build checks passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true }));
