/*
 * Attack tests: tries to break in the way a real attacker would.
 * Run:  node tests/security.test.js
 */
const crypto = require('crypto');
const assert = require('assert');
const { createApp, emptyStore } = require('../public/core.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + (e.stack || e).split('\n').slice(0, 3).join('\n    ')); process.exitCode = 1; }
}
const strongHash = (pw, salt) => crypto.scryptSync(pw, salt, 32, salt.startsWith('s2$') ? { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } : {}).toString('hex');
function make(opts) {
  const store = emptyStore();
  const errors = [];
  const app = createApp(store, Object.assign({
    randomId: () => crypto.randomBytes(12).toString('hex'), hashPassword: strongHash,
    safeEqual: (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); },
    demo: false, practiceMoney: true, adminEmails: ['boss@hf.test'], onError: (e) => errors.push(e)
  }, opts || {}));
  const call = (m, p, b, t) => app.handle(m, p, b, t, { ip: '1.2.3.4', ua: 'test' });
  function user(name, email, role) {
    const r = call('POST', '/api/register', { name, email, password: 'tangerine-kayak-9', role });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const tok = r.body.token;
    const verify = store.outbox.filter((m) => m.to === email).pop();
    const vt = verify.text.match(/#verify-([a-z0-9]+)/)[1];
    assert.strictEqual(call('POST', '/api/verify', { token: vt }).status, 200);
    return { tok, id: call('GET', '/api/me', null, tok).body.user.id, email };
  }
  return { store, app, call, user, errors };
}
function contractFor(env, c, f) {
  const r = env.call('POST', '/api/contracts', {
    title: 'Site', freelancerEmail: f.email, terms: { stakePct: 10, reviewDays: 7, inactivityDays: 7, cancelFeePct: 10 },
    milestones: [{ title: 'A', amount: 5000, dueDays: 5, checklist: ['x'] }, { title: 'B', amount: 5000, dueDays: 5, checklist: ['y'] }]
  }, c.tok);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  return r.body.contract;
}

/* ---------- Users see only their data ---------- */
test('strangers cannot read, act on, export or verify someone else\'s contract', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), f = E.user('Free Lancer', 'f@hf.test', 'freelancer'), x = E.user('Eve Stranger', 'x@hf.test', 'freelancer');
  const k = contractFor(E, c, f);
  for (const [m, p, b] of [['GET', '/api/contracts/' + k.id], ['GET', '/api/contracts/' + k.id + '/export'], ['GET', '/api/contracts/' + k.id + '/verify'],
    ['POST', '/api/contracts/' + k.id + '/action', { action: 'accept', agree: true }], ['POST', '/api/contracts/' + k.id + '/action', { action: 'message', text: 'hi' }],
    ['GET', '/api/admin/contracts/' + k.id]]) {
    const r = E.call(m, p, b, x.tok);
    assert(r.status === 403 || r.status === 404, m + ' ' + p + ' gave ' + r.status);
  }
  const list = E.call('GET', '/api/contracts?status=all', null, x.tok).body;
  assert.strictEqual(list.total, 0);
  assert.strictEqual(E.call('GET', '/api/contracts?status=all&q=Site', null, x.tok).body.total, 0);
});
test('strangers cannot download someone else\'s files', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), x = E.user('Eve Stranger', 'x@hf.test', 'client');
  const up = E.call('POST', '/api/files', { name: 'secret.txt', data: Buffer.from('top secret').toString('base64') }, c.tok);
  assert.strictEqual(up.status, 200);
  const r = E.call('GET', '/api/files/' + up.body.file.id, null, x.tok);
  assert.strictEqual(r.status, 403);
  assert(!JSON.stringify(r.body).includes('top secret'));
});
test('profiles and lookups never show other people\'s private data', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), x = E.user('Eve Stranger', 'x@hf.test', 'client');
  const p = E.call('GET', '/api/users/' + c.id, null, x.tok).body.user;
  assert(!p.email && p.wallet === undefined && !p.pass && !p.salt && !p.googleId);
  const all = JSON.stringify(E.call('GET', '/api/me', null, x.tok).body) + JSON.stringify(E.call('GET', '/api/users/lookup?email=c@hf.test', null, x.tok).body);
  assert(!/"pass"|"salt"|"mailLog"|"loginLock"/.test(all), 'secrets leaked: ' + all.slice(0, 200));
});
test('you can only sign out your own devices', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), x = E.user('Eve Stranger', 'x@hf.test', 'client');
  const sid = E.call('GET', '/api/account/sessions', null, c.tok).body.sessions[0].id;
  E.call('POST', '/api/account/sessions/revoke', { id: sid }, x.tok);
  assert.strictEqual(E.call('GET', '/api/me', null, c.tok).status, 200);
});
test('sessions are stored only as hashes', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client');
  assert(!JSON.stringify(E.store).includes(c.tok), 'raw session token found in the database');
});

/* ---------- Lock the admin page ---------- */
test('admin pages are invisible to everyone else', () => {
  const E = make(), x = E.user('Eve Stranger', 'x@hf.test', 'client');
  for (const p of ['stats', 'users', 'reports', 'disputes']) assert.strictEqual(E.call('GET', '/api/admin/' + p, null, x.tok).status, 404);
  assert.strictEqual(E.call('POST', '/api/admin/users/' + x.id + '/freeze', { reason: 'x' }, x.tok).status, 404);
  assert.strictEqual(E.call('GET', '/api/admin/stats', null, null).status, 401);
});
test('signing up with the admin\'s email first does not make you an admin', () => {
  const E = make();
  const r = E.call('POST', '/api/register', { name: 'Imposter', email: 'boss@hf.test', password: 'tangerine-kayak-9', role: 'client' });
  assert.strictEqual(E.call('GET', '/api/admin/stats', null, r.body.token).status, 404, 'unconfirmed admin email got in');
  assert.strictEqual(E.call('GET', '/api/me', null, r.body.token).body.isAdmin, false);
});
test('a stored "admin" role without being on ADMIN_EMAILS gets nothing', () => {
  const E = make(), x = E.user('Eve Stranger', 'x@hf.test', 'client');
  E.store.users[x.id].role = 'admin';
  assert.strictEqual(E.call('GET', '/api/admin/stats', null, x.tok).status, 404);
});
test('the real admin, once confirmed, gets in', () => {
  const E = make(), a = E.user('Boss', 'boss@hf.test', 'client');
  assert.strictEqual(E.call('GET', '/api/admin/stats', null, a.tok).status, 200);
});

/* ---------- Proper login + hash passwords ---------- */
test('passwords are salted and hashed with scrypt, never stored', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), u = E.store.users[c.id];
  assert(u.salt.startsWith('s2$') && u.pass.length === 64 && !JSON.stringify(E.store).includes('tangerine-kayak-9'));
  const c2 = E.user('Other', 'o@hf.test', 'client');
  assert.notStrictEqual(E.store.users[c2.id].pass, u.pass, 'same password, different hash');
});
test('old password hashes upgrade on the next login', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), u = E.store.users[c.id];
  u.salt = 'oldsalt'; u.pass = strongHash('tangerine-kayak-9', 'oldsalt');
  assert.strictEqual(E.call('POST', '/api/login', { email: 'c@hf.test', password: 'tangerine-kayak-9' }).status, 200);
  assert(u.salt.startsWith('s2$'));
  assert.strictEqual(E.call('POST', '/api/login', { email: 'c@hf.test', password: 'tangerine-kayak-9' }).status, 200);
});
test('weak and common passwords are refused', () => {
  const E = make();
  for (const pw of ['short', 'password', '12345678', 'qwerty123', 'aaaaaaaa']) assert.strictEqual(E.call('POST', '/api/register', { name: 'A B', email: 'a' + pw.length + '@hf.test', password: pw, role: 'client' }).status, 400, pw);
});
test('wrong email and wrong password give the same answer', () => {
  const E = make(); E.user('Cli Ent', 'c@hf.test', 'client');
  const a = E.call('POST', '/api/login', { email: 'c@hf.test', password: 'nope-nope-1' }), b = E.call('POST', '/api/login', { email: 'nobody@hf.test', password: 'nope-nope-1' });
  assert.deepStrictEqual([a.status, a.body], [b.status, b.body]);
});
test('Google sign-in removes a squatter\'s password from an unconfirmed account', () => {
  const E = make();
  const r = E.call('POST', '/api/register', { name: 'Squatter', email: 'victim@gmail.com', password: 'tangerine-kayak-9', role: 'client' });
  E.app.googleSignIn({ sub: 'g-123', email: 'victim@gmail.com', name: 'Victim' }, {});
  assert.strictEqual(E.call('GET', '/api/me', null, r.body.token).status, 401, 'squatter still signed in');
  assert.notStrictEqual(E.call('POST', '/api/login', { email: 'victim@gmail.com', password: 'tangerine-kayak-9' }).status, 200, 'squatter password still works');
});

/* ---------- Stop login spam ---------- */
test('5 wrong passwords lock the account for 15 minutes', () => {
  const E = make(); E.user('Cli Ent', 'c@hf.test', 'client');
  for (let i = 0; i < 5; i++) E.call('POST', '/api/login', { email: 'c@hf.test', password: 'wrong-' + i });
  assert.strictEqual(E.call('POST', '/api/login', { email: 'c@hf.test', password: 'tangerine-kayak-9' }).status, 429);
});
test('reset and verification emails cannot be used to flood an inbox', () => {
  const E = make(); E.user('Cli Ent', 'c@hf.test', 'client');
  const before = E.store.outbox.length;
  for (let i = 0; i < 20; i++) assert.strictEqual(E.call('POST', '/api/password/forgot', { email: 'c@hf.test' }).status, 200);
  assert.strictEqual(E.store.outbox.length - before, 1);
});

/* ---------- Check every form ---------- */
test('every form survives junk input without crashing or storing huge data', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client'), f = E.user('Free Lancer', 'f@hf.test', 'freelancer');
  const k = contractFor(E, c, f);
  E.call('POST', '/api/contracts/' + k.id + '/action', { action: 'accept', agree: true }, f.tok);
  const junk = [null, undefined, true, -1, 0, 1e308, -1e308, NaN, 'NaN', '', ' ', 'x'.repeat(200000), '<script>alert(1)</script>', [], [1, 2], {}, { $gt: '' }, { toString: 1 }, '__proto__', '../../etc/passwd'];
  const fields = ['name', 'email', 'password', 'role', 'title', 'description', 'text', 'note', 'reason', 'details', 'amount', 'days', 'freelancerPct', 'milestoneId', 'fileId', 'link', 'checked',
    'stars', 'accept', 'agree', 'change', 'milestones', 'terms', 'freelancerEmail', 'token', 'code', 'id', 'current', 'confirm', 'q', 'data', 'type', 'userId', 'contractId', 'fundNext', 'endAfter', 'previewFileId', 'fullFileId', 'extraDays'];
  const actions = ['accept', 'decline', 'fund', 'submit', 'approve', 'revise', 'dispute', 'propose', 'vote', 'acceptOffer', 'escalate', 'acceptReview', 'recuse', 'checkin', 'message', 'markRead',
    'withdraw', 'cancel', 'endGhosted', 'reassign', 'proposeChange', 'respondChange', 'withdrawChange', 'review', 'nonsense', '__proto__', 'constructor', 'toString'];
  const routes = [['POST', '/api/register'], ['POST', '/api/login'], ['POST', '/api/verify'], ['POST', '/api/password/forgot'], ['POST', '/api/password/reset'], ['POST', '/api/contracts'],
    ['POST', '/api/files'], ['POST', '/api/reports'], ['POST', '/api/account/profile'], ['POST', '/api/account/password'], ['POST', '/api/account/email'], ['POST', '/api/account/prefs'],
    ['POST', '/api/account/sessions/revoke'], ['POST', '/api/wallet/topup'], ['POST', '/api/google/exchange'], ['POST', '/api/google/complete'], ['GET', '/api/contracts?q=%00&page=-9&per=1e9'],
    ['GET', '/api/users/lookup?email=%27%22%3C'], ['GET', '/api/users/__proto__'], ['GET', '/api/contracts/__proto__'], ['GET', '/api/files/constructor'], ['POST', '/api/users/__proto__/block']];
  let n = 0, rnd = 7;
  const pick = (a) => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return a[rnd % a.length]; };
  for (let i = 0; i < 2500; i++) {
    const body = {};
    for (let j = 0; j < 4; j++) body[pick(fields)] = pick(junk);
    const who = pick([c.tok, f.tok, null, 'garbage-token']);
    let r;
    if (i % 2) { body.action = pick(actions); body.milestoneId = pick([k.milestones[0].id, k.milestones[1].id, pick(junk)]); r = E.call('POST', '/api/contracts/' + k.id + '/action', body, who); }
    else { const [m, p] = pick(routes); r = E.call(m, p, body, who); }
    assert(r.status < 500, 'server error (' + (i % 2 ? 'action' : 'route') + ') ' + (E.errors[0] && E.errors[0].stack || '').split('\n').slice(0, 3).join(' | ') + ' for ' + JSON.stringify(body).slice(0, 200) + ' -> ' + JSON.stringify(r.body));
    n++;
  }
  for (const b of ['not an object', 42, null, [1, 2]]) assert(E.call('POST', '/api/login', b).status < 500);
  assert.strictEqual(E.errors.length, 0, 'unexpected errors: ' + E.errors.map((e) => e.message).join('; '));
  const longest = JSON.stringify(E.store).match(/"(?:[^"\\]|\\.){20000,}"/);
  assert(!longest || /"data"/.test(JSON.stringify(E.store).slice(longest.index - 10, longest.index)), 'a form stored a giant string');
  assert(Object.prototype.polluted === undefined && ({}).isAdmin === undefined, 'prototype pollution');
  assert(n === 2500);
});
test('names in avatars are escaped too', () => {
  const ui = require('fs').readFileSync(__dirname + '/../public/ui.js', 'utf8');
  assert(/function initials\(n\) \{ return esc\(/.test(ui));
});

/* ---------- Error details ---------- */
test('crashes answer with a plain message, never a stack trace', () => {
  const E = make({ onError: () => {} }), c = E.user('Cli Ent', 'c@hf.test', 'client');
  E.store.contracts.boom = { id: 'boom', get milestones() { throw new Error('internal detail /home/secret/path'); } };
  const r = E.call('GET', '/api/contracts/boom', null, c.tok);
  assert(r.status >= 400);
  assert(!/home|secret|stack|at Object/.test(JSON.stringify(r.body)));
});

/* ---------- Debug mode ---------- */
test('demo-only tools are off outside demo mode', () => {
  const E = make(), c = E.user('Cli Ent', 'c@hf.test', 'client');
  assert.strictEqual(E.call('GET', '/api/dev/mailbox', null, c.tok).status, 404);
  assert.strictEqual(E.call('POST', '/api/clock/advance', { days: 30 }, c.tok).status, 404);
  assert.strictEqual(E.call('POST', '/api/login', { email: 'client@demo.in', password: 'demo123' }).status, 401);
  assert.strictEqual(E.app.seedDemo(), false);
});

console.log('\n' + passed + ' security tests passed');
