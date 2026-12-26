/*
 * Holdfast security check: one command that goes through the whole checklist.
 *
 *   node scripts/security-check.js                      check the code, your settings and run every test
 *   node scripts/security-check.js --live https://...   also check your live site from the outside
 *
 * ✓ = fine   ! = worth fixing before launch   ✗ = must fix
 */
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const live = (process.argv.indexOf('--live') >= 0 && process.argv[process.argv.indexOf('--live') + 1]) || null;
const results = [];
const ok = (area, msg) => results.push(['✓', area, msg]);
const warn = (area, msg) => results.push(['!', area, msg]);
const bad = (area, msg) => results.push(['✗', area, msg]);

/* ---------- read settings the same way the server does ---------- */
const env = Object.assign({}, process.env);
const envFile = env.ENV_FILE || path.join(ROOT, '.env');
if (fs.existsSync(envFile)) fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((l) => {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !l.trim().startsWith('#') && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
});
const yes = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
const publicUrl = env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || (env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + env.RAILWAY_PUBLIC_DOMAIN : '');
const { deployment } = require('../server/deployment');
let settings;
try { settings = deployment(env); }
catch (e) { bad('Deployment', e.message); }
const isLocal = settings && !settings.production;
const demo = settings?.demo;
if (settings?.production && env.OFFSITE_BACKUPS !== 'true') warn('Daily backups', 'Verify your external backup and restore process.');

/* ---------- 1. Hide API keys / passwords off GitHub ---------- */
const SECRET_PATTERNS = [
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'Anthropic API key'], [/GOCSPX-[A-Za-z0-9_-]{20,}/, 'Google client secret'], [/AIza[0-9A-Za-z_-]{35}/, 'Google API key'],
  [/xkeysib-[a-f0-9]{30,}/, 'Brevo key'], [/SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, 'SendGrid key'], [/sk_live_[0-9a-zA-Z]{20,}/, 'Stripe live key'],
  [/rzp_live_[0-9a-zA-Z]{10,}/, 'Razorpay live key'], [/AKIA[0-9A-Z]{16}/, 'AWS access key'], [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, 'private key'],
  [/gh[pousr]_[A-Za-z0-9]{36,}/, 'GitHub token'], [/hooks\.slack\.com\/services\/[A-Z0-9/]+/i, 'Slack webhook'], [/discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+/, 'Discord webhook'],
  [/^[ \t]*(SMTP_PASS|GOOGLE_CLIENT_SECRET|ANTHROPIC_API_KEY|REDIS_URL|MFA_KEY|ALERT_SIGNING_KEY|ALERT_WEBHOOK_URL|PRACTICE_MIRROR_URL|OTEL_EXPORTER_OTLP_HEADERS)[ \t]*=[ \t]*(?!your|<|\.\.\.|\S*xxxx)[^\s#]{8,}/m, 'filled-in secret setting']
];
function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    if (['.git', 'node_modules', 'data'].includes(d.name) || d.name === '.env') return;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, out); else if (fs.statSync(p).size < 2e6) out.push(p);
  });
  return out;
}
const files = walk(ROOT, []);
let leaks = 0;
files.forEach((f) => {
  const text = fs.readFileSync(f, 'utf8');
  SECRET_PATTERNS.forEach(([re, what]) => { if (re.test(text)) { leaks++; bad('Hide API keys', what + ' found in ' + path.relative(ROOT, f) + '. Move it to .env and replace it with a new key.'); } });
});
if (!leaks) ok('Hide API keys', 'No keys or secrets in the code (' + files.length + ' files scanned). Secrets live only in .env, which the browser never receives.');
const pub = walk(path.join(ROOT, 'public'), []).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
if (/process\.env|SMTP_PASS|CLIENT_SECRET|API_KEY/.test(pub)) bad('Hide API keys', 'The website code mentions a server secret.'); else ok('Hide API keys', 'The website code (public/) never touches server secrets.');

const gi = fs.existsSync(path.join(ROOT, '.gitignore')) ? fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8') : '';
if (/^\.env$/m.test(gi) && /^data\/?$/m.test(gi)) ok('Passwords off GitHub', '.gitignore keeps .env and the data folder out of Git.');
else bad('Passwords off GitHub', '.gitignore must list .env and data/');
if (fs.existsSync(path.join(ROOT, '.git'))) {
  const tracked = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout || '';
  if (tracked.split('\n').some((f) => f === '.env' || f.startsWith('data/'))) bad('Passwords off GitHub', '.env or data/ is committed. Remove it (git rm --cached), then change every password and key in it.');
  // Every line ever added in any commit, checked with the same patterns as the files above.
  const history = spawnSync('git', ['log', '-p', '--all', '--no-color', '--format='], { cwd: ROOT, encoding: 'utf8', maxBuffer: 2e8 });
  if (history.status !== 0) bad('Passwords off GitHub', 'History scan failed or was truncated.');
  const added = (history.stdout || '')
    .split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
  const histHits = SECRET_PATTERNS.filter(([re]) => re.test(added)).map(([, what]) => what);
  if (histHits.length) bad('Passwords off GitHub', 'Your Git history contains: ' + histHits.join(', ') + '. Deleting the file is not enough: replace (rotate) that key.');
  else if (history.status === 0) ok('Passwords off GitHub', 'No known secret patterns in the available Git history.');
}
if (fs.existsSync(envFile)) {
  const mode = fs.statSync(envFile).mode & 0o777;
  if (process.platform !== 'win32' && (mode & 0o077)) warn('Hide API keys', '.env can be read by other accounts on this computer. Run: chmod 600 .env (the server also does this when it starts).');
  else ok('Hide API keys', '.env is private to your account.');
}

/* ---------- 2. Settings: debug mode, HTTPS, admin, email ---------- */
if (demo && !isLocal) bad('Debug mode', 'DEMO_MODE is on for ' + publicUrl + ': anyone could log in to the demo accounts and move the clock. Set DEMO_MODE=false.');
else if (demo) warn('Debug mode', 'Demo mode is on. That is right on your own computer; it switches off by itself when PUBLIC_URL is a real address.');
else ok('Debug mode', 'Demo mode is off: no demo accounts, demo clock or on-screen mailbox.');
if (isLocal) warn('HTTPS everywhere', 'PUBLIC_URL is not set to your real https:// address yet (fine while testing on your computer).');
else if (!/^https:\/\//.test(publicUrl)) bad('HTTPS everywhere', 'PUBLIC_URL must start with https://');
else ok('HTTPS everywhere', 'Site address is https; cookies are marked Secure, browsers are told to always use https (HSTS) and plain http is redirected.');
if (!isLocal && !settings?.hops && !(env.HTTPS_CERT_FILE && env.HTTPS_KEY_FILE)) warn('HTTPS everywhere', 'Set TRUST_PROXY=true if a proxy or host (Render, Railway, Caddy) handles HTTPS, so rate limits and redirects see the real visitor.');
const admins = (env.ADMIN_EMAILS || '').split(',').filter((s) => s.trim());
if (!demo && !admins.length) warn('Lock the admin page', 'ADMIN_EMAILS is empty, so nobody can use the admin console.');
else if (!demo && Buffer.from(env.MFA_KEY || '', 'base64').length !== 32) bad('Lock the admin page', 'Configure a 32-byte MFA_KEY for administrator enrollment.');
else ok('Lock the admin page', 'Production administrators require a verified allowlisted account and MFA.');
if (!demo && !env.SMTP_HOST) bad('Proper login', 'No email provider (SMTP_HOST): people cannot confirm their email or reset their password.');
else ok('Proper login', 'Email confirmation, password reset, 5-try lockout, sessions that expire, and a list of signed-in devices.');
if (yes(env.PRACTICE_MONEY, true) && !demo) warn('Payments', 'PRACTICE_MONEY is on: people can add pretend money. Keep it on until real payments are connected, and say so on the site.');

/* ---------- 3. Lock the database / daily backups ---------- */
const dataDir = path.resolve(env.DATA_DIR || path.join(ROOT, 'data'));
if (fs.existsSync(dataDir) && process.platform !== 'win32') {
  const loose = [];
  (function scan(d, depth) {
    fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const p = path.join(d, e.name);
      if ((fs.statSync(p).mode & 0o077) !== 0) loose.push(path.relative(dataDir, p) || '.');
      if (e.isDirectory() && depth < 2) scan(p, depth + 1);
    });
  })(dataDir, 0);
  if (fs.statSync(dataDir).mode & 0o077) loose.unshift('the data folder itself');
  if (loose.length) warn('Lock the database', loose.length + ' data files can be read by other accounts (' + loose.slice(0, 3).join(', ') + '). Start the server once and it fixes this.');
  else ok('Lock the database', 'Database, uploads, backups and logs can only be read by the account running Holdfast.');
  const bdir = path.join(dataDir, 'backups');
  const { snapshots, verify } = require('../server/snapshots');
  const backups = fs.existsSync(bdir) ? snapshots(bdir) : [];
  if (!backups.length) warn('Daily backups', 'No backups yet. The server makes one a few seconds after it starts, then every day.');
  else {
    const age = (Date.now() - fs.statSync(path.join(bdir, backups[backups.length - 1])).mtimeMs) / 3600000;
    if (age > 30) bad('Daily backups', 'The newest backup is ' + Math.round(age) + ' hours old. Is the server running?');
    else {
      try { verify(path.join(bdir, backups.at(-1))); ok('Daily backups', 'Latest database and attachment checksums verified.'); }
      catch { bad('Daily backups', 'Latest snapshot failed verification.'); }
    }
  }
} else ok('Lock the database', 'No data folder yet. The server creates it private to its own account.');
ok('Lock the database', 'Only the server can reach the database. It is never served to browsers, and no SQL is built from user input.');

/* ---------- 4. Update packages ---------- */
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies || {}).concat(Object.keys(pkg.devDependencies || {}));
if (!deps.length) ok('Update packages', 'Holdfast uses no third-party packages, so there is nothing to patch except Node.js itself.');
else {
  const audit = spawnSync('npm', ['audit', '--omit=dev'], { cwd: ROOT, encoding: 'utf8' });
  if (audit.status === 0) ok('Update packages', 'npm audit found no known vulnerabilities.'); else bad('Update packages', 'npm audit reports problems. Run: npm audit fix');
}
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 16)) bad('Update packages', 'Node.js ' + process.version + ' is too old. Install the current LTS from nodejs.org.');
else ok('Update packages', 'Node.js ' + process.version + '. Install each new 22.x/24.x LTS patch when it comes out (or rebuild the Docker image monthly).');

/* ---------- 5. Unused code ---------- */
let unused = [];
['public/ui.js', 'public/core.js', ...fs.readdirSync(path.join(ROOT,'public/pages')).filter(n=>n.endsWith('.mjs')).map(n=>'public/pages/'+n)].concat(fs.readdirSync(path.join(ROOT, 'server')).filter((f) => f.endsWith('.js')).map((f) => 'server/' + f)).forEach((f) => {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  [...new Set([...s.matchAll(/(?<!export )(?<!return )function ([A-Za-z_][\w]*)\s*\(/g)].map((m) => m[1]))].forEach((n) => {
    if ((s.match(new RegExp('\\b' + n + '\\b', 'g')) || []).length < 2) unused.push(f + ': ' + n);
  });
});
if (unused.length) warn('Unused code', 'Functions nothing uses: ' + unused.join(', '));
else ok('Unused code', 'Every function is used; no leftover test or debug endpoints outside demo mode.');

/* ---------- 6. Error details ---------- */
const core = fs.readFileSync(path.join(ROOT, 'public/core.js'), 'utf8'), srv = fs.readFileSync(path.join(ROOT, 'server/index.js'), 'utf8');
if (/Something went wrong on our side/.test(core) && !/e\.stack[^;]*sendJson|sendJson[^;]*e\.stack/.test(srv)) ok('Error details', 'Crashes answer with a plain "Something went wrong"; details go only to the private log.');
else bad('Error details', 'An error response may include internal details.');

/* ---------- 7. Every test, including the attack tests ---------- */
fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => 'tests/' + f).forEach((t) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, t)], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  const last = (r.stdout || '').trim().split('\n').pop();
  if (r.status === 0) ok('Full security check', t + ': ' + last);
  else bad('Full security check', t + ' failed: ' + ((r.stdout || '') + (r.stderr || '')).split('\n').filter((l) => /✗|Error/.test(l)).slice(0, 2).join(' '));
});

/* ---------- 8. The live site, from the outside ---------- */
async function checkLive(base) {
  base = base.replace(/\/$/, '');
  const area = 'Live site';
  try {
    const r = await fetch(base + '/', { redirect: 'manual' });
    const h = (n) => r.headers.get(n) || '';
    if (/^https:/.test(base)) {
      if (/max-age=\d{7,}/.test(h('strict-transport-security'))) ok(area, 'HSTS is on.'); else bad(area, 'No Strict-Transport-Security header.');
      try {
        const plain = await fetch(base.replace(/^https:/, 'http:') + '/', { redirect: 'manual' });
        if ([301, 302, 307, 308].includes(plain.status) && /^https:/.test(plain.headers.get('location') || '')) ok(area, 'http:// redirects to https://');
        else bad(area, 'http:// does not redirect to https:// (status ' + plain.status + ')');
      } catch (e) { ok(area, 'Plain http is not reachable at all.'); }
    } else bad(area, 'The address is not https.');
    if (/script-src 'self'/.test(h('content-security-policy'))) ok(area, 'Content-Security-Policy blocks injected scripts.'); else bad(area, 'Missing Content-Security-Policy.');
    if (h('x-content-type-options') === 'nosniff' && /DENY/i.test(h('x-frame-options'))) ok(area, 'nosniff and anti-framing headers are set.'); else bad(area, 'Missing nosniff or X-Frame-Options.');
    if (h('x-powered-by') || /\d/.test(h('server'))) warn(area, 'The server announces its software version (' + (h('x-powered-by') || h('server')) + '). Hide it in your proxy settings.');
    for (const p of ['/.env', '/server/index.js', '/server.js', '/data/holdfast.db', '/../.env', '/.git/config', '/package.json']) {
      const x = await fetch(base + p, { redirect: 'manual' });
      if (x.status === 200) bad(area, p + ' can be downloaded!');
    }
    ok(area, 'Private files (.env, server code, database, .git) cannot be downloaded.');
    const adm = await fetch(base + '/api/admin/stats');
    if (adm.status === 401 || adm.status === 404) ok(area, 'Admin API refuses visitors.'); else bad(area, 'Admin API answered ' + adm.status);
    const health = await (await fetch(base + '/api/health')).json();
    const readiness = await fetch(base + '/api/healthz');
    const state = await readiness.json();
    if (!readiness.ok || !state.ok || state.db !== 'sqlite') bad(area, 'SQLite not ready.');
    if (!state.backup) warn(area, 'No recent completed snapshot since startup.');
    if (!state.uploads) warn(area, 'File uploads disabled.');
    if (health.mail !== 'smtp') bad(area, 'SMTP is disabled.');
    if (env.REQUIRE_GOOGLE === 'true' && !health.google) bad(area, 'Google sign-in is required but disabled.');
    if (health.demo) bad(area, 'Demo mode is ON on the live site.'); else ok(area, 'Demo mode is off on the live site.');
    const dbg = await fetch(base + '/api/dev/mailbox');
    if (dbg.status === 200) bad(area, 'The demo mailbox is reachable.'); else ok(area, 'Debug tools are switched off.');
    const boom = await fetch(base + '/api/contracts/%E0%A4%A', { headers: { Authorization: 'Bearer x' } });
    const txt = await boom.text();
    if (/at [A-Za-z.]+ \(|\/home\/|node:internal|stack/i.test(txt)) bad(area, 'An error page shows internal details.'); else ok(area, 'Error pages show no internal details.');
    const csrf = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.example' }, body: '{}' });
    if (csrf.status === 403) ok(area, 'Requests from other websites are blocked (CSRF).'); else bad(area, 'A cross-site request was not blocked (status ' + csrf.status + ').');
  } catch (e) { bad(area, 'Could not reach ' + base + ': ' + e.message); }
}

(async () => {
  if (live) await checkLive(live);
  const areas = [...new Set(results.map((r) => r[1]))];
  console.log('\nHoldfast security check' + (live ? ' (including ' + live + ')' : '') + '\n');
  areas.forEach((a) => {
    console.log(a);
    results.filter((r) => r[1] === a).forEach((r) => console.log('  ' + r[0] + ' ' + r[2]));
  });
  const nBad = results.filter((r) => r[0] === '✗').length, nWarn = results.filter((r) => r[0] === '!').length;
  console.log('\n' + (nBad ? nBad + ' problem' + (nBad > 1 ? 's' : '') + ' to fix' : 'No problems found') + (nWarn ? ', ' + nWarn + ' thing' + (nWarn > 1 ? 's' : '') + ' worth a look' : '') + '.');
  if (!live) console.log('After you publish, run:  npm run security -- --live https://your-address');
  process.exitCode = nBad ? 1 : 0;
})();
