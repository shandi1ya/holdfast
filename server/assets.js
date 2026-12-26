'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const site = require('./site');
const PUBLIC_DIR = path.join(__dirname,'../public');
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'",
  "frame-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self' https://accounts.google.com", "frame-ancestors 'none'"
].join('; ');
function securityHeaders(res, secure) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

function acceptsBrotli(header) {
  return String(header || '').split(',').some(value=>{
    const [name,quality='q=1'] = value.toLowerCase().trim().split(/\s*;\s*/);
    return name==='br' && /^q=(?:1(?:\.0*)?|0?\.\d+)$/.test(quality) && Number(quality.slice(2))>0;
  });
}

function assets(siteUrl,contactEmail,redisUrl) {
  const SITE = site.siteVars({siteUrl,analytics:'server',contactEmail});
  const NOT_FOUND_PAGE = path.join(PUBLIC_DIR,'404.html');
  const staticCache = new Map();
  const cache = require('./cache').publicCache(redisUrl);
  async function sendFile(req,res,file,st,status) {
    try {
      let entry = staticCache.get(file);
      if (!entry || entry.time!==st.mtimeMs || entry.size!==st.size) {
        let data = fs.readFileSync(file);
        if (site.TEMPLATED.test(file)) data = Buffer.from(site.render(data.toString('utf8'),SITE));
        entry = {time:st.mtimeMs,size:st.size,data,hash:crypto.createHash('sha256').update(data).digest('hex')};
        staticCache.set(file,entry);
      }
      let bytes = entry.data;
      const mime = MIME[path.extname(file)] || 'application/octet-stream';
      const headers = {'Content-Type':mime, 'Cache-Control':status===200?'no-cache':'no-store', Vary:'Accept-Encoding'};
      if (bytes.length>=1024 && /^(text\/|image\/svg|application\/)/.test(mime) && acceptsBrotli(req.headers['accept-encoding'])) {
        entry.br ||= cache.encode(bytes,entry.hash).catch(()=>{entry.br=null;return null;});
        const br = await entry.br;
        if (br && br.length<bytes.length) { bytes=br; headers['Content-Encoding']='br'; }
      }
      headers.ETag = '"' + entry.hash + (bytes===entry.data?'':'-br') + '"';
      if (status===200 && req.headers['if-none-match']===headers.ETag) {
        res.writeHead(304,headers);
        return res.end();
      }
      res.writeHead(status,{...headers,'Content-Length':bytes.length});
      res.end(req.method==='HEAD'?undefined:bytes);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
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

  return {serveStatic,close:cache.close};
}
module.exports = {assets,securityHeaders};
