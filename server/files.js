/*
 * Uploaded files live on disk in data/files/, not inside the database.
 * Every upload is checked: allowed extension, real content type (by the file's first bytes,
 * not by what the browser claims), and an optional virus scan with ClamAV if it is installed.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync, execFile } = require('child_process');

const KINDS = {
  png: { type: 'image/png', test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { type: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  gif: { type: 'image/gif', test: (b) => b.slice(0, 4).toString('latin1') === 'GIF8' },
  webp: { type: 'image/webp', test: (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
  pdf: { type: 'application/pdf', test: (b) => b.slice(0, 5).toString('latin1') === '%PDF-' },
  zip: { type: 'application/zip', test: (b) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) },
  psd: { type: 'image/vnd.adobe.photoshop', test: (b) => b.slice(0, 4).toString('latin1') === '8BPS' },
  mp4: { type: 'video/mp4', test: (b) => b.slice(4, 8).toString('latin1') === 'ftyp' },
  text: { type: 'text/plain; charset=utf-8', test: (b) => !b.includes(0) && isUtf8(b) }
};
const EXT = {
  png: 'png', jpg: 'jpg', jpeg: 'jpg', gif: 'gif', webp: 'webp', pdf: 'pdf', psd: 'psd', mp4: 'mp4', mov: 'mp4',
  zip: 'zip', docx: 'zip', xlsx: 'zip', pptx: 'zip', odt: 'zip', ods: 'zip', odp: 'zip', fig: 'zip', sketch: 'zip',
  txt: 'text', md: 'text', csv: 'text', json: 'text'
};
const OFFICE = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', csv: 'text/csv; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json' };

function isUtf8(b) { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch (e) { return false; } }

function createFileStore(dir, log, policy = 'auto', run = execFile) {
  fs.mkdirSync(dir, { recursive: true });
  const clam = ['off', 'disabled-uploads'].includes(policy) ? null : ['clamdscan', 'clamscan'].find((bin) => { try { return spawnSync(bin, ['--version'], { timeout: 3000 }).status === 0; } catch (e) { return false; } }) || null;
  if (clam) log('info', 'Virus scanning uploads with ' + clam);
  const safeId = (id) => String(id).replace(/[^a-z0-9]/gi, '');
  function validate(base64,name,maxBytes=Infinity) {
      if (typeof base64!=='string' || base64.length%4!==0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64))
        return {ok:false,error:'Invalid file data',status:400};
      if (Buffer.byteLength(base64,'base64')>maxBytes) return {ok:false,error:'File too large',status:413};
      const ext = (String(name).split('.').pop() || '').toLowerCase();
      const kind = Object.hasOwn(EXT,ext) && EXT[ext];
      if (!kind) return { ok: false, error: 'Files of type .' + ext + ' aren\'t allowed. Use images, PDFs, ZIP, Office documents, text or MP4.' };
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) return { ok: false, error: 'The file is empty' };
      if (!KINDS[kind].test(buf)) return { ok: false, error: 'The file\'s contents don\'t match its .' + ext + ' name' };
      return {ok:true,type:OFFICE[ext] || KINDS[kind].type,buf};
  }
  let active = 0;
  const enabled = policy !== 'disabled-uploads' && (policy !== 'required' || !!clam);
  if (!enabled) log('warn', 'New uploads disabled until a scanner is available and enabled');
  return {
    scanner: clam, enabled,
    preflight(data,name,limit) {
      const {ok,error,status}=validate(data,name,limit);
      return {ok,error,status};
    },
    async inspect(data) {
      if (!enabled || active >= 2) return false;
      if (!clam) return true;
      active++;
      let temp;
      try {
        temp = await fs.promises.mkdtemp(path.join(dir, '.scan-'));
        const file = path.join(temp, 'upload');
        await fs.promises.writeFile(file, Buffer.from(data, 'base64'), { mode: 0o600 });
        const args = ['--no-summary', file];
        if (clam === 'clamdscan') args.unshift('--stream');
        await new Promise((resolve, reject) => run(clam, args, { timeout: 30000 }, err => err ? reject(err) : resolve()));
        return true;
      } catch (err) {
        log(err.code === 1 ? 'warn' : 'error', 'Upload scan failed');
        return false;
      } finally {
        active--;
        if (temp) await fs.promises.rm(temp, { force: true, recursive: true });
      }
    },
    put(id, base64, name, inspected) {
      if (!enabled || (clam && inspected !== base64)) return { ok: false, error: 'Upload scan unavailable' };
      const check=validate(base64,name);
      if (!check.ok) return check;
      const {buf,type}=check;
      const file = path.join(dir, safeId(id));
      fs.writeFileSync(file, buf, { mode: 0o600 });
      return {ok:true,type};
    },
    path(id) { const f = path.join(dir, safeId(id)); return fs.existsSync(f) ? f : null; },
    // move files that were stored inside the old JSON database onto disk
    migrate(store) {
      let n = 0;
      Object.values(store.files || {}).forEach((f) => {
        if (f.data && !f.onDisk) { fs.writeFileSync(path.join(dir, safeId(f.id)), Buffer.from(f.data, 'base64')); delete f.data; f.onDisk = true; n++; }
      });
      return n;
    }
  };
}

module.exports = { createFileStore };
