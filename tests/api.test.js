/*
 * HTTP tests for the real server: security headers, cookies, CSRF, rate limits, uploads,
 * downloads, live updates, PDF records, health check, production mode and SMTP email.
 * Run:  node tests/api.test.js
 */
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

let passed = 0;
const checks = [];
function check(name, fn) { checks.push([name, fn]); }

function startServer(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-api-'));
  const port = 3700 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: dir, ENV_FILE: '/nonexistent', VIRUS_SCAN: 'off' }, env), stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const base = 'http://localhost:' + port;
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      fetch(base + '/api/healthz').then(() => resolve({ base, child, dir, out: () => out, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.on('exit', r); child.kill('SIGTERM'); }) }))
        .catch(() => (Date.now() - t0 > 8000 ? reject(new Error('server did not start:\n' + out)) : setTimeout(poll, 100)));
    })();
  });
}
const H = (base, extra) => Object.assign({ 'Content-Type': 'application/json', 'X-Holdfast': '1', Origin: base }, extra || {});
async function post(base, p, body, headers) { const r = await fetch(base + p, { method: 'POST', headers: headers || H(base), body: JSON.stringify(body || {}) }); return { r, j: await r.json().catch(() => null) }; }
function cookieOf(r) { const sc = r.headers.get('set-cookie') || ''; return sc.split(';')[0]; }

/* ---------- a fake SMTP server that records what it receives ---------- */
function fakeSmtp() {
  const got = [];
  const srv = net.createServer((s) => {
    let data = false, buf = '', msg = { lines: [] };
    s.on('error', () => {});
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; got.push(msg); msg = { lines: [] }; s.write('250 queued\r\n'); } else msg.lines.push(line); continue; }
        if (/^EHLO/i.test(line)) s.write('250-fake\r\n250 AUTH LOGIN\r\n');
        else if (/^AUTH LOGIN/i.test(line)) s.write('334 VXNlcm5hbWU6\r\n');
        else if (/^MAIL FROM/i.test(line)) { msg.from = line; s.write('250 ok\r\n'); }
        else if (/^RCPT TO/i.test(line)) { msg.to = line; s.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else if (msg.user === undefined) { msg.user = Buffer.from(line, 'base64').toString(); s.write('334 UGFzc3dvcmQ6\r\n'); }
        else { msg.pass = Buffer.from(line, 'base64').toString(); s.write('235 ok\r\n'); }
      }
    });
  });
  return new Promise((r) => srv.listen(0, () => r({ port: srv.address().port, got, close: () => srv.close() })));
}

/* ================= demo-mode server ================= */
check('security headers on pages and API', async ({ base }) => {
  const r = await fetch(base + '/');
  assert(r.headers.get('content-security-policy').includes("script-src 'self'"));
  assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  const html = await r.text();
  assert(!/<script>/.test(html), 'no inline scripts (CSP would block them)');
  assert.strictEqual((await fetch(base + '/../server/index.js')).status !== 200, true);
  assert.notStrictEqual((await fetch(base + '/%2e%2e/server/index.js')).status, 200);
});
check('health check', async ({ base }) => {
  const j = await (await fetch(base + '/api/healthz')).json();
  assert(j.ok && j.db === 'sqlite');
  const h = await (await fetch(base + '/api/health')).json();
  assert.strictEqual(h.demo, true); assert(h.maxFileMb > 0);
});
check('CSRF: changes need the X-Holdfast header and our own origin', async ({ base }) => {
  let { r } = await post(base, '/api/login', { email: 'client@demo.in', password: 'demo123' }, { 'Content-Type': 'application/json' });
  assert.strictEqual(r.status, 403);
  ({ r } = await post(base, '/api/login', { email: 'client@demo.in', password: 'demo123' }, H(base, { Origin: 'https://evil.example' })));
  assert.strictEqual(r.status, 403);
  ({ r } = await post(base, '/api/login', { email: 'client@demo.in', password: 'demo123' }, { 'Content-Type': 'text/plain' }));
  assert.strictEqual(r.status, 403, 'a cross-site form post is blocked');
});
check('browser login sets an HttpOnly cookie and hides the token', async (S) => {
  const { r, j } = await post(S.base, '/api/login', { email: 'client@demo.in', password: 'demo123' });
  assert.strictEqual(r.status, 200);
  assert(!j.token && j.cookie, 'token not exposed to page scripts');
  const sc = r.headers.get('set-cookie');
  assert(/HttpOnly/.test(sc) && /SameSite=Lax/.test(sc));
  S.client = cookieOf(r);
  const me = await (await fetch(S.base + '/api/me', { headers: { Cookie: S.client } })).json();
  assert.strictEqual(me.user.email, 'client@demo.in');
});
check('API clients can still use bearer tokens', async (S) => {
  const { j } = await post(S.base, '/api/login', { email: 'freelancer@demo.in', password: 'demo123' }, H(S.base, { 'X-Holdfast': 'api' }));
  assert(j.token && j.token.length > 40);
  S.fToken = j.token;
  const me = await (await fetch(S.base + '/api/me', { headers: { Authorization: 'Bearer ' + j.token } })).json();
  assert.strictEqual(me.user.email, 'freelancer@demo.in');
});
check('uploads: type checks, size limit, permission-checked downloads', async (S) => {
  const bad = await (await fetch(S.base + '/api/files', { method: 'POST', headers: H(S.base, { Cookie: S.client }), body: JSON.stringify({ name: 'x.exe', data: Buffer.from('MZ').toString('base64') }) })).json();
  assert(/aren't allowed/.test(bad.error));
  const fake = await (await fetch(S.base + '/api/files', { method: 'POST', headers: H(S.base, { Cookie: S.client }), body: JSON.stringify({ name: 'x.png', data: Buffer.from('not a png').toString('base64') }) })).json();
  assert(/don't match/.test(fake.error));
  const big = await fetch(S.base + '/api/files', { method: 'POST', headers: H(S.base, { Cookie: S.client }), body: JSON.stringify({ name: 'big.txt', data: 'A'.repeat(20 * 1024 * 1024) }) }).catch(() => ({ status: 413 }));
  assert.strictEqual(big.status, 413);
  const ok = await (await fetch(S.base + '/api/files', { method: 'POST', headers: H(S.base, { Cookie: S.client }), body: JSON.stringify({ name: 'notes.txt', data: Buffer.from('hello ✓').toString('base64') }) })).json();
  assert(ok.file && ok.file.id);
  const dl = await fetch(S.base + '/api/files/' + ok.file.id + '/raw', { headers: { Cookie: S.client } });
  assert.strictEqual(dl.status, 200);
  assert(/attachment/.test(dl.headers.get('content-disposition')));
  assert.strictEqual(await dl.text(), 'hello ✓');
  assert(fs.existsSync(path.join(S.dir, 'files', ok.file.id)), 'stored on disk, not in the database');
  const other = await fetch(S.base + '/api/files/' + ok.file.id + '/raw', { headers: { Authorization: 'Bearer ' + S.fToken } });
  assert.strictEqual(other.status, 403);
});
check('live updates reach the other person over SSE', async (S) => {
  const ac = new AbortController();
  const es = await fetch(S.base + '/api/events', { headers: { Authorization: 'Bearer ' + S.fToken }, signal: ac.signal });
  assert.strictEqual(es.headers.get('content-type'), 'text/event-stream');
  const reader = es.body.getReader();
  let text = '';
  const waitFor = (needle) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no event: ' + text)), 4000);
    (function read() { reader.read().then(({ value, done }) => { if (done) return; text += Buffer.from(value).toString(); if (text.includes(needle)) { clearTimeout(t); resolve(); } else read(); }); })();
  });
  await waitFor('event: hello');
  const { j } = await post(S.base, '/api/contracts', {
    title: 'API test', freelancerEmail: 'freelancer@demo.in', terms: { stakePct: 0, reviewDays: 3, inactivityDays: 7, cancelFeePct: 10 },
    milestones: [{ title: 'One', amount: 1000, dueDays: 3, revisionsAllowed: 1, checklist: ['Done'] }]
  }, H(S.base, { Cookie: S.client }));
  assert(j.contract, JSON.stringify(j));
  S.cid = j.contract.id;
  await waitFor('event: change');
  ac.abort();
});
check('accepting needs an explicit agreement; the PDF record downloads', async (S) => {
  let { r, j } = await post(S.base, '/api/contracts/' + S.cid + '/action', { action: 'accept' }, H(S.base, { Authorization: 'Bearer ' + S.fToken }));
  assert.strictEqual(r.status, 400); assert(/agree/i.test(j.error));
  ({ r } = await post(S.base, '/api/contracts/' + S.cid + '/action', { action: 'accept', agree: true }, H(S.base, { Authorization: 'Bearer ' + S.fToken })));
  assert.strictEqual(r.status, 200);
  const pdf = await fetch(S.base + '/api/contracts/' + S.cid + '/export.pdf', { headers: { Cookie: S.client } });
  assert.strictEqual(pdf.headers.get('content-type'), 'application/pdf');
  const buf = Buffer.from(await pdf.arrayBuffer());
  assert.strictEqual(buf.slice(0, 5).toString(), '%PDF-');
  assert(buf.toString('latin1').includes('API test'));
  const js = await fetch(S.base + '/api/contracts/' + S.cid + '/export.json', { headers: { Cookie: S.client } });
  assert((await js.json()).verification.ok);
  const mine = await fetch(S.base + '/api/account/export.json', { headers: { Cookie: S.client } });
  assert(/attachment/.test(mine.headers.get('content-disposition')));
});
check('logout clears the cookie and ends the session', async (S) => {
  const { r } = await post(S.base, '/api/logout', {}, H(S.base, { Cookie: S.client }));
  assert(/Max-Age=0/.test(r.headers.get('set-cookie')));
  const me = await fetch(S.base + '/api/me', { headers: { Cookie: S.client } });
  assert.strictEqual(me.status, 401);
});
check('forms: oversized or odd JSON bodies are refused safely', async (S) => {
  const big = await fetch(S.base + '/api/login', { method: 'POST', headers: H(S.base), body: JSON.stringify({ email: 'x'.repeat(300000) }) }).catch(() => ({ status: 413 }));
  assert.strictEqual(big.status, 413);
  for (const b of ['[1,2]', '"text"', 'null', '42', '{bad json']) {
    const r = await fetch(S.base + '/api/login', { method: 'POST', headers: H(S.base), body: b });
    assert(r.status === 400 || r.status === 401, b + ' -> ' + r.status);
    assert(!/stack|node:|\/home\//.test(await r.text()));
  }
});
check('data survives a restart', async (S) => {
  await S.stop(); S.stopped = true;
  const S2 = await (async () => {
    const port = 3950;
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: Object.assign({}, process.env, { PORT: String(port), DATA_DIR: S.dir, ENV_FILE: '/nonexistent', VIRUS_SCAN: 'off' }), stdio: 'ignore' });
    const base = 'http://localhost:' + port;
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/healthz'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
    return { base, stop: () => new Promise((r) => { child.on('exit', r); child.kill('SIGTERM'); }) };
  })();
  const r = await fetch(S2.base + '/api/contracts/' + S.cid, { headers: { Authorization: 'Bearer ' + S.fToken } });
  assert.strictEqual(r.status, 200);
  await S2.stop();
});
check('rate limit on sign-in attempts', async () => {
  const S = await startServer({});
  let last;
  for (let i = 0; i < 32; i++) last = (await post(S.base, '/api/login', { email: 'x' + i + '@y.z', password: 'nope' })).r;
  assert.strictEqual(last.status, 429);
  assert(Number(last.headers.get('retry-after')) > 0);
  await S.stop();
});

check('HTTPS everywhere: http visitors behind a proxy are redirected', async () => {
  const S = await startServer({ PUBLIC_URL: 'https://holdfast.example', TRUST_PROXY: 'true', DEMO_MODE: 'false' });
  try {
    const r = await fetch(S.base + '/some/page?x=1', { redirect: 'manual', headers: { 'X-Forwarded-Proto': 'http' } });
    assert.strictEqual(r.status, 301);
    assert.strictEqual(r.headers.get('location'), 'https://holdfast.example/some/page?x=1');
    const h = await fetch(S.base + '/', { headers: { 'X-Forwarded-Proto': 'https' } });
    assert(/max-age=31536000/.test(h.headers.get('strict-transport-security')));
    assert(!(await (await fetch(S.base + '/api/health')).json()).demo, 'a real address turns demo mode off by default');
  } finally { await S.stop(); }
});

/* ================= production mode with real email ================= */
check('production mode: no demo accounts, no demo tools, emails go out by SMTP', async () => {
  const smtp = await fakeSmtp();
  const S = await startServer({ DEMO_MODE: 'false', PRACTICE_MONEY: 'false', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_USER: 'apikey', SMTP_PASS: 'secret', SMTP_ALLOW_PLAIN: 'true', MAIL_FROM: 'Holdfast <hello@holdfast.test>', ADMIN_EMAILS: 'boss@holdfast.test' });
  try {
    const h = await (await fetch(S.base + '/api/health')).json();
    assert.strictEqual(h.demo, false); assert.strictEqual(h.practiceMoney, false); assert.strictEqual(h.mail, 'smtp');
    let { r } = await post(S.base, '/api/login', { email: 'client@demo.in', password: 'demo123' });
    assert.strictEqual(r.status, 401, 'no demo accounts');
    ({ r } = await post(S.base, '/api/register', { name: 'Dev Patel', email: 'dev@holdfast.test', password: 'password', role: 'client' }));
    assert.strictEqual(r.status, 400, 'common passwords refused');
    const reg = await post(S.base, '/api/register', { name: 'Dev Patel', email: 'dev@holdfast.test', password: 'tangerine-kayak-9', role: 'client' });
    assert.strictEqual(reg.r.status, 200);
    const ck = cookieOf(reg.r);
    assert.strictEqual((await fetch(S.base + '/api/dev/mailbox', { headers: { Cookie: ck } })).status, 404);
    assert.strictEqual((await post(S.base, '/api/clock/advance', { days: 1 }, H(S.base, { Cookie: ck }))).r.status, 404);
    assert.strictEqual((await post(S.base, '/api/wallet/topup', { amount: 100 }, H(S.base, { Cookie: ck }))).r.status, 403);
    const cc = await post(S.base, '/api/contracts', { title: 'X', freelancerEmail: 'a@b.c', milestones: [{ title: 'A', amount: 10, dueDays: 1, checklist: ['x'] }] }, H(S.base, { Cookie: ck }));
    assert.strictEqual(cc.r.status, 403, 'unverified email cannot create contracts');
    for (let i = 0; i < 50 && !smtp.got.length; i++) await new Promise((res) => setTimeout(res, 100));
    assert(smtp.got.length >= 1, 'verification email delivered over SMTP');
    const m = smtp.got[0];
    assert(/dev@holdfast\.test/.test(m.to)); assert.strictEqual(m.user, 'apikey'); assert.strictEqual(m.pass, 'secret');
    const body = Buffer.from(m.lines.slice(m.lines.indexOf('') + 1).join(''), 'base64').toString();
    const tok = body.match(/#verify-([a-z0-9]+)/)[1];
    assert(body.includes(S.base + '/#verify-') || body.includes('/#verify-'));
    assert.strictEqual((await post(S.base, '/api/verify', { token: tok })).r.status, 200);
    const me = await (await fetch(S.base + '/api/me', { headers: { Cookie: ck } })).json();
    assert.strictEqual(me.user.emailVerified, true);
    const adm = await post(S.base, '/api/register', { name: 'Boss', email: 'boss@holdfast.test', password: 'tangerine-kayak-9', role: 'client' });
    const am = await (await fetch(S.base + '/api/me', { headers: { Cookie: cookieOf(adm.r) } })).json();
    assert.strictEqual(am.user.role, 'admin', 'ADMIN_EMAILS makes an admin');
  } finally { await S.stop(); smtp.close(); }
});

(async () => {
  const S = await startServer({});
  for (const [name, fn] of checks) {
    try { await fn(S); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.log('  ✗ ' + name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n    ')); if (!S.stopped) await S.stop(); process.exit(1); }
  }
  if (!S.stopped) await S.stop();
  console.log('\n' + passed + ' server checks passed');
})();
