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
      // same moon and sun icons as the app, and a label that says what a press will do
      var ICON = {
        moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
      };
      var paint = function () {
        var dark = document.documentElement.getAttribute('data-theme') === 'dark';
        var label = 'Switch to ' + (dark ? 'light' : 'dark') + ' mode';
        tb.setAttribute('aria-label', label); tb.setAttribute('title', label);
        tb.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (dark ? ICON.sun : ICON.moon) + '</svg>';
      };
      if (tb) {
        paint();
        tb.onclick = function () {
          var dark = document.documentElement.getAttribute('data-theme') === 'dark';
          set('hf-theme', dark ? 'light' : 'dark');
          document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
          paint();
        };
      }
      track(document.body.getAttribute('data-page') || 'other');
    }
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
