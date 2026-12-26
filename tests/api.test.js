/*
 * HTTP tests for the real server: security headers, cookies, CSRF, rate limits, uploads,
 * downloads, live updates, PDF records, health check, production mode and SMTP email,
 * plus the public-site basics: page not found, robots.txt, sitemap, link previews, icons, visit counts.
 * Run:  node tests/api.test.js
 */
const { spawn, spawnSync } = require('child_process');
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
check('credential changes renew cookies and retire the old session',async()=>{
  const s=await startServer({});
  try {
    const {base}=s;
    const old=cookieOf((await post(base,'/api/login',{email:'client@demo.in',password:'demo123'})).r);
    assert(old);
    const headers=H(base,{Cookie:old});
    const bad=await post(base,'/api/contracts',{title:'Test',freelancerEmail:'freelancer@demo.in',
      milestones:[{title:'One',amount:2.5,dueDays:2,checklist:['One']}]},headers);
    assert.equal(bad.r.status,400);
    assert.match(bad.j.error,/amount/);
    const change=await post(base,'/api/account/password',{current:'demo123',password:'River-710-Silver!'},headers);
    assert.equal(change.r.status,200);
    const next=cookieOf(change.r);
    assert(next && next!==old);
    const me=Cookie=>fetch(base+'/api/me',{headers:{Cookie}});
    const expired=await me(old);
    assert.equal(expired.status,401);
    assert(!expired.headers.get('set-cookie'));
    assert.equal((await me(next)).status,200);
  } finally { await s.stop(); }
  assert.equal(s.child.exitCode,0);
});
check('health check', async ({ base }) => {
  const j = await (await fetch(base + '/api/healthz')).json();
  assert(j.ok && j.db === 'sqlite');
  const h = await (await fetch(base + '/api/health')).json();
  assert.strictEqual(h.demo, true); assert(h.maxFileMb > 0);
});
check('health probes, feature flags and private error grouping', async () => {
  const s=await startServer({BROWSER_DIAGNOSTICS:'true',REVIEW_WEBP:'false'});
  try {
    const base=s.base;
    for (const endpoint of ['livez','readyz']) assert.equal((await fetch(base+'/api/'+endpoint)).status,200);
    const info=await (await fetch(base+'/api/health')).json();
    assert.deepEqual(info.features,{browserDiagnostics:true,reviewWebp:false});
    const endpoint='/api/client-errors', report={kind:'script',area:'new',url:'private-query-do-not-log'};
    assert.equal((await post(base,endpoint,report)).r.status,401);
    const login=async name=>H(base,{Cookie:cookieOf((await post(base,'/api/login',{email:name+'@demo.in',password:'demo123'})).r)});
    const user=await login('client'), admin=await login('admin');
    assert.equal((await post(base,endpoint,{kind:'script',area:'unknown'},user)).r.status,400);
    assert.equal((await post(base,endpoint,report,user)).r.status,202);
    assert.equal((await post(base,endpoint,report,user)).r.status,202);
    const stats=await (await fetch(base+'/api/admin/stats',{headers:admin})).json();
    assert(stats.errors.some(e=>e.source==='browser' && e.area==='new' && e.count===2));
    assert(!JSON.stringify(stats).includes(report.url));
    assert(!fs.readFileSync(path.join(s.dir,'logs/holdfast.log'),'utf8').includes(report.url));
    assert.equal((await fetch(base+'/api/admin/stats',{headers:user})).status,404);
  } finally { await s.stop(); }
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
check('site basics: page-not-found page, robots.txt, sitemap, link previews, icons', async ({ base }) => {
  const nf = await fetch(base + '/no-such-page');
  assert.strictEqual(nf.status, 404);
  assert(/text\/html/.test(nf.headers.get('content-type')), 'the 404 is a real page');
  assert((await nf.text()).includes('This page isn\'t here'));
  assert(nf.headers.get('content-security-policy'), 'the 404 page carries the security headers too');
  const robots = await (await fetch(base + '/robots.txt')).text();
  assert(robots.includes('Sitemap: ' + base + '/sitemap.xml'), 'robots.txt points at the sitemap with the full address');
  const sm = await fetch(base + '/sitemap.xml');
  assert(/xml/.test(sm.headers.get('content-type')));
  const smText = await sm.text();
  assert(smText.includes('<loc>' + base + '/</loc>') && smText.includes('<loc>' + base + '/privacy</loc>') && smText.includes('<loc>' + base + '/terms</loc>'));
  const home = await (await fetch(base + '/')).text();
  assert(home.includes('<meta property="og:image" content="' + base + '/og.png">'), 'link-preview image has a full address');
  assert(/<meta name="description" content="[^"]{50,}">/.test(home), 'home page has a description');
  assert(home.includes('<meta name="hf-analytics" content="server">'));
  for (const page of ['/', '/privacy', '/terms', '/no-such-page']) {
    const html = await (await fetch(base + page)).text();
    assert(!/%[A-Z_]+%/.test(html), page + ' has no unfilled markers');
    assert(/<title>[^<]{10,}<\/title>/.test(html), page + ' has a title');
  }
  const privacy = await (await fetch(base + '/privacy')).text();
  assert(privacy.includes('<title>Privacy policy | Holdfast</title>') && privacy.includes('<link rel="canonical" href="' + base + '/privacy">'));
  assert((await (await fetch(base + '/terms')).text()).includes('<title>Terms of use | Holdfast</title>'));
  const old = await fetch(base + '/privacy.html', { redirect: 'manual' });
  assert.strictEqual(old.status, 301); assert.strictEqual(old.headers.get('location'), '/privacy');
  for (const [file, type] of [['/favicon.ico', 'image/x-icon'], ['/favicon.svg', 'image/svg+xml'], ['/apple-touch-icon.png', 'image/png'], ['/icon-192.png', 'image/png'], ['/icon-512.png', 'image/png'], ['/og.png', 'image/png'], ['/site.webmanifest', 'application/manifest+json']]) {
    const r = await fetch(base + file);
    assert.strictEqual(r.status, 200, file); assert.strictEqual(r.headers.get('content-type'), type, file);
  }
  const ui = fs.readFileSync(path.join(__dirname, '..', 'public', 'ui.js'), 'utf8');
  assert(!/<img(?![^>]*\balt="[^"]+)/.test(ui), 'every image in the app has alt text');
});

check('visit counts: anonymous, known page names only, totals for admins only', async (S) => {
  const noHeader = await fetch(S.base + '/api/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"page":"home"}' });
  assert.strictEqual(noHeader.status, 403, 'other sites cannot inflate the counts');
  for (const page of ['home', 'home', '<script>alert(1)</script>', '__proto__']) assert.strictEqual((await post(S.base, '/api/visit', { page })).r.status, 200);
  const admin = await post(S.base, '/api/login', { email: 'admin@demo.in', password: 'demo123' });
  const v = await (await fetch(S.base + '/api/admin/visits', { headers: { Cookie: cookieOf(admin.r) } })).json();
  assert.strictEqual(v.days.length, 30);
  assert.deepStrictEqual(Object.keys(v.days[0]).sort(), ['day', 'pages', 'total'], 'only a day, a total and page names are kept');
  assert.strictEqual(v.days[0].total, 4);
  assert.deepStrictEqual(v.days[0].pages, { home: 2, other: 2 }, 'unknown page names are counted as "other"');
  const st = await (await fetch(S.base + '/api/admin/stats', { headers: { Cookie: cookieOf(admin.r) } })).json();
  assert.strictEqual(st.visits7, 4);
  assert(st.latency.samples>0 && Number.isFinite(st.latency.p95Ms));
  const people=await (await fetch(S.base+'/api/admin/users?page=2&per=2',{headers:{Cookie:cookieOf(admin.r)}})).json();
  assert(people.page===2 && people.pages>=3 && people.users.length===2);
  const privatePage=await fetch(S.base+'/api/admin/stats',{headers:{'Accept-Encoding':'br'}});
  assert.equal(privatePage.status,401);
  assert.equal(privatePage.headers.get('content-encoding'),null);
  assert.equal((await privatePage.json()).latency,undefined);
  const client = await post(S.base, '/api/login', { email: 'client@demo.in', password: 'demo123' });
  assert.strictEqual((await fetch(S.base + '/api/admin/visits', { headers: { Cookie: cookieOf(client.r) } })).status, 404);
});

check('static demo build (Vercel): address, contact and visit counting are filled in', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-dist-'));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-static.js'), out], {
    env: Object.assign({}, process.env, { SITE_URL: 'https://demo.holdfast.test/', CONTACT_EMAIL: 'hello@holdfast.test', ANALYTICS: 'vercel' }), encoding: 'utf8'
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const read = (f) => fs.readFileSync(path.join(out, f), 'utf8');
  for (const f of ['index.html', '404.html', 'privacy.html', 'terms.html', 'robots.txt', 'sitemap.xml']) assert(!/%[A-Z_]+%/.test(read(f)), f + ' has no unfilled markers');
  assert(read('index.html').includes('content="https://demo.holdfast.test/og.png"') && read('index.html').includes('<meta name="hf-analytics" content="vercel">'));
  assert(read('robots.txt').includes('Sitemap: https://demo.holdfast.test/sitemap.xml'));
  assert(read('privacy.html').includes('<a href="mailto:hello@holdfast.test">hello@holdfast.test</a>'));
  for (const f of ['core.js', 'ui.js', 'site.js', 'styles.css', 'og.png', 'favicon.ico']) assert(fs.existsSync(path.join(out, f)), f + ' is in the build');
  const bad = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-static.js'), out], { env: Object.assign({}, process.env, { SITE_URL: 'https://x.test', CONTACT_EMAIL: '"><script>alert(1)</script>@x.y' }), encoding: 'utf8' });
  assert.strictEqual(bad.status, 0);
  assert(!read('privacy.html').includes('<script>alert'), 'a hostile contact address is not written into the page');
  fs.rmSync(out, { recursive: true, force: true });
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
  const S = await startServer({ PUBLIC_URL: 'https://holdfast.example', TRUST_PROXY: 'true', SMTP_HOST: 'mail.example', VIRUS_SCAN: 'disabled-uploads' });
  try {
    const r = await fetch(S.base + '/some/page?x=1', { redirect: 'manual', headers: { 'X-Forwarded-Proto': 'http' } });
    assert.strictEqual(r.status, 301);
    assert.strictEqual(r.headers.get('location'), 'https://holdfast.example/some/page?x=1');
    const h = await fetch(S.base + '/', { headers: { 'X-Forwarded-Proto': 'https' } });
    assert(/max-age=31536000/.test(h.headers.get('strict-transport-security')));
    assert(!(await (await fetch(S.base + '/api/health')).json()).demo, 'a real address turns demo mode off by default');
  } finally { await S.stop(); }
});

check('failed writes return 503 without issuing a session or reporting readiness', async () => {
  const S = await startServer({ DEMO_MODE: 'false' });
  try {
    const { DatabaseSync } = require('node:sqlite');
    const handle = new DatabaseSync(path.join(S.dir, 'holdfast.db'));
    handle.exec("CREATE TRIGGER simulate_failure BEFORE INSERT ON docs WHEN NEW.col='users' BEGIN SELECT RAISE(ABORT, 'test only'); END");
    handle.close();
    const { r } = await post(S.base, '/api/register', { email: 'test@hf.test', password: 'synthetic-only-123', role: 'client', name: 'Test' });
    assert.strictEqual(r.status, 503);
    assert.strictEqual(r.headers.get('set-cookie'), null);
    assert.strictEqual((await fetch(S.base + '/api/healthz')).status, 503);
    assert.equal((await fetch(S.base+'/api/readyz')).status,503);
    assert.equal((await fetch(S.base+'/api/livez')).status,200);
  } finally { await S.stop(); }
});

/* ================= production mode with real email ================= */
/* ---------- a stand-in for Google: issues a signed ID token, like accounts.google.com does ---------- */
function fakeGoogle(clientId) {
  const http = require('http');
  const crypto = require('crypto');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'test-key', alg: 'RS256', use: 'sig' });
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const state = { nonce: '', profile: {}, codes: 0 };
  const srv = http.createServer((req, res) => {
    if (req.url === '/certs') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ keys: [jwk] })); }
    if (req.url === '/token') {
      state.codes++;
      const now = Math.floor(Date.now() / 1000);
      const head = b64({ alg: 'RS256', kid: 'test-key', typ: 'JWT' });
      const body = b64(Object.assign({ iss: 'https://accounts.google.com', aud: clientId, iat: now, exp: now + 600, nonce: state.nonce, email_verified: true }, state.profile));
      const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), privateKey).toString('base64url');
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ id_token: head + '.' + body + '.' + sig }));
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, state, close: () => new Promise((r) => srv.close(r)) })));
}

check('Google sign-in, start to finish: only the browser that started it can finish it', async () => {
  const CLIENT = '123456789012-abcdefghijklmnopqrstuvwxyz123456.apps.googleusercontent.com';
  const G = await fakeGoogle(CLIENT);
  const S = await startServer({ GOOGLE_CLIENT_ID: CLIENT, GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_AUTH_URL: G.url + '/auth', GOOGLE_TOKEN_URL: G.url + '/token', GOOGLE_CERTS_URL: G.url + '/certs' });
  try {
    assert.strictEqual((await (await fetch(S.base + '/api/health')).json()).google, true, 'the log-in page shows the Google button');
    // step 1: the visitor clicks "Continue with Google"
    const begin = async () => {
      const r = await fetch(S.base + '/auth/google', { redirect: 'manual' });
      assert.strictEqual(r.status, 302);
      const to = new URL(r.headers.get('location'));
      assert(to.href.startsWith(G.url + '/auth?'), 'sent to Google');
      assert.strictEqual(to.searchParams.get('redirect_uri'), S.base + '/auth/google/callback');
      assert.strictEqual(to.searchParams.get('client_id'), CLIENT);
      const sc = r.headers.get('set-cookie') || '';
      assert(/^hf_oauth=[0-9a-f]{32};/.test(sc) && /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc), 'a private cookie ties the attempt to this browser');
      return { state: to.searchParams.get('state'), nonce: to.searchParams.get('nonce'), cookie: sc.split(';')[0] };
    };
    const callback = (a, cookie) => fetch(S.base + '/auth/google/callback?code=abc&state=' + a.state, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });

    // an attacker starts a sign-in and sends the victim the link Google sent back: refused, nothing is asked of Google
    let a = await begin();
    let r = await callback(a, null);
    assert.strictEqual(r.headers.get('location'), '/#gerror-expired', 'Google\'s reply without the cookie is refused');
    a = await begin();
    r = await callback(a, 'hf_oauth=' + '0'.repeat(32));
    assert.strictEqual(r.headers.get('location'), '/#gerror-expired', 'a different browser\'s cookie is refused');
    assert.strictEqual(G.state.codes, 0, 'no sign-in code was spent on the refused attempts');
    r = await callback(a, a.cookie);
    assert.strictEqual(r.headers.get('location'), '/#gerror-expired', 'each reply works once');
    r = await fetch(S.base + '/auth/google/callback?code=abc&state=made-up', { redirect: 'manual' });
    assert.strictEqual(r.headers.get('location'), '/#gerror-expired', 'a made-up state is refused');

    // a new person signs up with Google
    a = await begin();
    G.state.nonce = a.nonce; G.state.profile = { sub: 'g-777', email: 'Asha@Example.com', name: 'Asha Rao' };
    r = await callback(a, a.cookie);
    const hop = r.headers.get('location');
    assert(/^\/#g-[A-Za-z0-9_-]{20,}$/.test(hop), 'back to the site with a one-time code: ' + hop);
    const code = hop.slice(4);
    // the one-time code is useless in any other browser
    let x = await post(S.base, '/api/google/exchange', { code });
    assert.strictEqual(x.r.status, 400); assert(/different browser/.test(x.j.error));
    x = await post(S.base, '/api/google/exchange', { code }, H(S.base, { Cookie: 'hf_oauth=' + 'f'.repeat(32) }));
    assert.strictEqual(x.r.status, 400);
    x = await post(S.base, '/api/google/complete', { code, role: 'client' });
    assert.strictEqual(x.r.status, 400, 'and cannot create the account from another browser either');
    // in the right browser it works
    x = await post(S.base, '/api/google/exchange', { code }, H(S.base, { Cookie: a.cookie }));
    assert.strictEqual(x.r.status, 200); assert.strictEqual(x.j.signup, true); assert.strictEqual(x.j.email, 'asha@example.com');
    x = await post(S.base, '/api/google/complete', { code, role: 'freelancer' }, H(S.base, { Cookie: a.cookie }));
    assert.strictEqual(x.r.status, 200);
    const set = x.r.headers.getSetCookie();
    assert(set.some((c) => /^hf_session=[^;]{20,}/.test(c)), 'signed in');
    assert(set.some((c) => /^hf_oauth=;/.test(c) && /Max-Age=0/.test(c)), 'the sign-in cookie is removed afterwards');
    const session = set.find((c) => c.startsWith('hf_session=')).split(';')[0];
    const me = await (await fetch(S.base + '/api/me', { headers: { Cookie: session } })).json();
    assert.strictEqual(me.user.email, 'asha@example.com'); assert.strictEqual(me.user.emailVerified, true); assert.strictEqual(me.user.role, 'freelancer');
    x = await post(S.base, '/api/google/complete', { code, role: 'client' }, H(S.base, { Cookie: a.cookie }));
    assert.strictEqual(x.r.status, 400, 'the code cannot be used twice');

    // the same person comes back later: straight in
    a = await begin();
    G.state.nonce = a.nonce;
    r = await callback(a, a.cookie);
    x = await post(S.base, '/api/google/exchange', { code: r.headers.get('location').slice(4) }, H(S.base, { Cookie: a.cookie }));
    assert.strictEqual(x.r.status, 200); assert(x.j.cookie, 'logged in');

    // Google's reply for a different attempt (wrong nonce) or an unverified email is refused
    a = await begin();
    G.state.nonce = 'some-other-attempt';
    r = await callback(a, a.cookie);
    assert.strictEqual(r.headers.get('location'), '/#gerror-failed');
    a = await begin();
    G.state.nonce = a.nonce; G.state.profile = { sub: 'g-888', email: 'unverified@example.com', email_verified: false };
    r = await callback(a, a.cookie);
    assert.strictEqual(r.headers.get('location'), '/#gerror-failed');
    // a broken cookie header is ignored, not an error
    assert.strictEqual((await fetch(S.base + '/api/health', { headers: { Cookie: 'hf_oauth=%E0%A4%A; x=%zz' } })).status, 200);
  } finally { await S.stop(); await G.close(); }
});

check('behind a proxy: a made-up X-Forwarded-For cannot dodge the rate limits', async () => {
  const S = await startServer({ TRUST_PROXY: 'true' });
  try {
    // The proxy writes the real address at the right-hand end. Whatever the visitor puts on the left is ignored.
    let last = 0;
    for (let i = 0; i < 34; i++) {
      const r = await fetch(S.base + '/api/login', { method: 'POST', headers: H(S.base, { 'X-Forwarded-For': '10.' + i + '.7.7, 203.0.113.9' }), body: JSON.stringify({ email: 'nobody' + i + '@example.com', password: 'x' }) });
      last = r.status;
    }
    assert.strictEqual(last, 429, 'the limit follows the real address');
    const other = await fetch(S.base + '/api/login', { method: 'POST', headers: H(S.base, { 'X-Forwarded-For': '10.1.7.7, 198.51.100.4' }), body: JSON.stringify({ email: 'nobody@example.com', password: 'x' }) });
    assert.strictEqual(other.status, 401, 'a visitor at another real address is not affected');
    const junk = await fetch(S.base + '/api/health', { headers: { 'X-Forwarded-For': '<script>, not-an-ip' } });
    assert.strictEqual(junk.status, 200, 'a junk header falls back to the connection\'s own address');
  } finally { await S.stop(); }
});

check('malformed addresses get a plain "bad request", not a server error', async () => {
  const S = await startServer({});
  try {
    const http = require('http');
    const raw = (p) => new Promise((resolve, reject) => { http.get(S.base + p, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject); });
    for (const p of ['/%00', '/privacy%00', '/styles.css%00.html', '/a%0d%0ab', '/%E0%A4%A']) assert.strictEqual(await raw(p), 400, p);
    assert(!/Request failed/.test(S.out()), 'and nothing is logged as a fault');
    assert.strictEqual(await raw('/privacy'), 200);
  } finally { await S.stop(); }
});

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
    const db=new (require('node:sqlite').DatabaseSync)(path.join(S.dir,'holdfast.db'),{readOnly:true});
    const account=JSON.parse(db.prepare("SELECT json FROM docs WHERE col='users'").get().json);
    db.close();
    assert(account.pass.startsWith('$argon2id$v=19$'));
    assert.equal((await post(S.base,'/api/login',{email:account.email,password:'tangerine-kayak-9'})).r.status,200);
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
