const path = require('node:path');
const fs = require('node:fs');

function proxyHops(value, platform = false) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v) return platform ? 1 : 0;
  if (['no', 'off', 'false', '0'].includes(v)) return 0;
  if (['yes', 'on', 'true'].includes(v)) return 1;
  if (/^[1-9]$/.test(v)) return Number(v);
  throw new Error('TRUST_PROXY must be false, true or 1–9');
}
function positive(value, fallback, key) {
  const n = Number(value || fallback);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 1048576) throw new Error('Invalid ' + key);
  return n;
}
function deployment(env) {
  const platform = !!(env.RENDER || env.RAILWAY_ENVIRONMENT);
  const url = env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || (env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + env.RAILWAY_PUBLIC_DOMAIN : '');
  const u = new URL(url || 'http://localhost');
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.href !== u.origin + '/') throw new Error('PUBLIC_URL must be an HTTP(S) origin');
  const local = ['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  const host = env.HOST || (platform ? '0.0.0.0' : '127.0.0.1');
  const production = env.NODE_ENV === 'production' || platform || !local || !['localhost','127.0.0.1','::1'].includes(host);
  const demo = env.DEMO_MODE ? !/^(false|0|off|no)$/i.test(env.DEMO_MODE) : !production;
  const hops = proxyHops(env.TRUST_PROXY, platform);
  if (production) {
    if (demo) throw new Error('Set DEMO_MODE=false for a public backend');
    if (local || u.protocol !== 'https:') throw new Error('A public HTTPS PUBLIC_URL is required');
    if (!hops && !(env.HTTPS_CERT_FILE && env.HTTPS_KEY_FILE)) throw new Error('Configure HTTPS or a trusted reverse proxy');
    if (!path.isAbsolute(env.DATA_DIR || '') || path.resolve(env.DATA_DIR) === path.parse(env.DATA_DIR).root)
      throw new Error('Set DATA_DIR to a dedicated absolute persistent directory');
    if (env.RENDER && env.DATA_DIR !== '/var/data') throw new Error('Render requires DATA_DIR=/var/data');
    if (env.HOLDFAST_CONTAINER && env.DATA_DIR !== '/data') throw new Error('Docker requires DATA_DIR=/data');
    if (!env.SMTP_HOST || /^(true|1|yes|on)$/i.test(env.SMTP_ALLOW_PLAIN || '')) throw new Error('Configure encrypted SMTP before launch');
    if (env.GOOGLE_AUTH_URL || env.GOOGLE_TOKEN_URL || env.GOOGLE_CERTS_URL) throw new Error('Google test endpoints are restricted to local development');
    if (env.VIRUS_SCAN && !['required','disabled-uploads'].includes(env.VIRUS_SCAN)) throw new Error('Use VIRUS_SCAN=required or disabled-uploads');
  }
  const scan = env.VIRUS_SCAN || (production ? 'required' : 'auto');
  if (!['auto','off','required','disabled-uploads'].includes(scan)) throw new Error('Invalid VIRUS_SCAN');
  return { production, host, demo, hops, scan, url: url ? u.origin : '',
    quota: positive(env.USER_STORAGE_MB, 100, 'USER_STORAGE_MB') * 1048576,
    reserve: positive(env.MIN_FREE_MB, 64, 'MIN_FREE_MB') * 1048576,
    backupKeep: positive(env.BACKUP_KEEP, 14, 'BACKUP_KEEP'),
    maxUploadMb: positive(env.MAX_UPLOAD_MB, 10, 'MAX_UPLOAD_MB') };
}
function hasSpace(dir, bytes) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize >= bytes; }
  catch { return false; }
}
module.exports = { deployment, proxyHops, hasSpace };
