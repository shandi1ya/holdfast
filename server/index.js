/*
 * Holdfast server.
 * Run it with:  npm start  (or node server/index.js)     then open  http://localhost:3000
 *
 * What it does
 * - Serves the website from the "public" folder and answers /api/... using the rules in public/core.js
 * - Saves everything in an SQLite database (data/holdfast.db) and uploaded files in data/files
 * - Keeps you signed in with a secure, HttpOnly cookie; protects against cross-site requests (CSRF)
 * - Sends email (verification, password reset, notifications) through any SMTP provider
 * - Sends live updates to open pages, makes PDF contract records, takes daily database backups
 * - Google sign-in, virus scanning and AI dispute summaries turn on when configured
 * - Fills in each page's address for search engines and link previews, serves a "page not found" page,
 *   and keeps anonymous visit counts for the admin console
 *
 * Every setting lives in a .env file — see .env.example and docs/DEPLOY.md.
 * Uses only what comes with Node.js 22.16+ — nothing to install.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createApp, emptyStore } = require('../public/core.js');
const google = require('./google.js');
const dbLib = require('./db.js');
const { createFileStore } = require('./files.js');
const { createMailer } = require('./mailer.js');
const { contractPdf } = require('./pdf.js');
const { createLogger } = require('./logger.js');
const ai = require('./ai.js');
const site = require('./site.js');

// Everything this program creates (database, uploads, backups, logs) is readable only by the account running it
process.umask(0o077);

/* ---------- settings (.env file; real environment variables win) ---------- */
function loadEnv(file) {
  try {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch (e) { /* no .env file: that's fine */ }
}
const ROOT = path.join(__dirname, '..');
loadEnv(process.env.ENV_FILE || path.join(ROOT, '.env'));
const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
// On Render or Railway, use the address the host gives the site when PUBLIC_URL isn't set.
const { deployment, hasSpace } = require('./deployment.js');
const runtime = deployment(env);
const PUBLIC_URL = runtime.url;

const CFG = {
  port: Number(env.PORT) || 3000,
  host: runtime.host,
  dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
  demo: runtime.demo,
  practiceMoney: bool(env.PRACTICE_MONEY, true),
  adminEmails: (env.ADMIN_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: runtime.hops > 0,
  maxUploadMb: runtime.maxUploadMb,
  backupKeep: runtime.backupKeep,
  certFile: env.HTTPS_CERT_FILE || '', keyFile: env.HTTPS_KEY_FILE || '',
  googleId: (env.GOOGLE_CLIENT_ID || '').trim(), googleSecret: (env.GOOGLE_CLIENT_SECRET || '').trim(),
  smtp: {
    host: env.SMTP_HOST || '', port: Number(env.SMTP_PORT) || (bool(env.SMTP_SECURE, false) ? 465 : 587),
    secure: bool(env.SMTP_SECURE, Number(env.SMTP_PORT) === 465), user: env.SMTP_USER || '', pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || ('Holdfast <' + (env.SMTP_USER || 'no-reply@localhost') + '>'), allowPlain: bool(env.SMTP_ALLOW_PLAIN, false)
  },
  aiKey: env.AI_SUMMARIES === 'true' ? (env.ANTHROPIC_API_KEY || '') : '', aiModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  alertWebhook: env.ALERT_WEBHOOK_URL || ''
};
const HTTPS_ON = !!(CFG.certFile && CFG.keyFile);
CFG.publicUrl = (PUBLIC_URL || (HTTPS_ON ? 'https' : 'http') + '://localhost:' + CFG.port).replace(/\/$/, '');
const SECURE_COOKIE = CFG.publicUrl.startsWith('https://');
const PUBLIC_ORIGIN = new URL(CFG.publicUrl).origin;
if (!!CFG.googleId !== !!CFG.googleSecret || (CFG.googleId && !site.validGoogleId(CFG.googleId))) {
  throw new Error('Backend Google sign-in requires a valid Web client ID and matching secret');
}
const GOOGLE_ON = !!(CFG.googleId && CFG.googleSecret);
const REDIRECT_URI = CFG.publicUrl + '/auth/google/callback';
const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = Math.ceil(CFG.maxUploadMb * 1024 * 1024 * 1.4) + 64 * 1024; // base64 makes files ~33% bigger
const COOKIE = SECURE_COOKIE ? '__Host-hf_session' : 'hf_session';
const OAUTH_COOKIE = SECURE_COOKIE ? '__Host-hf_oauth' : 'hf_oauth';   // ties a Google sign-in to the browser that started it
// How many proxies of our own sit in front (TRUST_PROXY=2 for two). "true" means one.
const PROXY_HOPS = runtime.hops;
const MAX_JSON = 200 * 1024; // forms are small; only file uploads may be bigger

/* ---------- start-up safety checks ---------- */
const [NODE_MAJOR, NODE_MINOR] = process.versions.node.split('.').map(Number);
if (NODE_MAJOR < 22 || (NODE_MAJOR === 22 && NODE_MINOR < 16)) { console.error('Holdfast needs Node.js 22.16 or newer (you have ' + process.version + '). Download the LTS version from https://nodejs.org'); process.exit(1); }
if (env.HOLDFAST_CONTAINER && !fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => line.split(' ')[4] === '/data')) {
  throw new Error('Mount a persistent Docker volume at /data');
}
fs.mkdirSync(CFG.dataDir, { recursive: true, mode: 0o700 });
if (fs.lstatSync(CFG.dataDir).isSymbolicLink() || [ROOT, PUBLIC_DIR, path.parse(CFG.dataDir).root].includes(CFG.dataDir) ||
    CFG.dataDir.startsWith(PUBLIC_DIR + path.sep) || ROOT.startsWith(CFG.dataDir + path.sep)) {
  throw new Error('Use a dedicated private DATA_DIR outside the public directory');
}
if (runtime.production && fs.readdirSync(CFG.dataDir).some(n => !/^(holdfast\.db(-wal|-shm|-journal)?|db\.json(\.imported)?|files|logs|backups|lost\+found)$/.test(n))) {
  throw new Error('Unexpected files in production DATA_DIR. Verify the mount before startup.');
}
fs.chmodSync(CFG.dataDir, 0o700);

/* ---------- logging, database, files, email ---------- */
const logger = createLogger(path.join(CFG.dataDir, 'logs'), { webhook: CFG.alertWebhook });
const log = logger.log;
const db = dbLib.open(CFG.dataDir, emptyStore, log);
const store = db.store;
if (runtime.production && (store.clock.offsetMs || Object.values(store.users).some(u => /^demo-/.test(u.salt || '')))) {
  throw new Error('Use a clean production database. This volume contains demo state.');
}
const files = createFileStore(path.join(CFG.dataDir, 'files'), log, runtime.scan);
const moved = files.migrate(store);
if (moved) log('info', 'Moved ' + moved + ' uploaded files out of the database onto disk');
const mailer = createMailer(CFG.smtp, log);
// lock down files made by older versions too
(function lockDown(dir, depth) {
  try {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
      const p = path.join(dir, d.name);
      if (d.isSymbolicLink() || d.name === 'lost+found') return;
      if (d.isDirectory()) { fs.chmodSync(p, 0o700); if (depth < 3) lockDown(p, depth + 1); } else fs.chmodSync(p, 0o600);
    });
  } catch (e) { /* not ours to change */ }
})(CFG.dataDir, 0);

/* ---------- live updates (Server-Sent Events) ---------- */
const streams = new Map(); // userId -> Set(res)
const pendingPush = new Set();
let pushTimer = null;
function onChange(ids) {
  ids.forEach((id) => pendingPush.add(id));
  if (!pushTimer) pushTimer = setTimeout(flushPush, 250);
}
function flushPush() {
  pushTimer = null;
  pendingPush.forEach((id) => (streams.get(id) || []).forEach((res) => { try { res.write('event: change\ndata: {}\n\n'); } catch (e) { /* closed */ } }));
  pendingPush.clear();
}

// Publish effects only after their originating change is durable.
let fatalWrite = false;
const mailAfterCommit = [];
const changesAfterCommit = new Set();
const security = require('./security.js').security(PUBLIC_ORIGIN, env.MFA_KEY);
const addresses = list => (list || '').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
const app = createApp(store, {
  security: CFG.demo ? null : security,
  requireAdminMfa: !CFG.demo,
  jurorEmails: addresses(env.JUROR_EMAILS),
  readOnlyAdmins: addresses(env.READ_ONLY_ADMINS),
  randomId: () => crypto.randomBytes(12).toString('hex'),
  // scrypt, a deliberately slow password hash. Newer passwords ("s2$" salts) use stronger settings (~100 ms each).
  hashPassword: (pw, salt) => crypto.scryptSync(String(pw).slice(0, 1024), salt, 32, String(salt).startsWith('s2$') ? { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } : {}).toString('hex'),
  safeEqual: (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); },
  maxFileBytes: CFG.maxUploadMb * 1024 * 1024,
  publicUrl: CFG.publicUrl,
  demo: CFG.demo,
  practiceMoney: CFG.practiceMoney,
  adminEmails: CFG.adminEmails,
  googleEnabled: GOOGLE_ON,
  aiEnabled: !!CFG.aiKey,
  fileStore: files,
  storageQuota: runtime.quota,
  sendEmail: mailer ? (msg) => mailAfterCommit.push(msg) : (CFG.demo ? null : (msg) => log('warn', 'Email not sent because SMTP is not set up', { to: msg.to, subject: msg.subject })),
  onChange: ids => ids.forEach(id => changesAfterCommit.add(id)),
  onError: (e) => log('error', 'Unexpected error in the rules engine', { error: e.message, stack: String(e.stack || '').split('\n').slice(0, 4).join(' | ') })
});
if (app.seedDemo()) log('info', 'Created demo accounts (password demo123): client@demo.in, freelancer@demo.in, freelancer2@demo.in, arbitrator@demo.in, admin@demo.in');
function stopWrites(e) {
  if (fatalWrite) return;
  fatalWrite = true;
  log('error', 'Storage failure. Restart required to reload committed state.', { error: e.message });
  // Never persist the uncommitted in-memory snapshot, even during shutdown.
  setTimeout(() => { db.close(); process.exit(1); }, 1000).unref();
}
function save() {
  if (fatalWrite) return false;
  try { db.save(); } catch (e) { stopWrites(e); return false; }
  if (changesAfterCommit.size) { onChange([...changesAfterCommit]); changesAfterCommit.clear(); }
  for (const msg of mailAfterCommit.splice(0)) mailer.send(msg);
  return true;
}
function unavailable(res) {
  return sendJson(res, 503, { ok: false, error: 'Storage unavailable. Please retry later.' }, { 'Retry-After': '30' });
}
let lastWriteProbe = 0;
function ready() {
  if (fatalWrite || !hasSpace(CFG.dataDir, runtime.reserve)) return false;
  if (Date.now() - lastWriteProbe > 30000) {
    try { db.checkWrite(); lastWriteProbe = Date.now(); }
    catch (err) { stopWrites(err); return false; }
  }
  return true;
}
if (!ready() || !save()) throw new Error('Persistent storage is unavailable or low on space');

/* ---------- helpers ---------- */
/* The visitor's IP address, used for rate limits and the device list.
   Behind a proxy the address arrives in a header, and a visitor can send their own copy of X-Forwarded-For
   to pretend to be someone else. So: use the header the host itself overwrites (Cloudflare in front of
   Render, Railway's edge), otherwise count back from the right-hand end of X-Forwarded-For, which is the
   part written by our own proxy. */
const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;
function clientIp(req) {
  const direct = req.socket.remoteAddress || '';
  if (!CFG.trustProxy) return direct;
  const h = req.headers;
  const single = (env.RENDER && h['cf-connecting-ip']) || (env.RAILWAY_ENVIRONMENT && h['x-real-ip']) || '';
  if (single && IP_RE.test(String(single).trim())) return String(single).trim();
  const chain = String(h['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  const ip = chain[chain.length - PROXY_HOPS];
  return ip && IP_RE.test(ip) ? ip : direct;
}
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch (e) { /* a malformed cookie is ignored */ } } });
  return out;
}
function oauthCookie(value) {
  const base = OAUTH_COOKIE + '=' + (value || '') + '; Path=/; HttpOnly; SameSite=Lax' + (SECURE_COOKIE ? '; Secure' : '');
  return value ? base + '; Max-Age=' + 15 * 60 : base + '; Max-Age=0';
}
function sameSecret(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function sessionCookie(token) {
  const base = COOKIE + '=' + (token || '') + '; Path=/; HttpOnly; SameSite=Lax' + (SECURE_COOKIE ? '; Secure' : '');
  return token ? base + '; Max-Age=' + 90 * 86400 : base + '; Max-Age=0';
}

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'",
  "frame-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self' https://accounts.google.com", "frame-ancestors 'none'"
].join('; ');
function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (SECURE_COOKIE) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
function sendJson(res, status, obj, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}));
  res.end(JSON.stringify(obj));
}
function redirect(res, where, extra) { res.writeHead(302, Object.assign({ Location: where, 'Cache-Control': 'no-store' }, extra || {})); res.end(); }
function attachmentName(name) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return 'filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(name);
}

/* ---------- rate limits (per IP, fixed windows) ---------- */
const buckets = new Map();
function limited(key, max, windowMs) {
  const t = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.n++;
  return b.n > max ? Math.ceil((b.reset - t) / 1000) : 0;
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();
const AUTH_ROUTES = /^\/api\/(login|register|password|verify|auth|google)/;

/* ---------- static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};
const staticCache = new Map();
// Pages carry markers such as %SITE_URL%; they are filled in here (see server/site.js)
const SITE = site.siteVars({ siteUrl: CFG.publicUrl, analytics: 'server', contactEmail: env.CONTACT_EMAIL });
const SITE_TAG = crypto.createHash('sha256').update(JSON.stringify(SITE)).digest('hex').slice(0, 6);
const NOT_FOUND_PAGE = path.join(PUBLIC_DIR, '404.html');
function sendFile(req, res, file, st, status) {
  const templated = site.TEMPLATED.test(file);
  const etag = '"' + st.size.toString(36) + '-' + st.mtimeMs.toString(36) + (templated ? '-' + SITE_TAG : '') + '"';
  if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
  let data = staticCache.get(file + etag);
  if (!data) {
    data = fs.readFileSync(file);
    if (templated) data = Buffer.from(site.render(data.toString('utf8'), SITE));
    staticCache.set(file + etag, data);
  }
  res.writeHead(status, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': status === 200 ? 'no-cache' : 'no-store', ETag: etag, 'Content-Length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}
function notFound(req, res) {
  fs.stat(NOT_FOUND_PAGE, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    sendFile(req, res, NOT_FOUND_PAGE, st, 404);
  });
}
function serveStatic(req, res) {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); return res.end('Bad request'); }
  if (/[\x00-\x1f\x7f]/.test(p)) { res.writeHead(400); return res.end('Bad request'); }
  if (p === '/') p = '/index.html';
  // one address per page: /privacy.html moves to /privacy
  if (/^\/[a-z0-9-]+\.html$/.test(p) && p !== '/index.html' && p !== '/404.html') { res.writeHead(301, { Location: p.slice(0, -5) }); return res.end(); }
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  // "/privacy" is the file privacy.html
  const candidates = path.extname(file) ? [file] : [file, file + '.html'];
  (function next(i) {
    if (i >= candidates.length) return notFound(req, res);
    fs.stat(candidates[i], (err, st) => {
      if (err || !st.isFile()) return next(i + 1);
      sendFile(req, res, candidates[i], st, candidates[i] === NOT_FOUND_PAGE ? 404 : 200);
    });
  })(0);
}

/* ---------- Google sign-in ---------- */
const oauthStates = new Map(); // state -> { nonce, bind, exp }  (protects against forged callbacks)
async function handleGoogle(req, res, ctx) {
  const url = new URL(req.url, CFG.publicUrl);
  if (!GOOGLE_ON) return redirect(res, '/#login');
  if (url.pathname === '/auth/google') {
    for (const [k, v] of oauthStates) if (v.exp < Date.now()) oauthStates.delete(k);
    if (oauthStates.size > 5000) return redirect(res, '/#gerror-failed');
    const state = crypto.randomBytes(16).toString('hex');
    const nonce = crypto.randomBytes(16).toString('hex');
    // A private cookie for this browser. Google's reply is only accepted from the browser that holds it,
    // so nobody can hand you a link that finishes *their* sign-in in *your* browser.
    const bind = crypto.randomBytes(16).toString('hex');
    oauthStates.set(state, { nonce, bind, exp: Date.now() + 10 * 60 * 1000 });
    return redirect(res, google.authUrl({ clientId: CFG.googleId, redirectUri: REDIRECT_URI, state, nonce }), { 'Set-Cookie': oauthCookie(bind) });
  }
  if (url.pathname === '/auth/google/callback') {
    const state = url.searchParams.get('state');
    const saved = state && oauthStates.get(state);
    oauthStates.delete(state);
    if (url.searchParams.get('error')) return redirect(res, '/#gerror-cancelled');
    if (!saved || saved.exp < Date.now()) return redirect(res, '/#gerror-expired');
    const bind = parseCookies(req)[OAUTH_COOKIE] || '';
    if (!bind || !sameSecret(bind, saved.bind)) { log('warn', 'Google sign-in refused: reply arrived in a different browser'); return redirect(res, '/#gerror-expired'); }
    ctx.oauthBind = bind;
    try {
      const idToken = await google.exchangeCode({ code: url.searchParams.get('code'), clientId: CFG.googleId, clientSecret: CFG.googleSecret, redirectUri: REDIRECT_URI });
      const profile = await google.verifyCurrentToken(idToken, { clientId: CFG.googleId, nonce: saved.nonce });
      const r = app.googleSignIn(profile, ctx);
      if (!save()) return unavailable(res);
      return redirect(res, '/#g-' + r.code);
    } catch (e) {
      log('warn', 'Google sign-in failed', { error: e.message });
      return redirect(res, '/#gerror-failed');
    }
  }
  res.writeHead(404); res.end('Not found');
}

/* ---------- API ---------- */
function readBody(req, res, cb) {
  let size = 0;
  const limit = req.url.split('?')[0] === '/api/files' ? MAX_BODY : MAX_JSON;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > limit) { if (!res.headersSent) sendJson(res, 413, { error: limit === MAX_JSON ? 'That is too long.' : 'That is too large. Files can be up to ' + CFG.maxUploadMb + ' MB.' }); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    if (!chunks.length) return cb({});
    let parsed;
    try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return sendJson(res, 400, { error: 'Invalid JSON' }); }
    cb(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
  });
}

function handleApi(req, res, ctx) {
  const url = new URL(req.url, CFG.publicUrl);
  const cookies = parseCookies(req);
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const cookieToken = cookies[COOKIE] || null;
  const token = bearer || cookieToken;
  ctx.oauthBind = cookies[OAUTH_COOKIE] || '';
  const browser = req.headers['x-holdfast'] === '1';   // our own pages; other API clients send "X-Holdfast: api" and get a token back

  // CSRF: every change must carry the X-Holdfast header (other websites can't add it without our permission)
  // and, when the browser says where it came from, come from our own site.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !bearer) {
    const origin = req.headers.origin;
    if (!req.headers['x-holdfast'] || (origin && origin !== PUBLIC_ORIGIN && !sameHost(origin, req))) {
      return sendJson(res, 403, { error: 'This request was blocked because it did not come from the Holdfast website.' });
    }
  }

  // rate limits
  const ip = ctx.ip;
  let wait = limited('all:' + ip, 600, 60000);
  if (!wait && req.method === 'POST' && AUTH_ROUTES.test(url.pathname)) wait = limited('auth:' + ip, 30, 10 * 60000);
  if (!wait && req.method === 'POST' && url.pathname === '/api/files') wait = limited('up:' + ip, 60, 10 * 60000);
  if (!wait && req.method === 'POST' && /^\/api\/(account|reports)/.test(url.pathname)) wait = limited('acct:' + ip, 60, 10 * 60000);
  if (!wait && url.pathname === '/api/users/lookup') wait = limited('look:' + ip, 60, 10 * 60000);
  if (!wait && url.pathname === '/api/visit') wait = limited('visit:' + ip, 120, 10 * 60000);
  if (wait) return sendJson(res, 429, { error: 'Too many requests. Please wait ' + wait + ' seconds and try again.' }, { 'Retry-After': String(wait) });

  if (url.pathname === '/api/healthz') return sendJson(res, 200, { ok: true, db: db.kind, uploads: files.enabled, backup: backupHealthy });
  if (url.pathname === '/api/health' && req.method === 'GET') return sendJson(res, 200, {
    app: 'holdfast', ok: true, ...app.flags(), uploads: files.enabled, mail: mailer ? 'smtp' : (CFG.demo ? 'outbox' : 'off')
  });

  // live updates
  if (url.pathname === '/api/events' && req.method === 'GET') {
    const uid = app.userIdFor(token);
    if (!uid) return sendJson(res, 401, { error: 'Please log in' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\nevent: hello\ndata: {}\n\n');
    if (!streams.has(uid)) streams.set(uid, new Set());
    const set = streams.get(uid);
    if (set.size >= 10) { const first = set.values().next().value; set.delete(first); try { first.end(); } catch (e) { /* closed */ } }
    set.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* closed */ } }, 25000);
    req.on('close', () => { clearInterval(ping); set.delete(res); if (!set.size) streams.delete(uid); });
    return;
  }

  // file download: /api/files/<id>/raw  (checks permission through the rules engine first)
  let m = url.pathname.match(/^\/api\/files\/([a-z0-9]+)\/raw$/i);
  if (m && req.method === 'GET') {
    const r = app.handle('GET', '/api/files/' + m[1], {}, token, ctx);
    if (r.status !== 200) return sendJson(res, r.status, r.body);
    const f = r.body.file;
    const inline = url.searchParams.get('inline') === '1' && /^(image\/(png|jpeg|gif|webp)|application\/pdf|video\/mp4|text\/plain)/.test(f.type);
    const headers = {
      'Content-Type': f.type || 'application/octet-stream', 'Cache-Control': 'private, no-store',
      'Content-Disposition': (inline ? 'inline; ' : 'attachment; ') + attachmentName(f.name),
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
    };
    if (f.onDisk) {
      const p = files.path(f.id);
      if (!p) return sendJson(res, 404, { error: 'The file is missing from storage' });
      headers['Content-Length'] = fs.statSync(p).size;
      res.writeHead(200, headers);
      return fs.createReadStream(p).pipe(res);
    }
    const buf = Buffer.from(f.data || '', 'base64');
    headers['Content-Length'] = buf.length;
    res.writeHead(200, headers);
    return res.end(buf);
  }

  // contract record downloads
  m = url.pathname.match(/^\/api\/contracts\/([a-z0-9]+)\/export\.(pdf|json)$/i);
  if (m && req.method === 'GET') {
    const r = app.handle('GET', '/api/contracts/' + m[1] + '/export', {}, token, ctx);
    if (r.status !== 200) return sendJson(res, r.status, r.body);
    const slug = String(r.body.contract.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'contract';
    const body = m[2] === 'pdf' ? contractPdf(r.body) : Buffer.from(JSON.stringify(r.body, null, 2));
    res.writeHead(200, {
      'Content-Type': m[2] === 'pdf' ? 'application/pdf' : 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment; ' + attachmentName('holdfast-' + slug + '.' + m[2]), 'Content-Length': body.length
    });
    return res.end(body);
  }
  if (url.pathname === '/api/account/export.json' && req.method === 'GET') {
    const r = app.handle('GET', '/api/account/export', {}, token, ctx);
    if (r.status !== 200) return sendJson(res, r.status, r.body);
    const body = Buffer.from(JSON.stringify(r.body, null, 2));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="holdfast-my-data.json"', 'Content-Length': body.length });
    return res.end(body);
  }

  readBody(req, res, async (body) => {
    try {
      if (req.method === 'POST' && url.pathname === '/api/files') {
        if (!app.userIdFor(token)) return sendJson(res, 401, { error: 'Please log in' });
        if (!files.enabled) return sendJson(res, 503, { error: 'Uploads are temporarily disabled.' });
        if (typeof body.data !== 'string' || !body.data || body.data.length > MAX_BODY) return sendJson(res, 400, { error: 'Invalid file' });
        if (!hasSpace(CFG.dataDir, runtime.reserve + body.data.length * 2)) return unavailable(res);
        if (!await files.inspect(body.data)) return sendJson(res, 503, { error: 'Upload could not be cleared by the scanner.' });
        ctx.inspected = body.data;
      }
      if (!ready()) return unavailable(res);
      const t0 = Date.now();
      const result = !CFG.demo && req.method==='POST' && url.pathname.startsWith('/api/auth/key/')
        ? await security.passkey(url.pathname.slice('/api/auth/key/'.length),body,token,ctx,app,store)
        : app.handle(req.method, req.url, body, token, ctx);
      const extra = {};
      // Browsers get the session as an HttpOnly cookie rather than a token they could leak
      if (result.status === 200 && result.body && typeof result.body.token === 'string') {
        extra['Set-Cookie'] = /^\/api\/google\//.test(url.pathname) ? [sessionCookie(result.body.token), oauthCookie(null)] : sessionCookie(result.body.token);
        if (browser) { result.body = Object.assign({}, result.body); delete result.body.token; result.body.cookie = true; }
      }
      if (result.status === 200 && /^\/api\/(logout|account\/delete)/.test(url.pathname) && cookieToken) extra['Set-Cookie'] = sessionCookie(null);
      if (result.status === 401 && cookieToken && !bearer) extra['Set-Cookie'] = sessionCookie(null);
      if (!save()) return unavailable(res);
      sendJson(res, result.status, result.body, extra);
      if (result.status >= 500) log('error', 'API error', { path: url.pathname, status: result.status });
      else log('debug', req.method + ' ' + url.pathname, { req: 1, status: result.status, ms: Date.now() - t0 });
    } catch (err) {
      log('error', 'API request failed', { error: err.message });
      if (!res.headersSent) sendJson(res, 500, { error: 'Request failed' });
    }
  });
}
function sameHost(origin, req) { try { return new URL(origin).host === req.headers.host; } catch (e) { return false; } }

/* ---------- server ---------- */
function onRequest(req, res) {
  securityHeaders(res);
  if ((req.url.startsWith('/api/') || req.url.startsWith('/auth/')) && !ready()) return unavailable(res);
  // HTTPS everywhere: behind a proxy, send anyone who arrived over plain http to the https address
  if (SECURE_COOKIE && CFG.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'http') {
    res.writeHead(301, { Location: CFG.publicUrl + (req.url.startsWith('/') ? req.url : '/') }); return res.end();
  }
  const ctx = { ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 200) };
  try {
    if (req.url.startsWith('/auth/google')) {
      const wait = limited('auth:' + ctx.ip, 30, 10 * 60000);
      if (wait) { res.writeHead(429, { 'Retry-After': String(wait) }); return res.end('Too many requests'); }
      return handleGoogle(req, res, ctx);
    }
    if (req.url.startsWith('/api/')) return handleApi(req, res, ctx);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res);
  } catch (e) {
    log('error', 'Request failed', { error: e.message, path: req.url.split('?')[0] });
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong on our side. Please try again.' });
  }
}
const server = HTTPS_ON
  ? https.createServer({ cert: fs.readFileSync(CFG.certFile), key: fs.readFileSync(CFG.keyFile) }, onRequest)
  : http.createServer(onRequest);
server.headersTimeout = 30000;
server.requestTimeout = 120000;

/* ---------- background jobs ---------- */
const jobs = [];
let backupHealthy = false;
let lowSpace = false;
jobs.push(setInterval(() => {
  const ok = ready();
  if (!ok && !lowSpace) log('error', 'Database unavailable or disk reserve reached');
  lowSpace = !ok;
}, 30000));
// timers (auto-release, inactivity, reminders, juries) run every 30 seconds with no one online
jobs.push(setInterval(() => { if (!ready()) return; try { app.tick(); } catch (e) { log('error', 'Timer job failed', { error: e.message }); } save(); }, 30000));
// email digests
jobs.push(setInterval(() => { if (!ready()) return; try { app.flushEmails(); save(); } catch (e) { log('error', 'Email job failed', { error: e.message }); } }, 60000));
// daily backups (and one at start-up)
let copying = false;
function backup() {
  if (copying || !ready() || !save()) return;
  copying = true;
  const { Worker } = require('node:worker_threads');
  const worker = new Worker(require.resolve('./snapshots'), { workerData: {
    holdfastSnapshot: true, dataDir: CFG.dataDir, keep: CFG.backupKeep, remote: env.OFFSITE_BACKUPS === 'true'
  } });
  let published = false;
  worker.once('message', file => { published = true; log('info', 'Snapshot verified', { file }); });
  worker.once('error', () => log('error', 'Snapshot worker failed'));
  worker.once('exit', code => {
    copying = false;
    backupHealthy = code === 0 && published;
    if (!backupHealthy) log('error', 'Backup incomplete. Check disk space, attachments and remote settings.');
  });
}
setTimeout(backup, 5000).unref();
jobs.push(setInterval(backup, 24 * 3600 * 1000));
// AI summaries of disputes (advisory)
let aiBusy = false;
async function aiJob() {
  if (!ready() || !CFG.aiKey || aiBusy) return;
  aiBusy = true;
  try {
    for (const d of app.disputesNeedingAi().slice(0, 3)) {
      const rec = app.disputeRecord(d.contractId, d.milestoneId);
      if (!rec) continue;
      try {
        const summary = await ai.summarise(ai.minimise(rec), { apiKey: CFG.aiKey, model: CFG.aiModel });
        summary.flags = [...ai.scanText(rec)];
        app.setAiSummary(d.contractId, d.milestoneId, summary);
        save();
      }
      catch (e) {
        log('warn', 'AI summary failed', { error: e.message });
        // a reply that tried to decide the case is not retried: the arbitrators use the evidence and the rule-based review
        if (/discarded/.test(e.message)) { app.setAiSummary(d.contractId, d.milestoneId, { discarded: true, flags: [...ai.scanText(rec)] }); save(); continue; }
        break;
      }
    }
  } finally { aiBusy = false; }
}
if (CFG.aiKey) jobs.push(setInterval(aiJob, 60000));

/* ---------- start and stop ---------- */
function shutdown(sig) {
  log('info', 'Stopping (' + sig + ')…');
  jobs.forEach(clearInterval);
  streams.forEach((set) => set.forEach((r) => { try { r.end(); } catch (e) { /* closed */ } }));
  server.close(() => { save(); db.close(); process.exit(0); });
  setTimeout(() => { save(); db.close(); process.exit(0); }, 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (e) => { log('error', 'Uncaught error', { error: e.message, stack: String(e.stack).split('\n').slice(0, 4).join(' | ') }); });
process.on('unhandledRejection', (e) => { log('error', 'Unhandled promise rejection', { error: String(e && e.message || e) }); });

server.listen(CFG.port, CFG.host, () => {
  const warn = [];
  if (CFG.demo) warn.push('DEMO_MODE is on: demo accounts, the demo clock and the on-screen mailbox are enabled. Set DEMO_MODE=false for a real launch.');
  if (!CFG.demo && !mailer) warn.push('No SMTP_HOST set: verification and reset emails cannot be sent. Set SMTP_* in .env.');
  if (!CFG.demo && !SECURE_COOKIE) warn.push('PUBLIC_URL is not https://. Put the site behind HTTPS before real users sign in.');
  if (!CFG.demo && !security.enabled) warn.push('MFA_KEY is missing. Authenticator setup and new admin access are unavailable.');
  if (!CFG.demo && !CFG.adminEmails.length) warn.push('ADMIN_EMAILS is empty: nobody can open the admin console.');
  try { if (fs.existsSync(path.join(ROOT, '.env')) && (fs.statSync(path.join(ROOT, '.env')).mode & 0o077)) { fs.chmodSync(path.join(ROOT, '.env'), 0o600); } } catch (e) { warn.push('Could not make .env private. Run: chmod 600 .env'); }
  if (process.getuid && process.getuid() === 0) warn.push('Running as the root user. Use a normal account (see docs/DEPLOY.md) so a bug can\'t touch the whole server.');
  if (CFG.demo && !/localhost|127\.0\.0\.1/.test(CFG.publicUrl)) warn.push('DEMO_MODE is on for a public address: anyone can log in to the demo accounts.');
  if (CFG.practiceMoney && !CFG.demo) warn.push('PRACTICE_MONEY is on: users can add pretend money. Real payments are not built yet.');
  console.log('');
  console.log('  Holdfast is running.');
  console.log('  Open:            ' + CFG.publicUrl + (CFG.publicUrl.includes('localhost') ? '' : '   (listening on port ' + CFG.port + ')'));
  console.log('  Database:        ' + (db.kind === 'sqlite' ? 'SQLite' : 'JSON file') + ' in ' + CFG.dataDir);
  console.log('  Email:           ' + (mailer ? 'SMTP via ' + CFG.smtp.host : 'not set up (emails appear in the demo mailbox and the log)'));
  console.log('  Google sign-in:  ' + (GOOGLE_ON ? 'on (redirect URI: ' + REDIRECT_URI + ')' : 'off'));
  console.log('  Virus scanning:  ' + (files.enabled ? (files.scanner || 'off for local development') : 'uploads disabled'));
  console.log('  AI summaries:    ' + (CFG.aiKey ? 'on (' + CFG.aiModel + ')' : 'off'));
  warn.forEach((w) => console.log('  ! ' + w));
  console.log('  (Press Ctrl+C here to stop it.)');
  console.log('');
  log('info', 'Server started', { port: CFG.port, demo: CFG.demo, db: db.kind });
});

module.exports = { server, app, store };
