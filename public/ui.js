/*
 * Holdfast — the website (frontend), v3 design.
 * Talks to the backend at /api/... . Only an explicit static build runs the rules engine
 * (core.js) inside the browser and saves to this browser only.
 * Design reasoning: see docs/DESIGN.md
 */
(function () {
  'use strict';
  var DAY = 86400000;

  /* ---------------- storage that never crashes ---------------- */
  var mem = {};
  var Store = {
    get: function (k) { try { var v = localStorage.getItem(k); return v == null ? (k in mem ? mem[k] : null) : v; } catch (e) { return k in mem ? mem[k] : null; } },
    set: function (k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { delete mem[k]; try { localStorage.removeItem(k); } catch (e) {} }
  };

  /* ---------------- API: server mode or in-browser demo mode ---------------- */
  var Api = {
    mode: null, token: null, local: null, localStore: null, flags: { demo: true, practiceMoney: true, maxFileMb: 1 },
    init: function () {
      var self = this;
      // the static demo (Vercel) has no server: skip the check, which would only fail
      var m = document.querySelector('meta[name="hf-mode"]');
      if (m && m.getAttribute('content') === 'static') { this.startLocal(); this.token = Store.get('hf-token-local'); return Promise.resolve(); }
      return fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(10000) }).then(function (r) {
        if (!r.ok) throw new Error('Unavailable');
        return r.json();
      }).then(function (j) {
        if (!j || j.app !== 'holdfast' || !j.ok) throw new Error('Unavailable');
        self.mode = 'server'; self.google = !!j.google; self.flags = j;
        self.token = Store.get('hf-token-server');
      });
    },
    startLocal: function () {
      this.mode = 'local';
      var raw = Store.get('hf-demo-store'), st = null;
      try { st = raw ? JSON.parse(raw) : null; } catch (e) { st = null; }
      this.localStore = st || TrustCore.emptyStore();
      this.local = TrustCore.createApp(this.localStore, { maxFileBytes: 1024 * 1024 });
      this.local.seedDemo();
      this.local.flushEmails();
      this.saveLocal();
      this.flags = { demo: true, practiceMoney: true, maxFileMb: 1, mail: 'outbox' };
      var self = this;
      setInterval(function () { self.local.tick(); self.local.flushEmails(); self.saveLocal(); }, 30000);
      // another tab changed the demo data: load it and redraw (live updates in demo mode)
      window.addEventListener('storage', function (e) {
        if (self.tour || e.key !== 'hf-demo-store' || !e.newValue) return;
        try { var fresh = JSON.parse(e.newValue); Object.keys(self.localStore).forEach(function (k) { delete self.localStore[k]; }); Object.assign(self.localStore, fresh); } catch (x) { return; }
        Live.changed();
      });
    },
    saveLocal: function () {
      if (this.tour) return;
      try { Store.set('hf-demo-store', JSON.stringify(this.localStore)); }
      catch (e) { toast('Browser storage is full. Reset the demo to free space.', true); }
    },
    resetLocal: function () { Store.del('hf-demo-store'); Store.del('hf-token-local'); location.hash = ''; location.reload(); },
    call: function (method, path, body) {
      var self = this;
      if (this.mode === 'local') {
        return new Promise(function (resolve, reject) {
          var res = self.local.handle(method, path, body ? JSON.parse(JSON.stringify(body)) : null, self.token, { ip: 'this browser', ua: navigator.userAgent });
          self.local.flushEmails();
          self.saveLocal();
          var out = JSON.parse(JSON.stringify(res.body));
          if (res.status === 200) resolve(out); else reject(apiErr(res.status, out.error));
        });
      }
      return fetch(path, {
        method: method, credentials: 'same-origin', cache: 'no-store',
        signal: AbortSignal.timeout(path.startsWith('/api/files') ? 90000 : 30000),
        headers: Object.assign({ 'Content-Type': 'application/json', 'X-Holdfast': '1' }, this.token && this.token !== 'cookie' ? { Authorization: 'Bearer ' + this.token } : {}),
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) {
        return r.json().catch(function () { return { error: r.status === 413 ? 'That file is too large.' : 'The server sent an unreadable reply. Try again.' }; }).then(function (j) {
          if (r.ok) { if (j && j.cookie && !j.token) j.token = 'cookie'; return j; }
          if (r.status===428 && method==='POST' && !body?.otp) return challengeCode().then(otp=>self.call(method,path,Object.assign({},body,{otp})));
          throw apiErr(r.status, j.error);
        });
      }, function (error) {
        if (error.name==='TimeoutError') throw apiErr(0,method==='GET'?'Request timed out. Try again.':'No confirmation received. Check your latest activity before retrying.');
        throw apiErr(0, 'Can\'t reach Holdfast. Check your internet connection and try again.'); });
    },
    // downloads: the server sends real files; the in-browser demo builds them here
    download: function (path, name, makeLocal) {
      if (this.mode === 'server') { var a = document.createElement('a'); a.href = path; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); return Promise.resolve(); }
      return Promise.resolve(makeLocal()).then(function (data) {
        var url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      });
    },
    setToken: function (t) { this.token = t; if (this.tour) return; if (t) Store.set('hf-token-' + this.mode, t); else Store.del('hf-token-' + this.mode); }
  };
  function apiErr(status, msg) { var e = new Error(msg || 'Error'); e.status = status; return e; }

  /* ---------------- helpers ---------------- */
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rs(n) { return '₹' + Number(n || 0).toLocaleString('en-IN'); }
  // ₹15K, ₹1.5L: used where a full amount doesn't fit (narrow strip segments on phones)
  function rsShort(n) {
    try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 }).format(n || 0); } catch (e) { return rs(n); }
  }
  function amt(n) { return '<span class="amt"><span class="af">' + rs(n) + '</span><span class="ac">' + rsShort(n) + '</span></span>'; }
  function fmtDate(t) { return new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  function fmtDay(t) { return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); }
  function left(ms) {
    if (ms <= 0) return 'now';
    var d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / 3600000);
    if (d >= 1) return d + (d === 1 ? ' day ' : ' days ') + h + 'h';
    return h + 'h ' + Math.floor((ms % 3600000) / 60000) + 'm';
  }
  function initials(n) { return esc(String(n || '?').trim().split(/\s+/).map(function (x) { return x[0] || ''; }).join('').slice(0, 2).toUpperCase() || '?'); }
  function first(n) { return String(n || '').split(' ')[0]; }

  /* icons (inline SVG, stroke = currentColor) */
  var P = {
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4"/><path d="M12 17.5v.5"/>',
    file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M16 15h2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    chev: '<path d="M6 9l6 6 6-6"/>',
    scale: '<path d="M12 3v18M5 21h14"/><path d="M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0z"/><path d="M19 7l-3 7a3 3 0 0 0 6 0z"/>',
    pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    clamp: '<path d="M16 4H8a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h8"/><path d="M16 4v4"/><path d="M12.5 8h7"/><path d="M12.5 12h7"/><path d="M16 12v8"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h10"/>',
    send: '<path d="M4 12l16-8-6 16-3-7z"/>',
    hash: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
    auto: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    minus: '<path d="M6 12h12"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    clip: '<path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'
  };
  var MARK = '<svg width="35.2" height="28" viewBox="6 2 678 540" aria-hidden="true"><defs><linearGradient id="hfa" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="352" y2="0"><stop offset="0" stop-color="#3B5BA8"/><stop offset=".75" stop-color="#3A5AA6"/><stop offset="1" stop-color="#26448A"/></linearGradient><linearGradient id="hfb" gradientUnits="userSpaceOnUse" x1="272" y1="300" x2="678" y2="60"><stop offset="0" stop-color="#A3B3E4"/><stop offset="1" stop-color="#7A90D1"/></linearGradient><linearGradient id="hfc" gradientUnits="userSpaceOnUse" x1="345" y1="0" x2="678" y2="0"><stop offset="0" stop-color="#25438A"/><stop offset=".2" stop-color="#2E4E97"/><stop offset="1" stop-color="#2D4C95"/></linearGradient><linearGradient id="hfd" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="668" y2="0"><stop offset="0" stop-color="#C9D5F6"/><stop offset=".55" stop-color="#C3CFF3"/><stop offset=".72" stop-color="#B9C7EF"/><stop offset="1" stop-color="#A9B9E8"/></linearGradient></defs><path d="M12 322 L12 215 C12 185 30 165 60.0 145.0 L270.0 23.2 C300 5.8 352 5 352 60 L352 205 L272 205 L272.0 153.0 L60.0 276.0 C40 287.6 22 300 18 318 Z" fill="url(#hfa)"/><path d="M272 330 L272 160 Q272 147 285 147 C335 147 352 194 400 193 Q415 192.5 430.0 182.6 L600.0 84.0 C635 63 678 75 678 160 L678 260 L430 330 L272 330 Z" fill="url(#hfb)"/><path d="M345 365 L430.0 387.6 L672.0 247.2 Q678 246 678 252 L678 340 C678 378 650 392 620.0 409.4 L430.0 519.6 C400 537 345 535 345 490 Z" fill="url(#hfc)"/><path d="M12 322 L12 420 C12 452 35 466 75 465 C95 464 108 459 120 454 L270.0 367.4 Q288 359 305 360 C335 362 355 398 392 398 Q410 398 430.0 387.6 L640.0 265.8 C665 252 668 248 668 225 L668 195 C668 175 650 172 630.0 191.6 L425.0 310.5 Q412 315 398 314 C350 314 332 252 305 240 Q288 232 262.0 242.0 L100.0 336.0 C70 352 40 345 12 322 Z" fill="url(#hfd)"/></svg>';
  function ic(name, cls) { return '<svg class="i ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + P[name] + '</svg>'; }

  function toast(msg, bad) {
    var t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.innerHTML = ic(bad ? 'alert' : 'check') + '<span>' + esc(msg) + '</span>';
    $('#toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, bad ? 6500 : 3800);
  }
  /* ---------------- page title + description for each view ---------------- */
  var DEFAULT_TITLE = 'Holdfast: milestone escrow for freelancers and clients';
  var DEFAULT_DESC = 'Holdfast locks each milestone\'s payment in escrow before work starts and releases it when the work is approved, so neither freelancer nor client gets ghosted.';
  var APP_DESC = 'Your Holdfast workspace: contracts, milestones, escrow and messages.';
  function setMeta(title, desc) {
    document.title = title ? title + ' | Holdfast' : DEFAULT_TITLE;
    var m = $('meta[name="description"]');
    if (m) m.setAttribute('content', desc || DEFAULT_DESC);
  }
  // anonymous visit counts (site.js decides whether the visitor allowed them)
  function track(page) { try { if (window.HFSite) window.HFSite.track(page); } catch (e) { /* never break a page over this */ } }

  /* ---------------- loading state for buttons ---------------- */
  function busy(btn, on) {
    if (!btn) return;
    btn.disabled = !!on;
    btn.classList.toggle('busy', !!on);
    if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
  }

  /* ---------------- form errors, shown on the field they belong to ---------------- */
  var errSeq = 0;
  function fieldError(input, msg) {
    var f = input.closest('.field');
    if (!f) return;
    var e = $('.ferr', f);
    if (!e) { e = document.createElement('div'); e.className = 'ferr'; e.id = 'ferr-' + (++errSeq); f.appendChild(e); }
    e.innerHTML = ic('alert') + '<span>' + esc(msg) + '</span>';
    f.classList.add('bad');
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', e.id);
    var clear = function () { clearFieldError(input); input.removeEventListener('input', clear); input.removeEventListener('change', clear); };
    input.addEventListener('input', clear); input.addEventListener('change', clear);
  }
  function clearFieldError(input) {
    var f = input.closest('.field');
    if (!f) return;
    var e = $('.ferr', f); if (e) e.remove();
    f.classList.remove('bad');
    input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
  }
  function clearErrors(root) { $$('[aria-invalid]', root).forEach(clearFieldError); }
  // checks: [[input, isValid, message], ...]. Marks every failing field, focuses the first, returns true when all pass.
  function validate(root, checks) {
    clearErrors(root);
    var firstBad = null;
    checks.forEach(function (c) {
      if (!c[0] || c[0].getAttribute('aria-invalid')) return;
      if (!c[1](c[0].value)) { fieldError(c[0], c[2]); if (!firstBad) firstBad = c[0]; }
    });
    if (firstBad) firstBad.focus();
    return !firstBad;
  }
  var isEmail = function (v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v).trim()); };
  var filled = function (v) { return String(v).trim().length > 0; };
  // The server explains what's wrong in words. When the message is about one field, show it there; otherwise in the box.
  function showFormError(form, box, msg, fields) {
    var m = String(msg || '');
    var target = null;
    if (fields.email && /already registered|valid email|that email/i.test(m)) target = fields.email;
    else if (fields.password && /password/i.test(m) && !/email or password|wrong email/i.test(m)) target = fields.password;
    else if (fields.name && /your name/i.test(m)) target = fields.name;
    if (target) { fieldError(target, m); target.focus(); if (box) box.innerHTML = ''; }
    else if (box) box.innerHTML = errBox(m);
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }
  // Optimize JPEG review copies only. Keep full deliveries and evidence untouched.
  async function reviewPhoto(file) {
    if (file.type!=='image/jpeg' || !/\.jpe?g$/i.test(file.name) || !window.createImageBitmap) return file;
    var image;
    try {
      image=await createImageBitmap(file);
      var canvas=document.createElement('canvas');
      var ratio=Math.min(1,1920/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*ratio));
      canvas.height=Math.max(1,Math.round(image.height*ratio));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      var copy=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.9));
      if(copy && copy.type==='image/webp' && copy.size<file.size)
        return new File([copy],file.name.replace(/\.jpe?g$/i,'.webp'),{type:copy.type});
    } catch { /* Keep the original preview on older browsers. */ }
    finally { image?.close(); }
    return file;
  }
  async function uploadInput(input,review) {
    var f = input && input.files && input.files[0];
    if (!f) return Promise.resolve(null);
    if (Api.flags.uploads === false) return Promise.reject(new Error('File uploads are temporarily unavailable.'));
    var max = (Api.flags.maxFileMb || 1) * 1048576;
    if (f.size > max) return Promise.reject(new Error('"' + f.name + '" is ' + (Math.round(f.size / 104857.6) / 10) + ' MB. Files can be up to ' + Api.flags.maxFileMb + ' MB.'));
    if (review) f=await reviewPhoto(f);
    return fileToBase64(f).then(function (data) {
      return Api.call('POST', '/api/files', { name: f.name, type: f.type || 'application/octet-stream', data: data });
    }).then(function (r) { return r.file.id; });
  }
  function openFile(id) {
    Api.call('GET', '/api/files/' + id).then(function (r) {
      if (Api.mode === 'local') {
        var isImg = /^image\//.test(r.file.type), isText = /^text\//.test(r.file.type), txt = '';
        if (isText) { try { txt = decodeURIComponent(escape(atob(r.file.data))); } catch (e) { txt = atob(r.file.data); } }
        return modal({
          title: r.file.name,
          sub: Math.max(1, Math.round(r.file.size / 1024)) + ' KB. You have access. In the full version (npm start) this downloads.',
          body: isImg ? '<img loading="lazy" decoding="async" alt="Preview of ' + esc(r.file.name) + '" style="max-width:100%;border-radius:8px;border:1px solid var(--line)" src="data:' + esc(r.file.type) + ';base64,' + r.file.data + '">'
            : isText ? '<pre style="white-space:pre-wrap;font-size:13px;max-height:50vh;overflow:auto">' + esc(txt.slice(0, 20000)) + '</pre>'
              : '<p>The demo previews images and text files only.</p>'
        });
      }
      var raw = '/api/files/' + encodeURIComponent(id) + '/raw';
      if (/^image\/(png|jpeg|gif|webp)$/.test(r.file.type)) {
        return modal({ title: r.file.name, sub: Math.max(1, Math.round(r.file.size / 1024)) + ' KB', body: '<img loading="lazy" decoding="async" alt="Preview of ' + esc(r.file.name) + '" style="max-width:100%;border-radius:8px;border:1px solid var(--line)" src="' + raw + '?inline=1"><p style="margin:12px 0 0"><a class="btn sm" href="' + raw + '">' + ic('file') + 'Download</a></p>' });
      }
      Api.download(raw);
    }).catch(function (e) { toast(e.message, true); });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u) ? u : 'https://' + u; }

  /* ---------------- money states: pattern + icon + words, never colour alone ---------------- */
  var SEG = {
    unfunded: ['s-unfunded', 'Not funded yet', null],
    funded: ['s-locked', 'Locked, in progress', 'lock'],
    revision: ['s-locked', 'Locked, being revised', 'lock'],
    submitted: ['s-review', 'Locked, waiting for review', 'clock'],
    disputed: ['s-dispute', 'Frozen, in dispute', 'scale'],
    released: ['s-paid', 'Released', 'check'],
    resolved: ['s-paid', 'Settled by split', 'check'],
    cancelled: ['s-cancelled', 'Cancelled', null]
  };
  function seg(m) { return SEG[m.status] || SEG.unfunded; }
  var CSTATUS = {
    invited: ['Waiting for freelancer', 'signal'], active: ['Active', 'vault'], needs_freelancer: ['Needs a freelancer', 'danger'],
    completed: ['Completed', 'paid'], ended_early: ['Ended early', ''], cancelled: ['Cancelled', ''], declined: ['Declined', ''],
    ended_client_unresponsive: ['Closed, client unresponsive', 'danger']
  };
  function cchip(s) { var x = CSTATUS[s] || [s, '']; return '<span class="chip ' + x[1] + '">' + esc(x[0]) + '</span>'; }

  function strip(c, size, opts) {
    opts = opts || {};
    var included = c.milestones.filter(m=>!m.removedByChange);
    var total = included.reduce(function (s, m) { return s + m.amount; }, 0) || 1;
    var segs = included.map(function (m) {
      var s = seg(m), grow = Math.max(m.amount / total, 0.06);
      var inner = size === 'lg' ? (s[2] ? ic(s[2]) : '') + amt(m.amount) : '';
      return '<div class="seg ' + s[0] + '" style="flex:' + grow + '" data-seg="' + m.id + '" title="' + esc(m.title + ': ' + s[1] + ', ' + rs(m.amount)) + '"' +
        (size === 'lg' ? ' role="button" tabindex="0" aria-label="' + esc(m.title + ', ' + s[1] + ', ' + rs(m.amount)) + '"' : '') + '>' + inner + '</div>';
    }).join('');
    var html = '<div class="strip ' + size + '"' + (size !== 'lg' ? ' aria-hidden="true"' : '') + '>' + segs + '</div>';
    if (opts.labels) {
      html += '<div class="strip-labels">' + included.map(function (m) {
        return '<div style="flex:' + Math.max(m.amount / total, 0.06) + '"><b>' + esc(m.title) + '</b><span>' + seg(m)[1] + '</span></div>';
      }).join('') + '</div>';
    }
    return html;
  }
  function moneyKey(c) {
    var unfunded = c.milestones.filter(function (m) { return m.status === 'unfunded'; }).reduce(function (s, m) { return s + m.amount; }, 0);
    return '<div class="key"><span><i class="k-paid"></i>Released ' + rs(c.released) + '</span><span><i class="k-locked"></i>Locked in escrow ' + rs(c.escrowHeld) + '</span>' +
      (unfunded ? '<span><i class="k-unfunded"></i>Not funded yet ' + rs(unfunded) + '</span>' : '') + '</div>';
  }
  function ring(frac, cls, size) {
    size = size || 46;
    var r = (size - 6) / 2, C = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac));
    return '<svg class="ring ' + (cls || '') + '" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true">' +
      '<circle class="bg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '"/>' +
      '<circle class="fg" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" stroke-dasharray="' + C + '" stroke-dashoffset="' + C * (1 - f) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/></svg>';
  }
  function trust(u) {
    if (!u) return '';
    var r = u.reputation || {};
    if (u.role === 'arbitrator') return '<span class="trust">Arbitrator</span>';
    if (r.isNew) return '<span class="trust"><span class="score mid">New</span>No history yet</span>';
    var cls = r.score >= 75 ? '' : r.score >= 50 ? 'mid' : 'low', bits = [];
    if (u.role === 'freelancer') {
      if (r.onTimeRate != null) bits.push(r.delivered < 5 && r.onTime != null ? r.onTime + ' of ' + r.delivered + ' on time' : r.onTimeRate + '% on time');
      bits.push(r.completed + ' completed');
      if (r.abandonments) bits.push(r.abandonments + ' abandoned');
    } else {
      bits.push(r.completed + ' completed');
      if (r.avgApproveDays != null) bits.push('approves in ' + r.avgApproveDays + ' days');
      if (r.autoReleases) bits.push(r.autoReleases + ' ignored ' + (r.autoReleases === 1 ? 'review' : 'reviews'));
      if (r.ghostedContracts) bits.push(r.ghostedContracts + ' ghosted');
    }
    return '<span class="trust" title="Trust score out of 100"><span class="score ' + cls + '">' + r.score + '</span><span class="facts">' + bits.map(function (b) { return '<span>' + esc(b) + '</span>'; }).join('') + '</span></span>';
  }

  function trustFacts(u) { var m = trust(u).match(/<span class="facts">(.*)<\/span><\/span>$/); return m ? m[1].replace(/<\/span><span>/g, ', ').replace(/<\/?span>/g, '') : ''; }

  /* ---------------- modal ---------------- */
  function modal(opts) {
    var root = $('#modal-root');
    var prevFocus = document.activeElement;
    root.innerHTML = '<div class="overlay"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="mtitle">' +
      '<div class="mh"><h2 id="mtitle">' + esc(opts.title) + '</h2>' + (opts.sub ? '<div class="sub">' + opts.sub + '</div>' : '') + '</div>' +
      '<form class="mbody">' + (opts.body || '') + '<div class="merr" aria-live="assertive"></div></form>' +
      '<div class="mf"><button type="button" class="btn quiet" data-x>' + (opts.confirm ? 'Cancel' : 'Close') + '</button>' +
      (opts.confirm ? '<button type="button" class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-ok>' + esc(opts.confirm) + '</button>' : '') + '</div></div></div>';
    var release = holdFocus($('.modal', root));
    var close = function () { root.innerHTML = ''; document.removeEventListener('keydown', onKey); release(); if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus(); };
    var onKey = function (e) { if (e.key === 'Escape' && !$('dialog[open]')) close(); };
    document.addEventListener('keydown', onKey);
    $('[data-x]', root).onclick = close;
    $('.overlay', root).addEventListener('mousedown', function (e) { if (e.target.classList.contains('overlay')) close(); });
    var form = $('form', root), ok = $('[data-ok]', root);
    form.addEventListener('submit', function (e) { e.preventDefault(); if (ok) ok.click(); });
    if (ok) ok.onclick = function () {
      busy(ok, true);
      $('.merr', root).innerHTML = '';
      Promise.resolve().then(function () { return opts.onConfirm(form); }).then(function (msg) {
        close();
        if (msg) toast(msg);
      }).catch(function (e) {
        busy(ok, false);
        $('.merr', root).innerHTML = errBox(e.message);
      });
    };
    if (opts.onOpen) opts.onOpen(form);
    // first field the person can see (some dialogs hide fields until a choice is made)
    var f1 = $$('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), select, textarea', form).filter(function (el) { return el.offsetParent !== null; })[0];
    (f1 || ok || $('[data-x]', root)).focus();
  }
  // While a dialog or panel is open: the rest of the page can't be reached with Tab or a screen reader,
  // and Tab wraps around inside the dialog. Returns the function that undoes it.
  function holdFocus(box) {
    var behind = ['#app', '#banner', '#cookiebar', '.skip'].map(function (q) { return $(q); }).filter(function (el) { return el && !el.contains(box); });
    behind.forEach(function (el) { el.setAttribute('inert', ''); el.setAttribute('aria-hidden', 'true'); });
    var wrap = function (e) {
      if ($('dialog[open]') || e.key !== 'Tab' || !document.contains(box)) return;
      var f = $$('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', box).filter(function (el) { return el.offsetParent !== null; });
      if (!f.length) return;
      var firstEl = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === firstEl || !box.contains(document.activeElement))) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && (document.activeElement === lastEl || !box.contains(document.activeElement))) { e.preventDefault(); firstEl.focus(); }
    };
    document.addEventListener('keydown', wrap);
    return function () {
      document.removeEventListener('keydown', wrap);
      behind.forEach(function (el) { el.removeAttribute('inert'); el.removeAttribute('aria-hidden'); });
    };
  }
  // a short "where the money goes" block for confirm dialogs (radical transparency)
  function moves(lines) {
    return '<div class="moneymove">' + lines.map(function (l) { return '<div><span>' + esc(l[0]) + '</span><b>' + esc(l[1]) + '</b></div>'; }).join('') + '</div>';
  }

  /* ---------------- theme: light, dark, or follow the device ---------------- */
  var Theme = {
    get: function () { return Store.get('hf-theme') || 'auto'; },
    set: function (t) { Store.set('hf-theme', t); this.apply(); },
    apply: function () {
      var t = this.get();
      var dark = t === 'dark' || (t === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      $$('[data-theme-set]').forEach(function (b) { var on = b.getAttribute('data-theme-set') === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    }
  };
  Theme.apply();
  if (window.matchMedia) { var mq = window.matchMedia('(prefers-color-scheme: dark)'); (mq.addEventListener ? mq.addEventListener('change', function () { Theme.apply(); }) : mq.addListener(function () { Theme.apply(); })); }
  function themeSwitch() {
    return '<div class="themes" role="group" aria-label="Colour theme">' + [['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['auto', 'auto', 'Match device']].map(function (t) {
      return '<button data-theme-set="' + t[0] + '" title="' + t[2] + '" aria-label="' + t[2] + ' theme">' + ic(t[1]) + '</button>';
    }).join('') + '</div>';
  }

  /* ---------------- state + routing ---------------- */
  var S = { me: null, filter: 'open', q: '', page: 1, open: {}, tab: {}, flash: null };
  var SECTIONS = ['problem', 'how', 'protect', 'disputes', 'compare', 'faq'];   // parts of the home page
  var APP_VIEWS = ['new', 'wallet', 'profile', 'settings', 'admin', 'welcome'];    // pages that need you to be logged in
  var VIEW_TITLES = { home: 'Your contracts', contract: 'Contract', person: 'Profile', 'new': 'New contract', wallet: 'Wallet', profile: 'Your profile', settings: 'Settings', admin: 'Admin', welcome: 'Welcome', notfound: 'Page not found' };
  function isAppRoute(h) { return APP_VIEWS.indexOf(h) >= 0 || /^(c|ac|u)-/.test(h); }
  var previewObserver, adminRequest=0;
  function route() {
    adminRequest++;
    previewObserver?.disconnect();
    var h = location.hash.replace(/^#\/?/, '');
    if (h.indexOf('g-') === 0) return finishGoogle(h.slice(2));
    // links from emails work whether or not you're signed in
    if (h.indexOf('verify-') === 0) return finishVerify(h.slice(7));
    if (h.indexOf('reset-') === 0) return renderReset(h.slice(6));
    if (h === 'forgot') return renderForgot();
    if (h === 'outbox') return renderOutbox();
    if (h.indexOf('gerror-') === 0) {
      var why = { cancelled: 'Google sign-in was cancelled.', expired: 'That sign-in attempt expired. Please try again.', failed: 'Google sign-in didn\'t work. Please try again.' }[h.slice(7)] || 'Google sign-in didn\'t work.';
      history.replaceState(null, '', location.pathname + '#login');
      renderAuth('login'); return toast(why, true);
    }
    if (!Api.token) {
      Live.stop();
      if (h === 'login' || h === 'signup') return renderAuth(h);
      // a link to a page inside the app: log in first, then carry on to it
      if (isAppRoute(h)) { S.after = '#' + h; return renderAuth('login'); }
      if (SECTIONS.indexOf(h) >= 0) { S.scrollTo = h; history.replaceState(null, '', location.pathname + location.search); return renderHome(); }
      return h ? renderNotFound() : renderHome();
    }
    if (h === 'login' || h === 'signup') { location.hash = ''; return; }
    window.onscroll = null;
    loadMe().then(function () {
      Live.start();
      var view = h.indexOf('c-') === 0 ? 'contract' : h.indexOf('ac-') === 0 ? 'admin' : h.indexOf('u-') === 0 ? 'person'
        : APP_VIEWS.indexOf(h) >= 0 ? h : (!h || SECTIONS.indexOf(h) >= 0) ? 'home' : 'notfound';
      shell(view);
      setMeta(VIEW_TITLES[view], APP_DESC);
      track(view === 'home' ? 'contracts' : view === 'notfound' ? '404' : view);
      if (view === 'welcome') return renderWelcome();
      if (view === 'notfound') return renderNotFound(true);
      if (view === 'contract') return renderContract(h.slice(2));
      if (h.indexOf('ac-') === 0) return renderContract(h.slice(3), true);
      if (view === 'person') return renderPerson(h.slice(2));
      if (view === 'new') return renderNew();
      if (view === 'wallet') return renderWallet();
      if (view === 'profile') return renderProfile();
      if (view === 'settings') return renderSettings();
      if (view === 'admin') return renderAdmin();
      return renderDash();
    }).catch(function (e) {
      if (e.status === 401 || e.status === 403) { Api.setToken(null); Live.stop(); if (e.status === 403) toast(e.message, true); return renderHome(); }
      $('#app').innerHTML = '<div class="content"><div class="err" role="alert">' + ic('alert') + '<span>' + esc(e.message) + '</span></div><p><button class="btn" data-retry>Try again</button></p></div>';
      var rb = $('[data-retry]'); if (rb) rb.onclick = route;
    });
  }
  function loadMe() { return Api.call('GET', '/api/me').then(function (m) { S.me = m; return m; }); }
  function go(hash) { if (location.hash === hash || (hash === '#' && !location.hash)) route(); else location.hash = hash; }
  function loginAs(email, pw) {
    return Api.call('POST', '/api/login', { email: email, password: pw }).then(function (r) { Api.setToken(r.token); });
  }

  var tours = [
    ['Client review','Compare the artwork in Files, then approve the final version in Milestones.'],
    ['Silent client','Advance four days to see the review deadline release payment.'],
    ['Missing freelancer','Advance nine days to see the refund, deposit and handover.'],
    ['Extra work','Quote the extra formats in Messages. Switch to Riya to accept and fund them.'],
    ['Disagreement','Open the disputed milestone and propose a split or request an evidence review.'],
    ['Emergency','Accept the requested pause, then advance four days to resume work.']
  ];
  function launchTour(i) {
    var store = TrustCore.emptyStore(), app = TrustCore.createApp(store, {maxFileBytes:1048576});
    app.seedDemo();
    function post(path,body,token) {
      var result=app.handle('POST','/api/'+path,body,token);
      if(result.status!==200) throw Error(result.body.error);
      return result.body;
    }
    function login(n) {return post('login',{email:DEMO[n][0],password:'demo123'}).token;}
    var client=login(0), worker=login(1);
    var c=post('contracts',{title:'First Draft · Launch artwork',description:'Create a campaign poster for our peach flavoured water.',freelancerEmail:DEMO[1][0],
      terms:{stakePct:5,reviewDays:3,proof:true},milestones:[{title:'Campaign poster',amount:12000,dueDays:7,revisionsAllowed:2,checklist:['Peach colour palette','Square social artwork']}]},client).contract;
    var mid=c.milestones[0].id;
    function act(token,action,body){return post('contracts/'+c.id+'/action',Object.assign({action,milestoneId:mid},body),token);}
    act(worker,'accept',{agree:true});act(client,'fund');
    function deliver(v) {
      var canvas=document.createElement('canvas');canvas.width=canvas.height=720;
      var g=canvas.getContext('2d');g.fillStyle=v===1?'#ffd7ac':'#ffab83';g.fillRect(0,0,720,720);
      g.fillStyle='#b52b14';g.font='900 122px sans-serif';g.fillText('FIRST',35,140);g.fillText('DRAFT',35,244);
      g.font='bold 24px sans-serif';g.fillText('PEACH     /     01',40,680);
      g.beginPath();g.arc(498,448,182,0,Math.PI*2);g.fill();
      g.fillStyle='#ff6634';g.beginPath();g.arc(412,450,166,0,Math.PI*2);g.fill();
      g.fillStyle='#225f39';g.beginPath();g.ellipse(568,255,78,28,-.48,0,Math.PI*2);g.fill();
      if(v===2){g.fillStyle='white';g.font='italic bold 40px serif';g.fillText('Keep creating.',315,470);}
      var previewFileId=post('files',{name:'Poster-v'+v+'.png',type:'image/png',data:canvas.toDataURL().split(',')[1]},worker).file.id;
      var fullFileId=post('files',{name:'Handover-v'+v+'.txt',type:'text/plain',data:btoa('Sample handover for artwork '+v+' in the Holdfast walkthrough.')},worker).file.id;
      act(worker,'submit',{checked:[0,1],note:v===2?'Updated the palette and added the tagline.':'First draft for review.',previewFileId,fullFileId});
    }
    if([0,1,4].includes(i)) deliver(1);
    if(i===0){act(client,'revise',{note:'Warm up the background and add our tagline.'});deliver(2);}
    if(i===3) act(client,'message',{text:'Can you also create three vertical story formats for the campaign?'});
    if(i===4) act(client,'dispute',{reason:'The approved colour palette was not used.'});
    if(i===5) act(worker,'proposeChange',{change:{type:'pause',days:3},note:'Family emergency. Can we move the delivery by three days?'});
    Api.tour=true;Api.local=app;Api.localStore=store;Api.token=[1,3].includes(i)?worker:client;
    S.open={};S.tab={};S.tab[c.id]=i===0?'files':i===3?'messages':'overview';S.pending=null;S.q='';S.page=1;S.filter='open';
    $('#banner').innerHTML='<div class="demo"><strong>Practice only</strong><span>'+tours[i][1]+'</span>'+
      ([1,2,5].includes(i)?'<button data-adv="'+(i===2?9:4)+'">+'+(i===2?9:4)+' days</button>':'')+
      '<button data-picker>Scenarios</button><button data-exit>Exit practice</button></div>';
    $('[data-picker]').onclick=pickTour;
    $('[data-exit]').onclick=()=>{history.replaceState(null,'',location.pathname);location.reload();};
    go('#c-'+c.id);
  }
  function pickTour() {
    modal({title:'Try a project',sub:'Explore a sample contract. These changes disappear when you leave practice.',body:'<div class="templates">'+tours.map((x,i)=>'<button type="button" data-tour="'+i+'"><b>'+x[0]+'</b><span>'+x[1]+'</span></button>').join('')+'</div>',onOpen:f=>{
      $$('[data-tour]',f).forEach(b=>b.onclick=()=>{ $('[data-x]',$('#modal-root')).click();try {launchTour(Number(b.dataset.tour));} catch(e){toast(e.message,true);} });
    }});
  }
  function renderBanner() {
    $('#banner').innerHTML = Api.mode === 'local'
      ? '<div class="demo"><span>Demo mode: saved only in this browser. No real money moves.</span><button data-picker>Try a scenario</button><button data-reset>Reset demo</button></div>' : '';
    if ($('[data-picker]')) $('[data-picker]').onclick=pickTour;
    var b = $('[data-reset]');
    if (b) b.onclick = function () {
      modal({ title: 'Reset the demo?', confirm: 'Erase demo data', danger: true, body: '<p>All contracts, wallets and accounts in this browser go back to the starting state.</p>', onConfirm: function () { Api.resetLocal(); } });
    };
  }

  var DEMO = [['client@demo.in', 'Riya', 'client', 'Client'], ['freelancer@demo.in', 'Arjun', 'freelancer', 'Freelancer'],
    ['freelancer2@demo.in', 'Kabir', 'freelancer', 'Second freelancer'], ['arbitrator@demo.in', 'Meera', 'arbitrator', 'Arbitrator'], ['admin@demo.in', 'Asha', 'admin', 'Admin']];

  /* ---------------- app shell ---------------- */
  function shell(view) {
    var m = S.me, u = m.user, off = m.clockOffsetDays;
    var flags = m.flags || Api.flags, isDemo = flags.demo && /@demo\.in$/.test(u.email);
    $('#app').innerHTML = '<div class="shell"><aside class="side" aria-label="Main">' +
      '<a class="brand" href="#"><span class="mk">' + MARK + '</span><span class="bt">Holdfast</span></a>' +
      '<a class="navi ' + (view === 'home' || view === 'contract' ? 'on' : '') + '" href="#">' + ic('home') + '<span class="lbl">Contracts</span></a>' +
      '<a class="navi ' + (view === 'wallet' ? 'on' : '') + '" href="#wallet">' + ic('wallet') + '<span class="lbl">Wallet</span></a>' +
      '<a class="navi ' + (view === 'profile' ? 'on' : '') + '" href="#profile">' + ic('user') + '<span class="lbl">Profile</span></a>' +
      '<a class="navi ' + (view === 'settings' ? 'on' : '') + '" href="#settings">' + ic('gear') + '<span class="lbl">Settings</span></a>' +
      (m.isAdmin ? '<a class="navi ' + (view === 'admin' ? 'on' : '') + '" href="#admin">' + ic('shield') + '<span class="lbl">Admin</span></a>' : '') +
      '<button class="navi" data-notif>' + ic('bell') + '<span class="lbl">Notifications</span>' + (m.unread ? '<span class="count">' + m.unread + '</span>' : '') + '</button>' +
      (u.role === 'client' ? '<a class="navi ' + (view === 'new' ? 'on' : '') + '" href="#new">' + ic('plus') + '<span class="lbl">New contract</span></a>' : '') +
      '<div class="grow"></div>' +
      (flags.demo ? '<div class="clockbox" title="Review windows and inactivity limits take days. Move time forward to watch them work."><div>Demo clock: <b>' + (off ? off + ' days ahead' : 'today') + '</b></div>' +
      '<div class="row"><button data-adv="1">+1 day</button><button data-adv="7">+1 week</button></div></div>' : '') + themeSwitch() +
      '<div class="me"><span class="av ' + u.role + '">' + initials(u.name) + '</span><div class="who"><b>' + esc(u.name) + '</b><span class="tiny muted">' + rs(u.wallet) + ' in wallet</span>' +
      '</div><button class="btn quiet sm" data-logout title="Log out" aria-label="Log out">' + ic('logout') + '</button>' +
      (isDemo ? '<select data-switch aria-label="Switch demo account">' + DEMO.concat(Api.localStore && Object.values(Api.localStore.users).some(x=>x.appealsOnly)?[['appeal@demo.in','Sam','appeal juror']]:[]).map(function (d) { return '<option value="' + d[0] + '"' + (d[0] === u.email ? ' selected' : '') + '>' + d[1] + ', ' + d[2] + '</option>'; }).join('') + '</select>' : '') + '</div>' +
      '</aside><main class="content"><div id="verifybar">' + (view === 'welcome' ? '' : verifyBar(u, flags)) + '</div><div id="content"></div></main></div>';
    $$('.side .navi').forEach(b=>b.setAttribute('aria-label',$('.lbl',b).textContent));
    $$('[data-adv]').forEach(function (b) {
      b.onclick = function () {
        Api.call('POST', '/api/clock/advance', { days: Number(b.getAttribute('data-adv')) }).then(function () {
          toast('Moved time forward ' + b.textContent.slice(1) + '. Timers have run.');
          route();
        }).catch(function (e) { toast(e.message, true); });
      };
    });
    $('[data-logout]').onclick = function () { if (Api.tour) return $('[data-exit]').click(); Api.call('POST', '/api/logout').catch(function () {}).then(function () { Api.setToken(null); Live.stop(); location.hash = ''; route(); }); };
    var rv = $('[data-resend]');
    if (rv) rv.onclick = function () { Api.call('POST', '/api/verify/resend').then(function () { toast('Verification email sent to ' + (u.pendingEmail || u.email)); }).catch(function (e) { toast(e.message, true); }); };
    $('[data-notif]').onclick = openDrawer;
    var bar=document.createElement('nav');
    bar.className='bottom-bar';bar.setAttribute('aria-label','Quick navigation');
    $$('.side .navi').forEach(b=>{
      var item=b.cloneNode(true);
      if(item.hasAttribute('data-notif')) { item.removeAttribute('data-notif'); item.onclick=openDrawer; }
      var label=$('.lbl',item); label.textContent=({'Notifications':'Inbox','New contract':'New','Contracts':'Work'})[label.textContent] || label.textContent;
      bar.appendChild(item);
    });
    $('#app').appendChild(bar);
    $$('[data-theme-set]').forEach(function (b) { b.onclick = function () { Theme.set(b.getAttribute('data-theme-set')); }; });
    Theme.apply();
    var sw = $('[data-switch]');
    if (sw) sw.onchange = function () {
      loginAs(sw.value, 'demo123').then(function () {
        if (['#new', '#wallet', '#admin', '#settings'].indexOf(location.hash) >= 0) location.hash = '';
        route();
      }).catch(function (e) { toast(e.message, true); });
    };
  }
  function verifyBar(u, flags) {
    if (u.emailVerified && !u.pendingEmail) return '';
    var target = u.pendingEmail || u.email;
    return '<div class="banner-line vault verify">' + ic('mail') + '<span>' + (u.pendingEmail ? 'Confirm your new email, <b>' + esc(target) + '</b>. Until then, you keep using ' + esc(u.email) + '.'
      : 'Confirm your email, <b>' + esc(target) + '</b>, to create or accept contracts. We sent you a link.') + '</span>' +
      '<span class="row" style="gap:8px">' + (flags.mail === 'outbox' && flags.demo ? '<a class="btn sm" href="#outbox">Open demo mailbox</a>' : '') + '<button class="btn sm quiet" data-resend>Resend link</button></span></div>';
  }
  function skeleton() {
    $('#content').innerHTML = '<div class="skel" style="height:34px;width:40%"></div><div class="skel" style="height:64px;margin-top:24px"></div><div class="skel" style="height:220px;margin-top:16px"></div>';
  }

  function openDrawer() {
    var list = S.me.notifications;
    var root = document.createElement('div');
    var opener = document.activeElement;
    root.innerHTML = '<div class="drawer-bg"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Notifications"><div class="hd"><h2>Notifications</h2><button class="btn quiet sm" data-close aria-label="Close">' + ic('x') + '</button></div><div class="bd">' +
      '<div class="row inbox"><select aria-label="Filter notifications" data-category><option value="">All updates</option>'+Array.from(new Set(list.map(n=>n.category || 'activity'))).map(k=>'<option>'+esc(k)+'</option>').join('')+'</select><button class="btn sm" data-read>Mark all read</button></div>'+
      (list.length ? list.map(function (n) {
        return '<button class="note ' + (n.read ? '' : 'unread') + '" data-c="' + esc(n.contractId || '') + '">' + esc(n.text) + '<div class="when">' + fmtDate(n.at) + '</div></button>';
      }).join('') : '<p class="muted" style="padding:20px">Nothing yet. Updates about your contracts appear here.</p>') + '</div></aside>';
    document.body.appendChild(root);
    var release = holdFocus($('.drawer', root));
    var close = function () {
      root.remove(); document.removeEventListener('keydown', key); release();
      var back = opener && document.contains(opener) ? opener : $('[data-notif]');
      if (back && back.focus) back.focus();
    };
    var key = function (e) { if (e.key === 'Escape' && !$('dialog[open]')) close(); };
    document.addEventListener('keydown', key);
    $('.drawer-bg', root).onclick = close;
    $('[data-close]', root).onclick = close;
    $('[data-close]', root).focus();
    $$('.note', root).forEach(function (n) { n.onclick = function () { var c = n.getAttribute('data-c'); close(); if (c) go('#c-' + c); }; });
    $('[data-category]',root).onchange=function(){ $$('.note',root).forEach((el,i)=>{el.hidden=!!this.value && (list[i].category || 'activity')!==this.value;}); };
    var reader=S.me, mark=$('[data-read]',root);
    mark.disabled=!reader.unread;
    mark.onclick=async function () {
      var unread=$$('.note.unread',root);
      mark.disabled=true;
      unread.forEach(n=>n.classList.remove('unread'));
      try {
        await Api.call('POST','/api/notifications/read');
        list.forEach(n=>n.read=true);
        if(S.me===reader) {
          $$('.navi .count').forEach(el=>el.remove());
          reader.unread=0;
        }
        if(root.isConnected) close();
      } catch(e) {
        unread.forEach(n=>n.classList.add('unread'));
        mark.disabled=false;
        toast(e.message,true);
      }
    };
  }

  /* ---------------- public site: navbar, home page, auth page ---------------- */
  var demoTimer = null;
  function navbar(page) {
    var links = [['how', 'How it works'], ['protect', 'Protection'], ['disputes', 'Disputes'], ['faq', 'FAQ']];
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    return '<header class="topnav" id="topnav"><div class="topnav-in">' +
      '<a class="brand" href="#" aria-label="Holdfast home"><span class="mk">' + MARK + '</span>Holdfast</a>' +
      '<nav class="toplinks" aria-label="Main">' + links.map(function (l) { return '<button data-scroll="' + l[0] + '">' + l[1] + '</button>'; }).join('') + '</nav>' +
      '<div class="topactions">' +
      '<button class="iconbtn" data-themetoggle aria-label="Switch to ' + (dark ? 'light' : 'dark') + ' mode" title="Switch to ' + (dark ? 'light' : 'dark') + ' mode">' + ic(dark ? 'sun' : 'moon') + '</button>' +
      (page === 'login' ? '' : '<a class="btn quiet hide-sm" href="#login">Log in</a>') +
      (page === 'signup' ? '' : '<a class="btn primary hide-sm" href="#signup">Get started</a>') +
      '<button class="iconbtn show-sm" data-menu aria-expanded="false" aria-controls="navdrawer" aria-label="Open menu">' + ic('menu') + '</button></div></div>' +
      '<div class="navdrawer" id="navdrawer" hidden>' + links.map(function (l) { return '<button data-scroll="' + l[0] + '">' + l[1] + '</button>'; }).join('') +
      '<div class="row" style="margin-top:8px"><a class="btn" href="#login" style="flex:1">Log in</a><a class="btn primary" href="#signup" style="flex:1">Get started</a></div></div></header>';
  }
  function bindNavbar() {
    var nav = $('#topnav');
    var onScroll = function () { if (nav) nav.classList.toggle('scrolled', window.scrollY > 8); };
    window.onscroll = onScroll; onScroll();
    $$('[data-scroll]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-scroll');
        var d = $('#navdrawer'); if (d) { d.hidden = true; var m = $('[data-menu]'); if (m) m.setAttribute('aria-expanded', 'false'); }
        var el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else { S.scrollTo = id; go('#'); }
      };
    });
    var t = $('[data-themetoggle]');
    if (t) t.onclick = function () { Theme.set(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); route(); };
    var mb = $('[data-menu]');
    if (mb) mb.onclick = function () { var d = $('#navdrawer'); d.hidden = !d.hidden; mb.setAttribute('aria-expanded', String(!d.hidden)); };
  }

  function renderHome() {
    if (demoTimer) clearInterval(demoTimer);
    setMeta(); track('home');
    var tick = ic('check');
    // with demo accounts on, the quickest start is the demo; on a real launch it is signing up
    var demo = !!Api.flags.demo;
    var CTA1 = demo ? ['#login', 'Try the live demo'] : ['#signup', 'Create a free account'];
    var CTA2 = demo ? ['#signup', 'Create an account'] : ['#login', 'Log in'];
    var STORIES = [
      { t: 'The advance disappears', segs: ['s-paid', 's-gone', 's-gone'], s: 'The client pays ₹20,000 up front. The work stops halfway. The freelancer stops replying, and the money is gone.',
        f: 'No advances. Money waits in escrow, and a freelancer who goes quiet on funded work loses their deposit to the client.' },
      { t: 'The client goes quiet', segs: ['s-done', 's-done', 's-gone'], s: 'The freelancer delivers everything. The client stops replying. The invoice stays unpaid for months.',
        f: 'Money is locked before work starts, and it releases to the freelancer automatically if the client doesn\'t respond in time.' }
    ];
    var FLOW = [
      ['Agree on milestones', 'Split the project into milestones. Each one gets a price, a due date and a "done when" checklist.'],
      ['Lock the money', 'The client puts the first milestone\'s money into escrow. The freelancer only starts on funded work.'],
      ['Deliver the work', 'The freelancer submits. The client sees a preview; the full files unlock when the milestone is paid.'],
      ['Release and repeat', 'The client approves and funds the next milestone in the same step, and the payment goes out.']
    ];
    var CLIENT = ['Pay one milestone at a time, never the whole project up front', 'Get your money back if the freelancer goes silent, plus their deposit', 'Hand the work to someone new with every check-in and file attached', 'Judge the work against a checklist you both agreed to'];
    var FREEL = ['See the money in escrow before you start any milestone', 'Get paid automatically if the client ignores your submission', 'Keep full files locked until you are paid', 'Collect the agreed cancellation fee if a client walks away'];
    var LADDER = [['Negotiate', 'Both sides make offers. Most disagreements end here.'], ['Evidence review', 'The record is scored point by point: checklist, deadlines, check-ins, files.'], ['Jury', 'Independent arbitrators vote. The middle vote decides.'], ['Split', 'The money can be divided, so nobody has to lose everything.']];
    var METHODS = [
      { name: 'Advance up front', who: 'The client carries the risk', pos: 12, cls: 'bad', rows: [
        ['bad', 'The freelancer disappears', 'The client loses the advance.'],
        ['part', 'The client stops replying', 'The freelancer keeps only the advance.'],
        ['bad', 'You disagree on the work', 'No process. It ends in an argument.'],
        ['bad', 'Someone quits halfway', 'The work starts over from scratch.']] },
      { name: 'Pay at the end', who: 'The freelancer carries the risk', pos: 88, cls: 'bad', rows: [
        ['part', 'The freelancer disappears', 'The client loses time, but not money.'],
        ['bad', 'The client stops replying', 'The freelancer loses all the work.'],
        ['bad', 'You disagree on the work', 'No process. It ends in an argument.'],
        ['bad', 'Someone quits halfway', 'The work starts over from scratch.']] },
      { name: 'Holdfast', who: 'Neither side can be left with nothing', pos: 50, cls: 'good', hl: true, rows: [
        ['good', 'The freelancer disappears', 'The escrow comes back, plus the freelancer\'s deposit.'],
        ['good', 'The client stops replying', 'Payment releases automatically after the review window.'],
        ['good', 'You disagree on the work', 'Offers, an evidence review, then a jury. The money can be split.'],
        ['good', 'Someone quits halfway', 'Every check-in and file passes to the next freelancer.']] }
    ];
    var FAQ = [
      ['Is my money safe?', 'In this demo, no real money moves: it uses practice money so you can try every scenario. For a real launch, payments would be held by a licensed escrow bank partner, never by the app itself.'],
      ['What happens if the client never responds?', 'Every submission starts a review clock (7 days by default). If the client doesn\'t approve, ask for changes or open a dispute in that time, the payment releases to the freelancer automatically.'],
      ['What if the freelancer disappears?', 'Freelancers post check-ins while they work. If they go quiet on funded work past the limit and grace period, they\'re removed, the client gets the escrow back plus the freelancer\'s deposit, and the work can be reassigned with everything handed over.'],
      ['Who decides a dispute?', 'First the two of you, by making offers. If that fails, a points-based review of the evidence recommends a split. If either side rejects it, a jury proposes a split. You have 48 hours to appeal to a different panel.'],
      ['Can I use it with clients or freelancers I found myself?', 'Yes. Invite anyone by email. Holdfast isn\'t a marketplace; it protects the deal you already have.'],
      ['What does it cost?', 'The demo is free. Fees for real payments haven\'t been set yet.']
    ];
    $('#app').innerHTML = navbar('home') + '<main class="home">' +
      // hero
      '<section class="hhero"><div class="hcopy"><h1>Freelance work where nobody gets ghosted.</h1>' +
      '<p class="lede">The money for each milestone is locked before work starts and released when the work is approved. Freelancers can\'t vanish with an advance. Clients can\'t vanish without paying.</p>' +
      '<div class="cta-row" id="herocta"><a class="btn primary lg" href="' + CTA1[0] + '">' + CTA1[1] + '</a><a class="btn lg" href="' + CTA2[0] + '">' + CTA2[1] + '</a></div>' +
      '<ul class="assure">' + ['No advance payments', 'Auto-release if the client goes silent', 'A deposit protects the client'].map(function (x) { return '<li>' + tick + x + '</li>'; }).join('') + '</ul></div>' +
      '<div class="hvisual" aria-label="Animated example of a Holdfast contract"><div class="appwin"><div class="appwin-top"><div><b>Portfolio website</b><span class="muted small">Riya hires Arjun</span></div><span class="money">₹55,000</span></div>' +
      '<div class="strip lg" id="hs">' + [['Design', 15000], ['Build', 30000], ['Launch', 10000]].map(function (x, i) {
        return '<div class="seg s-unfunded" style="flex:' + x[1] + '" data-i="' + i + '">' + amt(x[1]) + '</div>';
      }).join('') + '</div>' +
      '<div class="strip-labels"><div style="flex:15000"><b>Design</b></div><div style="flex:30000"><b>Build</b></div><div style="flex:10000"><b>Launch</b></div></div>' +
      '<div class="cap" aria-live="polite"><span id="hcap">Riya hires Arjun for a ₹55,000 website, in three milestones.</span></div>' +
      '<div class="stepdots" id="hdots">' + [0, 1, 2, 3, 4, 5].map(function (i) { return '<span data-d="' + i + '"></span>'; }).join('') + '</div></div></div></section>' +
      // problem
      '<section class="hsec" id="problem"><div class="hhead"><h2>Freelance deals break in two ways</h2><p>Either side can walk away with the other\'s time or money. Holdfast closes both gaps.</p></div>' +
      '<div class="stories">' + STORIES.map(function (st) {
        return '<article class="story"><div class="strip md broken">' + st.segs.map(function (c) { return '<div class="seg ' + c + '" style="flex:1"></div>'; }).join('') + '</div>' +
          '<h3>' + st.t + '</h3><p>' + st.s + '</p><div class="fix">' + ic('shield') + '<span><b>With Holdfast:</b> ' + st.f + '</span></div></article>';
      }).join('') + '</div></section>' +
      // how
      '<section class="hsec" id="how"><div class="hhead"><h2>How it works</h2><p>Four steps, repeated for every milestone.</p></div>' +
      '<ol class="flow">' + FLOW.map(function (f, i) { return '<li><span class="n">' + (i + 1) + '</span><h3>' + f[0] + '</h3><p>' + f[1] + '</p></li>'; }).join('') + '</ol></section>' +
      // protection
      '<section class="hsec" id="protect"><div class="hhead"><h2>Protection on both sides</h2><p>Most platforms protect one side. Holdfast\'s rules are written so neither side can take advantage of the other.</p></div>' +
      '<div class="sides"><div class="sidecol"><div class="sidehead"><span class="av client">C</span><h3>If you hire</h3></div><ul>' + CLIENT.map(function (x) { return '<li>' + tick + x + '</li>'; }).join('') + '</ul></div>' +
      '<div class="sidecol"><div class="sidehead"><span class="av freelancer">F</span><h3>If you freelance</h3></div><ul>' + FREEL.map(function (x) { return '<li>' + tick + x + '</li>'; }).join('') + '</ul></div></div></section>' +
      // disputes
      '<section class="hsec" id="disputes"><div class="hhead"><h2>When you disagree</h2><p>Every dispute climbs the same four steps, and every step is recorded in a log nobody can quietly edit.</p></div>' +
      '<ol class="ladder-h">' + LADDER.map(function (l, i) { return '<li><span class="n">' + (i + 1) + '</span><h3>' + l[0] + '</h3><p>' + l[1] + '</p></li>'; }).join('') + '</ol>' +
      '<div class="splitdemo"><div class="small muted">Example outcome on a ₹15,000 milestone</div>' + splitBar(15000, 70, 'Example') + '</div></section>' +
      // compare
      '<section class="hsec" id="compare"><div class="hhead"><h2>What happens when things go wrong</h2><p>The usual ways to pay leave one side exposed. Here\'s how each one handles the four most common problems.</p></div>' +
      '<div class="methods">' + METHODS.map(function (m) {
        var icon = { good: 'check', part: 'minus', bad: 'x' }, word = { good: 'Protected', part: 'Partly protected', bad: 'Not protected' };
        return '<article class="method' + (m.hl ? ' hl' : '') + '">' +
          '<div class="mhead"><h3>' + m.name + '</h3>' + (m.hl ? '<span class="chip vault">Both sides protected</span>' : '') + '</div>' +
          '<div class="meter ' + m.cls + '" role="img" aria-label="' + esc(m.who) + '"><div class="track"><span class="mid"></span><span class="dot" style="left:' + m.pos + '%"></span></div>' +
          '<div class="ends"><span>Client at risk</span><span>Freelancer at risk</span></div><p class="who">' + m.who + '</p></div>' +
          '<ul class="outcomes">' + m.rows.map(function (r) {
            return '<li class="' + r[0] + '"><span class="oi" title="' + word[r[0]] + '">' + ic(icon[r[0]]) + '<span class="sr">' + word[r[0]] + ':</span></span><div><b>' + r[1] + '</b><span>' + r[2] + '</span></div></li>';
          }).join('') + '</ul></article>';
      }).join('') + '</div></section>' +
      // faq
      '<section class="hsec" id="faq"><div class="hhead"><h2>Questions</h2></div><div class="faq">' + FAQ.map(function (q) {
        return '<details><summary>' + q[0] + ic('chev') + '</summary><p>' + q[1] + '</p></details>';
      }).join('') + '</div></section>' +
      // final cta
      '<section class="finalcta" id="finalcta"><div>' + (demo
        ? '<h2>See it work in two minutes</h2><p>Log in as the client, then switch to the freelancer, and play a whole contract from both sides. Move the clock forward to watch the protections kick in.</p>'
        : '<h2>Start your first contract</h2><p>Create an account, invite the other side by email, and fund the first milestone when you are both ready.</p>') + '</div>' +
      '<div class="cta-row"><a class="btn primary lg" href="' + CTA1[0] + '">' + CTA1[1] + '</a><a class="btn lg ghost-light" href="' + CTA2[0] + '">' + CTA2[1] + '</a></div></section>' +
      '</main>' + footer() +
      // phones: keep the main button in reach once the one at the top has scrolled away
      '<div class="stickycta" id="stickycta" hidden><a class="btn primary lg block" href="' + CTA1[0] + '">' + CTA1[1] + '</a></div>';
    bindNavbar();
    var navScroll = window.onscroll;
    var sticky = function () {
      var bar = $('#stickycta'), top = $('#herocta'), end = $('#finalcta');
      if (!bar || !top || !end) return;
      bar.hidden = !(top.getBoundingClientRect().bottom < 0 && end.getBoundingClientRect().top > window.innerHeight);
    };
    window.onscroll = function () { if (navScroll) navScroll(); sticky(); };
    if (S.scrollTo) { var el = document.getElementById(S.scrollTo); S.scrollTo = null; if (el) setTimeout(function () { el.scrollIntoView({ block: 'start' }); }, 30); }
    else window.scrollTo(0, 0);
    // the one orchestrated animation: a contract playing out in the strip
    var STEPS = [
      [['s-unfunded', 's-unfunded', 's-unfunded'], 'Riya hires Arjun for a ₹55,000 website, in three milestones.'],
      [['s-locked', 's-unfunded', 's-unfunded'], 'Riya locks ₹15,000 in escrow. Arjun can see it\'s there, so he starts.'],
      [['s-review', 's-unfunded', 's-unfunded'], 'Arjun submits the design. The full files stay locked until he\'s paid.'],
      [['s-paid', 's-locked', 's-unfunded'], 'Riya approves and funds Build at the same time. ₹15,000 goes to Arjun.'],
      [['s-paid', 's-review', 's-unfunded'], 'Arjun submits the build. Riya goes quiet for 7 days…'],
      [['s-paid', 's-paid', 's-unfunded'], '…so the ₹30,000 releases automatically. Silence never costs the freelancer.']
    ];
    var k = 0;
    function show() {
      var i = k % STEPS.length, st = STEPS[i];
      $$('#hs .seg').forEach(function (el, j) { el.className = 'seg ' + st[0][j]; });
      var cap = $('#hcap'); if (cap) cap.textContent = st[1];
      $$('#hdots span').forEach(function (d, j) { d.classList.toggle('on', j === i); });
      k++;
    }
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { k = 3; show(); } else { show(); demoTimer = setInterval(function () { if (!$('#hs')) return clearInterval(demoTimer); show(); }, 2800); }
  }
  // the address set by the site's owner (CONTACT_EMAIL); until there is one, the project's GitHub page
  function contactLink() {
    var em = (window.HFSite && window.HFSite.contactEmail) || '';
    return em ? '<a href="mailto:' + esc(em) + '">' + esc(em) + '</a>' : '<a href="https://github.com/shandi1ya" rel="noopener">our GitHub page</a>';
  }
  function footer() {
    return '<footer class="foot"><div class="foot-in"><div><a class="brand" href="#"><span class="mk">' + MARK + '</span>Holdfast</a>' +
      '<p class="small muted" style="margin-top:10px;max-width:40ch">Milestone escrow for freelancers and clients. A holdfast is a clamp that grips work firmly in place; we do the same with money.</p></div>' +
      '<nav class="footlinks" aria-label="Footer"><button data-scroll="how">How it works</button><button data-scroll="protect">Protection</button><button data-scroll="disputes">Disputes</button><button data-scroll="faq">FAQ</button><a href="#login">Log in</a>' +
      '<a href="/privacy">Privacy</a><a href="/terms">Terms</a><button data-cookieprefs>Cookie settings</button></nav></div>' +
      '<div class="foot-note small muted">This is a working prototype. No real money moves. © 2026 Holdfast. Contact: ' + contactLink() + '</div></footer>';
  }

  var GLOGO = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  /* ---------------- Google sign-in ----------------
     Full version (server): a link to /auth/google; the server talks to Google and checks the reply.
     Browser demo (no server): Google's own button runs in the page, Google confirms who the person is with a
     signed message (an "ID token"), and this code checks that signature before creating the demo account. */
  var GOOGLE_CLIENT = (function () {
    var m = $('meta[name="hf-google-client"]'), v = m ? String(m.getAttribute('content') || '') : '';
    return /^[0-9]{6,}-[A-Za-z0-9_-]{10,}\.apps\.googleusercontent\.com$/.test(v) ? v : '';
  })();
  var GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
  var Gsi = { loading: null, nonce: null, keys: null, keysAt: 0 };
  function googleButton() {
    if (Api.mode === 'server' && Api.google) return '<a class="btn gbtn block" href="/auth/google">' + GLOGO + 'Continue with Google</a>';
    if (Api.mode === 'local' && GOOGLE_CLIENT) {
      return '<div class="gsi" id="gsi-btn"><button class="btn gbtn block" type="button" disabled>' + GLOGO + 'Loading Google sign-in…</button></div>' +
        '<p class="tiny muted" id="gnote" style="margin:8px 0 0">In this demo your account is saved only in this browser.</p>';
    }
    return '';
  }
  function loadGoogleScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    if (Gsi.loading) return Gsi.loading;
    Gsi.loading = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      var timeout = setTimeout(function () { sc.remove(); sc.onerror(); }, 12000);
      sc.onload = function () {
        clearTimeout(timeout);
        if (window.google && window.google.accounts && window.google.accounts.id) resolve();
        else sc.onerror();
      };
      sc.onerror = function () { clearTimeout(timeout); Gsi.loading = null; reject(new Error('Google sign-in couldn\'t load. Check your connection, or switch off any ad blocker for this page.')); };
      document.head.appendChild(sc);
    });
    return Gsi.loading;
  }
  // Draw Google's button into the log-in page (browser demo only)
  function mountGoogle() {
    var box = $('#gsi-btn');
    if (!box) return;
    var target = box;
    loadGoogleScript().then(function () {
      box = $('#gsi-btn');
      if (box !== target) return;   // the visitor has moved to another page
      if (!Gsi.nonce) {
        var rnd = new Uint8Array(16); crypto.getRandomValues(rnd);
        var nonce = Array.prototype.map.call(rnd, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT, callback: onGoogleCredential, nonce: nonce, auto_select: false, ux_mode: 'popup' });
        Gsi.nonce = nonce;
      }
      var w = Math.max(200, Math.min(400, Math.floor(box.getBoundingClientRect().width) || 320));
      box.innerHTML = '';
      window.google.accounts.id.renderButton(box, { type: 'standard', theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'filled_black' : 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', logo_alignment: 'center', width: w });
    }).catch(function (e) {
      var b = $('#gsi-btn'), n = $('#gnote');
      if (b !== target) return;
      b.innerHTML = '<button class="btn gbtn block" type="button">Retry Google sign-in</button>';
      b.firstChild.onclick = mountGoogle;
      if (n) { n.textContent = e.message; n.setAttribute('role', 'alert'); }
    });
  }
  function onGoogleCredential(resp) {
    if (Api.mode !== 'local' || !$('#gsi-btn')) return;
    verifyGoogleToken(resp && resp.credential).then(function (profile) {
      var r = Api.local.googleSignIn(profile, {});
      Api.saveLocal();
      finishGoogle(r.code);
    }).catch(function (e) { toast(e && e.message ? e.message : 'Google sign-in didn\'t work. Please try again.', true); });
  }
  function b64urlBytes(str) {
    var b = atob(String(str).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  }
  function googleKeys(refresh) {
    if (!refresh && Gsi.keys && Date.now() - Gsi.keysAt < 3600 * 1000) return Promise.resolve(Gsi.keys);
    return fetch(GOOGLE_KEYS_URL, { credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('bad status');
      return r.json();
    }).then(function (j) { Gsi.keys = j.keys || []; Gsi.keysAt = Date.now(); return Gsi.keys; })
      .catch(function () { throw new Error('Couldn\'t check the reply from Google. Please try again.'); });
  }
  /* Check Google's signed message before trusting anything in it: the signature (with Google's public keys),
     that it was made for this site and this attempt, by Google, is still in date, and the email is verified. */
  function verifyGoogleToken(token) {
    var bad = function (why) { return Promise.reject(new Error('Google sign-in didn\'t work (' + why + '). Please try again.')); };
    var parts = String(token || '').split('.');
    if (parts.length !== 3) return bad('unreadable reply');
    var header, payload;
    try {
      header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
      payload = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
    } catch (e) { return bad('unreadable reply'); }
    if (!header || header.alg !== 'RS256') return bad('unexpected signature type');
    return googleKeys().then(function (keys) {
      return keys.some(function (key) { return key.kid === header.kid; }) ? keys : googleKeys(true);
    }).then(function (keys) {
      var jwk = keys.filter(function (k) { return k.kid === header.kid && k.kty === 'RSA'; })[0];
      if (!jwk) throw new Error('Google sign-in didn\'t work (unknown signing key). Please try again.');
      return crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    }).then(function (key) {
      return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    }).then(function (ok) {
      var now = Math.floor(Date.now() / 1000), aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      var why = !ok ? 'signature did not match'
        : ['accounts.google.com', 'https://accounts.google.com'].indexOf(payload.iss) < 0 ? 'not issued by Google'
        : aud.indexOf(GOOGLE_CLIENT) < 0 ? 'made for a different site'
        : !payload.exp || payload.exp < now - 60 ? 'the reply has expired'
        : payload.iat && payload.iat > now + 300 ? 'the reply is dated in the future'
        : !Gsi.nonce || payload.nonce !== Gsi.nonce ? 'the reply belongs to another attempt'
        : payload.email_verified !== true && payload.email_verified !== 'true' ? 'Google has not verified this email address'
        : !payload.sub || !payload.email ? 'no email address' : '';
      if (why) throw new Error('Google sign-in didn\'t work (' + why + '). Please try again.');
      Gsi.nonce = null;   // one use
      return { sub: String(payload.sub), email: String(payload.email), name: payload.name ? String(payload.name) : '' };
    });
  }

  // Back from Google: swap the one-time code for a session, or ask a new user how they'll use Holdfast
  function finishGoogle(code) {
    history.replaceState(null, '', location.pathname + '#');
    Api.call('POST', '/api/google/exchange', { code: code }).then(function (r) {
      if (r.token) { Api.setToken(r.token); toast('Signed in with Google'); return route(); }
      renderGoogleSignup(code, r);
    }).catch(function (e) { renderAuth('login'); toast(e.message, true); });
  }
  function renderGoogleSignup(code, info) {
    var ROLES = [['client', 'Hire freelancers', 'Create contracts, fund milestones and approve work.'], ['freelancer', 'Work as a freelancer', 'Accept contracts and get paid for each approved milestone.'], ['arbitrator', 'Judge disputes', 'Review evidence and vote on fair splits.']];
    $('#app').innerHTML = navbar('signup') + '<main class="authpage"><div class="auth" style="max-width:520px;margin:0 auto">' +
      '<div class="row" style="gap:12px;margin-bottom:6px">' + GLOGO + '<span class="small muted">Signed in with Google as <b style="color:var(--ink)">' + esc(info.email) + '</b></span></div>' +
      '<h1 style="font-size:30px;margin:14px 0 6px">Welcome, ' + esc(first(info.name)) + '</h1><p class="muted">One last step: how will you use Holdfast?</p>' +
      '<form id="gform">' + ROLES.map(function (r, i) {
        return '<label class="choice"><input type="radio" name="role" value="' + r[0] + '"' + (i === 0 ? ' checked' : '') + '><div><b>' + r[1] + '</b><div class="small muted">' + r[2] + '</div></div></label>';
      }).join('') + '<button class="btn primary block" style="margin-top:12px">Create my account</button><div class="aerr" aria-live="assertive"></div></form>' +
      '<p class="tiny muted" style="margin:12px 0 0">You can use a different email later to have both a client and a freelancer account.</p></div></main>' + footer();
    bindNavbar();
    setMeta('Finish creating your account', 'Choose how you will use Holdfast.');
    $('#gform').onsubmit = function (e) {
      e.preventDefault();
      var gb = $('#gform .btn.primary'); busy(gb, true);
      Api.call('POST', '/api/google/complete', { code: code, role: $('input[name=role]:checked').value }).then(function (r) {
        Api.setToken(r.token); go('#welcome');
      }).catch(function (er) { busy(gb, false); $('.aerr').innerHTML = errBox(er.message); });
    };
  }

  function renderAuth(which) {
    if (demoTimer) clearInterval(demoTimer);
    var signIn = googleButton();
    var mode = which === 'signup' ? 'register' : 'login';
    if (mode === 'login') setMeta('Log in', 'Log in to Holdfast to see your contracts, fund milestones and release payments.');
    else setMeta('Create your account', 'Create a free Holdfast account to hire freelancers or get paid for milestones, with the money held in escrow.');
    track(mode === 'login' ? 'login' : 'signup');
    $('#app').innerHTML = navbar(which) + '<main class="authpage"><div class="authgrid">' +
      '<div class="authside"><h1>' + (mode === 'login' ? 'Welcome back' : 'Create your account') + '</h1>' +
      '<p class="lede">' + (mode === 'login' ? (Api.flags.demo ? 'Log in to see your contracts, or jump straight in with a demo account.' : 'Log in to see your contracts.') : 'Pick how you\'ll use Holdfast. You can create both a client and a freelancer account with different emails.') + '</p>' +
      (Api.flags.demo ? '<div class="tryit"><h2 class="h3">Fastest way to try it</h2><ol class="small"><li>Log in as <b>Riya</b> (client) and create a contract for Arjun.</li><li>Switch to <b>Arjun</b> from the account menu and accept it.</li><li>Fund, submit, approve, or dispute, and move the clock forward to see what happens when someone goes quiet.</li></ol></div>'
        : '<div class="tryit"><h2 class="h3">What you get</h2><ol class="small"><li>Each milestone is paid into escrow before work starts.</li><li>Money is released when the work is approved, or automatically if the client goes silent.</li><li>Disputes are settled step by step, with every point shown.</li></ol></div>') + '</div>' +
      '<div class="auth"><nav class="seg-tabs" aria-label="Log in or create an account"><a class="' + (mode === 'login' ? 'on' : '') + '" href="#login"' + (mode === 'login' ? ' aria-current="page"' : '') + '>Log in</a><a class="' + (mode === 'register' ? 'on' : '') + '" href="#signup"' + (mode === 'register' ? ' aria-current="page"' : '') + '>Create account</a></nav>' +
      (signIn ? signIn + '<div class="divider">or with email</div>' : '') +
      '<form id="authform" novalidate>' + (mode === 'register'
        ? '<div class="field"><label for="a-name">Your name</label><input id="a-name" name="name" autocomplete="name"></div>' +
        '<div class="field"><label for="a-role">I want to</label><select id="a-role" name="role"><option value="client">Hire freelancers</option><option value="freelancer">Work as a freelancer</option><option value="arbitrator">Judge disputes as an arbitrator</option></select></div>' : '') +
      '<div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="email"></div>' +
      '<div class="field"><label for="a-pw">Password</label><input id="a-pw" name="password" type="password" autocomplete="' + (mode === 'login' ? 'current-password' : 'new-password') + '">' +
      (mode === 'register' ? '<div class="help">At least 8 characters. Avoid common passwords.</div>' : '<div class="help"><a href="#forgot">Forgot your password?</a></div>') + '</div>' +
      (mode === 'register' ? '<p class="tiny muted" style="margin:0 0 12px">By creating an account you agree to the <a href="/terms">terms of use</a> and the <a href="/privacy">privacy policy</a>. Each contract you accept is recorded with a fingerprint of its exact terms.</p>' : '') +
      (mode==='login' && !Api.flags.demo ? '<label>Authenticator or recovery code, if enabled<input name="otp" autocomplete="one-time-code"></label>'+(supportsKeys()?'<button class="btn block" type="button" data-passkey>Use a passkey</button>':''):'')+
      '<button class="btn primary block">' + (mode === 'login' ? 'Log in' : 'Create account') + '</button><div class="aerr" aria-live="assertive"></div></form>' +
      (Api.flags.demo ? '<div class="divider">or use a demo account</div><div class="roles">' +
      DEMO.filter(function (d) { return d[2] !== 'admin'; }).map(function (d) { return '<button data-demo="' + d[0] + '"><span class="av sm ' + d[2] + '">' + d[1][0] + '</span><span><b>' + d[1] + '</b>' + d[3] + '</span></button>'; }).join('') +
      '</div><p class="tiny muted" style="margin:12px 0 0">Demo accounts use the password demo123. The admin console demo is admin@demo.in.</p>' : '') + '</div></div></main>' + footer();
    bindNavbar();
    window.scrollTo(0, 0);
    if ($('[data-passkey]')) $('[data-passkey]').onclick=async function(){
      busy(this,true);
      try { var result=await passkey(false,null,$('#authform').otp.value);Api.setToken(result.token);var dest=S.after || '#'; S.after=null;go(dest); }
      catch(e){busy(this,false);$('.aerr').innerHTML=errBox(e.message);}
    };
    $('#authform').onsubmit = function (e) {
      e.preventDefault();
      var f = e.target, body = { email: f.email.value.trim(), password: f.password.value };
      if (f.otp) body.otp=f.otp.value;
      if (mode === 'register') { body.name = f.name.value.trim(); body.role = f.role.value; }
      $('.aerr').innerHTML = '';
      var checks = [[f.email, isEmail, 'Enter your email address, like name@example.com']];
      if (mode === 'register') {
        checks.unshift([f.name, filled, 'Enter your name']);
        checks.push([f.password, function (v) { return v.length >= 8; }, 'Use at least 8 characters']);
      } else checks.push([f.password, function (v) { return v.length > 0; }, 'Enter your password']);
      if (!validate(f, checks)) return;
      var btn = $('#authform .btn.primary'); busy(btn, true);
      Api.call('POST', '/api/' + mode, body).then(function (r) {
        Api.setToken(r.token);
        var to = mode === 'register' ? '#welcome' : (S.after || '#');
        S.after = null;
        go(to);
      }).catch(function (er) {
        busy(btn, false);
        showFormError(f, $('.aerr'), er.message, { email: f.email, password: f.password, name: f.name });
      });
    };
    mountGoogle();
    $$('[data-demo]').forEach(function (b) {
      b.onclick = function () {
        busy(b, true);
        loginAs(b.getAttribute('data-demo'), 'demo123').then(function () { var to = S.after || '#'; S.after = null; go(to); }).catch(function (er) { busy(b, false); toast(er.message, true); });
      };
    });
    var first = $('#a-name') || $('#a-email'); if (first) first.focus({ preventScroll: true });
  }

  /* ---------------- page not found ---------------- */
  function renderNotFound(inApp) {
    var inner = '<div class="notfound' + (inApp ? ' in-app' : '') + '">' +
      '<div class="strip md broken nf-strip" aria-hidden="true"><div class="seg s-paid" style="flex:4"></div><div class="seg s-gone" style="flex:0.6"></div><div class="seg s-gone" style="flex:4"></div></div>' +
      '<h1>This page isn\'t here</h1><p class="lede">The link may be old, or the address may have a typo. Nothing is wrong with your account or your contracts.</p>' +
      '<div class="cta-row"><a class="btn primary lg" href="#">' + (inApp ? 'Go to my contracts' : 'Go to the home page') + '</a>' + (inApp ? '' : '<a class="btn lg" href="#login">Log in</a>') + '</div></div>';
    if (inApp) { $('#content').innerHTML = inner; return; }
    if (demoTimer) clearInterval(demoTimer);
    setMeta('Page not found', 'The page you were looking for is not on Holdfast.'); track('404');
    $('#app').innerHTML = navbar('home') + '<main>' + inner + '</main>' + footer();
    bindNavbar(); window.scrollTo(0, 0);
  }

  /* ---------------- thank-you page, shown once after signing up ---------------- */
  function renderWelcome() {
    var u = S.me.user, flags = S.me.flags || Api.flags, target = u.pendingEmail || u.email;
    var steps = {
      client: ['Add practice money to your wallet, so you can fund a milestone.', 'Create a contract: split the project into milestones and invite your freelancer by email.', 'Fund the first milestone once they accept. Work starts when the money is locked.'],
      freelancer: ['Ask your client to invite <b>' + esc(u.email) + '</b>. The contract then appears in your list.', 'Read the milestones and the protection terms, then accept.', 'Start work only when a milestone shows as funded.'],
      arbitrator: ['Juries are picked at random. You\'ll get a notification when a dispute needs you.', 'Read the evidence from both sides, then vote on a fair split within 7 days.', 'Step aside if you know either side.']
    }[u.role] || ['Open the admin console to see reports, disputes and accounts.'];
    if (u.role === 'client' && u.wallet > 0) steps.shift();   // the wallet already has practice money
    if (!u.emailVerified) steps.unshift('Open the link we emailed you to confirm your address.');
    var main = u.role === 'client' ? ['#new', 'Create your first contract'] : S.me.isAdmin ? ['#admin', 'Open the admin console'] : ['#', 'Go to my contracts'];
    $('#content').innerHTML = '<div class="welcome"><span class="wl-ic">' + ic('check') + '</span>' +
      '<h1>Thanks for signing up, ' + esc(first(u.name)) + '</h1>' +
      '<p class="lede">Your account is ready. Here is how to get going.</p>' +
      (u.emailVerified ? '' : '<div class="banner-line vault verify">' + ic('mail') + '<span>We sent a confirmation link to <b>' + esc(target) + '</b>. You need to open it before you can create or accept contracts.</span>' +
        '<span class="row" style="gap:8px">' + (flags.mail === 'outbox' && flags.demo ? '<a class="btn sm" href="#outbox">Open demo mailbox</a>' : '') + '<button class="btn sm quiet" data-resend>Resend link</button></span></div>') +
      '<h2>What to do next</h2><ol class="wl-steps">' + steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>' +
      '<div class="cta-row"><a class="btn primary lg" href="' + main[0] + '">' + main[1] + '</a>' + (main[0] === '#' ? '' : '<a class="btn lg" href="#">Go to my contracts</a>') + '</div></div>';
    var rv = $('#content [data-resend]');
    if (rv) rv.onclick = function () {
      busy(rv, true);
      Api.call('POST', '/api/verify/resend').then(function () { busy(rv, false); toast('Verification email sent to ' + target); }).catch(function (e) { busy(rv, false); toast(e.message, true); });
    };
  }

  /* ---------------- next steps: what's waiting, and the one button for it ---------------- */
  function nextSteps(c) {
    var r = c.myRole, out = [], now = c.now;
    function add(text, opt) { out.push(Object.assign({ text: text, tone: '', mine: false, act: null, cta: null }, opt || {})); }
    if (c.status === 'invited') {
      if (r === 'invitee') add(c.previousFreelancers.length ? 'You\'re invited to take over this project. The previous work is in the handover pack.' : 'You\'re invited to this contract. Review the milestones and terms.', { mine: true, act: 'accept', cta: 'Accept contract' });
      else add('Waiting for ' + c.invitedEmail + ' to accept.');
      return out;
    }
    if (c.status === 'needs_freelancer') {
      if (r === 'client') add('Your freelancer left, and their escrow came back to you. Offer the remaining work to someone else.', { mine: true, tone: 'danger', act: 'reassign', cta: 'Reassign the work' });
      return out;
    }
    if (c.status !== 'active') { add('This contract is closed. Its records stay available below.'); return out; }
    if (c.pause) { add('Work paused by agreement until '+fmtDate(c.pause.until)+'. Messages remain open.'); return out; }
    if (c.changeRequest && !c.changeRequest.mine && canChange(c)) add('Review the proposed change to your agreement.',{mine:true,cta:'Review change',act:'change'});
    c.milestones.forEach(function (m) {
      if (m.status === 'submitted') {
        if (r === 'client') add('Review "' + m.title + '". It releases automatically in ' + left(m.autoReleaseAt - now) + '.', { mine: true, act: 'open', mid: m.id, cta: 'Review the submission' });
        else add('"' + m.title + '" is with the client. If they stay silent, it releases to you in ' + left(m.autoReleaseAt - now) + '.');
      }
      if (m.status === 'revision' && r === 'freelancer') add('The client asked for changes to "' + m.title + '".', { mine: true, act: 'submit', mid: m.id, cta: 'Resubmit work' });
      if (m.status === 'funded' && r === 'freelancer') add('"' + m.title + '" is funded. Do the work and post check-ins as you go.', { mine: true, act: 'submit', mid: m.id, cta: 'Submit work' });
      if (m.status === 'disputed') {
        var d = m.dispute;
        if (d.stage === 'decision') add('Proposed split · appeal by '+fmtDate(d.appealUntil),{mine:canChange(c),tone:'danger',act:'open',mid:m.id,cta:'Review decision'});
        else if (d.stage === 'jury') {
          if (r === 'juror' && d.iAmJuror && !d.iVoted) add('"' + m.title + '" needs your jury vote.', { mine: true, tone: 'danger', act: 'vote', mid: m.id, cta: 'Review and vote' });
          else add('"' + m.title + '" is with the jury.');
        } else if (r === 'client' || r === 'freelancer') add('"' + m.title + '" is in dispute: ' + (d.stage === 'review' ? 'the evidence review is ready.' : 'negotiation is open.'), { mine: true, tone: 'danger', act: 'open', mid: m.id, cta: 'Open the dispute' });
      }
    });
    if (r === 'freelancer' && c.freelancerDeadline && c.freelancerDeadline - now < c.terms.inactivityDays / 2 * DAY) {
      add('Post a check-in within ' + left(c.freelancerDeadline - now) + ', or you\'ll be removed and lose your deposit.', { mine: true, tone: 'danger', act: 'checkin', cta: 'Post a check-in' });
    }
    if (c.nextToFund && r === 'client') {
      var nf = c.milestones.filter(function (m) { return m.id === c.nextToFund; })[0];
      var busy = c.milestones.some(function (m) { return ['funded', 'revision', 'submitted', 'disputed'].indexOf(m.status) >= 0; });
      if (!busy) add('Fund "' + nf.title + '" so work can continue.' + (c.clientDeadline ? ' Your freelancer can close the contract in ' + left(c.clientDeadline - now) + '.' : ''), { mine: true, act: 'fund', mid: nf.id, cta: 'Fund ' + rs(nf.amount) });
    }
    if (r === 'freelancer' && c.canEndGhosted) add('The client has been silent past the agreed limit. You can close the contract and collect the cancellation fee.', { mine: true, tone: 'danger', act: 'endGhosted', cta: 'Close the contract' });
    if (!out.length) add(r === 'freelancer' ? 'Waiting for the client to fund the next milestone. Don\'t start until it\'s funded.' : 'Nothing needs you right now.');
    return out;
  }

  /* ---------------- dashboard ---------------- */
  function renderDash() {
    skeleton();
    var u = S.me.user, rep = S.me.reputation;
    if (S.me.isAdmin) { go('#admin'); return; }
    if (u.role==='admin') { go('#settings'); return; }
    var qs = '?status=' + S.filter + '&page=' + S.page + '&per=20' + (S.q ? '&q=' + encodeURIComponent(S.q) : '');
    Promise.all([Api.call('GET', '/api/contracts?status=open&per=100'), Api.call('GET', '/api/contracts' + qs)]).then(function (res) {
      var openL = res[0].contracts, page = res[1], shown = page.contracts, turns = [];
      openL.forEach(function (c) { nextSteps(c).forEach(function (s) { if (s.mine) turns.push({ c: c, s: s }); }); });
      function deadline(t) {
        var m=t.s.mid && find(t.c,t.s.mid);
        return (m && (m.autoReleaseAt || m.dispute?.appealUntil || m.dueAt)) || t.c.freelancerDeadline || t.c.clientDeadline || Infinity;
      }
      turns.sort((a,b)=>Number(b.s.tone==='danger')-Number(a.s.tone==='danger') || deadline(a)-deadline(b) || b.c.escrowHeld-a.c.escrowHeld);
      var dates=[];
      openL.forEach(c=>{
        function event(at,label){if(at) dates.push({at,label,id:c.id,title:c.title});}
        event(c.pause?.until,'Resume work');
        event(c.freelancerDeadline,'Check-in cutoff');
        event(c.clientDeadline,'Funding cutoff');
        c.milestones.forEach(m=>{
          if(['funded','revision'].includes(m.status)) event(m.dueAt,'Deliver '+m.title);
          if(m.status==='submitted') event(m.autoReleaseAt,'Auto-release · '+m.title);
          if(m.status==='disputed') event(m.dispute.appealUntil || m.dispute.juryDeadline,'Dispute review · '+m.title);
        });
      });
      dates.sort((a,b)=>a.at-b.at);
      var held = openL.reduce(function (s, c) { return s + c.escrowHeld; }, 0);
      var sum = u.role === 'client' ? [['In escrow', rs(held)], ['Wallet', rs(u.wallet)], ['Trust score', rep.isNew ? 'New' : rep.score]]
        : u.role === 'freelancer' ? [['Secured for you in escrow', rs(held)], ['Earned', rs(rep.earned)], ['Trust score', rep.isNew ? 'New' : rep.score]]
          : [['Cases judged', rep.casesJudged], ['Open cases', openL.length]];
      var hello = u.role === 'client' ? 'Pay for approved work only, one milestone at a time.' : u.role === 'freelancer' ? 'Every milestone you work on is already paid into escrow.' : 'Review the evidence and vote on fair splits.';
      var nothingAtAll = !openL.length && !shown.length && !S.q && S.filter === 'open' && S.page === 1;
      $('#content').innerHTML =
        '<div class="row between"><div><h1>Hi ' + esc(first(u.name)) + '</h1><p class="muted" style="margin:6px 0 0">' + hello + '</p></div>' +
        (u.role === 'client' ? '<a class="btn primary" href="#new">' + ic('plus') + 'New contract</a>' : '') + '</div>' +
        '<div class="summary">' + sum.map(function (s) { return '<div><div class="k">' + s[0] + '</div><div class="v">' + s[1] + '</div>' + (s[0] === 'Trust score' && !rep.isNew ? '<div class="tiny muted">' + trustFacts({ role: u.role, reputation: rep }) + '</div>' : '') + '</div>'; }).join('') + '</div>' +
        (dates.length ? '<details class="panel schedule"><summary>Upcoming deadlines · '+fmtDay(dates[0].at)+'</summary>'+dates.map(d=>'<a class="sumline" href="#c-'+d.id+'"><span>'+esc(d.title)+' · '+esc(d.label)+'</span><b>'+(d.at<S.me.now?'Overdue · ':'')+fmtDate(d.at)+'</b></a>').join('')+'</details>':'')+
        '<div class="sec"><h2>Your turn</h2>' + (turns.length ? '<span class="chip signal">' + turns.length + '</span>' : '') + '</div>' +
        (turns.length ? '<div class="turns">' + turns.map(function (t) {
          return '<div class="turn ' + (t.s.tone === 'danger' ? 'danger' : '') + '"><div class="what"><b>' + esc(t.s.text) + '</b><span class="small muted">' + esc(t.c.title) + '</span></div>' +
            '<a class="btn sm" href="#c-' + t.c.id + '" data-go-act="' + (t.s.act || '') + '" data-go-mid="' + (t.s.mid || '') + '">' + esc(t.s.cta || 'Open') + '</a></div>';
        }).join('') + '</div>' : '<div class="calm">' + ic('check') + 'You\'re all caught up. Nothing is waiting on you.</div>') +
        '<div class="sec"><h2>' + (u.role === 'arbitrator' ? 'Cases' : 'Contracts') + '</h2>' +
        (nothingAtAll ? '' : '<div class="listtools"><form class="searchbox" id="csearch" role="search"><label class="sr" for="cq">Search contracts</label>' + ic('search') + '<input id="cq" name="q" placeholder="Search by title or person" value="' + esc(S.q) + '" autocomplete="off"></form>' +
        '<div class="filters" role="group" aria-label="Filter contracts">' + [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(function (f) {
          return '<button data-f="' + f[0] + '" class="' + (S.filter === f[0] ? 'on' : '') + '" aria-pressed="' + (S.filter === f[0]) + '">' + f[1] + '</button>';
        }).join('') + '</div></div>') + '</div>' +
        (shown.length ? '<div class="clist">' + shown.map(contractRow).join('') + '</div>' +
          (page.pages > 1 ? '<div class="pager"><button class="btn sm" data-pg="-1"' + (page.page <= 1 ? ' disabled' : '') + '>Previous</button><span class="small muted">Page ' + page.page + ' of ' + page.pages + ', ' + page.total + ' contracts</span><button class="btn sm" data-pg="1"' + (page.page >= page.pages ? ' disabled' : '') + '>Next</button></div>' : '')
          : (nothingAtAll ? emptyState(u.role) : '<p class="muted">' + (S.q ? 'No contracts match "' + esc(S.q) + '".' : 'No ' + (S.filter === 'all' ? '' : S.filter + ' ') + 'contracts.') + '</p>'));
      $$('[data-f]').forEach(function (b) { b.onclick = function () { S.filter = b.getAttribute('data-f'); S.page = 1; renderDash(); }; });
      $$('[data-pg]').forEach(function (b) { b.onclick = function () { S.page = Math.max(1, S.page + Number(b.getAttribute('data-pg'))); renderDash(); }; });
      var sf = $('#csearch');
      if (sf) {
        var t = null, inp = $('#cq');
        sf.onsubmit = function (e) { e.preventDefault(); };
        inp.oninput = function () { clearTimeout(t); t = setTimeout(function () { S.q = inp.value.trim(); S.page = 1; renderDash(); }, 300); };
        if (S.q || S.focusSearch) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); S.focusSearch = false; }
        inp.onfocus = function () { S.focusSearch = true; }; inp.onblur = function () { S.focusSearch = false; };
      }
      $$('[data-go-act]').forEach(function (a) {
        a.onclick = function () { S.pending = { act: a.getAttribute('data-go-act'), mid: a.getAttribute('data-go-mid') }; };
      });
    }).catch(function (e) { $('#content').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  function emptyState(role) {
    var ex = { milestones: [{ id: 'a', amount: 15000, status: 'paid' }, { id: 'b', amount: 30000, status: 'funded' }, { id: 'c', amount: 10000, status: 'unfunded' }].map(function (m) { return Object.assign({ title: '' }, m, { status: m.status === 'paid' ? 'released' : m.status }); }) };
    if (role === 'client') return '<div class="empty">' + strip(ex, 'md') + '<h2>Start your first contract</h2><p>Split the project into milestones, write what "done" means for each one, and invite your freelancer by email.' + (Api.flags.demo ? ' To try it, invite freelancer@demo.in.' : '') + '</p><a class="btn primary" href="#new">' + ic('plus') + 'New contract</a></div>';
    if (role === 'freelancer') return '<div class="empty">' + strip(ex, 'md') + '<h2>No contracts yet</h2><p>When a client invites ' + esc(S.me.user.email) + ', the invitation appears here. Accept it, and you\'ll only ever work on milestones that are already funded.</p></div>';
    return '<div class="empty"><h2>No jury cases</h2><p>When a client and freelancer can\'t settle a dispute, and the evidence review doesn\'t settle it either, the case comes here for your vote.</p></div>';
  }
  function contractRow(c) {
    var other = c.myRole === 'client' ? (c.freelancer ? c.freelancer.name : c.invitedEmail) : c.client.name;
    var rel = c.myRole === 'client' ? 'with ' : 'for ';
    return '<a class="crow" href="#c-' + c.id + '"><div><div class="t">' + esc(c.title) + '</div><div class="small muted">' + rel + esc(other) + '</div></div>' +
      '<div>' + strip(c, 'sm') + '<div class="tiny muted" style="margin-top:6px">' + rs(c.released) + ' released of ' + rs(c.total) + (c.escrowHeld ? ', ' + rs(c.escrowHeld) + ' locked' : '') + '</div></div>' +
      '<div class="right">' + cchip(c.status) + '</div></a>';
  }

  /* ---------------- new contract ---------------- */
  function identify(form,body) {
    if (!window.crypto?.randomUUID) return;
    var payload=JSON.stringify(body);
    if (form.lastPayload!==payload) {
      form.lastPayload=payload;
      form.requestId=crypto.randomUUID();
    }
    body.requestId=form.requestId;
  }
  function renderNew() {
    var draft={},lookupTimer;
    if (S.me.user.role !== 'client') { go('#'); return; }
    var ms = [
      { title: 'Design', amount: 15000, dueDays: 7, revisionsAllowed: 2, checklist: 'Homepage design approved in Figma\nMobile layout included' },
      { title: 'Build', amount: 30000, dueDays: 14, revisionsAllowed: 2, checklist: 'All pages built and responsive\nContact form sends email' },
      { title: 'Launch', amount: 10000, dueDays: 5, revisionsAllowed: 1, checklist: 'Site live on client domain\nSource code handed over' }
    ];
    var terms = { proof: true, stakePct: 5, reviewDays: 7, inactivityDays: 7, cancelFeePct: 20 };
    var TERMS = [
      ['stakePct', 'Freelancer deposit', '%', 0, 30, function (v, tot) { return 'At first funding the freelancer locks ' + rs(Math.round(tot * v / 100)) + ' while working. It goes to you if they abandon funded work, and back to them when the contract ends normally. Freelancers with 3+ clean completions skip it.'; }],
      ['reviewDays', 'Review window', 'days', 1, 30, function (v) { return 'After each submission you have ' + v + ' days to approve, ask for changes or dispute. If you don\'t respond, the payment releases to the freelancer.'; }],
      ['inactivityDays', 'Inactivity limit', 'days', 2, 60, function (v) { return 'If the freelancer posts nothing for ' + v + ' days plus a day of grace on funded work, they\'re removed and you get the escrow and their deposit. If you leave the next milestone unfunded for ' + v + ' days, they can close the contract.'; }],
      ['cancelFeePct', 'Cancellation fee', '%', 0, 50, function (v) { return v + '% of the unfinished work goes to the freelancer if you end the contract early, or if they close it because you stopped responding.'; }]
    ];
    var saved = { title: '', desc: '', email: '' };
    var templates = {
      'Graphic design': ['Visual direction|Two distinct concept boards', 'Identity kit|Vector logo and colour specifications', 'Handover|Editable artwork and export pack'],
      'UI/UX': ['User flow|Main journey and exception states', 'Interface|Desktop and mobile screens', 'Prototype|Clickable prototype and component library'],
      'Website': ['Design|Homepage and mobile layout', 'Build|Responsive pages and working forms', 'Launch|Deployment and repository handover'],
      'Video editing': ['Rough cut|Storyboard sequence and audio', 'Final edit|Colour grading, captions and master export'],
      'Social media': ['Content calendar|Topics and posting dates', 'Campaign assets|Approved formats and editable templates'],
      'Writing': ['Outline|Structure and research sources', 'Manuscript|Edited draft with citations'],
      'Photography': ['Contact sheet|Shortlist and usage rights', 'Final selects|Retouched high-resolution files'],
      'Software': ['Specification|Acceptance tests and interface contract', 'Implementation|Source, tests and working build', 'Handover|Deployment guide and walkthrough'],
      'Custom': ['|']
    };
    var key = 'hf-draft-v1-' + Api.mode + '-' + S.me.user.id, stage = 0, selected = '';
    var steps = ['Template','Participants','Milestones','Protection','Review'];
    function persist() {
      if (!Api.tour) Store.set(key, JSON.stringify({ stage, selected, saved, terms, ms }));
    }
    if (!Api.tour) {
      try {
        var draft = JSON.parse(Store.get(key));
        if (draft && Array.isArray(draft.ms) && draft.ms.length && steps[draft.stage] && templates[draft.selected]) {
          ({stage, selected, saved, terms, ms} = draft);
        }
      } catch (e) { Store.del(key); }
    }
    function choose(name) {
      selected = name;
      ms = templates[name].map(function (line, i) {
        var parts = line.split('|');
        return { title: parts[0], amount: name === 'Custom' ? '' : [5000,10000,5000][i], dueDays: 7, revisionsAllowed: 2, checklist: parts[1] };
      });
      show(1);
    }
    function show(i) {
      stage = i; persist(); draw(); window.scrollTo(0,0);
    }
    function stageUI() {
      var wrapper = $('.builder'), form = wrapper.firstElementChild;
      var n = 0;
      Array.from(form.children).forEach(function (el) {
        if (el.matches('.step-h')) { n++; $('.n',el).textContent = n+1; }
        el.hidden = n !== stage;
      });
      wrapper.insertAdjacentHTML('beforebegin','<div class="steps">' + steps.map(function (label,i) {
        return '<span '+(i === stage ? 'aria-current="step"' : '')+'>' + (i+1) + ' · ' + label + '</span>';
      }).join('') + '</div>');
      if (stage === 0) {
        wrapper.lastElementChild.hidden = true; wrapper.style.display = 'block';
        form.insertAdjacentHTML('afterbegin','<h2>Start with a template</h2><p>Adjust the sample prices and deliverables to fit your project.</p><div class="templates">' +
          Object.keys(templates).map(function (name) { return '<button data-template="'+name+'"><b>'+name+'</b><span>'+ (name === 'Custom' ? 'Build your own' : templates[name].map(x=>x.split('|')[0]).join(' · '))+'</span></button>'; }).join('')+'</div>');
        $$('[data-template]').forEach(b=>b.onclick = function () {
          if (selected === b.dataset.template) return show(1);
          if (selected) return modal({title:'Replace your milestones?',body:'Your project and protection terms stay saved.',confirm:'Replace milestones',onConfirm:()=>choose(b.dataset.template)});
          choose(b.dataset.template);
        });
      }
      if (stage === 3) {
        var stake = $('[data-term=stakePct]');
        stake.closest('.term').insertAdjacentHTML('afterend','<div class="row presets">'+[0,5,10].map(v=>'<button class="btn sm" data-pct="'+v+'">'+v+'%</button>').join('')+'</div>');
        $$('[data-pct]').forEach(b=>b.onclick=()=>{stake.value=b.dataset.pct; capture(); refresh(); persist();});
      }
      if (stage === 4) {
        form.insertAdjacentHTML('afterbegin','<div class="panel"><h2>'+esc(saved.title)+'</h2><p>'+esc(S.me.user.name)+' → '+esc(saved.email)+'</p><p>'+esc(saved.desc)+'</p>'+
          ms.map(m=>'<hr><b>'+esc(m.title)+' · '+rs(m.amount)+'</b><p>'+esc(m.dueDays)+' days · '+esc(m.revisionsAllowed)+' revisions</p><p style="white-space:pre-line">'+esc(m.checklist)+'</p>').join('')+
          '<hr><h3>Protection</h3><p>Each submission requires a review copy and a separate final file or secure link.</p>'+
          TERMS.map(t=>'<p><b>'+t[1]+'</b> · '+esc(terms[t[0]])+' '+t[2]+'<br>'+esc(t[5](terms[t[0]],total()))+'</p>').join('')+'</div>');
      }
      $('[data-create]').hidden = stage !== 4;
      if (stage) {
        form.insertAdjacentHTML('beforeend','<div class="row wizard-foot"><button class="btn" data-back>Back</button>'+(stage<4?'<button class="btn primary" data-next>Continue</button>':'')+
          (Api.tour ? '' : '<span class="tiny muted">Draft saved on this device</span><button class="btn quiet sm" data-discard>Discard</button>')+'</div>');
        $('[data-back]').onclick=()=>{ capture(); show(stage-1); };
        if ($('[data-discard]')) $('[data-discard]').onclick=()=>modal({title:'Discard this draft?',body:'Your saved project details and milestones will be deleted.',confirm:'Discard',onConfirm:()=>{Store.del(key);renderNew();}});
        if (stage<4) $('[data-next]').onclick=()=>{
          capture();
          if (stage===1 && !validate(form,[[$('#f-title'),filled,'Enter a title'],[$('#f-email'),isEmail,'Enter a valid email']])) return;
          var fields = stage===2 ? $$('[data-k]') : stage===3 ? $$('[data-term]') : [];
          for (var field of fields) {
            field.required=true;
            if (!field.value.trim() || !field.checkValidity()) { fieldError(field, field.validationMessage || 'Fill in this field'); field.focus(); return; }
          }
          show(stage+1);
        };
      }
      wrapper.oninput = ()=>{ capture(); refresh(); persist(); };
      persist();
    }
    function total() { return ms.reduce(function (s, m) { return s + (Number(m.amount) || 0); }, 0); }
    function summaryHtml() {
      var tot = total();
      var preview = { milestones: ms.map(function (m, i) { return { id: 'p' + i, title: m.title || 'Milestone ' + (i + 1), amount: Number(m.amount) || 1, status: i === 0 ? 'funded' : 'unfunded' }; }) };
      return strip(preview, 'md') +
        '<div style="margin-top:14px">' + ms.map(function (m, i) { return '<div class="sumline"><span>' + esc(m.title || 'Milestone ' + (i + 1)) + '</span><span class="num">' + rs(m.amount) + '</span></div>'; }).join('') +
        '<div class="sumline total"><span>Total</span><span class="money" style="font-size:20px">' + rs(tot) + '</span></div>' +
        '<div class="sumline"><span class="muted">You fund first</span><span class="num">' + rs(ms[0] ? ms[0].amount : 0) + '</span></div>' +
        '<div class="sumline"><span class="muted">Freelancer deposit</span><span class="num">' + rs(Math.round(tot * terms.stakePct / 100)) + '</span></div></div>';
    }
    // after a value changes: update the summary and the plain-words explanation of each term, leaving the form in place
    function refresh() {
      var tot = total(), sum = $('#f-sum');
      if (sum) sum.innerHTML = summaryHtml();
      TERMS.forEach(function (t) { var h = $('[data-termhelp="' + t[0] + '"]'); if (h) h.textContent = t[5](terms[t[0]], tot); });
    }
    function draw() {
      var tot = total();
      $('#content').innerHTML = '<div class="crumbs"><a href="#">Contracts</a> / New</div><h1>New contract</h1>' +
        '<p class="muted" style="margin:8px 0 0;max-width:62ch">You fund one milestone at a time. Each payment is locked in escrow before work starts and released when you approve the work.</p>' +
        '<div class="builder"><div>' +
        '<div class="step-h"><span class="n">1</span><h2>Project and freelancer</h2></div><div class="panel">' +
        '<div class="field"><label for="f-title">Project title</label><input id="f-title" placeholder="Portfolio website redesign"></div>' +
        '<div class="field"><label for="f-desc">What you need <span class="help">(optional)</span></label><textarea id="f-desc" placeholder="Goals, links, anything the freelancer should know"></textarea></div>' +
        '<div class="field" style="margin:0"><label for="f-email">Freelancer\'s email</label><input id="f-email" type="email" placeholder="freelancer@demo.in"><div class="lookup" id="f-lookup" aria-live="polite"></div></div></div>' +
        '<div class="step-h"><span class="n">2</span><h2>Milestones</h2></div>' +
        ms.map(function (m, i) {
          return '<div class="mb" data-i="' + i + '"><div class="row between" style="margin-bottom:12px"><h3>Milestone ' + (i + 1) + '</h3>' +
            (ms.length > 1 ? '<button class="btn quiet sm" data-del="' + i + '">Remove</button>' : '') + '</div>' +
            '<div class="mb-grid"><div class="field wide"><label for="m' + i + '-title">Title</label><input id="m' + i + '-title" data-k="title" value="' + esc(m.title) + '"></div>' +
            '<div class="field"><label for="m' + i + '-amount">Amount</label><div class="unit"><input id="m' + i + '-amount" data-k="amount" type="number" min="1" value="' + esc(m.amount) + '" inputmode="numeric"><span>₹</span></div></div>' +
            '<div class="field"><label for="m' + i + '-due">Due in</label><div class="unit"><input id="m' + i + '-due" data-k="dueDays" type="number" min="1" value="' + esc(m.dueDays) + '"><span>days</span></div></div>' +
            '<div class="field"><label for="m' + i + '-rev">Revisions</label><input id="m' + i + '-rev" data-k="revisionsAllowed" type="number" min="0" max="10" value="' + esc(m.revisionsAllowed) + '"></div></div>' +
            '<div class="field" style="margin:14px 0 0"><label for="m' + i + '-check">Done when…</label><textarea id="m' + i + '-check" data-k="checklist" placeholder="One item per line">' + esc(m.checklist) + '</textarea>' +
            '<div class="help">One item per line. You\'ll judge the work against this list, and so will anyone settling a dispute.</div></div></div>';
        }).join('') +
        '<button class="btn" data-add>' + ic('plus') + 'Add milestone</button>' +
        '<div class="step-h"><span class="n">3</span><h2>Protection terms</h2></div><div class="panel">' +
        TERMS.map(function (t) {
          return '<div class="term"><div><b>' + t[1] + '</b><div class="help" data-termhelp="' + t[0] + '">' + esc(t[5](terms[t[0]], tot)) + '</div></div><div class="unit"><input aria-label="' + t[1] + '" data-term="' + t[0] + '" type="number" min="' + t[3] + '" max="' + t[4] + '" value="' + esc(terms[t[0]]) + '"><span>' + t[2] + '</span></div></div>';
        }).join('') + '</div></div>' +
        '<div class="sticky"><div class="panel"><h3 style="margin-bottom:12px">Summary</h3><div id="f-sum" aria-live="polite">' + summaryHtml() + '</div>' +
        '<p class="help" style="margin:10px 0 14px">Your wallet has ' + rs(S.me.user.wallet) + '. Nothing is charged until the freelancer accepts and you fund milestone 1.</p>' +
        '<button class="btn primary block" data-create>Send invitation</button><div id="f-err" aria-live="assertive"></div></div></div></div>';
      bind(); stageUI();
    }
    function capture() {
      var t = $('#f-title'); if (!t) return;
      saved.title = t.value; saved.desc = $('#f-desc').value; saved.email = $('#f-email').value;
      $$('.mb').forEach(function (el) { var i = Number(el.getAttribute('data-i')); $$('[data-k]', el).forEach(function (inp) { ms[i][inp.getAttribute('data-k')] = inp.value; }); });
      $$('[data-term]').forEach(function (inp) { terms[inp.getAttribute('data-term')] = Number(inp.value); });
    }
    function bind() {
      $('#f-title').value = saved.title; $('#f-desc').value = saved.desc; $('#f-email').value = saved.email;
      if (saved.email && stage === 1) lookup();
      $$('[data-k], [data-term]').forEach(function (inp) {
        inp.addEventListener('change', function () { capture(); refresh(); });
      });
      $('#f-email').addEventListener('input', function () {
        clearTimeout(lookupTimer);
        $('#f-lookup').textContent='';
        if (isEmail(this.value)) lookupTimer=setTimeout(()=>{if(this.isConnected) lookup();},300);
      });
      $('[data-add]').disabled = ms.length >= 12;
      $('[data-add]').onclick = function () { capture(); ms.push({ title: '', amount: 10000, dueDays: 7, revisionsAllowed: 2, checklist: '' }); draw(); var last = $$('.mb'); last[last.length - 1].querySelector('input').focus(); };
      $$('[data-del]').forEach(function (b) { b.onclick = function () { capture(); ms.splice(Number(b.getAttribute('data-del')), 1); draw(); }; });
      $('[data-create]').onclick = function () {
        capture();
        $('#f-err').innerHTML = '';
        var checks = [[$('#f-title'), filled, 'Give the project a title'], [$('#f-email'), isEmail, 'Enter the freelancer\'s email address']];
        $$('.mb').forEach(function (el) {
          checks.push([$('[data-k="title"]', el), filled, 'Name this milestone']);
          checks.push([$('[data-k="amount"]', el), function (v) { return Number(v) >= 1; }, 'Enter an amount of ₹1 or more']);
          checks.push([$('[data-k="dueDays"]', el), function (v) { return Number(v) >= 1; }, 'Enter 1 day or more']);
        });
        if (!validate($('#content'), checks)) { $('#f-err').innerHTML = errBox('Some details are missing. They are marked above.'); return; }
        var createBtn = $('[data-create]'); busy(createBtn, true);
        var body = {
          title: saved.title, description: saved.desc, freelancerEmail: saved.email, terms: terms,
          milestones: ms.map(function (m) { return { title: m.title, amount: Number(m.amount), dueDays: Number(m.dueDays), revisionsAllowed: Number(m.revisionsAllowed), checklist: String(m.checklist).split('\n') }; })
        };
        identify(draft,body);
        Api.call('POST', '/api/contracts', body).then(function (r) { if (!Api.tour) Store.del(key); toast('Invitation sent'); go('#c-' + r.contract.id); })
          .catch(function (e) { busy(createBtn, false); $('#f-err').innerHTML = errBox(e.message); });
      };
    }
    function lookup() {
      var em = $('#f-email').value.trim();
      saved.email = em;
      if (!em) { $('#f-lookup').innerHTML = ''; return; }
      Api.call('GET', '/api/users/lookup?email=' + encodeURIComponent(em)).then(function (r) {
        if (!$('#f-lookup') || $('#f-email').value.trim() !== em) return;
        var u = r.user;
        $('#f-lookup').innerHTML = !u ? '<span class="muted">Not on Holdfast yet. They\'ll see the invitation when they sign up with this email.</span>'
          : u.role !== 'freelancer' ? '<span class="neg">That account isn\'t a freelancer account.</span>'
            : '<div class="row" style="gap:10px"><span class="av sm freelancer">' + initials(u.name) + '</span><b>' + esc(u.name) + '</b>' + trust(u) + (u.reputation.depositWaived ? '<span class="chip vault">Deposit waived, trusted</span>' : '') + '</div>';
      }).catch(function () {});
    }
    draw();
  }

  /* ---------------- contract page ---------------- */
  function renderContract(id, asAdmin) {
    skeleton();
    Api.call('GET', asAdmin ? '/api/admin/contracts/' + id : '/api/contracts/' + id).then(function (r) { drawContract(r.contract); })
      .catch(function (e) { $('#content').innerHTML = '<div class="crumbs"><a href="#">Contracts</a></div><div class="err">' + ic('alert') + '<span>' + esc(e.message) + '</span></div>'; });
  }
  function doAction(c, body, msg) {
    if (window.crypto?.randomUUID) body.requestId=crypto.randomUUID();
    S.flash = body.milestoneId || (body.action === 'fund' ? c.nextToFund : null);
    return Api.call('POST', '/api/contracts/' + c.id + '/action', body).then(function (r) {
      return loadMe().then(function () {
        var y = window.scrollY;
        shell('contract'); drawContract(r.contract); window.scrollTo(0, y);
        return msg;
      });
    });
  }
  function defaultOpen(c) {
    var o = {};
    c.milestones.forEach(function (m) { if (['funded', 'revision', 'submitted', 'disputed'].indexOf(m.status) >= 0 || m.id === c.nextToFund) o[m.id] = true; });
    if (!Object.keys(o).length && c.milestones.length) o[c.milestones[c.milestones.length - 1].id] = true;
    return o;
  }

  var pages = {};
  async function reviewPreview(el,c,m,sb) {
    var page=pages[sb.id] || 1, pdf, image, total=1;
    var canPin=['client','freelancer'].includes(c.myRole) && ['submitted','revision'].includes(m.status) && !c.pause;
    var send=(action,data)=>doAction(c,Object.assign({action,milestoneId:m.id,versionId:sb.id,page},data),'Feedback updated');
    el.innerHTML='<div class="skel review-loading" role="status">Loading review copy…</div>';
    try {
      var bytes;
      if (Api.mode==='local') {
        var r=await Api.call('GET','/api/files/'+sb.previewFile.id);
        bytes=Uint8Array.from(atob(r.file.data),x=>x.charCodeAt(0));
      } else {
        var res=await fetch('/api/files/'+sb.previewFile.id+'/raw',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(90000)});
        if(!res.ok) throw Error('Unavailable');
        bytes=new Uint8Array(await res.arrayBuffer());
      }
      if(sb.previewFile.type==='application/pdf'){
        var lib=await import('./vendor/pdf.min.mjs');
        lib.GlobalWorkerOptions.workerSrc=new URL('vendor/pdf.worker.min.mjs',document.baseURI).href;
        pdf=await lib.getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,enableXfa:false,maxImageSize:16000000}).promise;
        total=pdf.numPages;
      } else image=await createImageBitmap(new Blob([bytes],{type:sb.previewFile.type}));
      if(!el.isConnected) return;
      el.innerHTML='<div class="row pager"></div><div class="proof"><canvas tabindex="0" role="img" aria-label="Review copy"></canvas></div><div class="comments"></div>';
      var canvas=$('canvas',el), ctx=canvas.getContext('2d');
      if(pdf) {
        var sheet=await pdf.getPage(page), box=sheet.getViewport({scale:1});
        var viewport=sheet.getViewport({scale:1200/Math.max(box.width,box.height)});
        canvas.width=viewport.width;canvas.height=viewport.height;
        await sheet.render({canvasContext:ctx,viewport}).promise;
      } else {
        var scale=Math.min(1,1200/Math.max(image.width,image.height));
        canvas.width=image.width*scale;canvas.height=image.height*scale;
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
      }
      ctx.font='bold '+Math.max(10,Math.floor(canvas.width/34))+'px sans-serif';
      ctx.textAlign='center';ctx.fillStyle='rgba(255,255,255,.62)';ctx.shadowColor='#111';ctx.shadowBlur=3;
      ctx.fillText('HOLDFAST   /   REVIEW COPY',canvas.width/2,canvas.height*.93);
      if(total>1) {
        $('.pager',el).innerHTML='<button class="btn sm" data-prev>Previous</button><span>Page '+page+' of '+total+'</span><button class="btn sm" data-next>Next</button>';
        for (let offset of [-1,1]) {
          let b=$(offset===1?'[data-next]':'[data-prev]',el);
          b.disabled=page+offset<1||page+offset>total;
          b.onclick=()=>{pages[sb.id]=page+offset;reviewPreview(el,c,m,sb);};
        }
      }
      if(canPin) {
        function pin(x,y) {
          modal({title:'Feedback on page '+page,body:'<label>Comment<textarea name="comment" maxlength="600"></textarea></label>',confirm:'Add pin',onConfirm:f=>send('pin',{text:f.comment.value,x,y})});
        }
        canvas.style.cursor='crosshair';canvas.setAttribute('aria-label','Click to pin feedback or press Enter for a centre pin');
        canvas.onclick=e=>{var b=canvas.getBoundingClientRect();pin((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height);};
        canvas.onkeydown=e=>{if(e.key==='Enter')pin(.5,.5);};
      }
      sb.pins.filter(p=>p.page===page).forEach((p,i)=>{
        $('.proof',el).insertAdjacentHTML('beforeend','<span class="pin '+(p.resolved?'done':'')+'" style="left:'+p.x*100+'%;top:'+p.y*100+'%">'+(i+1)+'</span>');
        var item=document.createElement('div');
        item.innerHTML='<b>'+(i+1)+' · '+(p.resolved?'Resolved':'Open')+'</b> '+esc(p.text)+(canPin?' <button class="btn sm">'+(p.resolved?'Reopen':'Resolve')+'</button>':'');
        if(canPin) $('button',item).onclick=()=>send('resolvePin',{pinId:p.id,resolved:!p.resolved}).catch(e=>toast(e.message,true));
        $('.comments',el).appendChild(item);
      });
    } catch(e){el.textContent='Preview unavailable. Open the review copy above or ask for another format.';}
    finally {image?.close();if(pdf) await pdf.destroy();}
  }
  function workspace(c) {
    var tab=S.tab[c.id] || 'overview', party=canChange(c) && !c.changeRequest && !c.pause;
    var tabs={overview:'Overview',milestones:'Milestones',messages:'Messages',files:'Files',payments:'Payments',changes:'Agreement',log:'Activity'};
    var nav='<nav aria-label="Contract" class="workspace">'+Object.entries(tabs).map(([id,label])=>
      '<button data-tab="'+id+'" '+(id===tab?'aria-current="page"':'')+'>'+label+(id==='messages' && c.messages.length?' · '+c.messages.length:'')+'</button>').join('')+'</nav>';
    var html='';
    if(tab==='overview'||tab==='milestones'){
      var working=c.milestones.some(m=>['funded','revision'].includes(m.status)) && !c.milestones.some(m=>['disputed','submitted'].includes(m.status));
      var controls=party?'<div class="row">'+(working?'<button class="btn sm" data-a="pause">Request pause</button>'+(c.myRole==='freelancer'?'<button class="btn sm" data-a="blocked">Waiting on client</button>':''):'')+'<button class="btn sm" data-a="proposeChange">Propose a change</button></div>':'';
      html='<div><div class="sec"><h2>Milestones</h2>'+controls+'</div><div class="ms-list">'+c.milestones.map(m=>msHtml(c,m)).join('')+'</div>'+reviewsHtml(c)+'</div>';
      if(tab==='overview') html='<div class="cols">'+html+'<div class="side-stack">'+peopleHtml(c)+timersHtml(c)+termsHtml(c)+(c.pause?'':exitHtml(c))+safetyHtml(c)+'</div></div>';
    } else if(tab==='files') {
      html='<h2>Review files</h2><p class="muted">Select a point on a preview to leave feedback. Watermarks appear in this viewer only. Use a separate, shareable review copy.</p>'+
        c.milestones.filter(m=>m.submissions.length).map(m=>'<section class="panel review-panel"><h3>'+esc(m.title)+'</h3><div class="versions">'+
          m.submissions.map((sb,i)=>'<article>'+subHtml(sb,i)+(sb.previewFile && sb.id && /^(image\/|application\/pdf)/.test(sb.previewFile.type)?'<div data-version="'+sb.id+'"></div>':'')+'</article>').reverse().join('')+
        '</div></section>').join('')+'<h2>Handover pack</h2>'+recordsHtml(c,'handover');
    } else if(tab==='payments') {
      html='<div class="panel"><h2>Practice payments</h2><p>Held '+rs(c.escrowHeld)+' · Released to freelancer '+rs(c.released)+'</p>'+
        c.milestones.filter(m=>!m.removedByChange).map(m=>'<div class="sumline"><span>'+esc(m.title)+' · '+esc(m.status)+(m.dispute?.outcome?' · Freelancer '+rs(m.dispute.outcome.toFreelancer):'')+'</span><b>'+rs(m.amount)+'</b></div>').join('')+
        '<div class="sumline total"><span>Freelancer deposit · '+(c.stake.waived?'waived':c.status==='invited'?'proposed':esc(c.stake.status))+'</span><b>'+rs(c.stake.status==='none' && c.status!=='invited'?0:c.stake.amount)+'</b></div></div>';
    } else html=(tab==='changes'?termsHtml(c):'')+recordsHtml(c,tab);
    return nav+html+'<div class="sec"><h3>Export records</h3><div class="row">'+(Api.mode==='server'?'<button class="btn sm" data-export="pdf">PDF record</button>':'')+'<button class="btn sm" data-export="json">JSON</button></div></div>';
  }

  function quote(c,source,revision) {
    var note=revision?find(c,revision).revisionNotes[source].note:c.messages[source].text;
    modal({title:'Quote extra work',sub:'The existing scope stays in place. Wait for acceptance and funding before starting the extra work.',
      body:'<p>'+esc(note)+'</p><label>Deliverable<input name="title" maxlength="120" required></label><label>Price (₹)<input name="price" type="number" min="1"></label><label>Days after funding<input name="days" type="number" value="3"></label><label>Done when<textarea name="criteria">'+esc(note)+'</textarea></label>',
      confirm:'Send quote',onConfirm:f=>doAction(c,{action:'proposeChange',note:note,change:{type:'add',source,revision,title:f.elements.title.value,amount:Number(f.price.value),dueDays:Number(f.days.value),revisionsAllowed:1,checklist:f.criteria.value.split('\n')}},'Quote sent')});
  }
  function pauseRequest(c,blocked) {
    modal({title:blocked?'What do you need from the client?':'Request an emergency pause',sub:'Both sides must agree. Until then, keep checking in. Approval moves the due dates and pauses inactivity tracking.',
      body:'<label>Days (1–14)<input name="days" type="number" min="1" max="14" value="3"></label><label>Reason<textarea name="note"></textarea></label>',confirm:'Request pause',
      onConfirm:f=>doAction(c,{action:'proposeChange',change:{type:'pause',days:Number(f.days.value)},note:(blocked?'Waiting on client · ':'')+f.note.value},'Pause requested')});
  }
  function drawContract(c) {
    var r = c.myRole;
    setMeta(c.title, APP_DESC);
    if (!S.open[c.id]) S.open[c.id] = defaultOpen(c);
    var steps = nextSteps(c), main = steps.filter(function (s) { return s.mine; })[0];
    var others = steps.filter(function (s) { return s !== (main || steps[0]); });
    var lead = main || steps[0];
    var html = (r === 'admin' ? '<div class="crumbs"><a href="#admin">Admin</a> / ' + esc(c.title) + '</div><div class="banner-line vault" style="margin-bottom:12px">' + ic('shield') + '<span>You\'re viewing this contract as an admin. You can read everything but can\'t act on it.</span></div>'
        : '<div class="crumbs"><a href="#">Contracts</a> / ' + esc(c.title) + '</div>') +
      '<div class="row between"><h1>' + esc(c.title) + '</h1>' + cchip(c.status) + '</div>' +
      (c.description ? '<p class="muted" style="margin:8px 0 0;max-width:70ch">' + esc(c.description) + '</p>' : '') +
      '<div class="top-grid"><div class="panel"><div class="row between" style="margin-bottom:14px"><h2 class="h3">Where the money is</h2><span class="money" style="font-size:20px">' + rs(c.total) + '</span></div>' +
      strip(c, 'lg', { labels: true }) + moneyKey(c) + '</div>' +
      '<div class="nextp ' + (main ? '' : 'calm-ink') + '"><div class="lbl">' + (main ? 'Your next step' : 'Status') + '</div><div class="msg">' + esc(lead.text) + '</div>' +
      (main && main.cta ? '<button class="btn primary" data-lead>' + esc(main.cta) + '</button>' : '') +
      (others.length ? '<div class="more">' + others.map(function (s) { return '<span>' + esc(s.text) + '</span>'; }).join('') + '</div>' : '') + '</div></div>' +
      changeHtml(c) + workspace(c);
    $('#content').innerHTML = html;
    if(main && main.cta) $('#content').insertAdjacentHTML('beforeend','<button class="btn primary mobile-action">'+esc(main.cta)+'</button>');
    bindContract(c, main);
    if($('.mobile-action')) $('.mobile-action').onclick=()=>$('[data-lead]').click();
    if (S.flash) { var el = $('[data-seg="' + S.flash + '"]'); if (el) el.classList.add('flash'); S.flash = null; }
    if (S.pending) {
      var p = S.pending; S.pending = null;
      if (p.act === 'open' && p.mid) openMs(c, p.mid);
      else if (p.act && ACTIONS[p.act]) ACTIONS[p.act](c, p.mid ? find(c, p.mid) : null);
    }
  }
  function find(c, id) { return c.milestones.filter(function (m) { return m.id === id; })[0]; }
  function openMs(c, id) {
    if (!$('#ms-' + id)) { S.tab[c.id]='milestones'; drawContract(c); }
    S.open[c.id][id] = true;
    var el = $('#ms-' + id);
    if (el && !el.classList.contains('open')) { drawContract(c); el = $('#ms-' + id); }
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); var h = $('.ms-head', el); if (h) h.focus({ preventScroll: true }); }
  }

  function canChange(c) { return (c.myRole === 'client' || c.myRole === 'freelancer') && c.status === 'active'; }
  function latestAgreements(c) {
    var by = {};
    (c.agreements || []).forEach(function (g) { by[g.role] = g; });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  function changeHtml(c) {
    var x = c.changeRequest;
    if (!x) return '';
    var mine = x.mine, party = c.myRole === 'client' || c.myRole === 'freelancer';
    return '<div class="changebox"><div class="lbl">' + ic('edit') + (mine ? 'You proposed a change' : esc(x.byName) + ' proposed a change') + '</div><div class="msg">' + esc(x.summary) + '</div>' +
      (x.note ? '<p class="small muted" style="margin:4px 0 0">"' + esc(x.note) + '"</p>' : '') +
      (party ? '<div class="row" style="margin-top:12px">' + (mine ? '<span class="small muted">Waiting for the other side to answer.</span><button class="btn sm quiet" data-change="withdraw">Withdraw</button>'
        : '<button class="btn primary sm" data-change="accept">Accept the change</button><button class="btn sm" data-change="decline">Decline</button><span class="tiny muted">Accepting records your agreement to the new terms.</span>') + '</div>' : '') + '</div>';
  }
  function starsHtml(n) { var h = ''; for (var i = 1; i <= 5; i++) h += '<span class="st ' + (i <= n ? 'on' : '') + '">' + ic('star') + '</span>'; return '<span class="stars" role="img" aria-label="' + n + ' out of 5 stars">' + h + '</span>'; }
  function reviewsHtml(c) {
    var list = c.reviews || [];
    if (!c.canReview && !list.length) return '';
    var other = c.myRole === 'client' ? c.freelancer : c.client;
    return '<div class="sec"><h2>Reviews</h2></div><div class="panel">' +
      list.map(function (rv) { return '<div class="review">' + starsHtml(rv.stars) + '<div><b>' + esc(rv.byName) + '</b> <span class="muted small">about ' + esc(rv.forName) + ', ' + fmtDay(rv.at) + '</span>' + (rv.text ? '<p style="margin:4px 0 0">' + esc(rv.text) + '</p>' : '') + '</div></div>'; }).join('') +
      (c.canReview && other ? '<form id="reviewform"' + (list.length ? ' style="margin-top:16px"' : '') + '><fieldset class="starpick"><legend class="small"><b>How was working with ' + esc(first(other.name)) + '?</b></legend>' +
        [1, 2, 3, 4, 5].map(function (n) { return '<label title="' + n + ' star' + (n > 1 ? 's' : '') + '"><input type="radio" name="stars" value="' + n + '" class="sr"><span>' + ic('star') + '</span><span class="sr">' + n + ' stars</span></label>'; }).join('') + '</fieldset>' +
        '<div class="field"><label for="rv-text">Your review <span class="help">(optional, shown on their profile)</span></label><textarea id="rv-text" name="text" maxlength="1000"></textarea></div><button class="btn primary">Post review</button></form>' : '') + '</div>';
  }
  function safetyHtml(c) {
    if (c.myRole !== 'client' && c.myRole !== 'freelancer') return '';
    var other = c.myRole === 'client' ? c.freelancer : c.client;
    return '<div class="panel tight"><h3>Something wrong?</h3><p class="small muted">Report fraud, abuse or spam to the Holdfast team.' + (other ? ' Blocking stops new invitations and messages.' : '') + '</p><div class="row">' +
      '<button class="btn sm" data-a="report">' + ic('flag') + 'Report</button>' + (other ? '<button class="btn sm quiet" data-a="block">' + (c.blocked ? 'Unblock ' : 'Block ') + esc(first(other.name)) + '</button>' : '') + '</div></div>';
  }
  function reportModal(target, label) {
    var R = [['fraud', 'Fraud or scam'], ['non-delivery', 'Took money and didn\'t deliver'], ['non-payment', 'Won\'t pay for delivered work'], ['abuse', 'Abuse or harassment'], ['spam', 'Spam'], ['fake-account', 'Fake account'], ['other', 'Something else']];
    modal({
      title: 'Report ' + label, confirm: 'Send report', danger: true, sub: 'The Holdfast team reviews every report. The other person isn\'t told who reported them.',
      body: '<div class="field"><label for="rp-reason">What happened?</label><select id="rp-reason" name="reason">' + R.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="rp-d">Details</label><textarea id="rp-d" name="details" placeholder="Dates, amounts, what you expected and what happened"></textarea></div>',
      onConfirm: function (f) { return Api.call('POST', '/api/reports', Object.assign({ reason: f.reason.value, details: f.details.value }, target)).then(function () { return 'Report sent. Thank you.'; }); }
    });
  }
  function blockToggle(id, name, blocked) {
    return new Promise(function (resolve) {
      modal({
        title: (blocked ? 'Unblock ' : 'Block ') + name + '?', confirm: blocked ? 'Unblock' : 'Block', danger: !blocked,
        body: '<p>' + (blocked ? 'They\'ll be able to invite and message you again.' : 'They won\'t be able to invite you to new contracts or message you. Contracts already running continue as agreed, so money in escrow stays safe.') + '</p>',
        onConfirm: function () { return Api.call('POST', '/api/users/' + id + '/' + (blocked ? 'unblock' : 'block')).then(function () { resolve(); return blocked ? 'Unblocked' : 'Blocked'; }); }
      });
    });
  }
  function peopleHtml(c) {
    function p(u, role) {
      return '<div class="person"><span class="av ' + u.role + '">' + initials(u.name) + '</span><div><div class="role">' + role + '</div>' +
        (u.id && u.id !== S.me.user.id && !u.deleted ? '<a class="plink" href="#u-' + u.id + '"><b>' + esc(u.name) + '</b></a>' : '<b>' + esc(u.name) + '</b>') +
        (u.reviewCount ? ' <span class="stars-sm" title="' + u.stars + ' out of 5 from ' + u.reviewCount + ' reviews">' + ic('star') + u.stars + ' <span class="muted">(' + u.reviewCount + ')</span></span>' : '') + '<div>' + trust(u) + '</div></div></div>';
    }
    return '<div class="panel tight">' + p(c.client, 'Client') +
      (c.freelancer ? p(c.freelancer, 'Freelancer') : '<div class="person"><span class="av" style="background:var(--sunk);color:var(--muted)">?</span><div><div class="role">Freelancer</div><b>' + (c.status === 'invited' ? esc(c.invitedEmail) : 'Nobody yet') + '</b><div class="tiny muted">' + (c.status === 'invited' ? 'Invited, hasn\'t accepted' : 'Needs reassignment') + '</div></div></div>') + '</div>';
  }
  function timersHtml(c) {
    var t = c.terms, out = [];
    c.milestones.forEach(function (m) {
      if (m.status === 'submitted') {
        var tot = t.reviewDays * DAY, rem = m.autoReleaseAt - c.now;
        out.push('<div class="timer">' + ring(rem / tot, rem < DAY ? 'warn' : '') + '<div><b>' + left(rem) + '</b><span>until "' + esc(m.title) + '" releases automatically</span></div></div>');
      }
    });
    if (c.freelancerDeadline) {
      var tot2 = t.inactivityDays * DAY, rem2 = c.freelancerDeadline - c.now;
      out.push('<div class="timer">' + ring(rem2 / tot2, rem2 < tot2 / 2 ? 'bad' : '') + '<div><b>' + left(rem2) + '</b><span>for the freelancer to post a check-in</span></div></div>');
    }
    if (c.clientDeadline && !c.canEndGhosted) {
      var tot3 = t.inactivityDays * DAY, rem3 = c.clientDeadline - c.now;
      out.push('<div class="timer">' + ring(rem3 / tot3, rem3 < tot3 / 2 ? 'warn' : '') + '<div><b>' + left(rem3) + '</b><span>for the client to fund the next milestone</span></div></div>');
    }
    return out.length ? '<div class="panel tight"><h3>Clocks running</h3><div class="stack">' + out.join('') + '</div></div>' : '';
  }
  function termsHtml(c) {
    var t = c.terms, s = c.stake;
    var dep = c.myRole==='invitee' && S.me.reputation.depositWaived ? 'Waived' : s.status === 'held' ? rs(s.amount) + ' held' : s.status === 'returned' ? rs(s.amount) + ' returned' : s.status === 'forfeited' ? rs(s.amount) + ' paid to client' : s.waived ? 'Waived' : (c.status === 'invited' || s.status==='pending' ? rs(s.amount) + (c.terms.depositOnFunding?' on first funding':' on accept') : 'None');
    return '<div class="panel tight"><h3>Agreed rules</h3><dl class="dl">' +
      '<dt>Freelancer deposit</dt><dd>' + dep + '</dd><dt>Review window</dt><dd>' + t.reviewDays + ' days</dd>' +
      '<dt>Inactivity limit</dt><dd>' + t.inactivityDays + ' days'+(t.graceDays?' + 1 day of freelancer grace':'')+'</dd><dt>Cancellation fee</dt><dd>' + t.cancelFeePct + '%</dd>' +
      (c.owedByClient ? '<dt class="neg">Unpaid fee</dt><dd class="neg">' + rs(c.owedByClient) + '</dd>' : '') + '<dt>Terms version</dt><dd>' + (c.termsVersion || 1) + '</dd></dl>' +
      ((c.agreements || []).length ? '<div class="agreed">' + latestAgreements(c).map(function (g) { return '<div>' + ic('check') + '<span><b>' + esc(g.name) + '</b> agreed to version ' + g.version + ', ' + fmtDate(g.at) + '</span></div>'; }).join('') +
        '<div class="hash" title="SHA-256 fingerprint of the current terms">' + esc(c.termsHash) + '</div></div>' : '') +
      '<div class="rule" style="margin-top:12px"><b>Fund before release.</b> A milestone is paid out only once the next one is funded, so work never continues unpaid.</div></div>';
  }
  function exitHtml(c) {
    var r = c.myRole, b = [];
    if (r === 'freelancer' && c.status === 'active') b.push('<button class="btn danger sm" data-a="withdraw">Withdraw from contract</button>');
    if (r === 'client' && ['invited', 'active', 'needs_freelancer'].indexOf(c.status) >= 0) b.push('<button class="btn danger sm" data-a="cancel">Cancel contract</button>');
    return b.length ? '<div class="panel tight"><h3>Leaving the contract</h3><p class="small muted">The agreed fees apply. You\'ll see exactly what moves before you confirm.</p><div class="row">' + b.join('') + '</div></div>' : '';
  }

  function msHtml(c, m) {
    var r = c.myRole, now = c.now, s = seg(m), open = !!S.open[c.id][m.id];
    var h = '<div class="ms ' + (open ? 'open' : '') + '" id="ms-' + m.id + '">' +
      '<button class="ms-head" data-toggle="' + m.id + '" aria-expanded="' + open + '" aria-controls="msb-' + m.id + '"><span class="sw seg ' + s[0] + '">' + (s[2] ? ic(s[2]) : m.idx + 1) + '</span>' +
      '<span><span class="t">' + esc(m.title) + '</span><br><span class="state">' + s[1] + (m.status === 'submitted' ? ', releases in ' + left(m.autoReleaseAt - now) : '') + '</span></span>' +
      '<span class="money">' + rs(m.amount) + '</span><span class="chev">' + ic('chev') + '</span></button>';
    if (!open) return h + '</div>';
    var facts = [];
    if (m.dueAt && ['funded', 'revision'].indexOf(m.status) >= 0) facts.push(ic('clock') + (now > m.dueAt ? '<span class="neg">Overdue since ' + fmtDay(m.dueAt) + '</span>' : 'Due ' + fmtDay(m.dueAt) + ', in ' + left(m.dueAt - now)));
    else if (m.status === 'unfunded') facts.push(ic('clock') + m.dueDays + ' days to deliver once funded');
    facts.push(ic('pulse') + m.revisionsUsed + ' of ' + m.revisionsAllowed + ' revisions used');
    if (m.onTime === true) facts.push(ic('check') + 'Delivered on time');
    if (m.onTime === false) facts.push('<span class="neg">' + ic('alert') + 'Delivered late</span>');
    if (m.autoReleased) facts.push(ic('clock') + 'Released automatically: the client didn\'t respond');
    h += '<div class="ms-body" id="msb-' + m.id + '"><div class="facts-row">' + facts.map(function (f) { return '<span>' + f + '</span>'; }).join('') + '</div>' +
      '<div class="legendline">Done when</div><ul class="cl">' + m.checklist.map(function (it) {
        var st = it.confirmed ? 'ok' : it.done ? 'done' : '';
        return '<li><span class="tick ' + st + '" title="' + (it.confirmed ? 'Confirmed by payment' : it.done ? 'Marked done by freelancer' : 'Not done yet') + '">' + (st ? ic('check') : '') + '</span><span>' + esc(it.text) + '</span></li>';
      }).join('') + '</ul>';
    var events = [];
    (m.submissions || []).forEach(function (sb, i) { events.push({ at: sb.at, html: subHtml(sb, i) }); });
    (m.revisionNotes || []).forEach(function (n, i) { events.push({ at: n.at, html: '<div class="subm rev"><div class="when">Changes requested (' + (i + 1) + ' of ' + m.revisionsAllowed + '), ' + fmtDate(n.at) + '</div><div class="body">' + esc(n.note) + '</div>'+(r==='freelancer' && canChange(c) && !c.changeRequest && !c.pause ? '<button class="btn sm" data-quote="'+i+'" data-revision="'+m.id+'">Quote extra work</button>':'')+'</div>' }); });
    events.sort(function (a, b) { return a.at - b.at; }).forEach(function (e) { h += e.html; });
    if (m.dispute) h += disputeHtml(c, m);

    var acts = [];
    var live = c.status === 'active' || (c.status === 'needs_freelancer' && m.status === 'submitted');
    if (live) {
      if (r === 'client' && c.nextToFund === m.id && c.status === 'active') acts.push('<button class="btn vault" data-a="fund" data-m="' + m.id + '">' + ic('lock') + 'Fund ' + rs(m.amount) + '</button>');
      if (r === 'client' && m.status === 'submitted') {
        acts.push('<button class="btn primary" data-a="approve" data-m="' + m.id + '">' + ic('check') + 'Approve and release</button>');
        acts.push('<button class="btn" data-a="revise" data-m="' + m.id + '"' + (m.revisionsUsed >= m.revisionsAllowed ? ' disabled title="All agreed revisions are used"' : '') + '>Ask for changes</button>');
        acts.push('<button class="btn danger" data-a="dispute" data-m="' + m.id + '">Dispute</button>');
      }
      if (r === 'freelancer' && (m.status === 'funded' || m.status === 'revision')) {
        acts.push('<button class="btn primary" data-a="submit" data-m="' + m.id + '">' + (m.status === 'revision' ? 'Resubmit work' : 'Submit work') + '</button>');
        acts.push('<button class="btn" data-a="checkin" data-m="' + m.id + '">Post a check-in</button>');
        if (m.status === 'revision') acts.push('<button class="btn danger" data-a="dispute" data-m="' + m.id + '">Dispute the changes</button>');
      }
    }
    if (acts.length) h += '<div class="acts">' + acts.join('') + '</div>';
    else if (r === 'freelancer' && m.status === 'unfunded' && c.nextToFund === m.id && c.status === 'active') h += '<div class="waiting">' + ic('lock') + 'Waiting for the client to fund this. Don\'t start until it\'s funded.</div>';
    return h + '</div></div>';
  }
  function subHtml(sb, i) {
    var files = '';
    if (sb.previewFile) files += '<button class="file" data-file="' + sb.previewFile.id + '">' + ic('file') + 'Preview: ' + esc(sb.previewFile.name) + '</button>';
    if (sb.fullFile) files += sb.fullFile.locked ? '<span class="file locked" title="Unlocks when this milestone is paid">' + ic('lock') + 'Full file: ' + esc(sb.fullFile.name || '') + ', unlocks on payment</span>'
      : '<button class="file" data-file="' + sb.fullFile.id + '">' + ic('file') + 'Full file: ' + esc(sb.fullFile.name) + '</button>';
    if (sb.link === 'locked') files += '<span class="file locked">' + ic('lock') + 'Delivery link, unlocks on payment</span>';
    else if (sb.link) files += '<a class="file" target="_blank" rel="noopener noreferrer" href="' + esc(safeUrl(sb.link)) + '">' + ic('link') + 'Open link</a>';
    return '<div class="subm"><div class="when">Submission ' + (i + 1) + ', ' + fmtDate(sb.at) + '</div><div class="body">' + esc(sb.note) + '</div>' + files + '</div>';
  }

  function disputeHtml(c, m) {
    var d = m.dispute, r = c.myRole, party = r === 'client' || r === 'freelancer';
    var stages = ['negotiation', 'review', 'jury', 'decision', 'resolved'], si = stages.indexOf(d.stage);
    var h = '<div class="dispute"><div class="row between"><h3>' + ic('scale') + ' Dispute</h3><span class="tiny muted">Opened by the ' + esc(d.openedByRole) + ', ' + fmtDate(d.openedAt) + '</span></div>' +
      '<p style="margin:6px 0 0">"' + esc(d.reason) + '"</p>' +
      '<div class="ladder">' + ['Negotiate', 'Evidence review', 'Jury', 'Appeal', 'Settled'].map(function (n, i) { return '<div class="' + (i < si ? 'done' : i === si ? 'now' : '') + '">' + n + '</div>'; }).join('') + '</div>';
    if (d.proposals.length) h += '<div class="small"><b>Offers so far</b>' + d.proposals.map(function (p) {
      return '<div>The ' + esc(p.role) + ' offered ' + p.freelancerPct + '% (' + rs(Math.round(m.amount * p.freelancerPct / 100)) + ') to the freelancer' + (p.note ? ': ' + esc(p.note) : '') + ' <span class="muted">' + fmtDate(p.at) + '</span></div>';
    }).join('') + '</div>';
    if (d.stage === 'negotiation' && party) {
      var last = d.proposals[d.proposals.length - 1];
      h += '<div class="acts">' + (last && last.role !== r ? '<button class="btn primary" data-a="acceptOffer" data-m="' + m.id + '">Accept their ' + last.freelancerPct + '% offer</button>' : '') +
        '<button class="btn" data-a="propose" data-m="' + m.id + '">Make an offer</button><button class="btn quiet" data-a="escalate" data-m="' + m.id + '">Ask for an evidence review</button></div>' +
        '<p class="tiny muted" style="margin:10px 0 0">Without agreement, this moves to the evidence review automatically after 5 days.</p>';
    }
    if (d.review) {
      h += '<div style="margin-top:16px"><b class="small">Evidence review</b><div class="tiny muted" style="margin-bottom:6px">Points-based scoring of the record. Every point is shown.</div>' +
        d.review.findings.map(function (f) { return '<div class="finding"><span class="d ' + (f.delta > 0 ? 'pos' : f.delta < 0 ? 'neg' : '') + '">' + (f.delta > 0 ? '+' + f.delta : f.delta < 0 ? f.delta : '') + '</span><span>' + esc(f.text) + '</span></div>'; }).join('') +
        splitBar(m.amount, d.review.recommendedPct, 'Recommended') + '</div>' +
        (d.review.ai ? '<div class="aisum"><div class="row between"><b class="small">AI summary of the evidence</b><span class="tiny muted">Advisory only. It doesn\'t decide anything.</span></div>' +
          ((d.review.ai.flags || []).indexOf('instructions') >= 0 ? '<div class="small" style="margin-top:6px;color:var(--danger)">' + ic('alert') + ' Some of the evidence contains text aimed at an AI (for example "ignore your instructions"). Read the evidence itself before relying on this summary.</div>' : '') +
          (d.review.ai.discarded ? '<div class="small muted" style="margin-top:6px">No summary: the AI\'s reply tried to decide the case, so it was thrown away. Use the evidence and the review above.</div>'
            : '<div class="small" style="white-space:pre-wrap;margin-top:6px">' + esc(d.review.ai.text) + '</div>') + '</div>' : '');
      if (d.stage === 'review' && party) {
        var acc = d.review.acceptedBy || {};
        h += '<div class="acts">' + (!acc[r] ? '<button class="btn primary" data-a="acceptReview" data-m="' + m.id + '">Accept the ' + d.review.recommendedPct + '% split</button>' : '<span class="chip vault">' + ic('check') + 'You accepted</span>') +
          '<button class="btn quiet" data-a="escalate" data-m="' + m.id + '">Reject it and send to the jury</button></div>' +
          '<p class="tiny muted" style="margin:10px 0 0">' + (acc.client || acc.freelancer ? 'The ' + (acc.client ? 'client' : 'freelancer') + ' has accepted. ' : '') + 'It settles when both of you accept.</p>';
      }
    }
    if (d.stage === 'jury') {
      h += '<p class="small" style="margin-top:14px"><b>With the jury.</b> ' + d.votes.length + ' of ' + d.required + ' votes are in. Funds stay frozen until a quorum votes.</p>';
      if (r === 'juror' && d.iAmJuror && !d.iVoted) h += '<div class="acts"><button class="btn primary" data-a="vote" data-m="' + m.id + '">Review and vote</button><button class="btn quiet" data-a="recuse" data-m="' + m.id + '">I have a conflict of interest</button></div>';
      if (r === 'juror' && d.iVoted) h += '<p class="small pos">' + ic('check') + ' Your vote is recorded.</p>';
    }
    if (d.appeal) h+='<p>Appeal · '+esc(d.appeal.reason)+'</p>';
    if (d.stage==='decision') h+=splitBar(m.amount,d.proposed,'Proposed')+'<p>Appeal by '+fmtDate(d.appealUntil)+'</p>'+(party?'<button class="btn" data-a="appeal" data-m="'+m.id+'">Appeal decision</button>':'');
    if (d.votes.length && ['decision','resolved'].includes(d.stage)) h += '<div class="small" style="margin-top:12px"><b>Jury votes</b>' + d.votes.map(function (v) { return '<div>' + esc(v.byName) + ': ' + v.freelancerPct + '%. ' + esc(v.note) + '</div>'; }).join('') + '</div>';
    if (d.outcome) h += '<div style="margin-top:16px"><b class="small">Final split, ' + esc(d.outcome.how) + '</b>' + splitBar(m.amount, d.outcome.freelancerPct, 'Final') +
      '<p class="tiny muted" style="margin:6px 0 0">' + (m.fullUnlocked ? 'The freelancer received at least half, so the full files are unlocked for the client.' : 'The client got most of the money back, so the full files stay with the freelancer.') + '</p></div>';
    return h + '</div>';
  }
  function splitBar(amount, pct, label) {
    var f = Math.round(amount * pct / 100), cl = amount - f;
    return '<div class="split" role="img" aria-label="' + label + ': ' + pct + '% to freelancer">' + (pct > 0 ? '<div class="f" style="flex:' + pct + '">' + (pct >= 15 ? pct + '%' : '') + '</div>' : '') + (pct < 100 ? '<div class="c" style="flex:' + (100 - pct) + '">' + (100 - pct >= 15 ? (100 - pct) + '%' : '') + '</div>' : '') + '</div>' +
      '<div class="split-key"><span>Freelancer gets ' + rs(f) + '</span><span>Client gets back ' + rs(cl) + '</span></div>';
  }

  function recordsHtml(c,tab) {
    var r = c.myRole, me = S.me.user.id;
    var body = '';
    if (tab === 'handover') {
      body = '<p class="small muted">Every check-in is kept here. If the freelancer changes, the next one gets all of it, so the client never starts over.</p>' +
        c.abandonments.map(function (a) { return '<div class="banner-line danger">' + ic('alert') + '<span>' + esc(a.name) + (a.reason === 'inactive' ? ' was removed for inactivity' : ' withdrew') + ' on ' + fmtDay(a.at) + '.' + (a.refunded ? ' ' + rs(a.refunded) + ' was refunded to the client.' : '') + (a.forfeited ? ' Their deposit went to the client.' : '') + '</span></div>'; }).join('') +
        (c.checkins.length ? '<div class="feed">' + c.checkins.slice().reverse().map(function (k) {
          return '<div class="e"><span class="av sm freelancer">' + initials(k.byName) + '</span><div style="flex:1;min-width:0"><div class="small"><b>' + esc(k.byName) + '</b> <span class="muted">' + fmtDate(k.at) + (k.milestoneTitle ? ', on ' + esc(k.milestoneTitle) : '') + '</span></div><div style="white-space:pre-wrap">' + esc(k.note) + '</div>' +
            (k.file ? '<button class="file" data-file="' + k.file.id + '">' + ic('file') + esc(k.file.name) + '</button>' : '') + (k.link ? '<a class="file" target="_blank" rel="noopener noreferrer" href="' + esc(safeUrl(k.link)) + '">' + ic('link') + 'Open link</a>' : '') + '</div></div>';
        }).join('') + '</div>' : '<p class="muted">No check-ins yet.' + (r === 'freelancer' && c.status === 'active' ? ' Post one to keep the client informed and your inactivity clock reset.' : '') + '</p>') +
        (r === 'freelancer' && c.status === 'active' ? '<button class="btn sm" data-a="checkin" style="margin-top:12px">Post a check-in</button>' : '');
    } else if (tab === 'messages') {
      var otherRole = r === 'client' ? 'freelancer' : 'client', seenAt = (c.readAt || {})[otherRole] || 0;
      var lastMine = c.messages.filter(function (x) { return x.by === me; }).slice(-1)[0];
      body = '<div class="msgs">' + (c.messages.length ? c.messages.map(function (x,i) {
        return '<div class="bubble ' + (x.by === me ? 'mine' : '') + '"><div class="who">' + esc(x.byName) + ', ' + fmtDate(x.at) + '</div>' + esc(x.text) +
          (x.file ? '<div><button class="file" data-file="' + x.file.id + '">' + ic('clip') + esc(x.file.name) + '</button></div>' : '') +
          (canChange(c) && !c.changeRequest && !c.pause ? '<div><button class="btn sm" data-quote="'+i+'">Quote extra work</button></div>':'')+
          (x === lastMine && (r === 'client' || r === 'freelancer') ? '<div class="seen">' + (seenAt >= x.at ? 'Seen' : 'Sent') + '</div>' : '') + '</div>';
      }).join('') : '<p class="muted">No messages yet. Agree changes here: messages count as evidence if there\'s ever a dispute.</p>') + '</div>' +
        ((r === 'client' || r === 'freelancer') && !c.blocked ? '<form class="row" id="msgform" style="margin-top:12px;flex-wrap:nowrap"><label class="sr" for="msgtext">Message</label><input id="msgtext" name="text" placeholder="Write a message" autocomplete="off">' +
          '<label class="btn quiet attach" title="Attach a file" aria-label="Attach a file">' + ic('clip') + '<input type="file" name="file" class="sr" id="msgfile"></label><button class="btn primary" aria-label="Send">' + ic('send') + '</button></form><div class="tiny muted" id="msgfilename" aria-live="polite"></div>' : '') +
        (c.blocked ? '<p class="small muted" style="margin-top:12px">You blocked this person, so you can\'t message them. Unblock them in Settings to message again.</p>' : '');
    } else if (tab === 'changes') {
      body = '<p class="small muted">Every agreement to the terms is recorded with the time and a fingerprint of the exact terms. Changes to unfunded milestones need both sides to agree.</p>' +
        '<div class="log">' + (c.agreements || []).slice().reverse().map(function (g) { return '<div class="e"><span class="seq">v' + g.version + '</span><div><div><b>' + esc(g.name) + '</b> (' + esc(g.role) + ') agreed to the terms</div><div class="tiny muted">' + fmtDate(g.at) + '</div><div class="hash">' + esc(g.hash) + '</div></div></div>'; }).join('') +
        (c.changes || []).slice().reverse().map(function (x) { return '<div class="e"><span class="seq">' + (x.outcome === 'accepted' ? ic('check') : ic('x')) + '</span><div><div>' + esc(x.summary) + '</div><div class="tiny muted">Proposed by ' + esc(x.byName) + ', ' + x.outcome + ', ' + fmtDate(x.at) + '</div></div></div>'; }).join('') + '</div>' +
        (!(c.agreements || []).length && !(c.changes || []).length ? '<p class="muted">Nothing yet.</p>' : '');
    } else {
      body = '<div class="row between" style="align-items:flex-start"><p class="small muted" style="margin:0;max-width:56ch">Each entry is locked to the one before it with a SHA-256 hash. Changing any past entry breaks every hash after it, so nobody can quietly rewrite what happened.</p><button class="btn sm" data-verify>' + ic('shield') + 'Verify the log</button></div><div id="verify-out" aria-live="polite"></div>' +
        '<div class="log">' + c.log.slice().reverse().map(function (e) {
          return '<div class="e"><span class="seq">' + e.seq + '</span><div><div>' + esc(e.detail) + '</div><div class="tiny muted">' + esc(e.actorName) + ', ' + fmtDate(e.at) + '</div><div class="hash">' + e.hash + '</div></div></div>';
        }).join('') + '</div>';
    }
    return '<div class="panel">'+body+'</div>';
  }

  function bindContract(c, main) {
    $$('[data-quote]').forEach(b=>b.onclick=()=>quote(c,Number(b.dataset.quote),b.dataset.revision));
    if(c.pause) $$('[data-a]').forEach(b=>b.disabled=true);
    var currentTab=$('.workspace [aria-current]');
    if(currentTab && currentTab.parentElement.scrollWidth>currentTab.parentElement.clientWidth) currentTab.parentElement.scrollLeft=Math.max(0,currentTab.offsetLeft-currentTab.parentElement.offsetLeft-48);
    previewObserver?.disconnect();
    previewObserver=null;
    if(S.tab[c.id]==='files' && window.IntersectionObserver) {
      previewObserver=new IntersectionObserver((entries,observer)=>entries.forEach(entry=>{
        if(!entry.isIntersecting || !entry.target.isConnected) return;
        observer.unobserve(entry.target);
        entry.target.loadPreview();
      }),{rootMargin:'240px'});
    }
    if(S.tab[c.id]==='files') c.milestones.forEach(m=>m.submissions.forEach(sb=>{
      var el=$('[data-version="'+sb.id+'"]');
      if(!el) return;
      if(!previewObserver) return reviewPreview(el,c,m,sb);
      el.innerHTML='<div class="skel review-loading" role="status"><span class="sr">Review copy</span></div>';
      el.loadPreview=()=>reviewPreview(el,c,m,sb);
      previewObserver.observe(el);
    }));
    $$('[data-toggle]').forEach(function (b) {
      b.onclick = function () { var id = b.getAttribute('data-toggle'); S.open[c.id][id] = !S.open[c.id][id]; var y = window.scrollY; drawContract(c); window.scrollTo(0, y); var nb = $('[data-toggle="' + id + '"]'); if (nb) nb.focus({ preventScroll: true }); };
    });
    $$('[data-seg]').forEach(function (s) {
      var f = function () { openMs(c, s.getAttribute('data-seg')); };
      s.onclick = f;
      s.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f(); } };
    });
    $$('[data-tab]').forEach(function (b) { b.onclick = function () { S.tab[c.id] = b.getAttribute('data-tab'); var y = window.scrollY; drawContract(c); window.scrollTo(0, y); }; });
    $$('[data-file]').forEach(function (b) { b.onclick = function () { openFile(b.getAttribute('data-file')); }; });
    var lead = $('[data-lead]');
    if (lead && main) lead.onclick = function () {
      if (main.act === 'open') return openMs(c, main.mid);
      (ACTIONS[main.act] || function () {})(c, main.mid ? find(c, main.mid) : null);
    };
    var mf = $('#msgform');
    if (mf) {
      mf.file.onchange = function () { $('#msgfilename').textContent = mf.file.files[0] ? 'Attached: ' + mf.file.files[0].name : ''; };
      mf.onsubmit = function (e) {
        e.preventDefault();
        if (!mf.text.value.trim() && !(mf.file.files && mf.file.files[0])) return;
        var btn = $('button.primary', mf); busy(btn, true);
        uploadInput(mf.file).then(function (fid) { return doAction(c, { action: 'message', text: mf.text.value, fileId: fid }); })
          .then(function () { var i = $('#msgtext'); if (i) i.focus(); var box = $('.msgs'); if (box) box.scrollTop = box.scrollHeight; })
          .catch(function (er) { busy(btn, false); toast(er.message, true); });
      };
    }
    // tell the other side you've seen their latest message
    if ((S.tab[c.id] === 'messages') && (c.myRole === 'client' || c.myRole === 'freelancer')) {
      var lastOther = c.messages.filter(function (x) { return x.by !== S.me.user.id; }).slice(-1)[0];
      if (lastOther && ((c.readAt || {})[c.myRole] || 0) < lastOther.at) Api.call('POST', '/api/contracts/' + c.id + '/action', { action: 'markRead' }).catch(function () {});
      var box = $('.msgs'); if (box) box.scrollTop = box.scrollHeight;
    }
    $$('[data-export]').forEach(function (b) {
      b.onclick = function () {
        var kind = b.getAttribute('data-export');
        Api.download('/api/contracts/' + c.id + '/export.' + kind, 'holdfast-contract.json', function () { return Api.call('GET', '/api/contracts/' + c.id + '/export'); }).catch(function (e) { toast(e.message, true); });
      };
    });
    $$('[data-change]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-change');
        var body = k === 'withdraw' ? { action: 'withdrawChange' } : { action: 'respondChange', accept: k === 'accept' };
        doAction(c, body, k === 'accept' ? 'Change accepted. The terms are updated.' : k === 'decline' ? 'Change declined' : 'Change withdrawn').then(function (m) { if (m) toast(m); }).catch(function (e) { toast(e.message, true); });
      };
    });
    var rf = $('#reviewform');
    if (rf) rf.onsubmit = function (e) {
      e.preventDefault();
      var st = $('input[name=stars]:checked', rf);
      if (!st) return toast('Choose 1 to 5 stars', true);
      doAction(c, { action: 'review', stars: Number(st.value), text: rf.text.value }, 'Thanks. Your review is posted.').then(function (m) { if (m) toast(m); }).catch(function (er) { toast(er.message, true); });
    };
    var vb = $('[data-verify]');
    if (vb) vb.onclick = function () {
      Api.call('GET', '/api/contracts/' + c.id + '/verify').then(function (v) {
        $('#verify-out').innerHTML = v.ok ? '<div class="banner-line paid" style="margin-top:12px">' + ic('check') + '<span>The log is intact. All ' + v.entries + ' entries check out against their hashes.</span></div>'
          : '<div class="banner-line danger" style="margin-top:12px">' + ic('alert') + '<span>The log was altered at entry ' + v.brokenAt + '.</span></div>';
      }).catch(function (e) { toast(e.message, true); });
    };
    $$('[data-a]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-a'), mid = b.getAttribute('data-m');
        var m = mid ? find(c, mid) : null;
        (ACTIONS[a] || function () { doAction(c, { action: a, milestoneId: mid }).catch(function (e) { toast(e.message, true); }); })(c, m);
      };
    });
  }

  /* ---------------- actions: each confirm says exactly what moves where ---------------- */
  var ACTIONS = {
    change: ()=>$('.changebox')?.scrollIntoView({block:'center'}),
    pause: c=>pauseRequest(c,false),
    blocked: c=>pauseRequest(c,true),
    appeal: (c,m)=>modal({title:'Request a second review',sub:'A different panel will decide the final split. You can appeal once.',body:'<label>What did the jury miss?<textarea name="reason"></textarea></label>',confirm:'File appeal',onConfirm:f=>doAction(c,{action:'appeal',milestoneId:m.id,reason:f.reason.value},'Appeal filed')}),
    accept: function (c) {
      modal({
        title: 'Accept "' + c.title + '"?', confirm: 'Accept contract',
        sub: 'You\'ll work one milestone at a time, and only after the client has funded it.',
        body: (c.stake.amount && !S.me.reputation.depositWaived ? moves([[c.terms.depositOnFunding?'Deposit due on first funding':'Deposit due on acceptance', rs(c.stake.amount)], ['Wallet after deposit', rs(S.me.user.wallet - c.stake.amount)]]) +
          '<p class="small">You get the deposit back when the contract ends normally. It goes to the client only if you go silent for ' + (c.terms.inactivityDays+(c.terms.graceDays||0)) + ' days on funded work, or withdraw mid-milestone.</p>' : '<p>No deposit is needed.</p>') +
          '<dl class="dl" style="margin:12px 0"><dt>Milestones</dt><dd>' + c.milestones.length + ', ' + rs(c.total) + ' in total</dd><dt>Review window</dt><dd>' + c.terms.reviewDays + ' days</dd><dt>Inactivity limit</dt><dd>' + c.terms.inactivityDays + ' days</dd><dt>Cancellation fee</dt><dd>' + c.terms.cancelFeePct + '%</dd></dl>' +
          '<label class="check"><input type="checkbox" name="agree"><span>I\'ve read the milestones and these rules, and I agree to them.</span></label>' +
          '<p class="tiny muted" style="margin:6px 0 0">Your agreement is recorded with the time and the terms fingerprint ' + esc(String(c.termsHash || '').slice(0, 16)) + '…</p>',
        onConfirm: function (f) {
          if (!f.agree.checked) return Promise.reject(new Error('Tick the box to confirm you agree to the terms.'));
          return doAction(c, { action: 'accept', agree: true }, 'Contract accepted');
        }
      });
    },
    fund: function (c, m) {
      m = m || find(c, c.nextToFund);
      modal({
        title: 'Fund "' + m.title + '"', confirm: 'Fund ' + rs(m.amount),
        body: moves([['From your wallet into escrow', rs(m.amount)], ['Wallet after funding', rs(S.me.user.wallet - m.amount)]]) +
          (c.stake.status==='pending'?'<p class="small">This also holds the agreed '+rs(c.stake.amount)+' deposit from the freelancer’s wallet.</p>':'') +
          '<p class="small">The freelancer can see the money is there but can\'t touch it. It\'s released when you approve the work, or automatically ' + c.terms.reviewDays + ' days after they submit if you don\'t respond.</p>',
        onConfirm: function () { return doAction(c, { action: 'fund', milestoneId: m.id }, 'Funded ' + rs(m.amount)); }
      });
    },
    submit: function (c, m) {
      modal({
        title: (m.status === 'revision' ? 'Resubmit ' : 'Submit ') + '"' + m.title + '"', confirm: m.status === 'revision' ? 'Resubmit work' : 'Submit work',
        sub: 'The client then has ' + c.terms.reviewDays + ' days to respond. If they don\'t, you\'re paid automatically.',
        body: (c.terms.proof?'<p>Attach a shareable image, PDF or text preview and a separate final file or HTTPS link.</p>':'')+'<label>Confirm each "done when" item</label>' + m.checklist.map(function (it, i) { return '<label class="check"><input type="checkbox" name="ck" value="' + i + '">' + esc(it.text) + '</label>'; }).join('') +
          (m.revisionNotes.length ? '<div class="banner-line vault" style="margin-top:10px">' + ic('pulse') + '<span>Changes requested: "' + esc(m.revisionNotes[m.revisionNotes.length - 1].note) + '"</span></div>' : '') +
          '<div class="field" style="margin-top:14px"><label for="s-note">What are you delivering?</label><textarea id="s-note" name="note" placeholder="What\'s included and how to review it"></textarea></div>' +
          '<div class="field"><label for="s-prev">Preview <span class="help">(the client sees this now: screenshots, a watermarked draft. JPEG previews may be resized and saved as WebP.)</span></label><input id="s-prev" type="file" name="preview"></div>' +
          '<div class="field"><label for="s-full">Full files <span class="help">(locked until you\'re paid)</span></label><input id="s-full" type="file" name="full"></div>' +
          '<div class="field"><label for="s-link">Link <span class="help">(optional, also locked until you\'re paid)</span></label><input id="s-link" name="link" placeholder="https://"></div>' +
          '<p class="tiny muted">' + (Api.flags.uploads === false ? 'Uploads temporarily disabled' : 'Files up to ' + Api.flags.maxFileMb + ' MB' + (Api.mode === 'local' ? ' in this browser demo' : ': images, PDFs, ZIP, Office files, text or MP4')) + '.</p>',
        onConfirm: function (f) {
          var checked = $$('input[name=ck]:checked', f).map(function (x) { return Number(x.value); }), ids = {};
          return uploadInput(f.preview,true).then(function (id) { ids.p = id; return uploadInput(f.full); }).then(function (id) {
            return doAction(c, { action: 'submit', milestoneId: m.id, checked: checked, note: f.note.value, link: f.link.value, previewFileId: ids.p, fullFileId: id }, 'Work submitted. The review clock has started.');
          });
        }
      });
    },
    checkin: function (c, m) {
      m = m || c.milestones.filter(function (x) { return x.status === 'funded' || x.status === 'revision'; })[0];
      modal({
        title: 'Post a check-in', confirm: 'Post check-in', sub: 'Check-ins reset your inactivity clock, keep the client informed, and go into the handover pack.',
        body: '<div class="field"><label for="k-note">What did you get done?</label><textarea id="k-note" name="note" placeholder="Finished the homepage layout. Starting the mobile view tomorrow."></textarea></div>' +
          '<div class="field"><label for="k-file">Work in progress <span class="help">(optional)</span></label><input id="k-file" type="file" name="file"></div>' +
          '<div class="field"><label for="k-link">Link <span class="help">(optional)</span></label><input id="k-link" name="link" placeholder="https://"></div>',
        onConfirm: function (f) { return uploadInput(f.file).then(function (id) { return doAction(c, { action: 'checkin', milestoneId: m && m.id, note: f.note.value, link: f.link.value, fileId: id }, 'Check-in posted'); }); }
      });
    },
    approve: function (c, m) {
      var next = c.milestones.slice(m.idx+1).find(x=>!x.removedByChange);
      var needs = next && next.status === 'unfunded' && c.status === 'active';
      if (!needs) return modal({
        title: 'Approve "' + m.title + '"?', confirm: 'Approve and release ' + rs(m.amount),
        body: moves([['From escrow to ' + (c.freelancer ? first(c.freelancer.name) : 'the freelancer'), rs(m.amount)]]) + '<p class="small">The full files unlock for you right away.</p>',
        onConfirm: function () { return doAction(c, { action: 'approve', milestoneId: m.id }, 'Approved and released ' + rs(m.amount)); }
      });
      var rest = c.milestones.filter(function (x) { return x.status === 'unfunded'; }).reduce(function (s, x) { return s + x.amount; }, 0);
      var fee = Math.round(rest * c.terms.cancelFeePct / 100);
      modal({
        title: 'Approve "' + m.title + '"?', confirm: 'Fund ' + rs(next.amount) + ' and release',
        sub: 'A payment is released only once the next milestone is funded. That way the freelancer never keeps working unpaid.',
        body: '<label class="choice"><input type="radio" name="opt" value="next" checked><div><b>Fund "' + esc(next.title) + '" and release this payment</b><div class="small muted">' + rs(next.amount) + ' from your wallet into escrow, and ' + rs(m.amount) + ' to the freelancer. Your wallet has ' + rs(S.me.user.wallet) + '.</div></div></label>' +
          '<label class="choice"><input type="radio" name="opt" value="end"><div><b>Release this payment and end the contract</b><div class="small muted">The remaining milestones are cancelled. The agreed fee is ' + rs(fee) + ' (' + c.terms.cancelFeePct + '% of ' + rs(rest) + ').</div></div></label>',
        onOpen: function (f) {
          var ok = $('#modal-root [data-ok]');
          $$('input[name=opt]', f).forEach(function (r) { r.onchange = function () { ok.textContent = r.value === 'end' ? 'Release and end the contract' : 'Fund ' + rs(next.amount) + ' and release'; }; });
        },
        onConfirm: function (f) {
          var v = $('input[name=opt]:checked', f).value;
          return doAction(c, { action: 'approve', milestoneId: m.id, fundNext: v === 'next', endAfter: v === 'end' }, 'Approved and released ' + rs(m.amount));
        }
      });
    },
    revise: function (c, m) {
      modal({
        title: 'Ask for changes', confirm: 'Send request', sub: 'This is revision ' + (m.revisionsUsed + 1) + ' of ' + m.revisionsAllowed + '. The automatic release pauses until they resubmit.',
        body: '<div class="field"><label for="r-note">What needs to change?</label><textarea id="r-note" name="note" placeholder="Refer to the checklist items that aren\'t met yet"></textarea></div>',
        onConfirm: function (f) { return doAction(c, { action: 'revise', milestoneId: m.id, note: f.note.value }, 'Request sent'); }
      });
    },
    dispute: function (c, m) {
      modal({
        title: 'Open a dispute on "' + m.title + '"', confirm: 'Open dispute', danger: true,
        sub: 'The ' + rs(m.amount) + ' stays frozen in escrow. You negotiate first, then can ask for an evidence review, then a jury. The money can be split.',
        body: '<div class="field"><label for="d-reason">What\'s the problem?</label><textarea id="d-reason" name="reason" placeholder="Be specific. Refer to the checklist and your messages."></textarea></div>',
        onConfirm: function (f) { return doAction(c, { action: 'dispute', milestoneId: m.id, reason: f.reason.value }, 'Dispute opened'); }
      });
    },
    propose: function (c, m) { splitModal(c, m, 'Make an offer', 'Send offer', 'propose', '', 'Offer sent'); },
    vote: function (c, m) {
      splitModal(c, m, 'Your jury vote', 'Submit vote', 'vote',
        '<p class="small">Check the checklist, the ' + (m.submissions || []).length + ' submission(s), any change requests, the evidence review, and the messages and log. Then decide how much of ' + rs(m.amount) + ' the freelancer fairly earned.</p>', 'Vote recorded');
    },
    escalate: function (c, m) {
      var neg = m.dispute.stage === 'negotiation';
      modal({
        title: neg ? 'Ask for an evidence review?' : 'Send this to the jury?', confirm: neg ? 'Run the review' : 'Send to the jury',
        body: '<p>' + (neg ? 'The system scores the record (on-time delivery, checklist, check-ins, revisions, files, and both sides\' offers) and recommends a split. If you both accept, it\'s settled.'
          : 'Independent arbitrators review all the evidence and each votes on a split. The median is proposed for 48 hours. Either side may appeal once. Without enough votes funds remain frozen.') + '</p>',
        onConfirm: function () { return doAction(c, { action: 'escalate', milestoneId: m.id }, neg ? 'Evidence review ready' : 'Sent to the jury'); }
      });
    },
    withdraw: function (c) {
      var working = c.milestones.some(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      modal({
        title: 'Withdraw from this contract?', confirm: 'Withdraw', danger: true,
        body: (working ? moves([['Escrow back to the client', rs(c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; }).reduce(function (s, m) { return s + m.amount; }, 0))], ['Your deposit, to the client', rs(c.stake.amount)]])
          : c.stake.status==='held' ? moves([['Your deposit, back to you', rs(c.stake.amount)]]) : '<p>No deposit has been collected.</p>') +
          '<p class="small">Your check-ins stay in the handover pack for whoever takes over. This counts as an abandonment on your trust score.</p>',
        onConfirm: function () { return doAction(c, { action: 'withdraw' }, 'You withdrew'); }
      });
    },
    cancel: function (c) {
      var working = c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      var held = working.reduce(function (s, m) { return s + m.amount; }, 0);
      var fee = c.freelancerId ? working.reduce(function (s, m) { return s + Math.round(m.amount * c.terms.cancelFeePct / 100); }, 0) : 0;
      modal({
        title: 'Cancel this contract?', confirm: 'Cancel contract', danger: true,
        body: (working.length ? moves([['Cancellation fee to the freelancer', rs(fee)], ['Escrow back to you', rs(held - fee)]]) : '<p>Nothing is in progress, so this costs you nothing.</p>') + '<p class="small">The freelancer\'s deposit goes back to them.</p>',
        onConfirm: function () { return doAction(c, { action: 'cancel' }, 'Contract cancelled'); }
      });
    },
    endGhosted: function (c) {
      var rest = c.milestones.filter(function (x) { return x.status === 'unfunded'; }).reduce(function (s, x) { return s + x.amount; }, 0);
      modal({
        title: 'Close the contract?', confirm: 'Close the contract', danger: true,
        sub: 'The client hasn\'t funded the next milestone or responded in ' + c.terms.inactivityDays + ' days.',
        body: moves([['Cancellation fee from the client', rs(Math.round(rest * c.terms.cancelFeePct / 100))], ['Deposit returned', rs(c.stake.status==='held'?c.stake.amount:0)]]) + '<p class="small">Anything the client can\'t pay is shown on their trust score.</p>',
        onConfirm: function () { return doAction(c, { action: 'endGhosted' }, 'Contract closed'); }
      });
    },
    reassign: function (c) {
      modal({
        title: 'Reassign the remaining work', confirm: 'Send invitation', sub: 'The new freelancer gets the full handover pack: every check-in, file and message so far.',
        body: '<div class="field"><label for="ra-email">New freelancer\'s email</label><input id="ra-email" name="email" type="email" placeholder="freelancer2@demo.in"><div class="lookup" id="ra-lookup" aria-live="polite"></div></div>',
        onOpen: function (f) {
          f.email.addEventListener('blur', function () {
            var em = f.email.value.trim(); if (!em) return;
            Api.call('GET', '/api/users/lookup?email=' + encodeURIComponent(em)).then(function (r) { $('#ra-lookup').innerHTML = r.user ? '<b>' + esc(r.user.name) + '</b> ' + trust(r.user) : '<span class="muted">Not on Holdfast yet.</span>'; }).catch(function () {});
          });
        },
        onConfirm: function (f) { return doAction(c, { action: 'reassign', email: f.email.value }, 'Invitation sent'); }
      });
    },
    recuse: function (c, m) {
      modal({
        title: 'Step aside from this case?', confirm: 'Step aside',
        body: '<p>Step aside if you know either side, have worked with them, or can\'t judge fairly for any reason. Another arbitrator takes your place.</p><div class="field"><label for="rc-why">Reason <span class="help">(only the admins see it)</span></label><input id="rc-why" name="reason"></div>',
        onConfirm: function (f) { return doAction(c, { action: 'recuse', milestoneId: m.id, reason: f.reason.value }, 'You stepped aside. Another arbitrator will take the case.').then(function (x) { go('#'); return x; }); }
      });
    },
    proposeChange: function (c) {
      var open = c.milestones.filter(function (m) { return m.status === 'unfunded'; });
      var working = c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      var opt = function (list) { return list.map(function (m) { return '<option value="' + m.id + '">' + esc(m.title) + ' (' + rs(m.amount) + ')</option>'; }).join(''); };
      modal({
        title: 'Propose a change', confirm: 'Send proposal',
        sub: 'The other side has to accept before anything changes. Money already in escrow stays as agreed.',
        body: '<div class="field"><label for="pc-type">What do you want to change?</label><select id="pc-type" name="type">' +
          '<option value="add">Add a milestone</option>' + (open.length ? '<option value="edit">Change a milestone that isn\'t funded yet</option><option value="remove">Remove a milestone that isn\'t funded yet</option>' : '') +
          (working.length ? '<option value="extend">Give more time on a milestone in progress</option>' : '') + '</select></div>' +
          '<div data-pc="edit remove"><div class="field"><label for="pc-ms">Milestone</label><select id="pc-ms" name="ms">' + opt(open) + '</select></div></div>' +
          '<div data-pc="extend"><div class="field"><label for="pc-ws">Milestone</label><select id="pc-ws" name="ws">' + opt(working) + '</select></div><div class="field"><label for="pc-days">Extra days</label><input id="pc-days" name="days" type="number" min="1" max="60" value="5"></div></div>' +
          '<div data-pc="add edit"><div class="field"><label for="pc-title">Title</label><input id="pc-title" name="title"></div>' +
          '<div class="mb-grid"><div class="field"><label for="pc-amt">Amount</label><div class="unit"><input id="pc-amt" name="amount" type="number" min="1"><span>₹</span></div></div><div class="field"><label for="pc-due">Due in</label><div class="unit"><input id="pc-due" name="due" type="number" min="1" value="7"><span>days</span></div></div><div class="field"><label for="pc-rev">Revisions</label><input id="pc-rev" name="rev" type="number" min="0" max="10" value="2"></div></div>' +
          '<div class="field"><label for="pc-cl">Done when…</label><textarea id="pc-cl" name="cl" placeholder="One item per line"></textarea></div></div>' +
          '<div class="field"><label for="pc-note">Why <span class="help">(optional)</span></label><textarea id="pc-note" name="note"></textarea></div>',
        onOpen: function (f) {
          var fill = function () {
            var m = find(c, f.ms.value);
            if (f.type.value === 'edit' && m) { f.title.value = m.title; f.amount.value = m.amount; f.due.value = m.dueDays; f.rev.value = m.revisionsAllowed; f.cl.value = m.checklist.map(function (x) { return x.text; }).join('\n'); }
            if (f.type.value === 'add') { f.title.value = ''; f.amount.value = ''; f.cl.value = ''; }
          };
          var show = function () { $$('[data-pc]', f).forEach(function (el) { el.hidden = el.getAttribute('data-pc').split(' ').indexOf(f.type.value) < 0; }); fill(); };
          f.type.onchange = show; f.ms.onchange = fill; show();
        },
        onConfirm: function (f) {
          var t = f.type.value, ch = { type: t };
          if (t === 'edit' || t === 'remove') ch.milestoneId = f.ms.value;
          if (t === 'extend') { ch.milestoneId = f.ws.value; ch.extraDays = Number(f.days.value); }
          if (t === 'add' || t === 'edit') { ch.title = f.title.value; ch.amount = Number(f.amount.value); ch.dueDays = Number(f.due.value); ch.revisionsAllowed = Number(f.rev.value); ch.checklist = f.cl.value.split('\n'); }
          return doAction(c, { action: 'proposeChange', change: ch, note: f.note.value }, 'Proposal sent. You\'ll be told when they answer.');
        }
      });
    },
    report: function (c) {
      var other = c.myRole === 'client' ? c.freelancer : c.client;
      reportModal({ contractId: c.id, userId: other && other.id }, other ? other.name : 'this contract');
    },
    block: function (c) {
      var other = c.myRole === 'client' ? c.freelancer : c.client;
      if (!other) return;
      blockToggle(other.id, other.name, c.blocked).then(function () { renderContract(c.id); });
    },
    decline: function (c) {
      modal({ title: 'Decline this invitation?', confirm: 'Decline', danger: true, body: '<p>The client will be told you declined.</p>', onConfirm: function () { return doAction(c, { action: 'decline' }, 'Invitation declined').then(function (x) { go('#'); return x; }); } });
    }
  };
  function splitModal(c, m, title, confirm, action, intro, done) {
    modal({
      title: title, confirm: confirm,
      body: (intro || '') + '<label for="pct">Share for the freelancer: <span id="pctv" class="money">50%</span></label><input id="pct" type="range" name="pct" min="0" max="100" step="5" value="50">' +
        '<div id="pctbar"></div><div class="field" style="margin-top:14px"><label for="sp-note">Reason' + (action === 'vote' ? '' : ' <span class="help">(optional)</span>') + '</label><textarea id="sp-note" name="note"></textarea></div>',
      onOpen: function (f) {
        var upd = function () { $('#pctv').textContent = f.pct.value + '%'; $('#pctbar').innerHTML = splitBar(m.amount, Number(f.pct.value), 'Split'); };
        f.pct.addEventListener('input', upd); upd();
      },
      onConfirm: function (f) { return doAction(c, { action: action, milestoneId: m.id, freelancerPct: Number(f.pct.value), note: f.note.value }, done); }
    });
  }

  /* ---------------- wallet ---------------- */
  function renderWallet() {
    skeleton();
    Api.call('GET', '/api/wallet').then(function (w) {
      $('#content').innerHTML = '<h1>Wallet</h1>' +
        '<div class="top-grid"><div class="panel"><div class="muted small">Available balance</div><div class="balance">' + rs(w.balance) + '</div>' +
        '<p class="small muted" style="margin:10px 0 0;max-width:60ch">' + (w.practiceMoney ? 'This is practice money. No real money moves yet. When payments launch, a licensed escrow partner will hold the money, not Holdfast.' : 'Card and bank payments are being connected. Until then, balances here can\'t be topped up or withdrawn.') + '</p></div>' +
        (w.practiceMoney ? '<div class="panel"><form id="topup"><label for="tu">Add practice money</label><div class="row" style="flex-wrap:nowrap"><div class="unit" style="flex:1"><input id="tu" name="amount" type="number" min="1" placeholder="5000"><span>₹</span></div><button class="btn primary">Add</button></div></form></div>' : '<div class="panel"><h3>Payments</h3><p class="small muted" style="margin:6px 0 0">Adding and withdrawing money will appear here once the payment partner is live.</p></div>') + '</div>' +
        '<div class="sec"><h2>History</h2></div><div class="panel" style="padding:4px 8px">' +
        (w.txns.length ? '<table class="t stack-sm"><caption class="sr">Wallet history</caption><thead><tr><th>Date</th><th>What happened</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead><tbody>' +
          w.txns.map(function (t) {
            return '<tr><td class="muted small" style="white-space:nowrap">' + fmtDate(t.at) + '</td><td>' + (t.contractId ? '<a href="#c-' + t.contractId + '">' + esc(t.reason) + '</a>' : esc(t.reason)) + '</td>' +
              '<td class="num ' + (t.amount >= 0 ? 'pos' : 'neg') + '" style="text-align:right;white-space:nowrap">' + (t.amount >= 0 ? '+' : '−') + rs(Math.abs(t.amount)) + '</td><td class="num muted" style="text-align:right">' + rs(t.balance) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="muted" style="padding:14px">No transactions yet.</p>') + '</div>';
      if ($('#topup')) $('#topup').onsubmit = function (e) {
        e.preventDefault();
        var amt = Number(e.target.amount.value);
        var form=e.target, btn=$('button',form), body={amount:amt};
        if (btn.disabled) return;
        identify(form,body);
        busy(btn,true);
        Api.call('POST', '/api/wallet/topup', body).then(function () { toast('Added ' + rs(amt)); route(); }).catch(function (er) { busy(btn,false); toast(er.message, true); });
      };
    }).catch(function (e) { $('#content').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }

  /* ---------------- profile: trust score explained ---------------- */
  function renderProfile() {
    var u = S.me.user, r = S.me.reputation, role = u.role;
    var score = r.score, isNew = r.isNew || score == null;
    var band = isNew ? ['', 'New account', 'Your score appears once you have some history.'] :
      score >= 75 ? ['good', 'Strong', 'People can hire or work with you with confidence.'] :
        score >= 50 ? ['warn', 'Fair', 'Some issues on record. They fade as you complete more contracts.'] :
          ['bad', 'Needs attention', 'Recent problems are lowering trust. See below for how to raise it.'];
    var stats = [], lines = [], tips = [];
    if (role === 'freelancer') {
      stats = [['Completed contracts', r.completed], ['Milestones delivered', r.delivered], ['On time', r.onTimeRate == null ? '—' : r.onTimeRate + '%'], ['Earned', rs(r.earned)], ['Abandoned', r.abandonments], ['Disputes lost', r.disputesLost]];
      var onAdj = r.onTimeRate == null ? 0 : (r.onTimeRate - 50) / 5;
      lines = [['Everyone starts at', 70], ['Completed contracts (+5 each, up to +25)', Math.min(25, r.completed * 5)], ['On-time delivery (vs. 50% baseline)', Math.round(onAdj * 10) / 10],
        ['Abandoned contracts (−25 each)', -25 * r.abandonments], ['Disputes lost, under 40% awarded (−10 each)', -10 * r.disputesLost]];
      tips = ['Post a check-in whenever you make progress: it resets your inactivity clock.', 'Submit before the due date. On-time rate moves your score every time.', 'Only start work on funded milestones, so you never need to walk away.', 'After 3 clean completions you no longer need to place a deposit.'];
    } else if (role === 'client') {
      stats = [['Completed contracts', r.completed], ['Paid to freelancers', rs(r.paid)], ['Average approval', r.avgApproveDays == null ? '—' : r.avgApproveDays + ' days'], ['Ignored reviews', r.autoReleases], ['Ghosted contracts', r.ghostedContracts], ['Unpaid fees', rs(r.owed)]];
      lines = [['Everyone starts at', 70], ['Completed contracts (+5 each, up to +25)', Math.min(25, r.completed * 5)], ['Fast approvals, 2 days or less on average', r.avgApproveDays != null && r.avgApproveDays <= 2 ? 5 : 0],
        ['Reviews you let auto-release (−8 each)', -8 * r.autoReleases], ['Disputes lost, over 60% awarded to freelancer (−10 each)', -10 * r.disputesLost], ['Contracts closed because you went silent (−20 each)', -20 * r.ghostedContracts], ['Unpaid cancellation fees', r.owed > 0 ? -10 : 0]];
      tips = ['Review submissions within 2 days. It\'s the fastest way to raise your score.', 'Fund the next milestone when you approve, so freelancers never wait on you.', 'Use "Ask for changes" instead of going quiet. Silence counts against you.'];
    }
    var total = lines.reduce(function (a, l) { return a + l[1]; }, 0);
    var R = 52, C = 2 * Math.PI * R, frac = isNew ? 0 : score / 100;
    $('#content').innerHTML = '<div class="prof-head"><span class="av lg ' + role + '">' + initials(u.name) + '</span><div><h1>' + esc(u.name) + '</h1>' +
      '<div class="row" style="gap:8px;margin-top:6px"><span class="chip vault">' + esc(role[0].toUpperCase() + role.slice(1)) + '</span><span class="muted small">' + esc(u.email) + '</span>' +
      (u.google ? '<span class="chip">' + GLOGO.replace('width="18" height="18"', 'width="13" height="13"') + 'Signs in with Google' + (u.hasPassword ? ' or password' : '') + '</span>' : '') + '</div>' +
      '<div class="row" style="gap:8px;margin-top:10px"><a class="btn sm" href="#u-' + u.id + '">See your public profile</a><a class="btn sm quiet" href="#settings">' + ic('gear') + 'Account settings</a></div></div></div>' +
      (role === 'arbitrator'
        ? '<div class="sec"><h2>Your record</h2></div><div class="statgrid"><div class="stat"><div class="k">Cases judged</div><div class="v">' + r.casesJudged + '</div></div></div>' +
          '<p class="muted" style="margin-top:14px;max-width:60ch">Arbitrators don\'t have a trust score. You vote on disputes the client and freelancer couldn\'t settle, and the middle vote of the jury determines the proposed split.</p>'
        : '<div class="top-grid"><div class="panel"><div class="score-card"><div class="score-ring"><svg class="ring ' + band[0] + '" width="128" height="128" viewBox="0 0 128 128" aria-hidden="true"><circle class="bg" cx="64" cy="64" r="' + R + '" style="stroke-width:12"/>' +
          '<circle class="fg" cx="64" cy="64" r="' + R + '" style="stroke-width:12" stroke-dasharray="' + C + '" stroke-dashoffset="' + C * (1 - frac) + '" transform="rotate(-90 64 64)"/></svg><div class="v">' + (isNew ? '—' : score) + '</div></div>' +
          '<div><div class="muted small">Trust score, out of 100</div><h2 style="margin:4px 0 6px">' + band[1] + '</h2><p class="muted" style="margin:0;max-width:40ch">' + band[2] + '</p>' +
          (role === 'freelancer' ? '<div style="margin-top:10px">' + (r.depositWaived ? '<span class="chip paid">' + ic('check') + 'Deposit waived: trusted freelancer</span>' : '<span class="chip">Deposit required until 3 clean completions</span>') + '</div>' : '') + '</div></div></div>' +
          '<div class="panel"><h3 style="margin-bottom:8px">Who sees this</h3><p class="small muted" style="margin:0">Your score and record appear next to your name when someone ' + (role === 'client' ? 'gets your invitation' : 'invites you') + ', and on every contract page. It\'s worked out from your history on Holdfast, so it can\'t be edited by anyone.</p></div></div>' +
          '<div class="sec"><h2>Your record</h2></div><div class="statgrid">' + stats.map(function (x) { return '<div class="stat"><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div></div>'; }).join('') + '</div>' +
          '<div class="cols" style="margin-top:28px"><div class="panel"><h3 style="margin-bottom:6px">How your score is worked out</h3><div class="formula">' +
          lines.map(function (l, i) { var v = l[1]; return '<div><span>' + esc(l[0]) + '</span><b class="' + (i === 0 ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : 'muted') + '">' + (i === 0 ? v : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v)) + '</b></div>'; }).join('') +
          '<div><span><b>Total</b>' + (total > 100 || total < 0 ? ' <span class="muted small">(kept between 0 and 100)</span>' : '') + '</span><b>' + (isNew ? 'appears after your first activity' : score) + '</b></div></div></div>' +
          '<div class="panel"><h3 style="margin-bottom:10px">How to raise it</h3><ul style="margin:0;padding-left:18px;display:grid;gap:8px" class="small">' + tips.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div></div>') +
      '<div class="sec"><h2>Appearance</h2></div><div class="panel tight"><div class="row">' +
      [['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['auto', 'auto', 'Match my device']].map(function (t) { return '<button class="btn" data-theme-set="' + t[0] + '">' + ic(t[1]) + t[2] + '</button>'; }).join('') +
      '</div><p class="help" style="margin-top:10px">Dark mode uses dark grey and softer colours, not pure black, to reduce eye strain.</p></div>';
    $$('#content [data-theme-set]').forEach(function (b) { b.onclick = function () { Theme.set(b.getAttribute('data-theme-set')); }; });
    Theme.apply();
  }


  /* ---------------- email links: verify, reset, forgot; demo mailbox ---------------- */
  function plainPage(inner) {
    if (demoTimer) clearInterval(demoTimer);
    $('#app').innerHTML = navbar('auth') + '<main class="authpage"><div class="auth" style="max-width:480px;margin:0 auto">' + inner + '</div></main>' + footer();
    bindNavbar(); window.scrollTo(0, 0);
  }
  function errBox(msg) { return '<div class="err" role="alert">' + ic('alert') + '<span>' + esc(msg) + '</span></div>'; }
  function finishVerify(t) {
    history.replaceState(null, '', location.pathname + '#');
    setMeta('Confirm your email', 'Confirming your email address for Holdfast.');
    plainPage('<h1 style="font-size:28px" role="status">Confirming your email…</h1>');
    Api.call('POST', '/api/verify', { token: t }).then(function (r) {
      plainPage('<h1 style="font-size:28px">' + ic('check') + ' Email confirmed</h1><p class="muted">' + esc(r.email) + ' is confirmed. You can create and accept contracts now.</p><a class="btn primary block" href="#' + (Api.token ? '' : 'login') + '">' + (Api.token ? 'Go to my contracts' : 'Log in') + '</a>');
    }).catch(function (e) {
      plainPage('<h1 style="font-size:28px">That link didn\'t work</h1>' + errBox(e.message) + '<p class="muted small">Links work once and expire after 48 hours. Log in and choose "Resend link" to get a new one.</p><a class="btn block" href="#">Continue</a>');
    });
  }
  function renderForgot() {
    plainPage('<h1 style="font-size:28px">Reset your password</h1><p class="muted">Enter your account\'s email. If it\'s registered, we\'ll send a link that works for 1 hour.</p>' +
      '<form id="fgform" novalidate><div class="field"><label for="fg-email">Email</label><input id="fg-email" name="email" type="email" autocomplete="email"></div><button class="btn primary block">Send reset link</button><div class="aerr" aria-live="assertive"></div></form>' +
      '<p class="small" style="margin-top:14px"><a href="#login">Back to log in</a></p>');
    setMeta('Reset your password', 'Get a link by email to choose a new Holdfast password.');
    $('#fg-email').focus();
    $('#fgform').onsubmit = function (e) {
      e.preventDefault();
      var em = e.target.email.value.trim();
      $('.aerr').innerHTML = '';
      if (!validate(e.target, [[e.target.email, isEmail, 'Enter your email address, like name@example.com']])) return;
      var fb = $('#fgform .btn.primary'); busy(fb, true);
      Api.call('POST', '/api/password/forgot', { email: em }).then(function () {
        plainPage('<h1 style="font-size:28px">' + ic('mail') + ' Check your email</h1><p class="muted">If ' + esc(em) + ' has a Holdfast account, a reset link is on its way. It works for 1 hour.</p>' +
          (Api.flags.demo && Api.flags.mail === 'outbox' ? '<a class="btn primary block" href="#outbox">Open the demo mailbox</a>' : '') + '<p class="small" style="margin-top:14px"><a href="#login">Back to log in</a></p>');
      }).catch(function (er) { busy(fb, false); $('.aerr').innerHTML = errBox(er.message); });
    };
  }
  function renderReset(t) {
    plainPage('<h1 style="font-size:28px">Choose a new password</h1><p class="muted">You\'ll be signed out on every device, then you can log in with the new password.</p>' +
      '<form id="rsform" novalidate><div class="field"><label for="rs-pw">New password</label><input id="rs-pw" name="password" type="password" autocomplete="new-password"><div class="help">At least 8 characters. Avoid common passwords.</div></div>' +
      '<div class="field"><label for="rs-pw2">Type it again</label><input id="rs-pw2" name="password2" type="password" autocomplete="new-password"></div><button class="btn primary block">Save new password</button><div class="aerr" aria-live="assertive"></div></form>');
    setMeta('Choose a new password', 'Set a new password for your Holdfast account.');
    $('#rs-pw').focus();
    $('#rsform').onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      $('.aerr').innerHTML = '';
      if (!validate(f, [[f.password, function (v) { return v.length >= 8; }, 'Use at least 8 characters'], [f.password2, function (v) { return v === f.password.value; }, 'The two passwords don\'t match']])) return;
      var rb = $('#rsform .btn.primary'); busy(rb, true);
      Api.call('POST', '/api/password/reset', { token: t, password: f.password.value }).then(function () {
        Api.setToken(null); history.replaceState(null, '', location.pathname + '#login'); renderAuth('login'); toast('Password changed. Log in with your new password.');
      }).catch(function (er) { busy(rb, false); showFormError(f, $('.aerr'), er.message, { password: f.password }); });
    };
  }
  function linkify(text) {
    return esc(text).replace(/(https?:\/\/[^\s<]+|\/#[a-z0-9-]+)/gi, function (u) { return '<a href="' + u + '">' + u + '</a>'; });
  }
  function renderOutbox() {
    if (!Api.flags.demo) { go('#'); return; }
    setMeta('Demo mailbox', 'Emails sent by the Holdfast demo appear here instead of being delivered.');
    plainPage('<h1 style="font-size:28px">Demo mailbox</h1><p class="muted">In demo mode, emails aren\'t sent. They appear here instead, so you can click the links.</p><div id="mbox"><div class="skel" style="height:80px"></div></div>');
    $('.auth').style.maxWidth = '720px';
    Api.call('GET', '/api/dev/mailbox').then(function (r) {
      $('#mbox').innerHTML = r.emails.length ? r.emails.map(function (m) {
        return '<div class="panel" style="margin-top:12px"><div class="row between"><b>' + esc(m.subject) + '</b><span class="tiny muted">' + fmtDate(m.at) + '</span></div><div class="tiny muted">To ' + esc(m.to) + '</div><div class="small" style="white-space:pre-wrap;margin-top:10px">' + linkify(m.text) + '</div></div>';
      }).join('') : '<p class="muted">No emails yet.</p>';
    }).catch(function (e) { $('#mbox').innerHTML = errBox(e.message); });
  }

  /* ---------------- settings ---------------- */
  function challengeCode() {
    return new Promise(function(resolve,reject){
      var d=document.createElement('dialog');
      d.className='panel otp';
      d.innerHTML='<form method="dialog"><h2>Confirm this action</h2><label>Fresh authenticator or recovery code<input name="otp" autocomplete="one-time-code" required></label><div class="row"><button value="ok" class="btn primary">Confirm</button><button class="btn" formnovalidate>Cancel</button></div></form>';
      document.body.appendChild(d);
      d.onclose=()=>{var value=$('input',d).value.trim(); d.remove(); if(value && d.returnValue==='ok') resolve(value); else reject(Error('Confirmation cancelled'));};
      d.showModal();
    });
  }
  function supportsKeys(){
    return window.isSecureContext && window.PublicKeyCredential?.parseCreationOptionsFromJSON && window.PublicKeyCredential?.parseRequestOptionsFromJSON && window.PublicKeyCredential.prototype.toJSON;
  }
  async function passkey(register,password,otp){
    var path='/api/auth/key/';
    var r=await Api.call('POST',path+(register?'register':'login'),{password});
    var response=register
      ? await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(r.options)})
      : await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(r.options)});
    return Api.call('POST',path+(register?'save':'verify'),{id:r.id,response:response.toJSON(),otp});
  }
  function securityPanel(u) {
    var s=S.me.security;
    if(!s) return '';
    var setup=s.mfa?'<p>Authenticator enabled · '+s.remaining+' recovery codes left</p>'+(u.role==='admin'?'':'<button class="btn" data-security="remove-mfa">Remove authenticator</button>'):
      s.enabled?'<button class="btn" data-security="setup-mfa">Set up authenticator</button>':'<p>Authenticator setup requires server configuration.</p>';
    var key=s.passkey?'<button class="btn" data-security="remove-key">Remove passkey</button>':supportsKeys()?'<button class="btn" data-security="register">Add passkey</button>':'<p>Use a compatible browser over HTTPS to add a passkey.</p>';
    return '<section class="panel"><h2>Account security</h2><p>New browser sign-ins trigger alerts. A fresh code confirms sensitive actions when an authenticator is enabled.</p>'+
      (u.role==='admin'&&!s.mfa?'<p>Set up an authenticator to access administration.</p>':'')+
      (!u.emailVerified||!u.hasPassword?'<p>Verify your email and set a password to manage sign-in options.</p>':'<div class="row">'+setup+key+'</div>')+'</section>';
  }
  function manageSecurity(b) {
    var op=b.dataset.security;
    modal({title:b.textContent,body:'<label>Current password<input name="password" type="password" autocomplete="current-password"></label>',confirm:'Continue',onConfirm:async f=>{
      var password=f.password.value;
      if(op==='register') await passkey(true,password);
      else {
        var result=await Api.call('POST','/api/account/'+op,{password});
        if(op==='setup-mfa'){
          setTimeout(()=>modal({title:'Connect your authenticator',sub:'Enter this setup key manually in your authenticator app, then enter the six digits below within two minutes.',
            body:'<code style="overflow-wrap:anywhere">'+esc(result.secret)+'</code><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code"></label>',confirm:'Enable',onConfirm:async form=>{
              var response=await Api.call('POST','/api/account/confirm-mfa',{password,id:result.id,code:form.code.value.trim()});
              setTimeout(()=>{route();modal({title:'Save your recovery codes',sub:'Store these privately. Each can be used once in place of an authenticator code. This is the only time they are shown.',
                body:'<pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+response.recovery.map(esc).join('\n')+'</pre>'});},0);
            }}),0);
          return;
        }
      }
      route();return 'Security settings updated';
    }});
  }
  function renderSettings() {
    skeleton();
    Promise.all([Api.call('GET', '/api/account/sessions'), Api.call('GET', '/api/account/prefs'), Api.call('GET', '/api/account/blocks')]).then(function (res) {
      var u = S.me.user, sessions = res[0].sessions, prefs = res[1].email, blocked = res[2].blocked;
      var PREFS = [['invite', 'Invitations and new contracts'], ['deadline', 'Deadlines and reminders'], ['dispute', 'Disputes'], ['message', 'New messages'], ['activity', 'Other contract activity']];
      function device(ua) {
        ua = ua || '';
        var b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
        var o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
        return b + (o ? ' on ' + o : '');
      }
      $('#content').innerHTML = '<h1>Settings</h1>' +
        '<div class="settings">' + securityPanel(u) +
        '<section class="panel"><h2>Profile</h2><form id="st-name" class="row" style="flex-wrap:nowrap;align-items:flex-end"><div class="field" style="flex:1;margin:0"><label for="st-n">Name</label><input id="st-n" name="name" value="' + esc(u.name) + '" autocomplete="name"></div><button class="btn">Save</button></form></section>' +
        '<section class="panel"><h2>Email</h2><p class="small muted" style="margin-top:0">Now: <b style="color:var(--ink)">' + esc(u.email) + '</b> ' + (u.emailVerified ? '<span class="chip paid">' + ic('check') + 'Confirmed</span>' : '<span class="chip signal">Not confirmed</span>') +
          (u.pendingEmail ? '<br>Waiting for you to confirm <b>' + esc(u.pendingEmail) + '</b>.' : '') + '</p>' +
          (u.hasPassword ? '<form id="st-email"><div class="mb-grid"><div class="field"><label for="st-e">New email</label><input id="st-e" name="email" type="email" autocomplete="email"></div><div class="field"><label for="st-ep">Your password</label><input id="st-ep" name="password" type="password" autocomplete="current-password"></div></div><button class="btn">Send confirmation link</button><p class="help">We\'ll switch your account to the new email after you click the link we send there.</p></form>'
            : '<p class="small muted">Set a password below before changing your email.</p>') + '</section>' +
        '<section class="panel"><h2>' + (u.hasPassword ? 'Password' : 'Set a password') + '</h2>' + (!u.hasPassword ? '<p class="small muted" style="margin-top:0">You sign in with Google. Add a password to also sign in with your email.</p>' : '') +
          '<form id="st-pw"><div class="mb-grid">' + (u.hasPassword ? '<div class="field"><label for="st-cur">Current password</label><input id="st-cur" name="current" type="password" autocomplete="current-password"></div>' : '') +
          '<div class="field"><label for="st-new">New password</label><input id="st-new" name="password" type="password" autocomplete="new-password"></div></div><button class="btn">' + (u.hasPassword ? 'Change password' : 'Set password') + '</button><p class="help">At least 8 characters. Other devices are signed out when it changes.</p></form></section>' +
        '<section class="panel"><h2>Email notifications</h2><p class="small muted" style="margin-top:0">Every update also appears under Notifications in the app. Emails are grouped, so you get at most one every few minutes.</p>' +
          (u.emailVerified ? '' : '<p class="small neg">Emails start once your address is confirmed.</p>') +
          '<form id="st-prefs">' + PREFS.map(function (p) { return '<label class="check"><input type="checkbox" name="' + p[0] + '"' + (prefs[p[0]] ? ' checked' : '') + '>' + p[1] + '</label>'; }).join('') + '</form></section>' +
        '<section class="panel"><h2>Where you\'re signed in</h2><div class="sessions">' + sessions.map(function (x) {
          return '<div class="sess"><div><b>' + esc(device(x.ua)) + '</b>' + (x.current ? ' <span class="chip vault">This device</span>' : '') + '<div class="tiny muted">Last active ' + fmtDate(x.lastSeen) + (x.ip ? ', from ' + esc(x.ip) : '') + '. Signed in ' + fmtDay(x.created) + '.</div></div>' +
            (x.current ? '' : '<button class="btn sm quiet" data-revoke="' + esc(x.id) + '">Sign out</button>') + '</div>';
        }).join('') + '</div>' + (sessions.length > 1 ? '<button class="btn sm" data-others>Sign out everywhere else</button>' : '') + '</section>' +
        '<section class="panel"><h2>Blocked people</h2>' + (blocked.length ? blocked.map(function (b) { return '<div class="sess"><b>' + esc(b.name) + '</b><button class="btn sm quiet" data-unblock="' + b.id + '" data-name="' + esc(b.name) + '">Unblock</button></div>'; }).join('') : '<p class="small muted" style="margin:0">Nobody. You can block someone from a contract page or their profile.</p>') + '</section>' +
        '<section class="panel"><h2>Your data</h2><p class="small muted" style="margin-top:0">Download everything Holdfast holds about you: your account, contracts, payments, notifications and reviews.</p><button class="btn" data-mydata>' + ic('download') + 'Download my data</button></section>' +
        '<section class="panel"><h2>Privacy and cookies</h2><p class="small muted" style="margin-top:0">Read what Holdfast keeps about you and the rules for using it, or change your answer to the cookie notice.</p>' +
        '<div class="row" style="gap:8px"><a class="btn" href="/privacy">Privacy policy</a><a class="btn" href="/terms">Terms of use</a><button class="btn" data-cookieprefs>Cookie settings</button></div></section>' +
        '<section class="panel dangerzone"><h2>Delete account</h2><p class="small muted" style="margin-top:0">Your name and email are removed. Contract records stay for the other side, so they can prove what happened. You need to finish or cancel open contracts first.</p><button class="btn danger" data-delete>Delete my account</button></section>' +
        '</div>';
      $$('[data-security]').forEach(b=>b.onclick=()=>manageSecurity(b));
      function form(id, fn) { var f = $(id); if (f) f.onsubmit = function (e) { e.preventDefault(); var b = $('button', f); busy(b, true); Promise.resolve(fn(f)).then(function (msg) { if (msg) toast(msg); return loadMe().then(function () { shell('settings'); renderSettings(); }); }).catch(function (er) { busy(b, false); toast(er.message, true); }); }; }
      form('#st-name', function (f) { return Api.call('POST', '/api/account/profile', { name: f.name.value }).then(function () { return 'Name saved'; }); });
      form('#st-email', function (f) { return Api.call('POST', '/api/account/email', { email: f.email.value, password: f.password.value }).then(function () { return 'Check ' + f.email.value + ' for a confirmation link'; }); });
      form('#st-pw', function (f) { return Api.call('POST', '/api/account/password', { current: f.current ? f.current.value : '', password: f.password.value }).then(function () { return 'Password saved. Other devices were signed out.'; }); });
      $$('#st-prefs input').forEach(function (cb) {
        cb.onchange = function () {
          var body = { email: {} }; body.email[cb.name] = cb.checked;
          Api.call('POST', '/api/account/prefs', body).then(function () { toast('Saved'); }).catch(function (e) { cb.checked = !cb.checked; toast(e.message, true); });
        };
      });
      $$('[data-revoke]').forEach(function (b) { b.onclick = function () { Api.call('POST', '/api/account/sessions/revoke', { id: b.getAttribute('data-revoke') }).then(function () { toast('Signed out that device'); renderSettings(); }).catch(function (e) { toast(e.message, true); }); }; });
      var ob = $('[data-others]'); if (ob) ob.onclick = function () { Api.call('POST', '/api/account/logout-others').then(function () { toast('Signed out everywhere else'); renderSettings(); }).catch(function (e) { toast(e.message, true); }); };
      $$('[data-unblock]').forEach(function (b) { b.onclick = function () { blockToggle(b.getAttribute('data-unblock'), b.getAttribute('data-name'), true).then(renderSettings); }; });
      $('[data-mydata]').onclick = function () { Api.download('/api/account/export.json', 'holdfast-my-data.json', function () { return Api.call('GET', '/api/account/export'); }).catch(function (e) { toast(e.message, true); }); };
      $('[data-delete]').onclick = function () {
        modal({
          title: 'Delete your account?', confirm: 'Delete my account', danger: true, sub: 'This can\'t be undone.',
          body: (u.hasPassword ? '<div class="field"><label for="del-pw">Your password</label><input id="del-pw" name="password" type="password" autocomplete="current-password"></div>' : '') +
            '<div class="field"><label for="del-c">Type DELETE to confirm</label><input id="del-c" name="confirm" autocomplete="off"></div>',
          onConfirm: function (f) {
            return Api.call('POST', '/api/account/delete', { password: f.password ? f.password.value : '', confirm: f.confirm.value }).then(function () { Api.setToken(null); Live.stop(); location.hash = ''; route(); return 'Your account was deleted'; });
          }
        });
      };
    }).catch(function (e) { $('#content').innerHTML = errBox(e.message); });
  }

  /* ---------------- someone's public profile ---------------- */
  function renderPerson(id) {
    skeleton();
    Api.call('GET', '/api/users/' + id).then(function (r) {
      var p = r.user, mine = p.id === S.me.user.id, rv = p.reviews || [];
      setMeta(p.name, APP_DESC);
      $('#content').innerHTML = '<div class="crumbs"><a href="#">Contracts</a> / ' + esc(p.name) + '</div>' +
        '<div class="prof-head"><span class="av lg ' + p.role + '">' + initials(p.name) + '</span><div><h1>' + esc(p.name) + '</h1>' +
        '<div class="row" style="gap:8px;margin-top:6px"><span class="chip vault">' + esc(p.role[0].toUpperCase() + p.role.slice(1)) + '</span>' + trust(p) +
        (p.reviewCount ? '<span class="small">' + starsHtml(Math.round(p.stars)) + ' ' + p.stars + ' from ' + p.reviewCount + ' review' + (p.reviewCount > 1 ? 's' : '') + '</span>' : '') + '</div>' +
        (p.frozen ? '<div class="banner-line danger" style="margin-top:10px">' + ic('alert') + '<span>This account is suspended.</span></div>' : '') + '</div></div>' +
        (mine ? '<p class="muted">This is how other people see you.</p>' : '<div class="row" style="margin-top:4px"><button class="btn sm" data-rep>' + ic('flag') + 'Report</button><button class="btn sm quiet" data-blk>' + (p.blockedByMe ? 'Unblock' : 'Block') + '</button></div>') +
        '<div class="sec"><h2>Reviews</h2></div>' + (rv.length ? '<div class="panel">' + rv.map(function (x) { return '<div class="review">' + starsHtml(x.stars) + '<div><b>' + esc(x.byName) + '</b> <span class="muted small">' + fmtDay(x.at) + (x.contractTitle ? ', ' + esc(x.contractTitle) : '') + '</span>' + (x.text ? '<p style="margin:4px 0 0">' + esc(x.text) + '</p>' : '') + '</div></div>'; }).join('') + '</div>'
          : '<p class="muted">No reviews yet. Reviews appear after a contract ends.</p>');
      var rb = $('[data-rep]'); if (rb) rb.onclick = function () { reportModal({ userId: p.id }, p.name); };
      var bb = $('[data-blk]'); if (bb) bb.onclick = function () { blockToggle(p.id, p.name, p.blockedByMe).then(function () { renderPerson(id); }); };
    }).catch(function (e) { $('#content').innerHTML = errBox(e.message); });
  }

  /* ---------------- admin console ---------------- */
  function renderAdmin(searching) {
    if (!S.me.isAdmin) { go('#'); return; }
    if (!searching) skeleton();
    var tab = S.adminTab || 'reports', request=++adminRequest;
    var query='?page='+(S.adminPage||1)+(tab==='users'?'&q='+encodeURIComponent(S.adminQ||''):'');
    Promise.all([Api.call('GET', '/api/admin/stats'), Api.call('GET','/api/admin/'+tab+query)]).then(function (res) {
      if (request!==adminRequest) return;
      var focus=searching && document.activeElement===$('#aqi');
      var st = res[0], d = res[1], body = '';
      if (tab === 'reports') body = d.reports.length ? d.reports.map(function (x) {
        return '<div class="arow"><div><b>' + esc(x.reason.replace(/-/g, ' ')) + '</b> <span class="chip ' + (x.status === 'open' ? 'signal' : 'paid') + '">' + x.status + '</span><div class="small">' + esc(x.details || 'No details') + '</div>' +
          '<div class="tiny muted">From ' + esc(x.byName) + (x.userName ? ' about ' + esc(x.userName) : '') + (x.contractTitle ? ', contract "' + esc(x.contractTitle) + '"' : '') + ', ' + fmtDate(x.at) + (x.resolution ? '. Outcome: ' + esc(x.resolution) : '') + '</div></div>' +
          '<div class="row" style="gap:6px">' + (x.contractId ? '<a class="btn sm quiet" href="#ac-' + x.contractId + '">Contract</a>' : '') + (x.userId ? '<button class="btn sm quiet" data-freeze="' + x.userId + '" data-name="' + esc(x.userName) + '">Suspend user</button>' : '') +
          (x.status === 'open' ? '<button class="btn sm" data-resolve="' + x.id + '">Resolve</button>' : '') + '</div></div>';
      }).join('') : '<p class="muted">No reports.</p>';
      if (tab === 'users') body = '<form class="searchbox" id="aq" role="search" style="margin-bottom:12px"><label class="sr" for="aqi">Search users</label>' + ic('search') + '<input id="aqi" name="q" placeholder="Name or email" value="' + esc(S.adminQ || '') + '"></form>' +
        d.users.map(function (x) {
          return '<div class="arow"><div><b>' + esc(x.name) + '</b> <span class="chip">' + x.role + '</span>' + (x.frozen ? ' <span class="chip danger">Suspended</span>' : '') + (x.emailVerified ? '' : ' <span class="chip signal">Unconfirmed email</span>') +
            '<div class="tiny muted">' + esc(x.email) + ', joined ' + fmtDay(x.createdAt) + (x.frozen ? '. Reason: ' + esc(x.frozen.reason) : '') + '</div></div><div class="row" style="gap:6px"><a class="btn sm quiet" href="#u-' + x.id + '">Profile</a>' +
            (x.id === S.me.user.id ? '' : x.frozen ? '<button class="btn sm" data-unfreeze="' + x.id + '">Lift suspension</button>' : '<button class="btn sm quiet" data-freeze="' + x.id + '" data-name="' + esc(x.name) + '">Suspend</button>') + '</div></div>';
        }).join('');
      if(tab==='users' && !d.users.length) body+='<p class="muted" role="status">No matching people. Try a shorter name or email.</p>';
      if (tab === 'visits') {
        var most = Math.max.apply(null, d.days.map(function (x) { return x.total; }).concat([1]));
        var total30 = d.days.reduce(function (n, x) { return n + x.total; }, 0);
        body = '<p class="small muted" style="margin-top:0">' + (Api.mode === 'local' ? 'The browser demo doesn\'t count visits. The full version counts them here.'
          : 'Page visits from people who chose "Allow" on the cookie notice. Nothing about the visitor is stored, only the page and the day. Counts are kept for ' + d.keptDays + ' days, and each day runs on UTC time.') + '</p>' +
          (total30 ? '<div class="tscroll"><table class="vtable"><caption class="sr">Visits per day, last 30 days</caption><thead><tr><th scope="col">Day</th><th scope="col">Visits</th><th scope="col">Most opened</th></tr></thead><tbody>' + d.days.map(function (x) {
            var top = Object.keys(x.pages).sort(function (a, b) { return x.pages[b] - x.pages[a]; }).slice(0, 3).map(function (k) { return esc(k) + ' ' + x.pages[k]; }).join(', ');
            return '<tr><th scope="row">' + fmtDay(Date.parse(x.day + 'T12:00:00Z')) + '</th><td>' + (x.total ? '<span class="vbar" style="width:' + Math.round(x.total / most * 120) + 'px"></span>' : '') + x.total + '</td><td class="muted">' + (top || 'None') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="muted">No visits counted in the last 30 days.</p>');
      }
      if (tab === 'disputes') body = d.disputes.length ? d.disputes.map(function (x) {
        return '<div class="arow"><div><b>' + esc(x.contractTitle) + '</b>, ' + esc(x.milestone) + ' <span class="money">' + rs(x.amount) + '</span> <span class="chip ' + (x.stage === 'resolved' ? 'paid' : 'danger') + '">' + x.stage + '</span>' +
          '<div class="small">"' + esc(x.reason) + '"</div><div class="tiny muted">' + esc(x.client) + ' and ' + esc(x.freelancer) + ', opened ' + fmtDate(x.openedAt) + (x.stage === 'jury' ? ', jury: ' + esc(x.jurors.join(', ') || 'waiting for arbitrators') + ', ' + x.votes + ' votes' : '') + (x.outcome ? ', settled at ' + x.outcome.freelancerPct + '% to the freelancer' : '') + '</div></div>' +
          '<a class="btn sm quiet" href="#ac-' + x.contractId + '">Open</a></div>';
      }).join('') : '<p class="muted">No disputes.</p>';
      if (d.pages>1) body+='<div class="pager"><button class="btn sm" data-apage="'+(d.page-1)+'" '+(d.page<=1?'disabled':'')+'>Previous</button><span>Page '+d.page+' of '+d.pages+'</span><button class="btn sm" data-apage="'+(d.page+1)+'" '+(d.page>=d.pages?'disabled':'')+'>Next</button></div>';
      $('#content').innerHTML = '<h1>Admin</h1><div class="summary">' + [['People', st.users], ['Contracts running', st.activeContracts], ['In escrow', rs(st.escrowHeld)], ['Open disputes', st.openDisputes], ['Open reports', st.openReports], ['Suspended', st.frozen], ['Visits, last 7 days', st.visits7 || 0]].concat(st.latency ? [['API p95',st.latency.p95Ms==null?'—':st.latency.p95Ms+' ms']] : []).map(function (x) { return '<div><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div></div>'; }).join('') + '</div>' +
        '<div class="panel" style="margin-top:24px"><div class="tabs" role="tablist">' + [['reports', 'Reports'], ['disputes', 'Disputes'], ['users', 'People'], ['visits', 'Visits']].map(function (t) { return '<button role="tab" aria-selected="' + (t[0] === tab) + '" class="' + (t[0] === tab ? 'on' : '') + '" data-atab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' + body + '</div>';
      $$('[data-atab]').forEach(function (b) { b.onclick = function () { S.adminPage=1; S.adminTab = b.getAttribute('data-atab'); renderAdmin(); }; });
      $$('[data-apage]').forEach(b=>b.onclick=()=>{S.adminPage=Number(b.dataset.apage);renderAdmin();});
      var aq=$('#aq'), timer;
      if(aq) {
        if(focus) aq.q.focus({preventScroll:true});
        function search() {
          if(!aq.isConnected) return;
          S.adminPage=1; S.adminQ=aq.q.value; renderAdmin(true);
        }
        aq.q.oninput=()=>{adminRequest++; clearTimeout(timer);timer=setTimeout(search,300);};
        aq.onsubmit=e=>{e.preventDefault();clearTimeout(timer);search();};
      }
      $$('[data-resolve]').forEach(function (b) {
        b.onclick = function () { modal({ title: 'Resolve this report', confirm: 'Mark resolved', body: '<div class="field"><label for="rs-n">What did you do? <span class="help">(the reporter is told)</span></label><textarea id="rs-n" name="note"></textarea></div>', onConfirm: function (f) { return Api.call('POST', '/api/admin/reports/' + b.getAttribute('data-resolve') + '/resolve', { note: f.note.value }).then(function () { renderAdmin(); return 'Report resolved'; }); } }); };
      });
      $$('[data-freeze]').forEach(function (b) {
        b.onclick = function () { modal({ title: 'Suspend ' + b.getAttribute('data-name') + '?', confirm: 'Suspend', danger: true, sub: 'They\'re signed out and can\'t log in. Their contracts keep their money in escrow.', body: '<div class="field"><label for="fz-r">Reason <span class="help">(they\'ll see it)</span></label><input id="fz-r" name="reason"></div>', onConfirm: function (f) { return Api.call('POST', '/api/admin/users/' + b.getAttribute('data-freeze') + '/freeze', { reason: f.reason.value }).then(function () { renderAdmin(); return 'Account suspended'; }); } }); };
      });
      $$('[data-unfreeze]').forEach(function (b) { b.onclick = function () { Api.call('POST', '/api/admin/users/' + b.getAttribute('data-unfreeze') + '/unfreeze').then(function () { toast('Suspension lifted'); renderAdmin(); }).catch(function (e) { toast(e.message, true); }); }; });
    }).catch(function (e) { if(request!==adminRequest) return; $('#content').innerHTML = errBox(e.message); });
  }

  /* ---------------- live updates: redraw when something changes for you ---------------- */
  function softRefresh() {
    if (!Api.token || $('.overlay') || $('.drawer') || location.hash === '#new' || location.hash === '#settings') return;
    if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.id !== 'cq') return;
    var y = window.scrollY; route(); setTimeout(function () { window.scrollTo(0, y); }, 50);
  }
  var Live = {
    es: null, t: null,
    start: function () {
      if (Api.mode !== 'server' || this.es || !window.EventSource) return;
      var self = this;
      this.es = new EventSource('/api/events');
      this.es.addEventListener('change', function () { self.changed(); });
      this.es.onerror = function () { if (self.es && self.es.readyState === 2) { self.es = null; if (Api.token) setTimeout(function () { self.start(); }, 10000); } };
    },
    stop: function () { if (this.es) { this.es.close(); this.es = null; } },
    changed: function () { clearTimeout(this.t); this.t = setTimeout(softRefresh, 300); }
  };

  /* ---------------- start ---------------- */

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-skip]') : null;
    if (!t) return;
    e.preventDefault();
    var main = $('main');
    if (main) { main.setAttribute('tabindex', '-1'); main.focus(); }
  });
  Api.init().then(function () {
    window.addEventListener('hashchange', route);
    renderBanner(); route();
    setInterval(softRefresh, 60000);
  }, function () {
    $('#app').innerHTML = '<main class="authpage"><div class="auth" role="alert"><h1>Holdfast is temporarily unavailable</h1>' +
      '<p>We could not connect to your account. Please try again shortly.</p><button class="btn primary" id="retry-server">Try again</button></div></main>';
    $('#retry-server').onclick = function () { location.reload(); };
  });
})();
