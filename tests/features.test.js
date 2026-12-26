/* Tests for accounts, security and the newer contract features. Run:  node tests/features.test.js */
const assert = require('assert');
const { createApp, emptyStore, DAY } = require('../public/core.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

function setup(extra) {
  const store = emptyStore();
  const events = [];
  const app = createApp(store, Object.assign({ onChange: (ids) => events.push(...ids), adminEmails: ['boss@holdfast.app'] }, extra || {}));
  app.seedDemo();
  const call = (tok, m, p, b, ctx) => app.handle(m, p, b, tok, ctx);
  const login = (email, pw = 'demo123') => call(null, 'POST', '/api/login', { email, password: pw }).body.token;
  const ok = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const C = login('client@demo.in'), F = login('freelancer@demo.in'), F2 = login('freelancer2@demo.in'), A = login('arbitrator@demo.in'), ADM = login('admin@demo.in');
  const mk = (extra2) => ok(call(C, 'POST', '/api/contracts', Object.assign({
    title: 'Logo design', freelancerEmail: 'freelancer@demo.in',
    milestones: [{ title: 'Sketches', amount: 5000, dueDays: 3, checklist: ['3 sketches'] }, { title: 'Final', amount: 10000, dueDays: 5, checklist: ['Vector files'] }]
  }, extra2 || {}))).contract;
  const act = (t, id, b) => call(t, 'POST', '/api/contracts/' + id + '/action', b);
  const lastMail = (to) => store.outbox.filter((e) => e.to === to).slice(-1)[0];
  const tokenFrom = (mail, kind) => (mail.text.match(new RegExp('#' + kind + '-([A-Za-z0-9]+)')) || [])[1];
  return { store, app, call, login, ok, C, F, F2, A, ADM, mk, act, lastMail, tokenFrom, events };
}

test('sessions are stored hashed and expire', () => {
  const s = setup();
  assert.ok(!s.store.sessions[s.C], 'raw token is never a key');
  assert.ok(Object.keys(s.store.sessions).every((k) => k.startsWith('h')));
  Object.values(s.store.sessions).forEach((x) => { x.exp = Date.now() - 1; });
  assert.strictEqual(s.call(s.C, 'GET', '/api/me').status, 401);
});
test('5 wrong passwords lock the account for 15 minutes', () => {
  const s = setup();
  for (let i = 0; i < 5; i++) assert.strictEqual(s.call(null, 'POST', '/api/login', { email: 'client@demo.in', password: 'nope' }).status, 401);
  const r = s.call(null, 'POST', '/api/login', { email: 'client@demo.in', password: 'demo123' });
  assert.strictEqual(r.status, 429, 'even the right password is refused while locked');
  assert.ok(/Too many/.test(r.body.error));
});
test('sign-up needs a strong password and a verified email before contracting', () => {
  const s = setup();
  assert.strictEqual(s.call(null, 'POST', '/api/register', { name: 'Vik', email: 'vik@mail.com', password: 'short', role: 'client' }).status, 400);
  assert.strictEqual(s.call(null, 'POST', '/api/register', { name: 'Vik', email: 'vik@mail.com', password: 'password', role: 'client' }).status, 400);
  const tok = s.ok(s.call(null, 'POST', '/api/register', { name: 'Vik', email: 'vik@mail.com', password: 'tiger-lamp-42', role: 'client' })).token;
  const r = s.call(tok, 'POST', '/api/contracts', { title: 'x', freelancerEmail: 'freelancer@demo.in', milestones: [{ title: 'a', amount: 1, dueDays: 1, checklist: ['b'] }] });
  assert.strictEqual(r.status, 403); assert.ok(/verify/i.test(r.body.error));
  const vt = s.tokenFrom(s.lastMail('vik@mail.com'), 'verify'); assert.ok(vt, 'verification email sent');
  s.ok(s.call(null, 'POST', '/api/verify', { token: vt }));
  assert.strictEqual(s.call(null, 'POST', '/api/verify', { token: vt }).status, 400, 'single use');
  assert.strictEqual(s.call(tok, 'POST', '/api/contracts', { title: 'x', freelancerEmail: 'freelancer@demo.in', milestones: [{ title: 'a', amount: 1, dueDays: 1, checklist: ['b'] }] }).status, 200);
});
test('forgot/reset password: no account probing, single-use link, signs out everywhere', () => {
  const s = setup();
  const n = s.store.outbox.length;
  s.ok(s.call(null, 'POST', '/api/password/forgot', { email: 'nobody@nowhere.com' }));
  assert.strictEqual(s.store.outbox.length, n, 'no email for unknown address, same reply');
  s.ok(s.call(null, 'POST', '/api/password/forgot', { email: 'client@demo.in' }));
  const old = s.tokenFrom(s.lastMail('client@demo.in'), 'reset');
  Object.values(s.store.users).find(u=>u.email==='client@demo.in').mailLog.reset[0]-=121000; // after the resend cooldown
  s.ok(s.call(null, 'POST', '/api/password/forgot', { email: 'client@demo.in' }));
  const rt = s.tokenFrom(s.lastMail('client@demo.in'), 'reset');
  assert.notEqual(rt,old);
  assert.equal(s.call(null, 'POST', '/api/password/reset', {token:old,password:'new-strong-pass-9'}).status,400);
  s.ok(s.call(null, 'POST', '/api/password/reset', { token: rt, password: 'new-strong-pass-9' }));
  assert.strictEqual(s.call(s.C, 'GET', '/api/me').status, 401, 'old session ended');
  assert.strictEqual(s.call(null, 'POST', '/api/password/reset', { token: rt, password: 'another-pass-99' }).status, 400);
  assert.ok(s.login('client@demo.in', 'new-strong-pass-9'));
});
test('account settings: name, password, email change with confirmation, sessions', () => {
  const s = setup();
  s.ok(s.call(s.C, 'POST', '/api/account/profile', { name: 'Riya S.' }));
  const other = s.login('client@demo.in');
  assert.strictEqual(s.ok(s.call(s.C, 'GET', '/api/account/sessions')).sessions.length, 2);
  assert.strictEqual(s.call(s.C, 'POST', '/api/account/password', { current: 'wrong', password: 'brand-new-pass-1' }).status, 400);
  s.ok(s.call(s.C, 'POST', '/api/account/password', { current: 'demo123', password: 'brand-new-pass-1' }));
  assert.strictEqual(s.call(other, 'GET', '/api/me').status, 401, 'other device signed out');
  assert.strictEqual(s.call(s.C, 'GET', '/api/me').status, 200, 'this device stays in');
  s.ok(s.call(s.C, 'POST', '/api/account/email', { email: 'riya@studio.in', password: 'brand-new-pass-1' }));
  assert.strictEqual(s.ok(s.call(s.C, 'GET', '/api/me')).user.email, 'client@demo.in', 'not changed until confirmed');
  s.ok(s.call(null, 'POST', '/api/verify', { token: s.tokenFrom(s.lastMail('riya@studio.in'), 'verify') }));
  assert.strictEqual(s.ok(s.call(s.C, 'GET', '/api/me')).user.email, 'riya@studio.in');
});
test('notification emails: one digest per person, respects preferences', () => {
  const s = setup();
  const c = s.mk();
  s.ok(s.call(s.F, 'POST', '/api/account/prefs', { email: { invite: false } }));
  s.app.flushEmails();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  s.ok(s.act(s.C, c.id, { action: 'message', text: 'Hi!' }));
  const before = s.store.outbox.length;
  assert.ok(s.app.flushEmails() >= 1);
  const mails = s.store.outbox.slice(before).filter((e) => e.to === 'freelancer@demo.in');
  assert.strictEqual(mails.length, 1, 'batched into one email');
  assert.ok(/updates/.test(mails[0].subject) && /funded/.test(mails[0].text) && /message/i.test(mails[0].text));
  assert.ok(s.events.includes(s.store.users[Object.keys(s.store.users).find((k) => s.store.users[k].email === 'freelancer@demo.in')].id), 'live update event fired');
});
test('accepting records the agreed terms fingerprint; accept needs explicit agreement', () => {
  const s = setup(); const c = s.mk();
  assert.strictEqual(s.act(s.F, c.id, { action: 'accept' }).status, 400);
  const v = s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }, { ip: '1.2.3.4' })).contract;
  assert.strictEqual(v.agreements.length, 2);
  assert.ok(v.agreements.every((g) => g.hash === v.termsHash && g.version === 1));
});
test('change requests: add, edit, extend, remove; funded money never changes', () => {
  const s = setup(); const c = s.mk();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  const ids = s.store.contracts[c.id].milestones.map((m) => m.id);
  const ms = ids.map((id) => ({ id }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'proposeChange', change: { type: 'edit', milestoneId: ms[0].id, amount: 1 } }).status, 400, 'funded milestone is locked');
  s.ok(s.act(s.F, c.id, { action: 'proposeChange', change: { type: 'add', title: 'Brand guide', amount: 4000, dueDays: 4, checklist: ['PDF guide'] } }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'proposeChange', change: { type: 'remove', milestoneId: ms[1].id } }).status, 400, 'one at a time');
  assert.strictEqual(s.act(s.F, c.id, { action: 'respondChange', accept: true }).status, 400, 'cannot accept own change');
  let v = s.ok(s.act(s.C, c.id, { action: 'respondChange', accept: true })).contract;
  assert.strictEqual(v.milestones.length, 3); assert.strictEqual(v.total, 19000);
  assert.ok(v.agreements.filter((g) => g.version === 2).length === 2, 'both agreed to version 2');
  s.ok(s.act(s.C, c.id, { action: 'proposeChange', change: { type: 'edit', milestoneId: ms[1].id, amount: 12000, dueDays: 6 } }));
  v = s.ok(s.act(s.F, c.id, { action: 'respondChange', accept: true })).contract;
  assert.strictEqual(v.milestones[1].amount, 12000);
  const due = s.store.contracts[c.id].milestones[0].dueAt;
  s.ok(s.act(s.F, c.id, { action: 'proposeChange', change: { type: 'extend', milestoneId: ms[0].id, extraDays: 2 } }));
  s.ok(s.act(s.C, c.id, { action: 'respondChange', accept: false }));
  assert.strictEqual(s.store.contracts[c.id].milestones[0].dueAt, due, 'declined change does nothing');
  s.ok(s.act(s.F, c.id, { action: 'proposeChange', change: { type: 'extend', milestoneId: ms[0].id, extraDays: 2 } }));
  s.ok(s.act(s.C, c.id, { action: 'respondChange', accept: true }));
  assert.strictEqual(s.store.contracts[c.id].milestones[0].dueAt, due + 2 * DAY);
  s.ok(s.act(s.C, c.id, { action: 'proposeChange', change: { type: 'remove', milestoneId: s.store.contracts[c.id].milestones[2].id } }));
  v = s.ok(s.act(s.F, c.id, { action: 'respondChange', accept: true })).contract;
  assert.strictEqual(v.milestones[2].status, 'cancelled');
});
function toJury(s, c) {
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  const mid = s.store.contracts[c.id].milestones[0].id;
  s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: mid, checked: [0], note: 'done', link: 'x' }));
  s.ok(s.act(s.C, c.id, { action: 'dispute', milestoneId: mid, reason: 'not good' }));
  s.ok(s.act(s.C, c.id, { action: 'escalate', milestoneId: mid }));
  s.ok(s.act(s.C, c.id, { action: 'escalate', milestoneId: mid }));
  return mid;
}
test('jury: picked at random from eligible arbitrators, anonymous, can step aside', () => {
  const s = setup();
  ['a1', 'a2', 'a3'].forEach((n) => { const t = s.ok(s.call(null, 'POST', '/api/register', { name: n, email: n + '@arb.org', password: 'arbiter-pass-1', role: 'arbitrator' })).token; });
  Object.values(s.store.users).filter(u => u.role === 'arbitrator').forEach(u => { u.emailVerified = true; });
  const c = s.mk(); const mid = toJury(s, c);
  const d = s.store.contracts[c.id].milestones[0].dispute;
  assert.strictEqual(d.jurors.length, 3, 'three jurors picked');
  const v = s.ok(s.call(s.C, 'GET', '/api/contracts/' + c.id)).contract;
  assert.strictEqual(v.milestones[0].dispute.jurors, undefined, 'jurors hidden from the parties');
  assert.strictEqual(v.milestones[0].dispute.jurySize, 3);
  // a juror steps aside → replaced by the remaining arbitrator
  const jurorIds = d.jurors.slice();
  const outsider = Object.keys(s.store.users).find((k) => s.store.users[k].role === 'arbitrator' && !jurorIds.includes(k));
  const jEmail = s.store.users[jurorIds[0]].email;
  const jt = s.login(jEmail, jEmail === 'arbitrator@demo.in' ? 'demo123' : 'arbiter-pass-1');
  s.ok(s.act(jt, c.id, { action: 'recuse', milestoneId: mid, reason: 'I know the client' }));
  assert.ok(d.jurors.includes(outsider) && !d.jurors.includes(jurorIds[0]));
  assert.strictEqual(s.act(jt, c.id, { action: 'vote', milestoneId: mid, freelancerPct: 50, note: 'x' }).status, 403, 'recused juror cannot vote');
});
test('jury deadline: incomplete jury keeps funds frozen', () => {
  const s = setup(); const c = s.mk(); const mid = toJury(s, c);
  const m = s.store.contracts[c.id].milestones[0];
  assert.strictEqual(m.dispute.jurors.length, 1, 'only one eligible arbitrator in the demo');
  s.ok(s.call(s.C, 'POST', '/api/clock/advance', { days: 8 }));
  assert.strictEqual(m.status, 'disputed');
  assert.strictEqual(m.dispute.outcome, null);
});
test('reviews after a contract ends, shown on the public profile', () => {
  const s = setup(); const c = s.mk();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'review', stars: 5, text: 'x' }).status, 400, 'not while active');
  s.ok(s.act(s.C, c.id, { action: 'cancel' }));
  s.ok(s.act(s.C, c.id, { action: 'review', stars: 4, text: 'Quick and friendly' }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'review', stars: 5 }).status, 400, 'once only');
  const fid = s.store.contracts[c.id].freelancerId;
  const pu = s.ok(s.call(s.F2, 'GET', '/api/users/' + fid)).user;
  assert.strictEqual(pu.stars, 4); assert.strictEqual(pu.reviews[0].text, 'Quick and friendly'); assert.strictEqual(pu.email, undefined, 'email hidden from others');
});
test('blocking stops new contracts; reports reach admins', () => {
  const s = setup();
  const fid = Object.keys(s.store.users).find((k) => s.store.users[k].email === 'freelancer@demo.in');
  s.ok(s.call(s.F, 'POST', '/api/users/' + s.store.users[Object.keys(s.store.users).find((k) => s.store.users[k].email === 'client@demo.in')].id + '/block'));
  const r = s.call(s.C, 'POST', '/api/contracts', { title: 'x', freelancerEmail: 'freelancer@demo.in', milestones: [{ title: 'a', amount: 1, dueDays: 1, checklist: ['b'] }] });
  assert.strictEqual(r.status, 403);
  s.ok(s.call(s.C, 'POST', '/api/reports', { userId: fid, reason: 'abuse', details: 'Rude messages' }));
  const reps = s.ok(s.call(s.ADM, 'GET', '/api/admin/reports')).reports;
  assert.strictEqual(reps[0].reason, 'abuse');
  assert.strictEqual(s.call(s.C, 'GET', '/api/admin/reports').status, 404, 'admins only');
});
test('admin: stats, search, suspend and restore an account', () => {
  const s = setup();
  const st = s.ok(s.call(s.ADM, 'GET', '/api/admin/stats'));
  assert.ok(st.users >= 5);
  const fu = s.ok(s.call(s.ADM, 'GET', '/api/admin/users?q=arjun')).users[0];
  assert.strictEqual(fu.email, 'freelancer@demo.in');
  s.ok(s.call(s.ADM, 'POST', '/api/admin/users/' + fu.id + '/freeze', { reason: 'Fake portfolio' }));
  assert.strictEqual(s.call(s.F, 'GET', '/api/me').status, 401, 'sessions ended');
  const lr = s.call(null, 'POST', '/api/login', { email: 'freelancer@demo.in', password: 'demo123' });
  assert.strictEqual(lr.status, 403); assert.ok(/Fake portfolio/.test(lr.body.error));
  s.ok(s.call(s.ADM, 'POST', '/api/admin/users/' + fu.id + '/unfreeze'));
  assert.ok(s.login('freelancer@demo.in'));
});
test('admin role comes only from ADMIN_EMAILS (or the demo seed)', () => {
  const s = setup();
  const t = s.ok(s.call(null, 'POST', '/api/register', { name: 'Boss', email: 'boss@holdfast.app', password: 'super-secret-9', role: 'client' })).token;
  assert.strictEqual(s.ok(s.call(t, 'GET', '/api/me')).user.role, 'admin');
});
test('search and paging', () => {
  const s = setup();
  for (let i = 0; i < 5; i++) s.mk({ title: 'Project ' + i });
  s.mk({ title: 'Mobile app' });
  const r = s.ok(s.call(s.C, 'GET', '/api/contracts?q=project&per=2&page=2'));
  assert.strictEqual(r.total, 5); assert.strictEqual(r.pages, 3); assert.strictEqual(r.contracts.length, 2);
  assert.strictEqual(s.ok(s.call(s.C, 'GET', '/api/contracts?q=arjun')).total, 6, 'search by the other person');
});
test('delete account: refused with open contracts, otherwise anonymised', () => {
  const s = setup(); s.mk();
  assert.strictEqual(s.call(s.C, 'POST', '/api/account/delete', { confirm: 'DELETE', password: 'demo123' }).status, 409);
  s.ok(s.call(s.F2, 'POST', '/api/account/delete', { confirm: 'DELETE', password: 'demo123' }));
  assert.strictEqual(s.call(null, 'POST', '/api/login', { email: 'freelancer2@demo.in', password: 'demo123' }).status, 401);
});
test('a failing action is rolled back completely', () => {
  const s = setup(); const c = s.mk();
  const before = JSON.stringify(s.store.contracts[c.id]);
  s.store.users[Object.keys(s.store.users).find((k) => s.store.users[k].email === 'freelancer@demo.in')].wallet = 0; // can't pay the deposit
  assert.strictEqual(s.act(s.F, c.id, { action: 'accept', agree: true }).status, 400);
  assert.strictEqual(JSON.stringify(s.store.contracts[c.id]), before);
});
test('production mode: no demo clock, mailbox or practice money', () => {
  const s = setup({ demo: false, practiceMoney: false });
  assert.strictEqual(Object.keys(s.store.users).length, 0, 'no demo accounts');
  const t = s.ok(s.call(null, 'POST', '/api/register', { name: 'Ana', email: 'ana@x.com', password: 'ana-strong-77', role: 'client' })).token;
  assert.strictEqual(s.call(t, 'POST', '/api/clock/advance', { days: 1 }).status, 404);
  assert.strictEqual(s.call(null, 'GET', '/api/dev/mailbox').status, 404);
  assert.strictEqual(s.call(t, 'POST', '/api/wallet/topup', { amount: 5 }).status, 403);
});

console.log('\n' + passed + ' feature checks passed');
