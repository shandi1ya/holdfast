/*
 * Holdfast core — the rules engine.
 *
 * This one file holds every rule of the system: contracts, milestones,
 * escrow, the freelancer's deposit, auto-release, inactivity, disputes,
 * reputation and the tamper-evident activity log.
 *
 * The same file runs in two places:
 *   - on the server (server/index.js), which saves data to SQLite
 *   - in the browser (demo mode), which saves data to localStorage
 *
 * Everything talks to it through one function:  app.handle(method, path, body, token)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrustCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 86400000;
  var NEGOTIATION_DAYS = 5; // a dispute stuck in negotiation this long goes to the automated review

  /* ---------------- SHA-256 (pure JS, used for the hash-chained log) ---------------- */
  var SHA_K = [], SHA_H = [];
  (function () {
    var n = 2, i = 0;
    function isPrime(x) { for (var f = 2; f * f <= x; f++) if (x % f === 0) return false; return true; }
    function frac(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
    while (i < 64) {
      if (isPrime(n)) { if (i < 8) SHA_H[i] = frac(Math.pow(n, 1 / 2)); SHA_K[i] = frac(Math.pow(n, 1 / 3)); i++; }
      n++;
    }
  })();

  function sha256(str) {
    var s = unescape(encodeURIComponent(String(str)));
    var bytes = [], i;
    for (i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
      (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var H = SHA_H.slice(), W = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (i = 0; i < 16; i++) {
        W[i] = (bytes[off + 4 * i] << 24) | (bytes[off + 4 * i + 1] << 16) | (bytes[off + 4 * i + 2] << 8) | bytes[off + 4 * i + 3];
      }
      for (i = 16; i < 64; i++) {
        var w15 = W[i - 15], w2 = W[i - 2];
        var s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
        var s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[i] + W[i]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) out += ('00000000' + (H[i] >>> 0).toString(16)).slice(-8);
    return out;
  }

  function emptyStore() {
    return { version: 2, users: {}, sessions: {}, contracts: {}, files: {}, notifications: [], txns: [], clock: { offsetMs: 0 }, seq: 0, reports: {}, tokens: {}, emailQueue: {}, oauthPending: {}, outbox: [], visits: {} };
  }

  // the most-used passwords (from public breach lists); anything on this list, or one of these plus a few digits, is refused
  var COMMON_PW = ('password passw0rd password1 password12 password123 12345678 123456789 1234567890 11111111 00000000 qwertyui qwerty123 qwertyuiop ' +
    'iloveyou iloveyou1 sunshine princess football baseball welcome welcome1 admin admin123 administrator letmein monkey dragon master shadow ' +
    'superman batman trustno1 abc12345 abcd1234 abcdefgh 1q2w3e4r 1qaz2wsx zaq12wsx asdfghjk asdfasdf qazwsxedc starwars whatever freedom ' +
    'michael charlie jennifer jordan23 harley hunter ranger buster soccer hockey killer pepper ginger cheese computer internet samsung ' +
    'india123 india@123 bharat krishna ganesh hanuman sairam omsairam mumbai delhi bangalore cricket sachin dhoni virat kohli ' +
    'pass1234 changeme secret secret123 login123 test1234 testtest p@ssw0rd p@ssword default lovely loveyou mylove babygirl').split(' ');
  function ApiError(status, message) { this.status = status; this.message = message; }

  /* ================================================================================== */
  function createApp(store, deps) {
    deps = deps || {};
    var randomId = deps.randomId || function () {
      return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
    };
    var hashPassword = deps.hashPassword || function (pw, salt) {
      var h = salt + ':' + pw;
      for (var i = 0; i < 300; i++) h = sha256(h);
      return h;
    };
    var maxFileBytes = deps.maxFileBytes || 2 * 1024 * 1024;
    var DEMO = deps.demo !== false;                  // demo clock, demo accounts, demo mailbox
    var PRACTICE = deps.practiceMoney !== false;     // "add practice money" button (until real payments exist)
    var adminEmails = (deps.adminEmails || []).map(function (e) { return String(e).trim().toLowerCase(); }).filter(Boolean);
    var SESSION_IDLE = 30 * DAY, SESSION_MAX = 90 * DAY;
    var LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;
    var FREE_MAIL = ['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aol.com', 'zoho.com', 'demo.in'];
    ['reports', 'tokens', 'emailQueue', 'oauthPending', 'visits'].forEach(function (k) { if (!store[k]) store[k] = {}; });
    // Lookups by id must never reach JavaScript's built-in object properties ("__proto__", "constructor"…),
    // so every collection is a plain dictionary with no prototype.
    ['users', 'sessions', 'contracts', 'files', 'reports', 'tokens', 'emailQueue', 'oauthPending', 'visits'].forEach(function (k) {
      if (Object.getPrototypeOf(store[k]) !== null) Object.setPrototypeOf(store[k], null);
    });
    if (!store.outbox) store.outbox = [];
    // old-style sessions (token -> userId) are dropped: everyone signs in again once
    Object.keys(store.sessions).forEach(function (k) { if (typeof store.sessions[k] !== 'object') delete store.sessions[k]; });
    function realNow() { return Date.now(); }
    function link(hash) { return (deps.publicUrl || '') + '/#' + hash; }
    function emit(ids) { if (deps.onChange && ids) deps.onChange(ids.filter(Boolean)); }

    function now() { return Date.now() + (store.clock.offsetMs || 0); }
    function nextId(prefix) { store.seq = (store.seq || 0) + 1; return prefix + store.seq.toString(36) + 'x' + randomId().replace(/[^a-z0-9]/gi, '').slice(0, 5); }
    function fail(status, msg) { throw new ApiError(status, msg); }
    // compares two strings in constant time, so response timing can't reveal how close a guess was
    var safeEqual = deps.safeEqual || function (a, b) {
      a = String(a); b = String(b);
      var d = a.length ^ b.length;
      for (var i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
      return d === 0;
    };
    // An admin must be on the ADMIN_EMAILS list (or be the demo admin) AND have confirmed that email.
    // So signing up with an admin's address before they do gets you nothing.
    function isAdmin(u) {
      return !!(u && u.role === 'admin' && (!deps.requireAdminMfa || u.mfa) && u.emailVerified && !u.frozen && !u.deleted &&
        (adminEmails.indexOf(u.email) >= 0 || (DEMO && /@demo\.in$/.test(u.email))));
    }
    var DUMMY_SALT = 's2$dummy-salt-for-timing';
    function checkPass(u, pw, ctx) {
      if (deps.asyncPasswords) return !!(ctx.credentials && ctx.credentials.matches(u,pw));
      // unknown email: still do the slow hash, so the response time doesn't reveal which emails have accounts
      if (!u || !u.pass) { hashPassword(String(pw || ''), DUMMY_SALT); return false; }
      return safeEqual(hashPassword(String(pw || ''), u.salt), u.pass);
    }
    // At most one email of each kind per account every 2 minutes, and 6 a day (stops mail-bombing someone's inbox)
    function mailAllowed(u, kind) {
      var t = realNow(), log = (u.mailLog = u.mailLog || {}), list = (log[kind] || []).filter(function (x) { return x > t - DAY; });
      if (list.length && list[list.length - 1] > t - 2 * 60 * 1000) return false;
      if (list.length >= 6) return false;
      list.push(t); log[kind] = list; return true;
    }
    function need(cond, msg, status) { if (!cond) fail(status || 400, msg); }
    function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 2000); }
    function int(v) {
      if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) v=Number(v);
      return Number.isSafeInteger(v) ? v : NaN;
    }
    function money(n) { return '₹' + Number(n).toLocaleString('en-IN'); }

    /* ---------------- small helpers ---------------- */
    var PREF_KEYS = ['invite', 'deadline', 'dispute', 'message', 'activity'];
    function prefs(u) { var p = u.prefs || {}; var out = {}; PREF_KEYS.forEach(function (k) { out[k] = p[k] !== false; }); return out; }
    function categorize(text) {
      if (/security|new device/i.test(text)) return 'security';
      if (/payment|released|funded|deposit/i.test(text) && !/reminder|warning/i.test(text)) return 'payment';
      if (/invited you|take over/i.test(text)) return 'invite';
      if (/dispute|jury|settlement/i.test(text)) return 'dispute';
      if (/message from/i.test(text)) return 'message';
      if (/reminder|warning|heartbeat|past its due|auto-release|released automatically|quiet|waiting on|inactiv|removed/i.test(text)) return 'deadline';
      return 'activity';
    }
    function notify(userId, text, contractId, cat) {
      if (!userId) return;
      var u = store.users[userId];
      if (!u || u.deleted) return;
      store.notifications.push({ id: nextId('n'), userId: userId, text: text, category: cat || categorize(text), contractId: contractId || null, at: now(), read: false });
      if (store.notifications.length > 5000) store.notifications.splice(0, store.notifications.length - 5000);
      cat = cat || categorize(text);
      if ((prefs(u)[cat] || (cat === 'payment' && prefs(u).activity)) && u.emailVerified) {
        (store.emailQueue[userId] = store.emailQueue[userId] || []).push({ text: text, contractId: contractId || null, at: realNow() });
      }
      emit([userId]);
    }
    // Emails go out through deps.sendEmail (the server's SMTP mailer) or into the outbox (demo mailbox / server log).
    function sendMail(to, subject, text) {
      var msg = { id: nextId('e'), to: to, subject: subject, text: text, at: realNow() };
      if (deps.sendEmail) { try { deps.sendEmail(msg); } catch (e) { /* the server logs mail errors */ } }
      if (!deps.sendEmail || DEMO) { store.outbox.push(msg); if (store.outbox.length > 300) store.outbox.splice(0, store.outbox.length - 300); }
      return msg;
    }
    // One email per person per minute at most: everything new since the last one, in a single digest.
    function flushEmails() {
      var sent = 0;
      Object.keys(store.emailQueue).forEach(function (uid) {
        var q = store.emailQueue[uid], u = store.users[uid];
        delete store.emailQueue[uid];
        if (!u || u.deleted || !q || !q.length) return;
        var lines = q.map(function (n) { return '• ' + n.text + (n.contractId ? '\n  ' + link('c-' + n.contractId) : ''); });
        sendMail(u.email, q.length === 1 ? 'Holdfast: ' + q[0].text.slice(0, 80) : 'Holdfast: ' + q.length + ' updates on your contracts',
          'Hi ' + u.name.split(' ')[0] + ',\n\n' + lines.join('\n\n') + '\n\nOpen Holdfast: ' + link('') + '\n\nYou can change which emails you get in Settings: ' + link('settings'));
        sent++;
      });
      return sent;
    }
    function txn(userId, amount, reason, contractId) {
      var u = store.users[userId];
      if (!u) return;
      u.wallet = (u.wallet || 0) + amount;
      need(Number.isSafeInteger(u.wallet) && u.wallet >= 0, 'Invalid wallet balance');
      store.txns.push({ id: nextId('t'), userId: userId, amount: amount, postings: [{ account: 'wallet:' + userId, amount: amount }, { account: contractId ? 'contract:' + contractId : 'practice:issuance', amount: -amount }], reason: reason, contractId: contractId || null, at: now(), balance: u.wallet });
    }
    function log(c, actorId, type, detail) {
      var prev = c.log.length ? c.log[c.log.length - 1].hash : 'GENESIS';
      var entry = { seq: c.log.length + 1, at: now(), actor: actorId || 'system', type: type, detail: detail || '' };
      entry.prevHash = prev;
      entry.hash = sha256(prev + '|' + JSON.stringify([entry.seq, entry.at, entry.actor, entry.type, entry.detail]));
      c.log.push(entry);
    }
    function userName(id) { var u = store.users[id]; return u ? u.name : (id === 'system' ? 'System' : 'Unknown'); }
    function roleOf(c, user) {
      if (!user) return null;
      if (c.clientId === user.id) return 'client';
      if (c.freelancerId === user.id) return 'freelancer';
      if (c.status === 'invited' && !c.freelancerId && c.invitedEmail === user.email && user.role === 'freelancer') return 'invitee';
      if (approvedJuror(user) && c.milestones.some(function (m) { return m.dispute && ((m.dispute.jurors || []).indexOf(user.id) >= 0 || m.dispute.votes.some(function (v) { return v.by === user.id; })); })) return 'juror';
      if (c.previousFreelancers.indexOf(user.id) >= 0) return 'former';
      return null;
    }
    function touch(c, role) {
      if (role !== 'client' && role !== 'freelancer') return;
      c.lastActive[role] = now();
      if (role === 'freelancer') { c.warnedFreelancer = false; c.graceWarned = false; }
      if (role === 'client') c.warnedClient = false;
    }
    function canPause(c) {
      return c.milestones.some(isWorking) && !c.milestones.some(function (m) { return ['disputed', 'submitted'].includes(m.status); });
    }
    function isWorking(m) { return m.status === 'funded' || m.status === 'revision'; }
    // When did it become the client's turn to fund? (their last action, or the last payout, whichever is later)
    function clientTurnSince(c) {
      var last = c.lastActive.client || 0;
      c.milestones.forEach(function (m) { if (m.releasedAt && m.releasedAt > last) last = m.releasedAt; });
      return last;
    }
    function totalOf(c) { return c.milestones.filter(m=>!m.removedByChange).reduce(function (s, m) { return s + m.amount; }, 0); }
    function escrowHeld(c) {
      return c.milestones.reduce(function (s, m) {
        return s + ((m.status === 'funded' || m.status === 'revision' || m.status === 'submitted' || m.status === 'disputed') ? m.amount : 0);
      }, 0);
    }
    function findMilestone(c, id) {
      var m = c.milestones.filter(function (x) { return x.id === id; })[0];
      need(m, 'Milestone not found', 404);
      return m;
    }
    function ownFile(user, fileId) {
      if (!fileId) return null;
      var f = store.files[fileId];
      need(f && f.ownerId === user.id, 'You can only attach files you uploaded');
      return fileId;
    }

    /* ---------------- money movements ---------------- */
    function release(c, m, auto) {
      txn(m.deliveredBy || c.freelancerId, m.amount, (auto ? 'Auto-released: ' : 'Payment released: ') + m.title, c.id);
      m.status = 'released';
      m.releasedAt = now();
      m.autoReleased = !!auto;
      m.checklist.forEach(function (it) { it.confirmed = true; });
      log(c, auto ? 'system' : c.clientId, auto ? 'auto_release' : 'release',
        m.title + ' — ' + money(m.amount) + (auto ? ' released automatically: client did not respond within ' + c.terms.reviewDays + ' days' : ' approved and released'));
      notify(m.deliveredBy || c.freelancerId, (auto ? 'Auto-released ' : 'Payment released ') + money(m.amount) + ' for "' + m.title + '"', c.id);
      if (auto) notify(c.clientId, 'Review window ended — ' + money(m.amount) + ' for "' + m.title + '" was released automatically', c.id);
      checkComplete(c);
    }

    function returnStake(c, reason) {
      if (c.stake.status === 'pending') c.stake.status = 'none';
      if (c.stake.status === 'held') {
        txn(c.stake.holderId, c.stake.amount, 'Deposit returned: ' + c.title, c.id);
        c.stake.status = 'returned';
        log(c, 'system', 'stake_returned', money(c.stake.amount) + ' deposit returned to ' + userName(c.stake.holderId) + (reason ? ' (' + reason + ')' : ''));
      }
    }

    function checkComplete(c) {
      var done = c.milestones.every(function (m) { return m.status === 'released' || m.status === 'resolved' || m.status === 'cancelled'; });
      if (!done) return;
      var anyCancelled = c.milestones.some(function (m) { return m.status === 'cancelled' && !m.removedByChange; });
      if (c.status === 'active' || c.status === 'needs_freelancer') {
        c.changeRequest = null;
        c.status = anyCancelled ? 'ended_early' : 'completed';
        c.endedAt = now();
        returnStake(c, 'contract finished');
        log(c, 'system', 'contract_' + c.status, anyCancelled ? 'Contract ended early by agreement' : 'All milestones complete');
        notify(c.clientId, 'Contract "' + c.title + '" is ' + (anyCancelled ? 'closed' : 'complete'), c.id);
        notify(c.freelancerId, 'Contract "' + c.title + '" is ' + (anyCancelled ? 'closed' : 'complete'), c.id);
      }
    }

    function abandon(c, reason) {
      var fid = c.freelancerId;
      var working = c.milestones.filter(isWorking);
      var refunded = 0;
      working.forEach(function (m) {
        txn(c.clientId, m.amount, 'Refund (freelancer left): ' + m.title, c.id);
        refunded += m.amount;
        m.status = 'unfunded'; m.fundedAt = null; m.dueAt = null; m.revisionsUsed = 0; m.overdueNotified = false;
      });
      var forfeited = false;
      if (c.stake.status === 'held') {
        if (working.length || reason === 'inactive') {
          txn(c.clientId, c.stake.amount, 'Freelancer deposit forfeited to you: ' + c.title, c.id);
          c.stake.status = 'forfeited';
          forfeited = true;
        } else {
          returnStake(c, 'left before any funded work');
        }
      }
      c.abandonments.push({ freelancerId: fid, at: now(), reason: reason, forfeited: forfeited, refunded: refunded });
      if (c.stake.status==='pending') c.stake.status='none';
      c.changeRequest = null; c.previousFreelancers.push(fid);
      c.freelancerId = null;
      c.status = 'needs_freelancer';
      log(c, reason === 'inactive' ? 'system' : fid, 'freelancer_left',
        userName(fid) + (reason === 'inactive' ? ' was inactive for ' + (c.terms.inactivityDays+(c.terms.graceDays||0)) + ' days and was removed' : ' withdrew from the contract') +
        (refunded ? '. ' + money(refunded) + ' escrow refunded to client' : '') + (forfeited ? '. ' + money(c.stake.amount) + ' deposit forfeited to client' : ''));
      notify(c.clientId, userName(fid) + (reason === 'inactive' ? ' went inactive' : ' withdrew') + ' on "' + c.title + '". Your escrow' + (forfeited ? ' and their deposit' : '') + ' came back to you. You can reassign the work — the handover pack stays.', c.id);
      notify(fid, 'You were removed from "' + c.title + '"' + (forfeited ? ' and your deposit was forfeited' : ''), c.id);
    }

    function resolveDispute(c, m, pct, how) {
      pct = Math.max(0, Math.min(100, Math.round(pct)));
      var toFreelancer = Math.round(m.amount * pct / 100);
      var toClient = m.amount - toFreelancer;
      if (toFreelancer) txn(m.deliveredBy || c.freelancerId, toFreelancer, 'Dispute settlement (' + pct + '%): ' + m.title, c.id);
      if (toClient) txn(c.clientId, toClient, 'Dispute refund (' + (100 - pct) + '%): ' + m.title, c.id);
      m.status = 'resolved';
      m.releasedAt = now();
      m.fullUnlocked = pct >= 50;
      m.dispute.stage = 'resolved';
      m.dispute.outcome = { freelancerPct: pct, how: how, at: now(), toFreelancer: toFreelancer, toClient: toClient };
      log(c, 'system', 'dispute_resolved', m.title + ' — ' + how + ': ' + pct + '% (' + money(toFreelancer) + ') to freelancer, ' + money(toClient) + ' refunded to client');
      notify(c.clientId, 'Dispute on "' + m.title + '" resolved (' + how + '): ' + money(toClient) + ' back to you', c.id);
      notify(m.deliveredBy || c.freelancerId, 'Dispute on "' + m.title + '" resolved (' + how + '): ' + money(toFreelancer) + ' to you', c.id);
      checkComplete(c);
    }

    /* ---------------- automated evidence review (rule-based, explainable) ---------------- */
    function automatedReview(c, m) {
      var score = 50, findings = [];
      function add(delta, text) { score += delta; findings.push({ delta: delta, text: text }); }
      var subs = m.submissions || [];
      if (subs.length) add(20, 'Work was formally submitted ' + subs.length + ' time(s) with every checklist item marked done');
      else add(-20, 'No submission exists for this milestone');
      if (subs.length) {
        if (m.onTime) add(10, 'First submission was on time');
        else add(-10, 'First submission was after the due date');
      }
      var last = subs[subs.length - 1];
      if (last && last.fullFileId) add(10, 'A full deliverable file is held in escrow (locked until payment)');
      else if (last && last.link) add(5, 'A deliverable link was provided');
      var cks = c.checkins.filter(function (k) { return k.milestoneId === m.id; }).length;
      if (cks >= 3) add(10, cks + ' progress check-ins logged during this milestone');
      else if (cks >= 1) add(5, cks + ' progress check-in(s) logged');
      else add(-5, 'No progress check-ins logged');
      if (m.revisionsUsed > 0 && subs.length > m.revisionsUsed) add(5, 'Freelancer resubmitted after each of the ' + m.revisionsUsed + ' revision request(s)');
      if (m.revisionsUsed >= m.revisionsAllowed && m.revisionsAllowed > 0) findings.push({ delta: 0, text: 'All ' + m.revisionsAllowed + ' agreed revision rounds were used' });
      var props = m.dispute.proposals;
      var lastC = null, lastF = null;
      props.forEach(function (p) { if (p.role === 'client') lastC = p.freelancerPct; else lastF = p.freelancerPct; });
      var base = Math.max(0, Math.min(100, score));
      var rec = base;
      if (lastC != null && lastF != null) {
        var mid = (lastC + lastF) / 2;
        rec = (base + mid) / 2;
        findings.push({ delta: 0, text: 'Blended with the midpoint of both sides\' last offers (' + Math.round(mid) + '%)' });
      }
      rec = Math.max(0, Math.min(100, Math.round(rec / 5) * 5));
      return { recommendedPct: rec, findings: findings, at: now(), acceptedBy: {} };
    }

    /* ---------------- reputation ---------------- */
    // One lazy index per synchronous GET. Never share it with a later request.
    var readIndex;
    function related(id) {
      if (!readIndex) return Object.values(store.contracts);
      if (!readIndex.byUser) {
        var byUser = readIndex.byUser = new Map();
        Object.values(store.contracts).forEach(function (c) {
          var ids = new Set([c.clientId,c.freelancerId]);
          c.abandonments.forEach(a=>ids.add(a.freelancerId));
          c.milestones.forEach(function (m) {
            ids.add(m.deliveredBy);
            if (m.dispute) m.dispute.votes.forEach(v=>ids.add(v.by));
          });
          (c.reviews || []).forEach(r=>ids.add(r.for));
          ids.forEach(function (key) {
            if (!key) return;
            if (!byUser.has(key)) byUser.set(key,[]);
            byUser.get(key).push(c);
          });
        });
      }
      return readIndex.byUser.get(id) || [];
    }
    function reputation(userId) {
      var u = store.users[userId];
      if (!u) return null;
      if (readIndex && readIndex.rep.has(userId)) return readIndex.rep.get(userId);
      var r = { role: u.role, completed: 0, isNew: true };
      var list = related(userId);
      if (u.role === 'freelancer') {
        var submitted = 0, onTime = 0, lost = 0, earned = 0, abandons = 0, disputes = 0;
        list.forEach(function (c) {
          c.abandonments.forEach(function (a) { if (a.freelancerId === userId) abandons++; });
          if (c.status === 'completed' && c.freelancerId === userId) r.completed++;
          c.milestones.forEach(function (m) {
            if (m.deliveredBy !== userId) return;
            if (m.submissions && m.submissions.length) { submitted++; if (m.onTime) onTime++; }
            if (m.status === 'released') earned += m.amount;
            if (m.status === 'resolved' && m.dispute && m.dispute.outcome) {
              disputes++;
              earned += m.dispute.outcome.toFreelancer;
              if (m.dispute.outcome.freelancerPct < 40) lost++;
            }
          });
        });
        r.onTimeRate = submitted ? Math.round(onTime / submitted * 100) : null;
        r.abandonments = abandons; r.disputes = disputes; r.disputesLost = lost; r.earned = earned; r.delivered = submitted; r.onTime = onTime;
        r.isNew = !submitted && !abandons && !r.completed;
        var s = 70 + Math.min(25, r.completed * 5) - abandons * 25 - lost * 10;
        if (r.onTimeRate != null) s += (r.onTimeRate - 50) / 5;
        r.score = Math.max(0, Math.min(100, Math.round(s)));
        r.depositWaived = r.completed >= 3 && abandons === 0;
      } else if (u.role === 'client') {
        var approvals = 0, approveMs = 0, autos = 0, lostC = 0, ghosts = 0, owed = 0, cancels = 0, paid = 0, dC = 0;
        list.forEach(function (c) {
          if (c.clientId !== userId) return;
          if (c.status === 'completed') r.completed++;
          if (c.status === 'cancelled') cancels++;
          if (c.status === 'ended_client_unresponsive') { ghosts++; owed += c.owedByClient || 0; }
          c.milestones.forEach(function (m) {
            if (m.status === 'released') {
              paid += m.amount;
              if (m.autoReleased) autos++; else { approvals++; approveMs += (m.releasedAt - m.submittedAt); }
            }
            if (m.status === 'resolved' && m.dispute && m.dispute.outcome) {
              dC++;
              paid += m.dispute.outcome.toFreelancer;
              if (m.dispute.outcome.freelancerPct > 60) lostC++;
            }
          });
        });
        r.avgApproveDays = approvals ? Math.round(approveMs / approvals / DAY * 10) / 10 : null;
        r.autoReleases = autos; r.ghostedContracts = ghosts; r.owed = owed; r.cancellations = cancels; r.paid = paid; r.disputes = dC; r.disputesLost = lostC;
        r.isNew = !approvals && !autos && !ghosts && !r.completed && !dC;
        var sc = 70 + Math.min(25, r.completed * 5) - autos * 8 - lostC * 10 - ghosts * 20 - (owed > 0 ? 10 : 0);
        if (r.avgApproveDays != null && r.avgApproveDays <= 2) sc += 5;
        r.score = Math.max(0, Math.min(100, Math.round(sc)));
      } else {
        var votes = 0;
        list.forEach(function (c) { c.milestones.forEach(function (m) { if (m.dispute) m.dispute.votes.forEach(function (v) { if (v.by === userId) votes++; }); }); });
        r.casesJudged = votes; r.isNew = !votes; r.score = null;
      }
      if (readIndex) readIndex.rep.set(userId,r);
      return r;
    }

    function reviewsFor(id) {
      if (readIndex && readIndex.reviews.has(id)) return readIndex.reviews.get(id);
      var out = [];
      related(id).forEach(function (c) {
        (c.reviews || []).forEach(function (r) { if (r.for === id) out.push({ stars: r.stars, text: r.text, at: r.at, byName: userName(r.by), byRole: r.byRole }); });
      });
      if (readIndex) readIndex.reviews.set(id,out);
      return out.sort(function (a, b) { return b.at - a.at; });
    }
    function publicUser(id) {
      var u = store.users[id];
      if (!u) return null;
      var rv = reviewsFor(id);
      var avg = rv.length ? Math.round(rv.reduce(function (s, r) { return s + r.stars; }, 0) / rv.length * 10) / 10 : null;
      return { id: u.id, name: u.name, email: u.deleted ? '' : u.email, role: u.role, reputation: reputation(id), stars: avg, reviewCount: rv.length, deleted: !!u.deleted, frozen: !!u.frozen };
    }

    /* ---------------- the clock: everything time-based happens here ---------------- */
    function tick() {
      var t = now();
      if (store.oauthPending) Object.keys(store.oauthPending).forEach(function (k) { if (store.oauthPending[k].exp < Date.now()) delete store.oauthPending[k]; });
      Object.keys(store.tokens).forEach(function (k) { if (store.tokens[k].exp < realNow()) delete store.tokens[k]; });
      Object.keys(store.sessions).forEach(function (k) { var ss = store.sessions[k]; if (!ss || ss.exp < realNow()) delete store.sessions[k]; });
      Object.keys(store.contracts).forEach(function (k) {
        var c = store.contracts[k];
        c.milestones.forEach(function (m) {
          var d = m.dispute;
          if (d && d.stage === 'decision' && m.status === 'disputed' && t >= d.appealUntil) {
            resolveDispute(c, m, d.proposed, 'jury decision after the appeal window');
            return;
          }
          if (!d || d.stage !== 'jury' || m.status !== 'disputed') return;
          if (!d.jurors) d.jurors = [];
          d.jurors = d.jurors.filter(id=>approvedJuror(store.users[id]) || d.votes.some(v=>v.by===id));
          if (d.jurors.length < 3) fillJury(c, m);
          if (t >= d.juryDeadline) {
            const voters = d.votes.map(function (v) { return v.by; });
            var absent = d.jurors.filter(id=>!voters.includes(id));
            d.recused = d.recused || [];
            var excluded = d.recused.slice();
            d.recused.push(...absent);
            d.jurors = voters; d.juryDeadline = t + 7 * DAY;
            fillJury(c, m);
            d.recused = excluded;
            if (d.jurors.length < 3) fillJury(c,m);
            log(c, 'system', 'jury_timeout', 'Waiting for independent votes. No automatic settlement.');
            [c.clientId, c.freelancerId].forEach(function (id) { notify(id, 'Jury incomplete. Funds remain frozen for "' + m.title + '".', c.id, 'dispute'); });
          }
        });
      });
      Object.keys(store.contracts).forEach(function (k) {
        var c = store.contracts[k];
        if (['active', 'needs_freelancer'].indexOf(c.status) < 0) return;
        if (c.pause) {
          if (t < c.pause.until) return;
          delete c.pause;
          log(c, 'system', 'resumed', 'Agreed pause ended. Work resumed.');
          [c.clientId, c.freelancerId].forEach(function (id) { notify(id, 'Work resumed on "' + c.title + '"', c.id); });
        }
        var D = c.terms;
        c.milestones.forEach(function (m) {
          // 1. client ghosting protection: auto-release after the review window
          if (m.status === 'submitted' && t >= m.submittedAt + D.reviewDays * DAY) release(c, m, true);
          // 2. review reminder one day before auto-release
          if (m.status === 'submitted' && !m.reviewReminded && t >= m.submittedAt + (D.reviewDays - 1) * DAY) {
            m.reviewReminded = true;
            notify(c.clientId, 'Reminder: "' + m.title + '" auto-releases in less than 1 day unless you approve, request a revision or dispute', c.id);
          }
          // 3. negotiation that drags on escalates to the automated review
          if (m.status === 'disputed' && m.dispute.stage === 'negotiation' && t >= m.dispute.openedAt + NEGOTIATION_DAYS * DAY) {
            m.dispute.stage = 'review';
            m.dispute.review = automatedReview(c, m);
            log(c, 'system', 'dispute_escalated', m.title + ' — no agreement in ' + NEGOTIATION_DAYS + ' days, moved to automated evidence review');
            notify(c.clientId, 'Dispute on "' + m.title + '" moved to automated review', c.id);
            notify(c.freelancerId, 'Dispute on "' + m.title + '" moved to automated review', c.id);
          }
          // 4. overdue warning
          if (isWorking(m) && m.dueAt && t > m.dueAt && !m.overdueNotified) {
            m.overdueNotified = true;
            log(c, 'system', 'overdue', m.title + ' passed its due date');
            notify(c.clientId, '"' + m.title + '" is past its due date', c.id);
            notify(c.freelancerId, '"' + m.title + '" is past its due date — post a check-in to keep the client informed', c.id);
          }
        });
        if (c.status !== 'active') return;
        // 5. freelancer heartbeat: inactive with funded work → warning, then removal
        var working = c.milestones.filter(isWorking);
        if (c.freelancerId && working.length) {
          var since = Math.max(c.lastActive.freelancer || 0, Math.max.apply(null, working.map(function (m) { return m.fundedAt || 0; })));
          var idle = t - since;
          if (idle > (D.inactivityDays + (D.graceDays || 0)) * DAY) {
            abandon(c, 'inactive');
          } else if (idle > D.inactivityDays * DAY && !c.graceWarned) {
            c.graceWarned = true;
            notify(c.freelancerId, 'Final grace period on "' + c.title + '". Post a check-in before removal.', c.id, 'deadline');
          } else if (idle > D.inactivityDays / 2 * DAY && !c.warnedFreelancer) {
            c.warnedFreelancer = true;
            log(c, 'system', 'inactivity_warning', userName(c.freelancerId) + ' has been inactive for ' + Math.floor(idle / DAY) + ' days');
            notify(c.freelancerId, 'Heartbeat warning on "' + c.title + '": post a check-in within ' + Math.ceil((D.inactivityDays * DAY - idle) / DAY) + ' day(s) or you will be removed and lose your deposit', c.id);
            notify(c.clientId, userName(c.freelancerId) + ' has gone quiet on "' + c.title + '". They have been warned.', c.id);
          }
        }
        // 6. client heartbeat: nothing funded, work remaining, client quiet → reminder (freelancer may later end it)
        var unfunded = c.milestones.filter(function (m) { return m.status === 'unfunded'; });
        var busy = c.milestones.some(function (m) { return isWorking(m) || m.status === 'submitted' || m.status === 'disputed'; });
        if (!busy && unfunded.length && c.freelancerId) {
          var idleC = t - clientTurnSince(c);
          if (idleC > D.inactivityDays / 2 * DAY && !c.warnedClient) {
            c.warnedClient = true;
            log(c, 'system', 'client_inactivity_warning', 'Client has not funded the next milestone for ' + Math.floor(idleC / DAY) + ' days');
            notify(c.clientId, 'Your freelancer is waiting on "' + c.title + '". Fund the next milestone — after ' + D.inactivityDays + ' days of silence they can close the contract and claim the cancellation fee.', c.id);
          }
        }
      });
    }

    /* ---------------- contract view (what each person is allowed to see) ---------------- */
    function viewContract(c, user) {
      var role = roleOf(c, user);
      var t = now();
      var clientView = !['juror','freelancer'].includes(role) && !isAdmin(user);
      var out = JSON.parse(JSON.stringify(c));
      delete out.receipts; out.myRole = role;
      out.client = publicUser(c.clientId);
      out.freelancer = c.freelancerId ? publicUser(c.freelancerId) : null;
      out.total = totalOf(c);
      out.escrowHeld = escrowHeld(c);
      out.released = c.milestones.reduce(function (s, m) {
        return s + (m.status === 'released' ? m.amount : (m.status === 'resolved' ? m.dispute.outcome.toFreelancer : 0));
      }, 0);
      out.now = t;
      out.milestones.forEach(function (m) {
        var unlocked = m.status === 'released' || (m.status === 'resolved' && m.fullUnlocked);
        m.locked = !unlocked;
        (m.submissions || []).forEach(function (s) {
          s.previewFile = fileMeta(s.previewFileId);
          s.fullFile = fileMeta(s.fullFileId);
          if ((clientView || (role==='juror' && !(m.dispute?.jurors || []).includes(user.id)) || (role==='freelancer' && s.by && s.by!==user.id)) && !unlocked) { s.fullFile = s.fullFileId ? { locked: true, name: s.fullFile && s.fullFile.name } : null; s.fullFileId = null; s.link = s.link ? 'locked' : ''; }
        });
        if (m.status === 'submitted') m.autoReleaseAt = m.submittedAt + c.terms.reviewDays * DAY;
        if (m.dispute) {
          m.dispute.jurySize = (m.dispute.jurors || []).length;
          m.dispute.iVoted = m.dispute.votes.some(function (v) { return v.by === user.id; });
          m.dispute.iAmJuror = (m.dispute.jurors || []).indexOf(user.id) >= 0;
          m.dispute.required = DEMO ? Math.max(1, m.dispute.jurySize) : 3;
          m.dispute.votes = m.dispute.votes.map(function (v, i) {
            return ['decision','resolved'].includes(m.dispute.stage) ? { byName: 'Juror ' + (i + 1), freelancerPct: v.freelancerPct, note: v.note } : { received: true };
          });
          delete m.dispute.jurors; delete m.dispute.recused;   // jurors stay anonymous to the parties
        }
      });
      out.checkins.forEach(function (k) { k.byName = userName(k.by); k.file = fileMeta(k.fileId); });
      out.messages.forEach(function (k) { k.byName = userName(k.by); k.file = fileMeta(k.fileId); });
      out.agreements = (c.agreements || []).map(function (g) { return { name: userName(g.userId), role: g.role, at: g.at, hash: g.hash, version: g.version }; });
      out.termsHash = termsHash(c);
      if (c.changeRequest) { out.changeRequest = JSON.parse(JSON.stringify(c.changeRequest)); out.changeRequest.byName = userName(c.changeRequest.by); out.changeRequest.mine = c.changeRequest.by === user.id; }
      out.changes = (c.changes || []).map(function (x) { return { at: x.at, byName: userName(x.by), summary: x.summary, outcome: x.outcome }; });
      out.reviews = (c.reviews || []).map(function (r) { return { byName: userName(r.by), forName: userName(r.for), stars: r.stars, text: r.text, at: r.at, mine: r.by === user.id }; });
      out.canReview = (role === 'client' || role === 'freelancer') && CLOSED.indexOf(c.status) >= 0 && !!(role === 'client' ? c.freelancerId : c.clientId) && !(c.reviews || []).some(function (r) { return r.by === user.id; });
      out.readAt = c.readAt || {};
      out.blocked = !!(user.blocked && user.blocked.indexOf(role === 'client' ? c.freelancerId : c.clientId) >= 0);
      out.log.forEach(function (e) { e.actorName = userName(e.actor); });
      out.abandonments.forEach(function (a) { a.name = userName(a.freelancerId); });
      var working = c.milestones.filter(isWorking);
      if (c.status === 'active' && c.freelancerId && working.length) {
        var since = Math.max(c.lastActive.freelancer || 0, Math.max.apply(null, working.map(function (m) { return m.fundedAt || 0; })));
        out.freelancerDeadline = since + (c.terms.inactivityDays + (c.terms.graceDays || 0)) * DAY;
      }
      var busy = c.milestones.some(function (m) { return isWorking(m) || m.status === 'submitted' || m.status === 'disputed'; });
      var unfunded = c.milestones.filter(function (m) { return m.status === 'unfunded'; });
      if (c.status === 'active' && !busy && unfunded.length) {
        out.clientDeadline = clientTurnSince(c) + c.terms.inactivityDays * DAY;
        out.canEndGhosted = t > out.clientDeadline;
      }
      out.nextToFund = unfunded.length ? unfunded[0].id : null;
      delete out.warnedClient; delete out.warnedFreelancer;
      return out;
    }
    function fileMeta(id) {
      var f = id && store.files[id];
      return f ? { id: f.id, name: f.name, type: f.type, size: f.size } : null;
    }

    function canAccessFile(user, fileId) {
      var f = store.files[fileId];
      if (!f) return false;
      if (f.ownerId === user.id) return true;
      return Object.keys(store.contracts).some(function (k) {
        var c = store.contracts[k];
        var role = roleOf(c, user);
        if (!role || role === 'former' || role === 'invitee') return false;
        if (c.checkins.some(function (ck) { return ck.fileId === fileId; })) return true;
        if ((role === 'client' || role === 'freelancer' || role === 'juror') && c.messages.some(function (mm) { return mm.fileId === fileId; })) return true;
        return c.milestones.some(function (m) {
          return (m.submissions || []).some(function (s) {
            if (s.previewFileId === fileId) return true;
            if (s.fullFileId !== fileId) return false;
            if (role === 'juror') return (m.dispute?.jurors || []).includes(user.id);
            if (role === 'freelancer') return false;
            return m.status === 'released' || (m.status === 'resolved' && m.fullUnlocked);
          });
        });
      });
    }

    /* ================================== ACTIONS ================================== */
    var CLOSED = ['completed', 'ended_early', 'cancelled', 'declined', 'ended_client_unresponsive'];
    function buildMilestone(m, i) {
      need(m && typeof m==='object' && typeof m.title==='string' && m.title.trim().length<=120,'Use a milestone title of up to 120 characters');
      var t = str(m.title, 120); need(t, 'Milestone ' + (i + 1) + ' needs a title');
      var amt = int(m.amount); need(amt >= 1 && amt <= 10000000, 'Milestone ' + (i + 1) + ' needs an amount');
      var due = int(m.dueDays); need(due >= 1 && due <= 365, 'Milestone ' + (i + 1) + ': due in 1–365 days');
      var rev = m.revisionsAllowed == null ? 2 : int(m.revisionsAllowed); need(rev >= 0 && rev <= 10, 'Revisions must be 0–10');
      need(m.description==null || typeof m.description==='string' && m.description.trim().length<=1000,'Use up to 1,000 characters in the milestone description');
      need(typeof m.checklist==='string' || Array.isArray(m.checklist) || m.checklist==null,'Enter a checklist of text items');
      var criteria=Array.isArray(m.checklist)?m.checklist:String(m.checklist || '').split('\n');
      need(criteria.every(x=>typeof x==='string' && x.trim().length<=200),'Each acceptance criterion must have at most 200 characters');
      var items=criteria.map(x=>x.trim()).filter(Boolean);
      need(items.length<=15,'Use at most 15 acceptance criteria per milestone');
      need(items.length >= 1, 'Milestone ' + (i + 1) + ' needs at least one "done when" checklist item');
      return {
        id: 'm' + (i + 1) + '_' + randomId().replace(/[^a-z0-9]/gi, '').slice(0, 4), idx: i, title: t, description: str(m.description, 1000), amount: amt, dueDays: due,
        revisionsAllowed: rev, revisionsUsed: 0, checklist: items.slice(0, 15).map(function (x) { return { text: x, done: false, confirmed: false }; }),
        status: 'unfunded', fundedAt: null, dueAt: null, submittedAt: null, releasedAt: null, submissions: [], revisionNotes: [], dispute: null, deliveredBy: null
      };
    }
    // A fingerprint of exactly what was agreed: title, terms, and every milestone's price, deadline, revisions and checklist
    function termsHash(c) {
      return sha256(JSON.stringify([c.title, c.terms, c.milestones.filter(function (m) { return m.status !== 'cancelled' || !m.removedByChange; }).map(function (m) {
        return [m.title, m.amount, m.dueDays, m.revisionsAllowed, m.checklist.map(function (x) { return x.text; })];
      })]));
    }
    function agree(c, user, role, ctx) {
      c.agreements = c.agreements || [];
      c.termsVersion = c.termsVersion || 1;
      c.agreements.push({ userId: user.id, role: role, at: realNow(), hash: termsHash(c), version: c.termsVersion, ip: (ctx && ctx.ip) || null, ua: (ctx && ctx.ua ? String(ctx.ua).slice(0, 200) : null) });
    }
    function isBlocked(a, b) {
      var ua = store.users[a], ub = store.users[b];
      return !!(ua && ub && ((ua.blocked || []).indexOf(b) >= 0 || (ub.blocked || []).indexOf(a) >= 0));
    }
    function needVerified(user) { need(user.emailVerified, 'Please verify your email address first. We sent you a link; you can resend it from the banner at the top.', 403); }
    function createContract(user, b, ctx) {
      need(user.role === 'client', 'Only clients create contracts', 403);
      needVerified(user);
      need(typeof b.title==='string' && b.title.trim().length<=120,'Use a project title of up to 120 characters');
      need(b.description==null || typeof b.description==='string' && b.description.trim().length<=3000,'Use up to 3,000 characters in the description');
      need(typeof b.freelancerEmail==='string' && b.freelancerEmail.trim().length<=200,'Enter a valid freelancer email');
      var title = str(b.title, 120);
      need(title, 'Give the project a title');
      var email = str(b.freelancerEmail, 200).toLowerCase();
      need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Enter the freelancer\'s email');
      need(email !== user.email, 'You cannot hire yourself');
      var ms = Array.isArray(b.milestones) ? b.milestones : [];
      need(ms.length >= 1 && ms.length <= 12, 'Add between 1 and 12 milestones');
      var milestones = ms.map(function (m, i) { return buildMilestone(m, i); });
      var T = b.terms || {};
      function term(v, lo, hi, def, label) { var n = v == null ? def : int(v); need(n >= lo && n <= hi, label + ' must be ' + lo + '–' + hi); return n; }
      var terms = {
        proof: !DEMO || T.proof === true, graceDays: 1, depositOnFunding: true,
        stakePct: term(T.stakePct, 0, 30, 10, 'Freelancer deposit %'),
        reviewDays: term(T.reviewDays, 1, 30, 7, 'Review window'),
        inactivityDays: term(T.inactivityDays, 2, 60, 7, 'Inactivity limit'),
        cancelFeePct: term(T.cancelFeePct, 0, 50, 20, 'Cancellation fee %')
      };
      var c = {
        id: nextId('c'), title: title, description: str(b.description, 3000), clientId: user.id, freelancerId: null, invitedEmail: email,
        status: 'invited', terms: terms, milestones: milestones, stake: { amount: 0, status: 'none', holderId: null, waived: false },
        checkins: [], messages: [], log: [], lastActive: { client: now(), freelancer: 0 }, abandonments: [], previousFreelancers: [],
        createdAt: now(), endedAt: null, owedByClient: 0
      };
      c.stake.amount = Math.round(totalOf(c) * terms.stakePct / 100);
      var invitee = Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (u) { return u.email === email; })[0];
      need(!(invitee && isBlocked(user.id, invitee.id)), 'You can\'t invite this person.', 403);
      need(!(invitee && invitee.role !== 'freelancer'), 'That account isn\'t a freelancer account.');
      c.agreements = []; c.termsVersion = 1; c.changes = []; c.changeRequest = null; c.reviews = []; c.readAt = {};
      agree(c, user, 'client', ctx);
      store.contracts[c.id] = c;
      log(c, user.id, 'created', 'Contract created: ' + milestones.length + ' milestones, total ' + money(totalOf(c)) +
        '. Terms: deposit ' + terms.stakePct + '%, review window ' + terms.reviewDays + 'd, inactivity limit ' + terms.inactivityDays + 'd, cancellation fee ' + terms.cancelFeePct + '%');
      var f = Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (u) { return u.email === email; })[0];
      if (invitee) notify(invitee.id, user.name + ' invited you to "' + title + '" (' + money(totalOf(c)) + ')', c.id, 'invite');
      else sendMail(email, user.name + ' invited you to a contract on Holdfast', user.name + ' wants to hire you for "' + title + '" (' + money(totalOf(c)) + ', ' + milestones.length + ' milestone' + (milestones.length > 1 ? 's' : '') + ').\n\nEach milestone is paid into escrow before you start, so you never work unpaid.\n\nCreate your account with this email address to see the invitation: ' + link('signup'));
      return viewContract(c, user);
    }

    function act(user, c, b, ctx) {
      var role = roleOf(c, user);
      var a = b.action;
      need(role && role !== 'former', 'You are not part of this contract', 403);
      var m = b.milestoneId ? findMilestone(c, b.milestoneId) : null;
      function asClient() { need(role === 'client', 'Only the client can do this', 403); }
      function asFreelancer() { need(role === 'freelancer', 'Only the freelancer can do this', 403); }
      function asParty() { need(role === 'client' || role === 'freelancer', 'Only the client or freelancer can do this', 403); }
      function active() { need(c.status === 'active', 'The contract is not active'); }
      var other = role === 'client' ? c.freelancerId : c.clientId;

      if (c.pause && a !== 'message' && a !== 'markRead') fail(409, 'This project is paused until ' + new Date(c.pause.until).toISOString());
      switch (a) {
        case 'pin':
        case 'resolvePin': {
          asParty(); active();
          need(m && ['submitted', 'revision'].includes(m.status), 'Feedback is closed');
          var version = m.submissions.find(function (v) { return v.id && v.id === b.versionId; });
          need(version && version.previewFileId, 'Choose a preview version');
          if (a === 'pin') {
            var pinText = str(b.text, 600);
            need(pinText && version.pins.length < 100, 'Add a comment. Maximum 100 per version.');
            need([b.x,b.y].every(function (v) { return Number.isFinite(v) && v >= 0 && v <= 1; }) && Number.isInteger(b.page) && b.page > 0 && b.page <= 10000, 'Invalid position');
            version.pins.push({ id: nextId('pin'), x: b.x, y: b.y, page: b.page, text: pinText, by: user.id, at: now(), resolved: false });
          } else {
            var pin = version.pins.find(function (x) { return x.id === b.pinId; });
            need(pin && typeof b.resolved === 'boolean', 'Choose a comment');
            pin.resolved = b.resolved;
          }
          log(c, user.id, a, m.title + ' · ' + (a === 'pin' ? pinText : b.resolved ? 'Feedback resolved' : 'Feedback reopened'));
          notify(other, 'Feedback updated on "' + m.title + '"', c.id);
          break;
        }
        case 'appeal': {
          asParty();
          need(m && m.dispute && m.dispute.stage === 'decision' && !m.dispute.appeal, 'No decision to appeal');
          var decision = m.dispute;
          var grounds = str(b.reason, 1500); need(grounds, 'Explain why a second review is needed');
          decision.appeal = { at: now(), reason: grounds, proposed: decision.proposed, reasons: decision.votes.map(function (v) { return v.note; }) };
          if (DEMO && !findByEmail('appeal@demo.in')) {
            var reviewer=createUser('Sam Roy','appeal@demo.in','arbitrator',{emailVerified:true,appealsOnly:true});
            reviewer.salt='demo-appeal'; reviewer.pass=hashPassword('demo123',reviewer.salt);
          }
          decision.recused = (decision.recused || []).concat(decision.jurors);
          decision.jurors = []; decision.votes = []; decision.stage = 'jury'; decision.juryDeadline = now() + 7 * DAY;
          delete decision.appealUntil; delete decision.proposed;
          fillJury(c, m);
          log(c, user.id, 'appeal', 'Requested a separate review panel: ' + grounds);
          notify(other, 'Appeal filed on "' + m.title + '". Funds remain held.', c.id, 'dispute');
          break;
        }
        case 'accept': {
          need(role === 'invitee', 'This invitation is not for you', 403);
          needVerified(user);
          need(!isBlocked(user.id, c.clientId), 'You can\'t work with this client.', 403);
          need(b.agree === true, 'Tick "I agree to these terms" to accept the contract.');
          var rep = reputation(user.id);
          var amt = c.stake.amount;
          var waived = rep.depositWaived;
          if (amt > 0 && !waived) {
            need(user.wallet >= amt, 'You need ' + money(amt) + ' in your wallet for the deposit (you have ' + money(user.wallet) + ')');
            if (!c.terms.depositOnFunding) txn(user.id, -amt, 'Deposit held in escrow: ' + c.title, c.id);
            c.stake = { amount: amt, status: c.terms.depositOnFunding ? 'pending' : 'held', holderId: user.id, waived: false };
          } else {
            c.stake = { amount: 0, status: 'none', holderId: user.id, waived: waived && amt > 0 };
          }
          c.freelancerId = user.id;
          c.status = 'active';
          agree(c, user, 'freelancer', ctx);
          c.lastActive.freelancer = now();
          c.lastActive.client = now();
          log(c, user.id, 'accepted', user.name + ' accepted' + (c.stake.status === 'pending' ? '. Deposit due on first funding: ' + money(amt) : c.stake.status === 'held' ? ' and placed a ' + money(amt) + ' deposit in escrow' : (c.stake.waived ? ' (deposit waived — trusted freelancer)' : '')));
          notify(c.clientId, user.name + ' accepted "' + c.title + '". Fund the first milestone to start work.', c.id);
          break;
        }
        case 'decline': {
          need(role === 'invitee', 'This invitation is not for you', 403);
          log(c, user.id, 'declined', user.name + ' declined the invitation');
          c.status = c.previousFreelancers.length ? 'needs_freelancer' : 'declined';
          notify(c.clientId, user.name + ' declined "' + c.title + '"', c.id);
          break;
        }
        case 'fund': {
          asClient(); active();
          var target = c.milestones.filter(function (x) { return x.status === 'unfunded'; })[0];
          need(target, 'Nothing left to fund');
          if (m) need(m.id === target.id, 'Milestones are funded in order — fund "' + target.title + '" first');
          need(user.wallet >= target.amount, 'You need ' + money(target.amount) + ' in your wallet (you have ' + money(user.wallet) + '). Add funds first.');
          fundOne(c, target, user);
          break;
        }
        case 'submit': {
          asFreelancer(); need(m, 'Choose a milestone');
          need(c.status === 'active', 'The contract is not active');
          need(isWorking(m), m.status === 'unfunded' ? 'This milestone is not funded yet — never work on unfunded milestones' : 'This milestone cannot be submitted now');
          var checked = Array.isArray(b.checked) ? b.checked : [];
          need(m.checklist.every(function (_, i) { return checked.indexOf(i) >= 0; }), 'Tick every "done when" item before submitting — the checklist is what the client agreed to');
          var note = str(b.note, 3000); need(note, 'Describe what you are delivering');
          var sub = { at: now(), note: note, link: str(b.link, 500), previewFileId: ownFile(user, b.previewFileId), fullFileId: ownFile(user, b.fullFileId) };
          need(sub.previewFileId || sub.fullFileId || sub.link, 'Attach a preview, a deliverable file or a link');
          if (c.terms.proof) {
            need(sub.previewFileId && (sub.fullFileId || /^https:\/\/[^\s/]+/i.test(sub.link)), 'Include a reviewable preview and a final file or HTTPS delivery link.');
            if (sub.link) need(/^https:\/\/[^\s/]+/i.test(sub.link),'Use an HTTPS delivery link');
            need(sub.previewFileId !== sub.fullFileId, 'Use a separate preview file.');
            need(/^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)\b/.test(store.files[sub.previewFileId].type), 'Use an image, PDF or plain text preview.');
          }
          sub.by = user.id; sub.id = nextId('v'); sub.pins = [];
          m.checklist.forEach(function (it) { it.done = true; });
          if (!m.submissions.length) m.onTime = now() <= m.dueAt;
          m.submissions.push(sub);
          m.status = 'submitted'; m.submittedAt = now(); m.deliveredBy = user.id; m.reviewReminded = false;
          log(c, user.id, 'submitted', m.title + ' submitted (round ' + m.submissions.length + ')' + (sub.fullFileId ? '. Full deliverable locked in escrow' : ''));
          notify(c.clientId, user.name + ' submitted "' + m.title + '". You have ' + c.terms.reviewDays + ' days to approve, request a revision or dispute — after that it auto-releases.', c.id);
          break;
        }
        case 'approve': {
          asClient(); need(m && m.status === 'submitted', 'Nothing to approve');
          var next = c.milestones.slice(m.idx+1).find(x=>!x.removedByChange);
          var nextUnfunded = next && next.status === 'unfunded' && c.status === 'active';
          if (nextUnfunded) {
            if (b.fundNext) {
              need(user.wallet >= next.amount, 'You need ' + money(next.amount) + ' to fund the next milestone (you have ' + money(user.wallet) + ')');
              fundOne(c, next, user);
            } else if (b.endAfter) {
              var rest = c.milestones.filter(function (x) { return x.status === 'unfunded'; });
              var restTotal = rest.reduce(function (s, x) { return s + x.amount; }, 0);
              var fee = Math.round(restTotal * c.terms.cancelFeePct / 100);
              need(user.wallet >= fee, 'Ending early costs a ' + money(fee) + ' cancellation fee (you have ' + money(user.wallet) + ')');
              if (fee) txn(user.id, -fee, 'Cancellation fee: ' + c.title, c.id);
              if (fee) txn(c.freelancerId, fee, 'Cancellation fee received: ' + c.title, c.id);
              rest.forEach(function (x) { x.status = 'cancelled'; });
              log(c, user.id, 'ended_early', 'Client ended the contract after "' + m.title + '"; ' + rest.length + ' remaining milestone(s) cancelled, ' + money(fee) + ' cancellation fee paid');
              notify(c.freelancerId, user.name + ' is ending "' + c.title + '" after this milestone. You receive a ' + money(fee) + ' cancellation fee.', c.id);
            } else {
              fail(409, 'Rule: the next milestone must be funded before this payment is released, so the freelancer never works unpaid. Fund it, or end the contract here.');
            }
          }
          release(c, m, false);
          break;
        }
        case 'revise': {
          asClient(); need(m && m.status === 'submitted', 'Nothing to revise');
          need(m.revisionsUsed < m.revisionsAllowed, 'All ' + m.revisionsAllowed + ' agreed revision rounds are used. Approve the work or open a dispute.');
          var rn = str(b.note, 2000); need(rn, 'Explain what needs to change, referring to the checklist');
          m.revisionsUsed++;
          m.revisionNotes.push({ at: now(), note: rn });
          m.status = 'revision'; c.lastActive.freelancer = now(); c.warnedFreelancer = false; c.graceWarned = false;
          log(c, user.id, 'revision_requested', m.title + ' — revision ' + m.revisionsUsed + '/' + m.revisionsAllowed + ': ' + rn);
          notify(c.freelancerId, 'Revision requested on "' + m.title + '" (' + m.revisionsUsed + '/' + m.revisionsAllowed + ')', c.id);
          break;
        }
        case 'dispute': {
          asParty(); need(m && (m.status === 'submitted' || m.status === 'revision'), 'You can only dispute a milestone that has been submitted or is in revision');
          var reason = str(b.reason, 2000); need(reason, 'Explain the problem');
          m.statusBeforeDispute = m.status;
          m.status = 'disputed';
          m.dispute = { openedBy: user.id, openedByRole: role, reason: reason, openedAt: now(), stage: 'negotiation', proposals: [], review: null, votes: [], outcome: null };
          log(c, user.id, 'dispute_opened', m.title + ' — ' + role + ' opened a dispute: ' + reason);
          notify(other, user.name + ' opened a dispute on "' + m.title + '". Money stays locked in escrow until it is resolved.', c.id);
          break;
        }
        case 'propose': {
          asParty(); need(m && m.dispute && m.dispute.stage === 'negotiation', 'Not in negotiation');
          var p = int(b.freelancerPct); need(p >= 0 && p <= 100, 'Offer a split between 0 and 100%');
          m.dispute.proposals.push({ by: user.id, role: role, freelancerPct: p, note: str(b.note, 1000), at: now() });
          log(c, user.id, 'settlement_offer', role + ' offered: ' + p + '% to freelancer / ' + (100 - p) + '% back to client');
          notify(other, user.name + ' offered a settlement on "' + m.title + '": ' + p + '% to freelancer', c.id);
          break;
        }
        case 'acceptOffer': {
          asParty(); need(m && m.dispute && m.dispute.stage === 'negotiation', 'Not in negotiation');
          var lastP = m.dispute.proposals[m.dispute.proposals.length - 1];
          need(lastP, 'There is no offer to accept');
          need(lastP.by !== user.id, 'You cannot accept your own offer');
          log(c, user.id, 'offer_accepted', role + ' accepted the offer');
          resolveDispute(c, m, lastP.freelancerPct, 'settled by agreement');
          break;
        }
        case 'escalate': {
          asParty(); need(m && m.dispute, 'No dispute');
          if (m.dispute.stage === 'negotiation') {
            m.dispute.stage = 'review';
            m.dispute.review = automatedReview(c, m);
            log(c, user.id, 'dispute_escalated', m.title + ' — moved to automated evidence review. Recommended: ' + m.dispute.review.recommendedPct + '% to freelancer');
          } else if (m.dispute.stage === 'review') {
            m.dispute.stage = 'jury';
            m.dispute.jurors = []; m.dispute.recused = [];
            m.dispute.juryDeadline = now() + 7 * DAY;
            log(c, user.id, 'dispute_escalated', m.title + ' — ' + role + ' rejected the recommendation; sent to a jury of arbitrators');
            fillJury(c, m);
          } else fail(400, 'Cannot escalate further');
          notify(other, 'Dispute on "' + m.title + '" escalated to ' + m.dispute.stage, c.id);
          break;
        }
        case 'acceptReview': {
          asParty(); need(m && m.dispute && m.dispute.stage === 'review', 'No recommendation to accept');
          m.dispute.review.acceptedBy[role] = true;
          log(c, user.id, 'review_accepted', role + ' accepted the automated recommendation (' + m.dispute.review.recommendedPct + '%)');
          if (m.dispute.review.acceptedBy.client && m.dispute.review.acceptedBy.freelancer) resolveDispute(c, m, m.dispute.review.recommendedPct, 'automated review accepted by both');
          else notify(other, user.name + ' accepted the recommended split on "' + m.title + '". Accept it too, or send it to the jury.', c.id);
          break;
        }
        case 'vote': {
          need(user.role === 'arbitrator' && role === 'juror', 'Only arbitrators vote', 403);
          need(m && m.dispute && m.dispute.stage === 'jury', 'This case is not with the jury');
          need((m.dispute.jurors || []).indexOf(user.id) >= 0, 'You are not on the jury for this case', 403);
          need(!m.dispute.votes.some(function (v) { return v.by === user.id; }), 'You already voted');
          var vp = int(b.freelancerPct); need(vp >= 0 && vp <= 100, 'Vote a split between 0 and 100%');
          var vn = str(b.note, 1000); need(vn, 'Give a short reason');
          m.dispute.votes.push({ by: user.id, freelancerPct: vp, note: vn, at: now() });
          log(c, 'system', 'jury_vote', 'A juror voted (' + m.dispute.votes.length + ' of ' + m.dispute.jurors.length + ')');
          if (m.dispute.votes.length >= (DEMO ? m.dispute.jurors.length : 3)) juryResolve(c, m, 'jury decision (median of ' + m.dispute.votes.length + ' vote' + (m.dispute.votes.length > 1 ? 's' : '') + ')');
          break;
        }
        case 'recuse': {
          need(role === 'juror' && m && m.dispute && m.dispute.stage === 'jury', 'Nothing to step aside from');
          need((m.dispute.jurors || []).indexOf(user.id) >= 0, 'You are not on this jury');
          need(!m.dispute.votes.some(function (v) { return v.by === user.id; }), 'You already voted');
          m.dispute.jurors = m.dispute.jurors.filter(function (x) { return x !== user.id; });
          m.dispute.recused.push(user.id);
          log(c, 'system', 'juror_recused', 'A juror stepped aside on ' + m.title + (str(b.reason, 300) ? ' (conflict of interest declared)' : ''));
          fillJury(c, m);
          break;
        }
        case 'checkin': {
          asFreelancer(); active();
          var cn = str(b.note, 3000); need(cn, 'Write a short progress update');
          var wm = b.milestoneId ? m : c.milestones.filter(isWorking)[0];
          c.checkins.push({ at: now(), by: user.id, note: cn, link: str(b.link, 500), fileId: ownFile(user, b.fileId), milestoneId: wm ? wm.id : null, milestoneTitle: wm ? wm.title : null });
          log(c, user.id, 'checkin', 'Progress check-in' + (wm ? ' on ' + wm.title : '') + ': ' + cn.slice(0, 140));
          notify(c.clientId, user.name + ' posted a check-in on "' + c.title + '"', c.id);
          break;
        }
        case 'message': {
          asParty();
          var mt = str(b.text, 2000); var mf = ownFile(user, b.fileId);
          need(mt || mf, 'Write a message or attach a file');
          c.messages.push({ at: now(), by: user.id, text: mt, fileId: mf });
          c.readAt = c.readAt || {}; c.readAt[role] = now();
          log(c, user.id, 'message', 'Message: ' + (mt ? mt.slice(0, 140) : '') + (mf ? ' [attachment: ' + store.files[mf].name + ']' : ''));
          notify(other, 'New message from ' + user.name + ' on "' + c.title + '"', c.id);
          break;
        }
        case 'withdraw': {
          asFreelancer(); active();
          need(!c.milestones.some(function (x) { return x.status === 'disputed'; }), 'Resolve the open dispute first');
          abandon(c, 'withdrew');
          break;
        }
        case 'cancel': {
          asClient();
          need(['invited', 'active', 'needs_freelancer'].indexOf(c.status) >= 0, 'This contract cannot be cancelled now');
          need(!c.milestones.some(function (x) { return x.status === 'submitted' || x.status === 'disputed'; }), 'Review or resolve the submitted/disputed milestone first');
          var feeTotal = 0;
          c.milestones.forEach(function (x) {
            if (isWorking(x)) {
              var fee2 = c.freelancerId ? Math.round(x.amount * c.terms.cancelFeePct / 100) : 0;
              if (fee2) txn(c.freelancerId, fee2, 'Cancellation fee from escrow: ' + x.title, c.id);
              txn(c.clientId, x.amount - fee2, 'Escrow refund (cancelled): ' + x.title, c.id);
              feeTotal += fee2;
            }
            if (x.status !== 'released' && x.status !== 'resolved') x.status = 'cancelled';
          });
          returnStake(c, 'client cancelled');
          c.status = 'cancelled'; c.endedAt = now();
          log(c, user.id, 'cancelled', 'Client cancelled the contract' + (feeTotal ? '; ' + money(feeTotal) + ' cancellation fee paid to freelancer from escrow' : ''));
          notify(c.freelancerId, user.name + ' cancelled "' + c.title + '"' + (feeTotal ? '. You received a ' + money(feeTotal) + ' cancellation fee.' : ''), c.id);
          break;
        }
        case 'endGhosted': {
          asFreelancer(); active();
          var v = viewContract(c, user);
          need(v.canEndGhosted, 'You can close the contract only after the client has been silent for ' + c.terms.inactivityDays + ' days with nothing funded');
          var rem = c.milestones.filter(function (x) { return x.status === 'unfunded'; });
          var fee3 = Math.round(rem.reduce(function (s, x) { return s + x.amount; }, 0) * c.terms.cancelFeePct / 100);
          var client = store.users[c.clientId];
          var pay = Math.min(fee3, Math.max(0, client.wallet));
          if (pay) { txn(c.clientId, -pay, 'Cancellation fee (you stopped responding): ' + c.title, c.id); txn(user.id, pay, 'Cancellation fee (client unresponsive): ' + c.title, c.id); }
          c.owedByClient = fee3 - pay;
          rem.forEach(function (x) { x.status = 'cancelled'; });
          returnStake(c, 'client unresponsive');
          c.status = 'ended_client_unresponsive'; c.endedAt = now();
          log(c, user.id, 'ended_client_unresponsive', 'Freelancer closed the contract: client silent for ' + c.terms.inactivityDays + '+ days. Fee ' + money(fee3) + ' (' + money(pay) + ' collected' + (c.owedByClient ? ', ' + money(c.owedByClient) + ' still owed — shown on the client\'s reputation' : '') + ')');
          notify(c.clientId, user.name + ' closed "' + c.title + '" because you stopped responding. This affects your reputation.', c.id);
          break;
        }
        case 'reassign': {
          asClient(); need(c.status === 'needs_freelancer', 'The contract is not waiting for a freelancer');
          var em = str(b.email, 200).toLowerCase();
          need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em), 'Enter an email');
          need(em !== user.email, 'You cannot hire yourself');
          var nf = Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (u) { return u.email === em; })[0];
          need(!(nf && isBlocked(user.id, nf.id)), 'You can\'t invite this person.', 403);
          need(!(nf && nf.role !== 'freelancer'), 'That account isn\'t a freelancer account.');
          c.invitedEmail = em; c.status = 'invited';
          log(c, user.id, 'reassigned', 'Remaining work offered to ' + em + ' with the full handover pack');
          if (nf) notify(nf.id, user.name + ' invited you to take over "' + c.title + '" — a handover pack of previous work is included', c.id, 'invite');
          else sendMail(em, user.name + ' invited you to take over a project on Holdfast', 'You are invited to take over "' + c.title + '". All previous check-ins and files are handed over to you.\n\nCreate your account with this email address to see it: ' + link('signup'));
          break;
        }
        case 'markRead': {
          asParty();
          c.readAt = c.readAt || {}; c.readAt[role] = now();
          emit([other]);
          return viewContract(c, user);
        }
        case 'proposeChange': {
          asParty(); active();
          need(!c.changeRequest, 'There is already a change waiting for an answer.');
          var ch = b.change || {}, type = ch.type, summary, data = {};
          if (type === 'pause') {
            need(canPause(c), 'Pause only while work is in progress and no submission or dispute is pending.');
            need(Number.isInteger(ch.days) && ch.days >= 1 && ch.days <= 14, 'Pause for 1–14 days');
            data.days = ch.days;
            summary = 'Pause work for ' + ch.days + ' days. Delivery and inactivity deadlines move by the same amount.';
          } else if (type === 'add') {
            need(c.milestones.length < 20, 'A contract can have at most 20 milestones');
            data.milestone = buildMilestone(ch, c.milestones.length);
            if (ch.source != null) {
              var originals = ch.revision ? findMilestone(c,ch.revision).revisionNotes : c.messages;
              need(Number.isInteger(ch.source) && originals[ch.source], 'Choose a project message or revision');
              if(ch.revision) data.milestone.revision = ch.revision;
              data.milestone.source = ch.source;
            }
            summary = 'Add milestone "' + data.milestone.title + '" (' + money(data.milestone.amount) + ', ' + data.milestone.dueDays + ' days, ' + data.milestone.revisionsAllowed + ' revisions). Done when ' + data.milestone.checklist.map(x=>x.text).join(', ');
          } else if (type === 'edit' || type === 'remove') {
            var tm = findMilestone(c, ch.milestoneId);
            need(tm.status === 'unfunded', 'Only milestones that aren\'t funded yet can be ' + (type === 'edit' ? 'changed' : 'removed') + '. Money in escrow stays as agreed.');
            data.milestoneId = tm.id;
            if (type === 'remove') {
              need(c.milestones.filter(function (x) { return x.status !== 'cancelled' && x.id !== tm.id; }).length >= 1, 'A contract needs at least one milestone');
              summary = 'Remove milestone "' + tm.title + '" (' + money(tm.amount) + ')';
            } else {
              var nm = buildMilestone({ title: ch.title || tm.title, amount: ch.amount || tm.amount, dueDays: ch.dueDays || tm.dueDays, revisionsAllowed: ch.revisionsAllowed == null ? tm.revisionsAllowed : ch.revisionsAllowed,
                checklist: ch.checklist || tm.checklist.map(function (x) { return x.text; }) }, tm.idx);
              data.fields = { title: nm.title, amount: nm.amount, dueDays: nm.dueDays, revisionsAllowed: nm.revisionsAllowed, checklist: nm.checklist };
              var diffs = [];
              if (nm.title !== tm.title) diffs.push('title "' + nm.title + '"');
              if (nm.amount !== tm.amount) diffs.push('price ' + money(tm.amount) + ' → ' + money(nm.amount));
              if (nm.dueDays !== tm.dueDays) diffs.push('time ' + tm.dueDays + ' → ' + nm.dueDays + ' days');
              if (nm.revisionsAllowed !== tm.revisionsAllowed) diffs.push('revisions ' + tm.revisionsAllowed + ' → ' + nm.revisionsAllowed);
              if (JSON.stringify(nm.checklist.map(function (x) { return x.text; })) !== JSON.stringify(tm.checklist.map(function (x) { return x.text; }))) diffs.push('new "done when" checklist');
              need(diffs.length, 'Nothing would change');
              summary = 'Change "' + tm.title + '": ' + diffs.join(', ');
            }
          } else if (type === 'extend') {
            var em2 = findMilestone(c, ch.milestoneId);
            need(isWorking(em2), 'You can only extend the deadline of a milestone that is in progress');
            var days = int(ch.extraDays); need(days >= 1 && days <= 60, 'Extend by 1 to 60 days');
            data.milestoneId = em2.id; data.extraDays = days;
            summary = 'Extend "' + em2.title + '" by ' + days + ' day' + (days > 1 ? 's' : '');
          } else fail(400, 'Unknown kind of change');
          c.changeRequest = { id: nextId('x'), by: user.id, role: role, at: now(), type: type, data: data, note: str(b.note, 1000), summary: summary };
          log(c, user.id, 'change_proposed', role + ' proposed: ' + summary);
          notify(other, user.name + ' proposed a change to "' + c.title + '": ' + summary + '. Accept or decline it on the contract page.', c.id, 'activity');
          break;
        }
        case 'respondChange': {
          asParty();
          var cr = c.changeRequest; need(cr, 'There is no change waiting');
          need(cr.by !== user.id, 'Wait for the other side to answer your change');
          c.changes = c.changes || [];
          if (b.accept === true) {
            need(c.status === 'active', 'The contract is not active');
            if (cr.type === 'pause') {
              need(canPause(c), 'The work has changed. Decline this pause request.');
              var duration = cr.data.days * DAY;
              c.pause = { start: now(), until: now() + duration, days: cr.data.days };
              c.milestones.filter(isWorking).forEach(function (x) { x.dueAt += duration; });
              c.lastActive.freelancer = c.pause.until;
              c.graceWarned = false; c.warnedFreelancer = false;
            }
            if (cr.type === 'add') { var added = cr.data.milestone; added.idx = c.milestones.length; c.milestones.push(added); }
            if (cr.type === 'remove') { var rm = findMilestone(c, cr.data.milestoneId); need(rm.status === 'unfunded', 'That milestone has been funded since; the change no longer applies'); rm.status = 'cancelled'; rm.removedByChange = true; }
            if (cr.type === 'edit') { var ed = findMilestone(c, cr.data.milestoneId); need(ed.status === 'unfunded', 'That milestone has been funded since; the change no longer applies'); Object.keys(cr.data.fields).forEach(function (k) { ed[k] = cr.data.fields[k]; }); }
            if (cr.type === 'extend') { var ex = findMilestone(c, cr.data.milestoneId); ex.dueAt = (ex.dueAt || now()) + cr.data.extraDays * DAY; ex.dueDays += cr.data.extraDays; ex.overdueNotified = false; }
            c.termsVersion = (c.termsVersion || 1) + 1;
            agree(c, store.users[cr.by], cr.role, null);
            agree(c, user, role, ctx);
            c.changes.push({ at: now(), by: cr.by, summary: cr.summary, outcome: 'accepted' });
            log(c, user.id, 'change_accepted', role + ' accepted: ' + cr.summary + '. Terms are now version ' + c.termsVersion);
            notify(cr.by, user.name + ' accepted your change: ' + cr.summary, c.id, 'activity');
            c.changeRequest = null;
            checkComplete(c);
          } else {
            c.changes.push({ at: now(), by: cr.by, summary: cr.summary, outcome: 'declined' });
            log(c, user.id, 'change_declined', role + ' declined: ' + cr.summary);
            notify(cr.by, user.name + ' declined your change: ' + cr.summary, c.id, 'activity');
            c.changeRequest = null;
          }
          break;
        }
        case 'withdrawChange': {
          asParty(); need(c.changeRequest && c.changeRequest.by === user.id, 'Nothing to withdraw');
          log(c, user.id, 'change_withdrawn', role + ' withdrew the proposed change');
          c.changeRequest = null;
          break;
        }
        case 'review': {
          asParty();
          need(CLOSED.indexOf(c.status) >= 0, 'You can leave a review once the contract has ended');
          need(other, 'There is nobody to review on this contract');
          need(!(c.reviews || []).some(function (r) { return r.by === user.id; }), 'You already reviewed this contract');
          var st = int(b.stars); need(st >= 1 && st <= 5, 'Choose 1 to 5 stars');
          c.reviews = c.reviews || [];
          c.reviews.push({ by: user.id, byRole: role, for: other, stars: st, text: str(b.text, 1000), at: now() });
          log(c, user.id, 'review', role + ' left a ' + st + '-star review');
          notify(other, user.name + ' left you a ' + st + '-star review', c.id, 'activity');
          return viewContract(c, user);
        }
        default: fail(400, 'Unknown action');
      }
      if (!c.pause && a !== 'pin' && a !== 'resolvePin') touch(c, role);
      emit([c.clientId, c.freelancerId]);
      return viewContract(c, user);
    }

    /* ---------------- jury: random, conflict-checked, anonymous ---------------- */
    function domainOf(e) { return String(e || '').split('@')[1] || ''; }
    function approvedJuror(u) {
      return u && u.role==='arbitrator' && u.emailVerified && !u.frozen && !u.deleted &&
        (DEMO || (deps.jurorEmails || []).includes(u.email));
    }
    function fillJury(c, m) {
      var d = m.dispute;
      d.jurors = d.jurors || []; d.recused = d.recused || [];
      var parties = [c.clientId, m.deliveredBy || c.freelancerId].filter(Boolean);
      var partyDomains = parties.map(function (id) { return domainOf(store.users[id] && store.users[id].email); }).filter(function (x) { return x && FREE_MAIL.indexOf(x) < 0; });
      var pool = Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (u) {
        return approvedJuror(u) && (!u.appealsOnly || d.appeal) && parties.indexOf(u.id) < 0 && d.jurors.indexOf(u.id) < 0 && d.recused.indexOf(u.id) < 0 &&
          partyDomains.indexOf(domainOf(u.email)) < 0 && !parties.some(function (p) { return isBlocked(p, u.id); });
      });
      // shuffle
      for (var i = pool.length - 1; i > 0; i--) { var j = parseInt(sha256(randomId() + i).slice(0, 8), 16) % (i + 1); var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp; }
      pool.slice(0, Math.max(0, 3 - d.jurors.length)).forEach(function (u) {
        d.jurors.push(u.id);
        notify(u.id, 'You were picked for a jury: "' + m.title + '" in "' + c.title + '". Please vote within 7 days, or step aside if you have a conflict of interest.', c.id, 'dispute');
      });
    }
    function juryResolve(c, m, how) {
      var sorted = m.dispute.votes.map(function (v) { return v.freelancerPct; }).sort(function (x, y) { return x - y; });
      var mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      if (m.dispute.appeal) return resolveDispute(c, m, mid, 'independent appeal decision');
      m.dispute.proposed = Math.round(mid);
      m.dispute.appealUntil = now() + 2 * DAY;
      m.dispute.stage = 'decision';
      log(c, 'system', 'decision', how + '. Proposed ' + Math.round(mid) + '% to freelancer. 48 hours to appeal.');
      [c.clientId, c.freelancerId].forEach(function (id) { notify(id, 'Proposed split for "' + m.title + '". You have 48 hours to appeal.', c.id, 'dispute'); });
    }

    // If an action fails halfway, put everything back exactly as it was.
    function actSafely(user, c, b, ctx) {
      var ids = [c.clientId, c.freelancerId, user.id, c.stake && c.stake.holderId].filter(Boolean);
      var snap = { c: JSON.stringify(c), users: {}, n: store.notifications.length, t: store.txns.length, o: store.outbox.length, q: JSON.stringify(store.emailQueue), seq: store.seq };
      ids.forEach(function (id) { if (store.users[id]) snap.users[id] = JSON.stringify(store.users[id]); });
      try { return act(user, c, b, ctx); }
      catch (e) {
        store.contracts[c.id] = JSON.parse(snap.c);
        Object.keys(snap.users).forEach(function (id) { store.users[id] = JSON.parse(snap.users[id]); });
        store.notifications.length = snap.n; store.txns.length = snap.t; store.outbox.length = snap.o;
        store.emailQueue = JSON.parse(snap.q); store.seq = snap.seq;
        throw e;
      }
    }
    function fundOne(c, target, user) {
      if (c.stake.status === 'pending') {
        var worker = store.users[c.freelancerId];
        need(worker && worker.wallet >= c.stake.amount, 'Ask the freelancer to make their agreed deposit available before funding.');
        txn(worker.id, -c.stake.amount, 'Deposit held in escrow: ' + c.title, c.id);
        c.stake.status = 'held';
        notify(worker.id, 'Your agreed deposit of ' + money(c.stake.amount) + ' is now held.', c.id);
      }
      txn(user.id, -target.amount, 'Funded escrow: ' + target.title, c.id);
      target.status = 'funded';
      target.fundedAt = now();
      target.dueAt = now() + target.dueDays * DAY;
      target.overdueNotified = false;
      log(c, user.id, 'funded', target.title + ' — ' + money(target.amount) + ' locked in escrow. Due in ' + target.dueDays + ' days');
      notify(c.freelancerId, '"' + target.title + '" is funded (' + money(target.amount) + ' in escrow). You can start.', c.id);
    }

    /* ================================== ACCOUNTS & SESSIONS ================================== */
    // Session tokens are stored only as a SHA-256 hash, so a leaked database can't be used to log in.
    function sessKey(token) { return 'h' + sha256('session:' + token); }
    function authed(token, ctx) {
      var key = token && sessKey(token);
      var ss = key && store.sessions[key];
      need(ss && typeof ss === 'object' && ss.exp > realNow(), 'Please log in', 401);
      var u = store.users[ss.userId];
      if (!u || u.deleted) { delete store.sessions[key]; fail(401, 'Please log in'); }
      if (u.frozen) { delete store.sessions[key]; fail(403, 'This account is suspended: ' + u.frozen.reason + '. Contact support if you think this is a mistake.'); }
      var t = realNow();
      if (t - (ss.lastSeen || 0) > 5 * 60 * 1000) {          // sliding expiry, written at most every 5 minutes
        ss.lastSeen = t; ss.exp = Math.min(ss.created + SESSION_MAX, t + SESSION_IDLE);
        if (ctx && ctx.ip) ss.ip = ctx.ip;
      }
      u._sessionKey = key;
      return u;
    }
    function securityNotice(u,text) {
      notify(u.id,text+'. Check your devices in Settings.',null,'security');
      if (u.emailVerified && mailAllowed(u,'security')) sendMail(u.email,'Holdfast account security',text+'. Check your devices at '+link('settings')+' and reset your password if this was unexpected.');
    }
    function newSession(u, ctx) {
      if (deps.security && ctx && ctx.ua) {
        var device=sha256(String(ctx.ua).slice(0,200));
        if (u.knownDevices && !u.knownDevices.includes(device)) securityNotice(u,'Sign-in from a new browser');
        u.knownDevices=[device].concat((u.knownDevices || []).filter(x=>x!==device)).slice(0,10);
      }
      var token = randomId() + randomId() + randomId() + randomId();
      var t = realNow();
      store.sessions[sessKey(token)] = { id: randomId().slice(0, 10), userId: u.id, created: t, lastSeen: t, exp: t + SESSION_IDLE, ip: (ctx && ctx.ip) || null, ua: ctx && ctx.ua ? String(ctx.ua).slice(0, 200) : null };
      return token;
    }
    // Renew a browser session after a credential change without extending its maximum life.
    function rotateSession(token) {
      var key=sessKey(token), current=store.sessions[key];
      if (!current || current.exp<=realNow()) return null;
      var next=randomId()+randomId()+randomId()+randomId();
      delete store.sessions[key];
      store.sessions[sessKey(next)]=current;
      store.users[current.userId]._sessionKey=sessKey(next);
      return next;
    }
    function endSessions(userId, exceptKey) {
      Object.keys(store.sessions).forEach(function (k) { if (store.sessions[k].userId === userId && k !== exceptKey) delete store.sessions[k]; });
    }
    function getContract(id, user) {
      var c = store.contracts[id];
      need(c, 'Contract not found', 404);
      var r = roleOf(c, user);
      need(r && r !== 'former', r === 'former' ? 'You were removed from this contract' : 'You are not part of this contract', 403);
      return c;
    }
    function findByEmail(email) {
      email = String(email || '').trim().toLowerCase();
      return Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (x) { return x.email === email && !x.deleted; })[0];
    }
    function validEmail(e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); }
    function strongEnough(pw) {
      need(pw.length >= 8, 'Use at least 8 characters for your password');
      need(pw.length <= 200, 'Use at most 200 characters for your password');
      var low = pw.toLowerCase(), bare = low.replace(/[^a-z]/g, '');
      var easy = /^(.)\1+$/.test(pw) || /^(?:0?1?2?3?4?5?6?7?8?9?0?)+$/.test(pw) || COMMON_PW.indexOf(low) >= 0 ||
        (bare.length >= 4 && COMMON_PW.indexOf(bare) >= 0 && low.replace(/[a-z]/g, '').length <= 4) || /^(qwerty|asdf|zxcv|abc)/.test(low) && low.length < 12 || low.indexOf('holdfast') >= 0;
      need(!easy, 'That password is too easy to guess. Try three or four random words.');
    }
    function setPassword(u, pw, ctx) {
      if (deps.asyncPasswords) {
        var digest = ctx.credentials && ctx.credentials.hashFor(pw);
        need(digest, 'Password change could not be confirmed. Retry.',409);
        u.salt = 'argon2id'; u.pass = digest;
      } else {
        u.salt = 's2$' + randomId(); u.pass = hashPassword(pw,u.salt);
      }
    }

    function register(b, ctx) {
      var name = str(b.name, 80), email = str(b.email, 200).toLowerCase(), pw = String(b.password || ''), role = b.role;
      need(name, 'Enter your name');
      need(validEmail(email), 'Enter a valid email');
      strongEnough(pw);
      need(['client', 'freelancer', 'arbitrator'].indexOf(role) >= 0, 'Choose a role');
      need(!findByEmail(email), 'That email is already registered. Log in instead, or reset your password.', 409);
      if (deps.asyncPasswords) need(ctx.credentials && ctx.credentials.hashFor(pw), 'Invalid registration request');
      var u = createUser(name, email, role, {});
      setPassword(u, pw, ctx);
      sendVerification(u);
      return u;
    }
    function createUser(name, email, role, extra) {
      if (adminEmails.indexOf(email) >= 0) role = 'admin';
      var u = { id: nextId('u'), name: name, email: email, role: role, salt: null, pass: null, googleId: null, emailVerified: false, wallet: 0, createdAt: now(), prefs: {}, blocked: [] };
      Object.keys(extra || {}).forEach(function (k) { u[k] = extra[k]; });
      store.users[u.id] = u;
      var start = !PRACTICE ? 0 : role === 'client' ? 100000 : role === 'freelancer' ? 10000 : 0;
      if (start) txn(u.id, start, 'Practice money to try Holdfast');
      notify(u.id, 'Welcome to Holdfast, ' + name + '!', null, 'activity');
      return u;
    }
    function invalidateLinks(kind,id) {
      Object.keys(store.tokens).forEach(function (key) {
        var link=store.tokens[key];
        if (link.kind===kind && link.userId===id) delete store.tokens[key];
      });
    }
    function oneTimeToken(kind, u, extra, ttl) {
      invalidateLinks(kind,u.id);
      var tok = randomId() + randomId() + randomId();
      store.tokens[sessKey(kind + ':' + tok)] = Object.assign({ kind: kind, userId: u.id, exp: realNow() + ttl }, extra || {});
      return tok;
    }
    function useToken(kind, tok) {
      var key = sessKey(kind + ':' + String(tok || ''));
      var t = store.tokens[key];
      need(t && t.exp > realNow(), 'This link has expired or was already used. Request a new one.', 400);
      delete store.tokens[key];
      return t;
    }
    function sendVerification(u, newEmail) {
      var tok = oneTimeToken('verify', u, newEmail ? { newEmail: newEmail } : null, 48 * 3600 * 1000);
      sendMail(newEmail || u.email, newEmail ? 'Confirm your new email for Holdfast' : 'Confirm your email for Holdfast',
        'Hi ' + u.name.split(' ')[0] + ',\n\n' + (newEmail ? 'Confirm that ' + newEmail + ' is your new Holdfast email:' : 'Confirm your email to start creating and accepting contracts:') +
        '\n\n' + link('verify-' + tok) + '\n\nThis link works for 48 hours. If you didn\'t ask for this, you can ignore this email.');
    }

    function googleSignIn(profile, ctx) {
      need(profile && profile.sub && profile.email, 'Google did not return an email address', 400);
      var email = String(profile.email).trim().toLowerCase();
      var all = Object.keys(store.users).map(function (k) { return store.users[k]; }).filter(function (x) { return !x.deleted; });
      var u = all.filter(function (x) { return x.googleId === profile.sub; })[0] || all.filter(function (x) { return x.email === email; })[0];
      var code = randomId() + randomId();
      // The server gives the browser that started the sign-in a private cookie and passes its value here.
      // The one-time code below then only works in that same browser, so a link to someone else's
      // half-finished sign-in can't log you into their account.
      var bind = String((ctx && ctx.oauthBind) || '');
      if (u) {
        need(!u.googleId || u.googleId === profile.sub, 'Use the Google account already linked to this email.', 409);
        if (!u.googleId) {
          // Google has verified this email, so link the accounts. If the email was never confirmed here,
          // someone else may have registered it first: remove their password and sign them out.
          if (!u.emailVerified) { delete u.pass; delete u.salt; endSessions(u.id); }
          u.googleId = profile.sub;
        }
        u.emailVerified = true;
        store.oauthPending[code] = { kind: 'login', userId: u.id, bind: bind, exp: Date.now() + 2 * 60 * 1000 };
        return { code: code, kind: 'login' };
      }
      store.oauthPending[code] = { kind: 'signup', profile: { sub: profile.sub, email: email, name: str(profile.name, 80) || email.split('@')[0] }, bind: bind, exp: Date.now() + 15 * 60 * 1000 };
      return { code: code, kind: 'signup' };
    }
    function pending(code, ctx) {
      var p = store.oauthPending && store.oauthPending[String(code || '')];
      need(p && p.exp > Date.now(), 'This Google sign-in link has expired. Please try again.', 400);
      need(safeEqual(String(p.bind || ''), String((ctx && ctx.oauthBind) || '')), 'This Google sign-in was started in a different browser. Please try again.', 400);
      return p;
    }
    function login(email, pw, ctx, otp) {
      var u = findByEmail(email);
      if (u && u.loginLock && u.loginLock.until > realNow()) fail(429, 'Too many failed attempts. Try again in ' + Math.ceil((u.loginLock.until - realNow()) / 60000) + ' minutes, or reset your password.');
      need(!(u && !u.pass && u.googleId), 'This account signs in with Google. Use "Continue with Google".', 400);
      if (!checkPass(u, pw, ctx)) {
        if (u) {
          var L = u.loginLock && u.loginLock.first > realNow() - LOCK_MS ? u.loginLock : { n: 0, first: realNow() };
          L.n++; if (L.n >= LOCK_AFTER) { L.until = realNow() + LOCK_MS; L.n = 0; L.first = realNow(); }
          u.loginLock = L;
        }
        fail(401, 'Wrong email or password');
      }
      need(!u.frozen, 'This account is suspended: ' + (u.frozen && u.frozen.reason), 403);
      if (u.mfa) need(deps.security && deps.security.check(u,otp),'Enter a fresh authenticator code or an unused recovery code. After five failures wait ten minutes.',403);
      delete u.loginLock;
      // upgrade passwords saved with the older, weaker settings the next time their owner logs in
      if (!/^demo-/.test(u.salt) && (deps.asyncPasswords ? u.salt !== 'argon2id' : !/^s2\$/.test(u.salt))) setPassword(u, String(pw), ctx);
      return newSession(u, ctx);
    }
    function meView(u) {
      var notes = store.notifications.filter(function (n) { return n.userId === u.id; }).slice(-50).reverse();
      return {
        security: deps.security ? {enabled:deps.security.enabled,mfa:!!u.mfa,remaining:u.mfa ? u.mfa.recovery.length : 0,passkey:!!u.passkey,readOnly:(deps.readOnlyAdmins || []).includes(u.email)} : null,
        isAdmin: isAdmin(u),
        user: { id: u.id, name: u.name, email: u.email, role: u.role, wallet: u.wallet, google: !!u.googleId, hasPassword: !!u.pass, emailVerified: !!u.emailVerified, pendingEmail: u.pendingEmail || null },
        reputation: reputation(u.id), notifications: notes, unread: notes.filter(function (n) { return !n.read; }).length, now: now(),
        clockOffsetDays: Math.round((store.clock.offsetMs || 0) / DAY * 10) / 10, flags: flags()
      };
    }
    /* ---------------- anonymous visit counts ----------------
       One number per page per day. Nothing about the visitor is stored: no IP address, cookie or ID.
       The page name must be on the list below, so junk input can't fill the database. */
    var VISIT_PAGES = ['home', 'login', 'signup', 'welcome', 'contracts', 'contract', 'new', 'wallet', 'profile', 'settings', 'person', 'admin', 'privacy', 'terms', '404', 'other'];
    var VISIT_KEEP_DAYS = 90;
    function dayKey(t) { return new Date(t).toISOString().slice(0, 10); }
    function countVisit(page) {
      page = VISIT_PAGES.indexOf(page) >= 0 ? page : 'other';
      var day = dayKey(realNow());
      var v = store.visits[day] || (store.visits[day] = { total: 0, pages: {} });
      v.total++; v.pages[page] = (v.pages[page] || 0) + 1;
      var oldest = dayKey(realNow() - VISIT_KEEP_DAYS * DAY);
      Object.keys(store.visits).forEach(function (d) { if (d < oldest) delete store.visits[d]; });
    }
    function visitStats(days) {
      var out = [], t = realNow();
      for (var i = 0; i < days; i++) { var d = dayKey(t - i * DAY), v = store.visits[d]; out.push({ day: d, total: v ? v.total : 0, pages: v ? Object.assign({}, v.pages) : {} }); }
      return out;
    }
    function flags() { return { demo: DEMO, practiceMoney: PRACTICE, google: !!deps.googleEnabled, mail: deps.sendEmail ? 'smtp' : 'outbox', ai: !!deps.aiEnabled, maxFileMb: Math.round(maxFileBytes / 1048576 * 10) / 10 }; }
    function hasOpenObligations(u) {
      return Object.keys(store.contracts).some(function (k) {
        var c = store.contracts[k];
        return (c.clientId === u.id || c.freelancerId === u.id) && ['invited', 'active', 'needs_freelancer'].indexOf(c.status) >= 0 &&
          (c.status !== 'invited' || c.clientId === u.id);
      });
    }
    function contractMatches(c, u, q) {
      if (!q) return true;
      q = q.toLowerCase();
      var other = c.clientId === u.id ? (c.freelancerId ? store.users[c.freelancerId] : (findByEmail(c.invitedEmail) || { name: '', email: c.invitedEmail })) : store.users[c.clientId];
      return (c.title + ' ' + (c.description || '') + ' ' + (other ? other.name + ' ' + other.email : '')).toLowerCase().indexOf(q) >= 0;
    }
    var OPEN = ['invited', 'active', 'needs_freelancer'];
    function adminOnly(u) { need(isAdmin(u), 'Not found', 404); }

    /* ================================== ROUTER ================================== */
    // ctx = { ip, ua } from the server (optional)
    function handle(method, fullPath, body, token, ctx) {
      try {
        tick();
        body = body || {}; ctx = ctx || {};
        var qi = fullPath.indexOf('?');
        var path = qi >= 0 ? fullPath.slice(0, qi) : fullPath;
        var query = {};
        if (qi >= 0) fullPath.slice(qi + 1).split('&').forEach(function (kv) { var p = kv.split('='); try { query[decodeURIComponent(p[0])] = decodeURIComponent((p[1] || '').replace(/\+/g, ' ')); } catch (e) { /* ignore bad encoding */ } });
        var parts = path.replace(/^\/+|\/+$/g, '').split('/');
        need(parts[0] === 'api', 'Not found', 404);
        var r = parts.slice(1);
        var M = method.toUpperCase();
        if (M === 'GET') readIndex = {rep:new Map(),reviews:new Map()};
        function paged(name, rows, project) {
          var size = Math.max(1,Math.min(100,int(query.per)||50));
          var pages = Math.max(1,Math.ceil(rows.length/size));
          var page = Math.min(pages,Math.max(1,int(query.page)||1));
          var items = rows.slice((page-1)*size,page*size);
          return ok({[name]:project ? items.map(project) : items, page, pages, total:rows.length});
        }
        function newReceipt(scope) {
          if (body.requestId==null) return;
          need(typeof body.requestId==='string' && /^[a-z0-9-]{12,64}$/i.test(body.requestId),'Invalid request ID');
          var key=sha256(JSON.stringify([scope,body.requestId]));
          var digest=sha256(JSON.stringify(body));
          var previous=(u.requests || []).find(x=>x.key===key);
          if (previous) need(previous.digest===digest,'Request already used with different details',409);
          return {previous,save:function (id) {
            u.requests=(u.requests || []).slice(-99);
            u.requests.push({key,digest,id});
          }};
        }
        var u;
        function route(m, a, b2, c2) { return M === m && r[0] === a && (b2 === undefined || r[1] === b2) && (c2 === undefined || r[2] === c2); }

        /* ----- public ----- */
        if (route('GET', 'health')) return ok(Object.assign({ app: 'holdfast', ok: true }, flags()));
        if (route('POST', 'visit')) { countVisit(body.page); return ok({ ok: true }); }
        if (route('POST', 'google', 'exchange')) {
          var gp = pending(body.code, ctx);
          if (gp.kind === 'login') {
            var gl = store.users[gp.userId];
            need(gl && !gl.frozen && !gl.deleted, 'This account can\'t sign in', 403);
            need(!gl.mfa, 'Use your password or passkey and authenticator code.',403);
            delete store.oauthPending[body.code]; return ok({ token: newSession(gl, ctx) });
          }
          return ok({ signup: true, name: gp.profile.name, email: gp.profile.email });
        }
        if (route('POST', 'google', 'complete')) {
          var gs = pending(body.code, ctx);
          need(gs.kind === 'signup', 'Nothing to complete', 400);
          need(['client', 'freelancer', 'arbitrator'].indexOf(body.role) >= 0, 'Choose how you will use Holdfast');
          need(!findByEmail(gs.profile.email), 'That email is already registered', 409);
          var gu = createUser(gs.profile.name, gs.profile.email, body.role, { googleId: gs.profile.sub, emailVerified: true });
          delete store.oauthPending[body.code];
          return ok({ token: newSession(gu, ctx) });
        }
        if (route('POST', 'register')) { u = register(body, ctx); return ok({ token: newSession(u, ctx), verifyEmailSent: true }); }
        if (route('POST', 'login')) return ok({ token: login(body.email, body.password, ctx, body.otp) });
        if (route('POST', 'verify')) {
          var vt = useToken('verify', body.token), vu = store.users[vt.userId];
          need(vu && !vu.deleted, 'Account not found', 404);
          if (vt.newEmail) {
            need(!findByEmail(vt.newEmail) || findByEmail(vt.newEmail).id === vu.id, 'That email is already used by another account', 409);
            invalidateLinks('reset',vu.id);
            var old = vu.email; vu.email = vt.newEmail; vu.pendingEmail = null; vu.googleId = null;
            sendMail(old, 'Your Holdfast email was changed', 'Your Holdfast email is now ' + vu.email + '. If you didn\'t do this, reset your password right away: ' + link('forgot'));
          }
          vu.emailVerified = true;
          return ok({ ok: true, email: vu.email });
        }
        if (route('POST', 'password', 'forgot')) {
          var fu = findByEmail(body.email);
          if (fu && !fu.frozen && mailAllowed(fu, 'reset')) {
            var rt = oneTimeToken('reset', fu, null, 60 * 60 * 1000);
            sendMail(fu.email, 'Reset your Holdfast password', 'Hi ' + fu.name.split(' ')[0] + ',\n\nSet a new password here (the link works for 1 hour):\n\n' + link('reset-' + rt) + '\n\nIf you didn\'t ask for this, ignore this email. Your password won\'t change.');
          }
          return ok({ ok: true }); // same answer either way, so nobody can test which emails have accounts
        }
        if (route('POST', 'password', 'reset')) {
          var pw = String(body.password || ''); strongEnough(pw);
          var rr = useToken('reset', body.token), ru = store.users[rr.userId];
          need(ru && !ru.deleted, 'Account not found', 404);
          setPassword(ru, pw, ctx); ru.emailVerified = true; delete ru.loginLock;
          invalidateLinks('reset',ru.id);
          invalidateLinks('verify',ru.id); ru.pendingEmail=null;
          endSessions(ru.id);
          sendMail(ru.email, 'Your Holdfast password was changed', 'Your password was just changed and you were signed out everywhere. If this wasn\'t you, reset it again and contact support.');
          return ok({ ok: true });
        }
        if (route('GET', 'dev', 'mailbox')) {
          need(DEMO, 'Not found', 404);
          // Only your own emails (or the shared demo accounts' emails), so nobody can read someone else's reset link
          var mu = null; try { mu = authed(token, ctx); } catch (e) { mu = null; }
          var mine = mu ? [mu.email, mu.pendingEmail].filter(Boolean) : [];
          return ok({ emails: store.outbox.filter(function (e) { return mine.indexOf(e.to) >= 0 || /@demo\.in$/.test(e.to); }).slice(-50).reverse() });
        }

        /* ----- signed in ----- */
        u = authed(token, ctx);
        var sensitive = M === 'POST' && (r[0]==='admin' || r[0]==='wallet' ||
          (r[0]==='account' && ['password','email','delete','authorize-key','remove-key','remove-mfa'].includes(r[1])) ||
          (r[0]==='contracts' && r[2]==='action' && ['accept','fund','approve','acceptOffer','acceptReview','cancel','vote','withdraw','endGhosted','respondChange'].includes(body.action)));
        if (sensitive && u.mfa) {
          need(body.otp, 'Confirm with your authenticator',428);
          need(deps.security && deps.security.check(u,body.otp),'Use a new code. After five failures wait ten minutes.',403);
          delete body.otp;
        }
        if (deps.security && M==='POST' && r[0]==='account' && ['authorize-key','remove-key','setup-mfa','confirm-mfa','remove-mfa'].includes(r[1])) {
          needVerified(u);
          need(checkPass(u,body.password,ctx),'Confirm your current password',403);
          if (r[1]==='authorize-key') return ok({ok:true});
          if (r[1]==='remove-key') {delete u.passkey; securityNotice(u,'Passkey removed');}
          else if (r[1]==='remove-mfa') {
            need(u.mfa && u.role!=='admin','Administrators must keep MFA enabled.',403);
            delete u.mfa;securityNotice(u,'Authenticator removed');
          } else {
            need(deps.security.enabled && !u.mfa,'Authenticator setup unavailable');
            if (r[1]==='setup-mfa') return ok(deps.security.begin(u));
            var recovery=deps.security.enroll(u,body.id,body.code);
            need(recovery,'Invalid or expired code. Restart setup with a new secret.');
            endSessions(u.id,u._sessionKey);securityNotice(u,'Authenticator enabled');
            return ok({recovery:recovery});
          }
          endSessions(u.id,u._sessionKey);return ok({ok:true});
        }
        if (route('POST', 'logout')) { delete store.sessions[u._sessionKey]; return ok({ ok: true }); }
        if (route('GET', 'me')) return ok(meView(u));
        if (route('POST', 'verify', 'resend')) {
          need(!u.emailVerified || u.pendingEmail, 'Your email is already verified');
          need(mailAllowed(u, 'verify'), 'We just sent a link. Check your inbox and spam folder, or try again in a few minutes.', 429);
          sendVerification(u, u.pendingEmail || null);
          return ok({ ok: true });
        }
        if (route('POST', 'notifications', 'read')) {
          store.notifications.forEach(function (n) { if (n.userId === u.id) n.read = true; });
          return ok({ ok: true });
        }

        /* account settings */
        if (route('POST', 'account', 'profile')) {
          var nn = str(body.name, 80); need(nn, 'Enter your name');
          u.name = nn; return ok(meView(u));
        }
        if (route('POST', 'account', 'password')) {
          var np = String(body.password || ''); strongEnough(np);
          if (u.pass) need(checkPass(u, body.current, ctx), 'Your current password is wrong', 400);
          setPassword(u, np, ctx);
          invalidateLinks('reset',u.id);
          endSessions(u.id, u._sessionKey);
          sendMail(u.email, 'Your Holdfast password was changed', 'Your password was changed and other devices were signed out. If this wasn\'t you, reset your password: ' + link('forgot'));
          return ok(meView(u));
        }
        if (route('POST', 'account', 'email')) {
          var ne = str(body.email, 200).toLowerCase();
          need(validEmail(ne), 'Enter a valid email'); need(ne !== u.email, 'That is already your email');
          need(u.pass, 'Set a password first (Settings → Password), then change your email.');
          need(checkPass(u, body.password, ctx), 'Your password is wrong', 400);
          need(!findByEmail(ne), 'That email is already used by another account', 409);
          need(mailAllowed(u, 'email'), 'We just sent a link. Try again in a few minutes.', 429);
          u.pendingEmail = ne; sendVerification(u, ne);
          return ok(meView(u));
        }
        if (route('GET', 'account', 'sessions')) {
          return ok({ sessions: Object.keys(store.sessions).filter(function (k) { return store.sessions[k].userId === u.id; }).map(function (k) {
            var ss = store.sessions[k]; return { id: ss.id, created: ss.created, lastSeen: ss.lastSeen, ip: ss.ip, ua: ss.ua, current: k === u._sessionKey };
          }).sort(function (a, b) { return b.lastSeen - a.lastSeen; }) });
        }
        if (route('POST', 'account', 'sessions', 'revoke')) {
          Object.keys(store.sessions).forEach(function (k) { if (store.sessions[k].userId === u.id && store.sessions[k].id === body.id && k !== u._sessionKey) delete store.sessions[k]; });
          return ok({ ok: true });
        }
        if (route('POST', 'account', 'logout-others')) { endSessions(u.id, u._sessionKey); return ok({ ok: true }); }
        if (route('GET', 'account', 'prefs')) return ok({ email: prefs(u) });
        if (route('POST', 'account', 'prefs')) {
          u.prefs = u.prefs || {};
          PREF_KEYS.forEach(function (k) { if (body.email && typeof body.email[k] === 'boolean') u.prefs[k] = body.email[k]; });
          return ok({ email: prefs(u) });
        }
        if (route('GET', 'account', 'export')) {
          var mine = Object.keys(store.contracts).map(function (k) { return store.contracts[k]; }).filter(function (c) { return c.clientId === u.id || c.freelancerId === u.id; });
          return ok({
            exportedAt: realNow(), account: { id: u.id, name: u.name, email: u.email, role: u.role, createdAt: u.createdAt, google: !!u.googleId, emailVerified: !!u.emailVerified, prefs: prefs(u) },
            reputation: reputation(u.id), contracts: mine.map(function (c) { return viewContract(c, u); }),
            transactions: store.txns.filter(function (t) { return t.userId === u.id; }), notifications: store.notifications.filter(function (n) { return n.userId === u.id; }),
            reviewsAboutMe: reviewsFor(u.id)
          });
        }
        if (route('POST', 'account', 'delete')) {
          need(String(body.confirm || '') === 'DELETE', 'Type DELETE to confirm');
          if (u.pass) need(checkPass(u, body.password, ctx), 'Your password is wrong', 400);
          need(!hasOpenObligations(u), 'You have open contracts. Finish or cancel them before deleting your account.', 409);
          var oldEmail = u.email;
          delete u.mfa; delete u.passkey; delete u.knownDevices;
          u.deleted = true; u.name = 'Deleted user'; u.email = 'deleted-' + u.id + '@invalid'; u.pass = null; u.salt = null; u.googleId = null; u.pendingEmail = null; u.prefs = {};
          endSessions(u.id);
          sendMail(oldEmail, 'Your Holdfast account was deleted', 'Your account has been deleted. Contract records you were part of are kept for the other side, with your name removed.');
          return ok({ ok: true });
        }
        if (route('GET', 'account', 'blocks')) return ok({ blocked: (u.blocked || []).map(publicUser).filter(Boolean) });

        /* wallet (practice money until a payment partner is connected) */
        if (route('GET', 'wallet')) return ok({ balance: u.wallet, practiceMoney: PRACTICE, txns: store.txns.filter(function (t) { return t.userId === u.id; }).slice(-200).reverse() });
        if (route('POST', 'wallet', 'topup')) {
          need(PRACTICE, 'Adding money needs a payment provider, which isn\'t connected yet.', 403);
          var amt = int(body.amount);
          need(amt >= 1 && amt <= 1000000, 'Top up between ₹1 and ₹10,00,000');
          var topup=newReceipt('topup');
          if (topup && topup.previous) return ok({balance:u.wallet,replay:true});
          txn(u.id, amt, 'Added practice money (not real money)');
          if (topup) topup.save(null);
          return ok({ balance: u.wallet });
        }

        /* people */
        if (route('GET', 'users', 'lookup')) {
          var f = findByEmail(query.email);
          var pf = f ? publicUser(f.id) : null;
          if (pf) pf.blocked = isBlocked(u.id, f.id);
          return ok({ user: pf });
        }
        if (M === 'POST' && r[0] === 'users' && r[1] && (r[2] === 'block' || r[2] === 'unblock')) {
          need(store.users[r[1]] && r[1] !== u.id, 'User not found', 404);
          u.blocked = u.blocked || [];
          if (r[2] === 'block' && u.blocked.indexOf(r[1]) < 0) u.blocked.push(r[1]);
          if (r[2] === 'unblock') u.blocked = u.blocked.filter(function (x) { return x !== r[1]; });
          return ok({ blocked: u.blocked.indexOf(r[1]) >= 0 });
        }
        if (route('GET', 'users') && r[1]) {
          var pu = publicUser(r[1]); need(pu && !pu.deleted, 'User not found', 404);
          pu.reviews = reviewsFor(r[1]).slice(0, 30); pu.blockedByMe = (u.blocked || []).indexOf(r[1]) >= 0;
          if (!isAdmin(u) && u.id !== r[1]) delete pu.email;
          return ok({ user: pu });
        }
        if (route('POST', 'reports')) {
          var reasons = ['fraud', 'abuse', 'spam', 'non-delivery', 'non-payment', 'fake-account', 'other'];
          need(reasons.indexOf(body.reason) >= 0, 'Choose a reason');
          need(body.userId || body.contractId, 'Say who or what you are reporting');
          if (body.contractId) getContract(body.contractId, u);
          if (body.userId) need(store.users[body.userId] && body.userId !== u.id, 'User not found', 404);
          var rp = { id: nextId('r'), by: u.id, userId: body.userId || null, contractId: body.contractId || null, reason: body.reason, details: str(body.details, 2000), at: realNow(), status: 'open' };
          store.reports[rp.id] = rp;
          Object.keys(store.users).forEach(function (k) { if (isAdmin(store.users[k])) notify(k, 'New report: ' + rp.reason + (rp.details ? ' — ' + rp.details.slice(0, 80) : ''), rp.contractId, 'activity'); });
          return ok({ ok: true, id: rp.id });
        }

        /* contracts */
        if (route('GET', 'contracts') && !r[1]) {
          var status = query.status || 'all', q = str(query.q, 100);
          var all = Object.keys(store.contracts).map(function (k) { return store.contracts[k]; })
            .filter(function (c) { var rr = roleOf(c, u); return rr && rr !== 'former'; })
            .filter(function (c) { return status === 'all' || (status === 'open' ? OPEN.indexOf(c.status) >= 0 : OPEN.indexOf(c.status) < 0); })
            .filter(function (c) { return contractMatches(c, u, q); })
            .sort(function (a, b2) { return b2.createdAt - a.createdAt; });
          var per = Math.max(1, Math.min(100, int(query.per) || 100)), page = Math.max(1, int(query.page) || 1);
          var pages = Math.max(1, Math.ceil(all.length / per));
          return ok({ contracts: all.slice((page - 1) * per, page * per).map(function (c) { return viewContract(c, u); }), total: all.length, page: page, pages: pages });
        }
        if (route('POST', 'contracts') && !r[1]) {
          var receipt=newReceipt('create');
          if (receipt && receipt.previous) return ok({contract:viewContract(getContract(receipt.previous.id,u),u),replay:true});
          var created=createContract(u,body,ctx);
          if (receipt) receipt.save(created.id);
          return ok({contract:created});
        }
        if (route('GET', 'contracts') && r[1] && !r[2]) return ok({ contract: viewContract(getContract(r[1], u), u) });
        if (route('POST', 'contracts') && r[1] && r[2] === 'action') {
          var project = getContract(r[1], u);
          var key = body.requestId;
          if (key != null) {
            need(typeof key === 'string' && /^[a-z0-9-]{12,64}$/i.test(key), 'Invalid request ID');
            var prior = (project.receipts || []).find(function (x) { return x.key === key && x.by === u.id; });
            if (prior) {
              need(prior.digest === sha256(JSON.stringify(body)), 'Request already used with different details', 409);
              return ok({ contract: viewContract(project,u), replay: true });
            }
          }
          var result = actSafely(u, project, body, ctx);
          if (key) (project.receipts || (project.receipts = [])).push({ key: key, by: u.id, digest: sha256(JSON.stringify(body)) });
          return ok({ contract: result });
        }
        if (route('GET', 'contracts') && r[1] && (r[2] === 'verify' || r[2] === 'export')) {
          var c = isAdmin(u) && !roleOf(store.contracts[r[1]] || { milestones: [], previousFreelancers: [] }, u) ? store.contracts[r[1]] : getContract(r[1], u);
          need(c, 'Contract not found', 404);
          var prev = 'GENESIS', broken = null;
          c.log.forEach(function (e) {
            if (broken) return;
            var h = sha256(prev + '|' + JSON.stringify([e.seq, e.at, e.actor, e.type, e.detail]));
            if (e.prevHash !== prev || e.hash !== h) broken = e.seq;
            prev = e.hash;
          });
          var verdict = { ok: !broken, brokenAt: broken, entries: c.log.length, head: prev };
          if (r[2] === 'verify') return ok(verdict);
          return ok({ exportedAt: realNow(), exportedBy: u.name, verification: verdict, contract: viewContract(c, u) });
        }

        /* files */
        if (route('POST', 'files')) {
          var data = String(body.data || '');
          need(typeof body.data==='string' && data && data.length%4===0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data), 'Invalid file data');
          var size = data.length*3/4 - (data.endsWith('==')?2:data.endsWith('=')?1:0);
          need(size <= maxFileBytes, 'File too large (max ' + Math.round(maxFileBytes / 1024 / 1024 * 10) / 10 + ' MB)');
          var fname = str(body.name, 200).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'file';
          var file = { id: nextId('f'), ownerId: u.id, name: fname, type: str(body.type, 100) || 'application/octet-stream', size: size, at: now() };
          if (deps.fileStore) {
            if (deps.storageQuota) {
              var used = Object.keys(store.files).reduce(function (total, id) {
                var f = store.files[id];
                return total + (f.ownerId === u.id ? f.size : 0);
              }, 0);
              need(used + size <= deps.storageQuota, 'Your upload storage limit has been reached.', 413);
            }
            var check = deps.fileStore.put(file.id, data, fname, ctx.inspected);
            need(check.ok, check.error || 'This file type isn\'t allowed', 415);
            file.type = check.type || file.type; file.onDisk = true;
          } else file.data = data;
          store.files[file.id] = file;
          return ok({ file: { id: file.id, name: file.name, type: file.type, size: file.size } });
        }
        if (route('GET', 'files') && r[1]) {
          need(store.files[r[1]], 'File not found', 404);
          need(canAccessFile(u, r[1]) || isAdmin(u), 'This file is locked until the milestone is paid', 403);
          var fl = store.files[r[1]];
          return ok({ file: { id: fl.id, name: fl.name, type: fl.type, size: fl.size, data: fl.onDisk ? null : fl.data, onDisk: !!fl.onDisk } });
        }

        /* demo clock */
        if (route('POST', 'clock', 'advance')) {
          need(DEMO, 'Not found', 404);
          var d = Number(body.days);
          need(d > 0 && d <= 90, 'Advance between 0 and 90 days');
          store.clock.offsetMs = (store.clock.offsetMs || 0) + d * DAY;
          tick();
          return ok(meView(u));
        }

        /* admin */
        if (r[0] === 'admin') {
          adminOnly(u);
          need(M==='GET' || !(deps.readOnlyAdmins || []).includes(u.email),'This administrator has read-only access.',403);
          var users = Object.keys(store.users).map(function (k) { return store.users[k]; });
          var contracts = Object.keys(store.contracts).map(function (k) { return store.contracts[k]; });
          if (route('GET', 'admin', 'stats')) {
            var disputes = 0; contracts.forEach(function (c) { c.milestones.forEach(function (m) { if (m.status === 'disputed') disputes++; }); });
            return ok({
              users: users.filter(function (x) { return !x.deleted; }).length, clients: users.filter(function (x) { return x.role === 'client' && !x.deleted; }).length,
              freelancers: users.filter(function (x) { return x.role === 'freelancer' && !x.deleted; }).length, arbitrators: users.filter(function (x) { return x.role === 'arbitrator' && !x.deleted; }).length,
              frozen: users.filter(function (x) { return x.frozen; }).length, contracts: contracts.length, activeContracts: contracts.filter(function (c) { return OPEN.indexOf(c.status) >= 0; }).length,
              openDisputes: disputes, openReports: Object.keys(store.reports).filter(function (k) { return store.reports[k].status === 'open'; }).length,
              escrowHeld: contracts.reduce(function (s, c) { return s + escrowHeld(c); }, 0),
              visits7: visitStats(7).reduce(function (s, d) { return s + d.total; }, 0)
            });
          }
          if (route('GET', 'admin', 'visits')) return ok({ days: visitStats(30), keptDays: VISIT_KEEP_DAYS });
          if (route('GET', 'admin', 'users')) {
            var aq = str(query.q, 100).toLowerCase();
            return paged('users', users.filter(function (x) { return !x.deleted && (!aq || (x.name + ' ' + x.email).toLowerCase().indexOf(aq) >= 0); }), function (x) {
              var pu2 = publicUser(x.id); pu2.email = x.email; pu2.createdAt = x.createdAt; pu2.emailVerified = !!x.emailVerified; pu2.frozen = x.frozen || null; return pu2;
            });
          }
          if (M === 'POST' && r[1] === 'users' && r[2] && (r[3] === 'freeze' || r[3] === 'unfreeze')) {
            var tu = store.users[r[2]]; need(tu && !tu.deleted, 'User not found', 404); need(tu.id !== u.id, 'You can\'t suspend yourself');
            if (r[3] === 'freeze') {
              var why = str(body.reason, 300); need(why, 'Give a reason; the person will see it');
              tu.frozen = { reason: why, at: realNow(), by: u.id }; endSessions(tu.id);
              sendMail(tu.email, 'Your Holdfast account is suspended', 'Your account was suspended for this reason: ' + why + '\n\nReply to this email if you think it\'s a mistake.');
            } else { tu.frozen = null; }
            return ok({ ok: true });
          }
          if (route('GET', 'admin', 'reports')) {
            return paged('reports', Object.keys(store.reports).map(function (k) { return store.reports[k]; }).sort(function (a, b) { return (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.at - a.at; }), function (x) {
              return Object.assign({}, x, { byName: userName(x.by), userName: x.userId ? userName(x.userId) : null, contractTitle: x.contractId && store.contracts[x.contractId] ? store.contracts[x.contractId].title : null });
            });
          }
          if (M === 'POST' && r[1] === 'reports' && r[2] && r[3] === 'resolve') {
            var rp2 = store.reports[r[2]]; need(rp2, 'Report not found', 404);
            rp2.status = 'resolved'; rp2.resolution = str(body.note, 1000); rp2.resolvedAt = realNow(); rp2.resolvedBy = u.id;
            notify(rp2.by, 'Your report was reviewed: ' + (rp2.resolution || 'resolved'), rp2.contractId, 'activity');
            return ok({ ok: true });
          }
          if (route('GET', 'admin', 'disputes')) {
            var list = [];
            contracts.forEach(function (c) { c.milestones.forEach(function (m) { if (m.dispute) list.push({ contractId: c.id, contractTitle: c.title, milestone: m.title, amount: m.amount, stage: m.dispute.stage, openedAt: m.dispute.openedAt, reason: m.dispute.reason, outcome: m.dispute.outcome, jurors: (m.dispute.jurors || []).map(userName), votes: m.dispute.votes.length, client: userName(c.clientId), freelancer: userName(m.deliveredBy || c.freelancerId) }); }); });
            return paged('disputes', list.sort(function (a, b) { return (a.stage === 'resolved' ? 1 : 0) - (b.stage === 'resolved' ? 1 : 0) || b.openedAt - a.openedAt; }));
          }
          if (route('GET', 'admin', 'contracts') && r[2]) {
            var ac = store.contracts[r[2]]; need(ac, 'Contract not found', 404);
            var av = viewContract(ac, u); av.myRole = 'admin'; return ok({ contract: av });
          }
          fail(404, 'Not found');
        }
        fail(404, 'Not found');
      } catch (e) {
        if (e instanceof ApiError) return { status: e.status, body: { error: e.message } };
        if (deps.onError) deps.onError(e);
        return { status: 500, body: { error: 'Something went wrong on our side. Please try again.' } };
      } finally { readIndex = null; }
      function ok(x) { return { status: 200, body: x }; }
    }

    // Data for the optional AI summary of a dispute (the server sends it to an AI model and stores the reply)
    function disputeRecord(cid, mid) {
      var c = store.contracts[cid]; if (!c) return null;
      var m = c.milestones.filter(function (x) { return x.id === mid; })[0]; if (!m || !m.dispute) return null;
      return {
        contract: c.title, milestone: m.title, amount: m.amount, checklist: m.checklist.map(function (x) { return x.text; }), revisionsAllowed: m.revisionsAllowed, revisionsUsed: m.revisionsUsed,
        dueAt: m.dueAt, onTime: m.onTime, submissions: (m.submissions || []).map(function (s) { return { at: s.at, note: s.note, hasPreview: !!s.previewFileId, hasFullFile: !!s.fullFileId, hasLink: !!s.link }; }),
        revisionNotes: m.revisionNotes, checkins: c.checkins.filter(function (k) { return k.milestoneId === m.id; }).map(function (k) { return { at: k.at, note: k.note }; }),
        messages: c.messages.slice(-30).map(function (x) { return { at: x.at, from: x.by === c.clientId ? 'client' : 'freelancer', text: x.text }; }),
        dispute: { openedBy: m.dispute.openedByRole, reason: m.dispute.reason, offers: m.dispute.proposals.map(function (p) { return { from: p.role, freelancerPct: p.freelancerPct, note: p.note }; }) },
        ruleBasedReview: m.dispute.review ? { recommendedPct: m.dispute.review.recommendedPct, findings: m.dispute.review.findings.map(function (f) { return f.text; }) } : null
      };
    }
    // r: { text, flags } from the AI, or { discarded: true } when its reply tried to decide the case. Text only: it moves no money.
    function setAiSummary(cid, mid, r) {
      var c = store.contracts[cid]; if (!c) return;
      var m = c.milestones.filter(function (x) { return x.id === mid; })[0];
      if (!m || !m.dispute || !m.dispute.review) return;
      r = typeof r === 'string' ? { text: r } : (r || {});
      var flags = (Array.isArray(r.flags) ? r.flags : []).filter(function (f) { return f === 'instructions'; });
      m.dispute.review.ai = { text: r.discarded ? '' : str(r.text, 3000), discarded: !!r.discarded, flags: flags, at: realNow() };
      log(c, 'system', 'ai_summary', r.discarded ? 'The AI summary for ' + m.title + ' was discarded because it tried to decide the case' : 'An AI summary of the evidence was added to the dispute on ' + m.title + ' (advisory only)');
      emit([c.clientId, c.freelancerId]);
    }
    function disputesNeedingAi() {
      var out = [];
      Object.keys(store.contracts).forEach(function (k) { store.contracts[k].milestones.forEach(function (m) { if (m.dispute && m.dispute.review && !m.dispute.review.ai && m.dispute.stage !== 'resolved') out.push({ contractId: k, milestoneId: m.id }); }); });
      return out;
    }

    /* ---------------- demo accounts so anyone can try it in one click ---------------- */
    function seedDemo() {
      if (!DEMO || Object.keys(store.users).length) return false;
      [['Riya Sharma', 'client@demo.in', 'client'], ['Arjun Mehta', 'freelancer@demo.in', 'freelancer'], ['Kabir Rao', 'freelancer2@demo.in', 'freelancer'],
        ['Meera Iyer', 'arbitrator@demo.in', 'arbitrator'], ['Asha Verma', 'admin@demo.in', 'admin']].forEach(function (d) {
        var du = createUser(d[0], d[1], d[2], { emailVerified: true });
        du.salt = 'demo-' + d[1]; du.pass = hashPassword('demo123', du.salt);
      });
      return true;
    }

    return {
      flags: flags, handle: handle, tick: tick, seedDemo: seedDemo, now: now, googleSignIn: googleSignIn, flushEmails: flushEmails,
      disputeRecord: disputeRecord, setAiSummary: setAiSummary, disputesNeedingAi: disputesNeedingAi,
      securityNotice: securityNotice, passkeySession: newSession, rotateSession:rotateSession,
      userIdFor: function (token) { try { return authed(token).id; } catch (e) { return null; } }
    };
  }

  return { createApp: createApp, emptyStore: emptyStore, sha256: sha256, DAY: DAY };
});
