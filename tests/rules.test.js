/* Scenario tests for the rules engine. Run:  node tests/rules.test.js */
const assert = require('assert');
const crypto = require('crypto');
const { createApp, emptyStore, sha256 } = require('../public/core.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }

// sha256 matches Node's
['', 'abc', 'hello world', 'ünïcødé ₹', 'x'.repeat(1000)].forEach((s) =>
  assert.strictEqual(sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex')));
console.log('  ✓ SHA-256 matches Node crypto');

function setup() {
  const store = emptyStore();
  const app = createApp(store);
  app.seedDemo();
  const call = (tok, m, p, b) => app.handle(m, p, b, tok);
  const login = (email) => call(null, 'POST', '/api/login', { email, password: 'demo123' }).body.token;
  const C = login('client@demo.in'), F = login('freelancer@demo.in'), F2 = login('freelancer2@demo.in'), A = login('arbitrator@demo.in');
  const me = (t) => call(t, 'GET', '/api/me').body.user;
  const create = (extra) => {
    const r = call(C, 'POST', '/api/contracts', Object.assign({
      title: 'Website', freelancerEmail: 'freelancer@demo.in',
      milestones: [
        { title: 'Design', amount: 10000, dueDays: 5, checklist: ['Homepage mockup', 'Mobile mockup'], revisionsAllowed: 1 },
        { title: 'Build', amount: 20000, dueDays: 10, checklist: ['Site live'], revisionsAllowed: 2 },
        { title: 'Launch', amount: 10000, dueDays: 3, checklist: ['Deployed'], revisionsAllowed: 0 }
      ],
      terms: { stakePct: 10, reviewDays: 7, inactivityDays: 6, cancelFeePct: 20 }
    }, extra || {}));
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body.contract;
  };
  const act = (t, id, b) => call(t, 'POST', '/api/contracts/' + id + '/action', b);
  const ok = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body.contract; };
  const adv = (days) => call(C, 'POST', '/api/clock/advance', { days });
  const upload = (t) => call(t, 'POST', '/api/files', { name: 'a.txt', type: 'text/plain', data: Buffer.from('final work').toString('base64') }).body.file.id;
  return { store, app, call, C, F, F2, A, me, create, act, ok, adv, upload };
}
function totalMoney(s) { return Object.values(s.store.users).reduce((x, u) => x + u.wallet, 0); }
function heldInContracts(s) {
  return Object.values(s.store.contracts).reduce((x, c) => x + c.milestones.reduce((y, m) => y + (['funded', 'revision', 'submitted', 'disputed'].includes(m.status) ? m.amount : 0), 0) + (c.stake.status === 'held' ? c.stake.amount : 0), 0);
}
function conserved(s, start) { assert.strictEqual(totalMoney(s) + heldInContracts(s), start, 'money must be conserved'); }

test('happy path: deposit, funding order, locked file, fund-next rule, completion', () => {
  const s = setup(); const start = totalMoney(s);
  let c = s.create();
  assert.strictEqual(c.stake.amount, 4000);
  c = s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  assert.strictEqual(c.status, 'active');
  assert.strictEqual(c.stake.status, 'pending'); assert.strictEqual(s.me(s.F).wallet, 10000);
  assert.strictEqual(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[0].id, checked: [0, 1], note: 'x', link: 'y' }).status, 400, 'cannot submit unfunded');
  assert.strictEqual(s.act(s.C, c.id, { action: 'fund', milestoneId: c.milestones[1].id }).status, 400, 'must fund in order');
  c = s.ok(s.act(s.C, c.id, { action: 'fund' }));
  assert.strictEqual(c.stake.status, 'held'); assert.strictEqual(s.me(s.F).wallet, 6000);
  assert.strictEqual(c.escrowHeld, 10000);
  assert.strictEqual(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[0].id, checked: [0], note: 'x', link: 'y' }).status, 400, 'all checklist items required');
  const fid = s.upload(s.F);
  c = s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[0].id, checked: [0, 1], note: 'done', fullFileId: fid }));
  assert.strictEqual(s.call(s.C, 'GET', '/api/files/' + fid).status, 403, 'client cannot download before paying');
  const cv = s.call(s.C, 'GET', '/api/contracts/' + c.id).body.contract;
  assert.strictEqual(cv.milestones[0].submissions[0].fullFileId, null, 'file id hidden from client view');
  assert.ok(cv.milestones[0].submissions[0].fullFile.locked);
  assert.strictEqual(s.act(s.C, c.id, { action: 'approve', milestoneId: c.milestones[0].id }).status, 409, 'fund-next rule');
  c = s.ok(s.act(s.C, c.id, { action: 'approve', milestoneId: c.milestones[0].id, fundNext: true }));
  assert.strictEqual(c.milestones[0].status, 'released');
  assert.strictEqual(c.milestones[1].status, 'funded');
  assert.strictEqual(s.call(s.C, 'GET', '/api/files/' + fid).status, 200, 'unlocked after payment');
  c = s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[1].id, checked: [0], note: 'built', link: 'http://x' }));
  c = s.ok(s.act(s.C, c.id, { action: 'approve', milestoneId: c.milestones[1].id, fundNext: true }));
  c = s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[2].id, checked: [0], note: 'live', link: 'http://x' }));
  c = s.ok(s.act(s.C, c.id, { action: 'approve', milestoneId: c.milestones[2].id }));
  assert.strictEqual(c.status, 'completed');
  assert.strictEqual(c.stake.status, 'returned');
  assert.strictEqual(s.me(s.F).wallet, 10000 + 40000);
  conserved(s, start);
  const v = s.call(s.C, 'GET', '/api/contracts/' + c.id + '/verify').body;
  assert.ok(v.ok && v.entries > 5);
});

test('client ghosting: auto-release after review window, then freelancer can close with fee', () => {
  const s = setup(); const start = totalMoney(s);
  let c = s.create();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  c = s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: c.milestones[0].id, checked: [0, 1], note: 'done', link: 'x' }));
  s.adv(6.5);
  c = s.call(s.F, 'GET', '/api/contracts/' + c.id).body.contract;
  assert.strictEqual(c.milestones[0].status, 'submitted');
  s.adv(1);
  c = s.call(s.F, 'GET', '/api/contracts/' + c.id).body.contract;
  assert.strictEqual(c.milestones[0].status, 'released');
  assert.ok(c.milestones[0].autoReleased);
  assert.strictEqual(s.act(s.F, c.id, { action: 'endGhosted' }).status, 400, 'too early');
  s.adv(7);
  c = s.ok(s.act(s.F, c.id, { action: 'endGhosted' }));
  assert.strictEqual(c.status, 'ended_client_unresponsive');
  assert.strictEqual(s.me(s.F).wallet, 10000 + 10000 + 6000); // 20% of the 30000 remaining
  const rep = s.call(s.C, 'GET', '/api/me').body.reputation;
  assert.ok(rep.autoReleases === 1 && rep.ghostedContracts === 1 && rep.score < 70);
  conserved(s, start);
});

test('freelancer abandonment: warning, removal, refund + deposit to client, reassignment with handover', () => {
  const s = setup(); const start = totalMoney(s);
  let c = s.create();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  s.ok(s.act(s.F, c.id, { action: 'checkin', note: 'started wireframes' }));
  s.adv(3.5);
  let n = s.call(s.F, 'GET', '/api/me').body.notifications;
  assert.ok(n.some((x) => /Heartbeat warning/.test(x.text)));
  s.adv(3);
  assert.strictEqual(s.call(s.C, 'GET', '/api/contracts/' + c.id).body.contract.status, 'active'); s.adv(1);
  c = s.call(s.C, 'GET', '/api/contracts/' + c.id).body.contract;
  assert.strictEqual(c.status, 'needs_freelancer');
  assert.strictEqual(c.stake.status, 'forfeited');
  assert.strictEqual(s.me(s.C).wallet, 100000 + 4000);
  c = s.ok(s.act(s.C, c.id, { action: 'reassign', email: 'freelancer2@demo.in' }));
  c = s.ok(s.act(s.F2, c.id, { action: 'accept', agree: true }));
  assert.strictEqual(c.checkins.length, 1, 'new freelancer sees the handover pack');
  assert.strictEqual(s.call(s.F, 'GET', '/api/contracts/' + c.id).status, 403, 'removed freelancer loses access');
  const rep = s.call(s.C, 'GET', '/api/users/lookup?email=freelancer@demo.in').body.user.reputation;
  assert.strictEqual(rep.abandonments, 1);
  conserved(s, start);
});

test('dispute ladder: negotiation → automated review → jury median → split payout', () => {
  const s = setup(); const start = totalMoney(s);
  let c = s.create();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  const mid = c.milestones[0].id;
  s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: mid, checked: [0, 1], note: 'done', link: 'x' }));
  s.ok(s.act(s.C, c.id, { action: 'revise', milestoneId: mid, note: 'mobile broken' }));
  s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: mid, checked: [0, 1], note: 'fixed', link: 'x' }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'revise', milestoneId: mid, note: 'again' }).status, 400, 'revision limit');
  s.ok(s.act(s.C, c.id, { action: 'dispute', milestoneId: mid, reason: 'not what I asked' }));
  s.ok(s.act(s.C, c.id, { action: 'propose', milestoneId: mid, freelancerPct: 30 }));
  assert.strictEqual(s.act(s.C, c.id, { action: 'acceptOffer', milestoneId: mid }).status, 400);
  s.ok(s.act(s.F, c.id, { action: 'propose', milestoneId: mid, freelancerPct: 90 }));
  c = s.ok(s.act(s.C, c.id, { action: 'escalate', milestoneId: mid }));
  const rec = c.milestones[0].dispute.review.recommendedPct;
  assert.ok(rec > 0 && rec <= 100);
  s.ok(s.act(s.C, c.id, { action: 'acceptReview', milestoneId: mid }));
  c = s.ok(s.act(s.F, c.id, { action: 'escalate', milestoneId: mid }));
  assert.strictEqual(c.milestones[0].dispute.stage, 'jury');
  c = s.ok(s.act(s.A, c.id, { action: 'vote', milestoneId: mid, freelancerPct: 70, note: 'mostly delivered' }));
  assert.strictEqual(c.milestones[0].dispute.stage, 'decision'); s.adv(2.1); c = s.call(s.C, 'GET', '/api/contracts/' + c.id).body.contract;
  assert.strictEqual(c.milestones[0].status, 'resolved'); // only 1 arbitrator in demo → jury size 1
  assert.strictEqual(c.milestones[0].dispute.outcome.toFreelancer, 7000);
  conserved(s, start);
});

test('negotiated settlement and client cancellation with fee', () => {
  const s = setup(); const start = totalMoney(s);
  let c = s.create();
  s.ok(s.act(s.F, c.id, { action: 'accept', agree: true }));
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  const mid = c.milestones[0].id;
  s.ok(s.act(s.F, c.id, { action: 'submit', milestoneId: mid, checked: [0, 1], note: 'done', link: 'x' }));
  s.ok(s.act(s.F, c.id, { action: 'dispute', milestoneId: mid, reason: 'client wants extra scope' }));
  s.ok(s.act(s.F, c.id, { action: 'propose', milestoneId: mid, freelancerPct: 80 }));
  c = s.ok(s.act(s.C, c.id, { action: 'acceptOffer', milestoneId: mid }));
  assert.strictEqual(c.milestones[0].status, 'resolved');
  assert.ok(c.milestones[0].fullUnlocked);
  s.ok(s.act(s.C, c.id, { action: 'fund' }));
  c = s.ok(s.act(s.C, c.id, { action: 'cancel' }));
  assert.strictEqual(c.status, 'cancelled');
  assert.strictEqual(c.stake.status, 'returned');
  conserved(s, start);
});

test('security: strangers and wrong roles are blocked', () => {
  const s = setup();
  const c = s.create();
  assert.strictEqual(s.call(s.F2, 'GET', '/api/contracts/' + c.id).status, 403);
  assert.strictEqual(s.act(s.F2, c.id, { action: 'accept', agree: true }).status, 403);
  assert.strictEqual(s.call(null, 'GET', '/api/contracts').status, 401);
  assert.strictEqual(s.call(s.F, 'POST', '/api/contracts', { title: 'x' }).status, 403);
  assert.strictEqual(s.call(null, 'POST', '/api/login', { email: 'client@demo.in', password: 'nope' }).status, 401);
});

console.log('\n' + passed + ' scenario groups passed');
