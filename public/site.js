/*
 * Shared by every page: the cookie notice, anonymous visit counts, and small helpers for the
 * standalone pages (privacy, terms, page not found).
 *
 * Visits are counted only after the visitor chooses "Allow", and never when the browser sends
 * Do Not Track or Global Privacy Control. No cookie, IP address or ID is involved.
 */
(function () {
  'use strict';
  var KEY = 'hf-consent';   // 'all' or 'essential'
  var mem = {};
  function get(k) { try { var v = localStorage.getItem(k); return v == null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } }
  function set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* private mode: remembered for this page only */ } }
  function meta(name) {
    var el = document.querySelector('meta[name="' + name + '"]');
    var v = el ? String(el.getAttribute('content') || '') : '';
    return v.charAt(0) === '%' ? '' : v;   // not filled in: the page was opened without the server or the build step
  }

  var mode = meta('hf-analytics');          // 'server' (our own counter), 'vercel' (Vercel Web Analytics) or off
  if (mode !== 'server' && mode !== 'vercel') mode = '';
  var optedOut = navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  var lastPage = null, pending = null, vercelLoaded = false;

  function track(page) {
    if (!mode || optedOut || !page) return;
    if (get(KEY) !== 'all') { pending = page; return; }
    if (page === lastPage) return;
    lastPage = page;
    if (mode === 'server') {
      try {
        fetch('/api/visit', { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json', 'X-Holdfast': '1' }, body: JSON.stringify({ page: page }) }).catch(function () {});
      } catch (e) { /* counting visits must never break a page */ }
    } else if (!vercelLoaded) {
      vercelLoaded = true;
      var s = document.createElement('script');
      s.defer = true; s.src = '/_vercel/insights/script.js';
      document.head.appendChild(s);
    }
  }

  /* ---------------- cookie notice ---------------- */
  function closeNotice() {
    var el = document.getElementById('cookiebar');
    if (el) el.remove();
    document.body.classList.remove('has-cookiebar');
  }
  function openNotice() {
    closeNotice();
    var canCount = !!mode && !optedOut;
    var bar = document.createElement('div');
    bar.id = 'cookiebar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Cookie notice');
    bar.innerHTML = '<div class="cookie-in"><p>' +
      (canCount
        ? 'Holdfast stores only what it needs to keep you signed in. If you allow it, we also count page visits, without tracking cookies or ads.'
        : 'Holdfast stores only what it needs to keep you signed in and remember your settings. It uses no tracking cookies and no ads.') +
      ' <a href="/privacy">Privacy policy</a></p><div class="cookie-btns">' +
      (canCount ? '<button type="button" class="btn" data-consent="essential">Essential only</button><button type="button" class="btn primary" data-consent="all">Allow</button>'
        : '<button type="button" class="btn primary" data-consent="essential">OK</button>') +
      '</div></div>';
    document.body.appendChild(bar);
    document.body.classList.add('has-cookiebar');
    Array.prototype.forEach.call(bar.querySelectorAll('[data-consent]'), function (b) {
      b.onclick = function () {
        set(KEY, b.getAttribute('data-consent'));
        closeNotice();
        if (get(KEY) === 'all' && pending) { var p = pending; pending = null; track(p); }
      };
    });
  }

  window.HFSite = {
    track: track,
    openCookieNotice: openNotice,
    contactEmail: meta('hf-contact')
  };

  function start() {
    if (!get(KEY)) openNotice();
    // "Cookie settings" links anywhere on the page (the app adds its own after it draws)
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-cookieprefs]') : null;
      if (t) { e.preventDefault(); openNotice(); }
    });
    // standalone pages: theme button and one visit
    if (!document.getElementById('app')) {
      var tb = document.querySelector('[data-themetoggle]');
      if (tb) tb.onclick = function () {
        var dark = document.documentElement.getAttribute('data-theme') === 'dark';
        set('hf-theme', dark ? 'light' : 'dark');
        document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
      };
      track(document.body.getAttribute('data-page') || 'other');
    }
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
