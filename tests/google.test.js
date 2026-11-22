/* Tests for Google sign-in, using simulated Google keys. Run:  node tests/google.test.js */
const assert = require('assert');
const crypto = require('crypto');
const google = require('../server/google.js');
const { createApp, emptyStore } = require('../public/core.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name); }
async function atest(name, fn) { await fn(); passed++; console.log('  ✓ ' + name); }

const CLIENT = 'my-app.apps.googleusercontent.com';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256', use: 'sig' });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64u = (b) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
function sign(payload, opts = {}) {
  const header = { alg: 'RS256', kid: opts.kid || 'k1', typ: 'JWT' };
  const t = Math.floor(Date.now() / 1000);
  const body = Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '1234567890', email: 'priya@gmail.com', email_verified: true, name: 'Priya Nair', iat: t, exp: t + 3600, nonce: 'n1' }, payload);
  const data = b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(body));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(data), opts.key || privateKey);
  return data + '.' + b64u(sig);
}
const verify = (tok, o = {}) => google.verifyIdToken(tok, Object.assign({ keys: [jwk], clientId: CLIENT, nonce: 'n1' }, o));
const rejects = (tok, msg, o) => assert.throws(() => verify(tok, o), (e) => e.message.includes(msg), msg);

test('accepts a valid Google ID token', () => {
  const p = verify(sign({}));
  assert.deepStrictEqual([p.sub, p.email, p.name], ['1234567890', 'priya@gmail.com', 'Priya Nair']);
});
test('rejects a forged signature', () => rejects(sign({}, { key: other.privateKey }), 'signature'));
test('rejects a tampered token', () => { const t = sign({}).split('.'); t[1] = b64u(JSON.stringify({ sub: 'attacker', email: 'x@y.z' })); rejects(t.join('.'), 'signature'); });
test('rejects a token made for another app', () => rejects(sign({ aud: 'someone-else' }), 'different app'));
test('rejects a token not issued by Google', () => rejects(sign({ iss: 'https://evil.example' }), 'not issued by Google'));
test('rejects an expired token', () => rejects(sign({ exp: Math.floor(Date.now() / 1000) - 3600 }), 'expired'));
test('rejects an unverified email', () => rejects(sign({ email_verified: false }), 'not verified'));
test('rejects a replayed token with the wrong nonce', () => rejects(sign({ nonce: 'old' }), 'nonce'));
test('rejects an unknown signing key', () => rejects(sign({}, { kid: 'nope' }), 'Unknown signing key'));
test('rejects garbage', () => rejects('not-a-token', 'Malformed'));
test('builds the Google consent URL with state and nonce', () => {
  const u = new URL(google.authUrl({ clientId: CLIENT, redirectUri: 'http://localhost:3000/auth/google/callback', state: 's1', nonce: 'n1' }));
  assert.strictEqual(u.hostname, 'accounts.google.com');
  ['client_id', 'redirect_uri', 'state', 'nonce', 'scope'].forEach((k) => assert.ok(u.searchParams.get(k), k));
});

(async () => {
  await atest('swaps the code for an ID token (simulated Google)', async () => {
    const fake = async (url, opts) => {
      assert.ok(String(opts.body).includes('grant_type=authorization_code'));
      return { ok: true, json: async () => ({ id_token: 'tok123' }) };
    };
    assert.strictEqual(await google.exchangeCode({ code: 'c', clientId: CLIENT, clientSecret: 's', redirectUri: 'r', fetchFn: fake }), 'tok123');
  });

  const store = emptyStore();
  const app = createApp(store, { googleEnabled: true });
  app.seedDemo();
  const call = (m, p, b, t) => app.handle(m, p, b, t);

  test('health reports Google sign-in is on', () => assert.strictEqual(call('GET', '/api/health').body.google, true));
  test('new Google user picks a role, then is signed in', () => {
    const r = app.googleSignIn({ sub: 'g-1', email: 'Priya@Gmail.com', name: 'Priya Nair' });
    assert.strictEqual(r.kind, 'signup');
    const ex = call('POST', '/api/google/exchange', { code: r.code });
    assert.ok(ex.body.signup && ex.body.email === 'priya@gmail.com');
    assert.strictEqual(call('POST', '/api/google/complete', { code: r.code, role: 'banker' }).status, 400, 'role is validated');
    const done = call('POST', '/api/google/complete', { code: r.code, role: 'freelancer' });
    assert.ok(done.body.token);
    const me = call('GET', '/api/me', null, done.body.token).body.user;
    assert.ok(me.google && !me.hasPassword && me.role === 'freelancer');
    assert.strictEqual(call('POST', '/api/google/complete', { code: r.code, role: 'client' }).status, 400, 'code is single-use');
  });
  test('returning Google user is signed straight in', () => {
    const r = app.googleSignIn({ sub: 'g-1', email: 'priya@gmail.com' });
    assert.strictEqual(r.kind, 'login');
    assert.ok(call('POST', '/api/google/exchange', { code: r.code }).body.token);
    assert.strictEqual(call('POST', '/api/google/exchange', { code: r.code }).status, 400, 'code is single-use');
  });
  test('existing email account is linked to Google', () => {
    const r = app.googleSignIn({ sub: 'g-riya', email: 'client@demo.in', name: 'Riya' });
    assert.strictEqual(r.kind, 'login');
    const tok = call('POST', '/api/google/exchange', { code: r.code }).body.token;
    const me = call('GET', '/api/me', null, tok).body.user;
    assert.ok(me.google && me.hasPassword && me.email === 'client@demo.in');
    assert.ok(call('POST', '/api/login', { email: 'client@demo.in', password: 'demo123' }).body.token, 'password still works');
  });
  test('Google-only account cannot be used with a password', () => {
    const r = call('POST', '/api/login', { email: 'priya@gmail.com', password: 'anything' });
    assert.strictEqual(r.status, 400);
    assert.ok(/Google/.test(r.body.error));
  });
  test('unknown or expired codes are refused', () => {
    assert.strictEqual(call('POST', '/api/google/exchange', { code: 'made-up' }).status, 400);
    const r = app.googleSignIn({ sub: 'g-2', email: 'late@gmail.com' });
    store.oauthPending[r.code].exp = Date.now() - 1;
    assert.strictEqual(call('POST', '/api/google/exchange', { code: r.code }).status, 400);
  });
  test('a sign-in started in one browser cannot be finished in another', () => {
    const mine = { oauthBind: 'browser-a-secret' }, theirs = { oauthBind: 'browser-b-secret' };
    const r = app.googleSignIn({ sub: 'g-riya', email: 'client@demo.in', name: 'Riya' }, mine);
    assert.strictEqual(app.handle('POST', '/api/google/exchange', { code: r.code }, null, theirs).status, 400, 'another browser');
    assert.strictEqual(app.handle('POST', '/api/google/exchange', { code: r.code }, null, {}).status, 400, 'no cookie at all');
    assert.ok(/different browser/.test(app.handle('POST', '/api/google/exchange', { code: r.code }, null, {}).body.error));
    const ok = app.handle('POST', '/api/google/exchange', { code: r.code }, null, mine);
    assert.strictEqual(ok.status, 200); assert.ok(ok.body.token);
    const s2 = app.googleSignIn({ sub: 'g-3', email: 'new.person@gmail.com', name: 'New Person' }, mine);
    assert.strictEqual(app.handle('POST', '/api/google/complete', { code: s2.code, role: 'client' }, null, theirs).status, 400, 'sign-up is tied to the browser too');
    assert.strictEqual(app.handle('POST', '/api/google/complete', { code: s2.code, role: 'client' }, null, mine).status, 200);
  });
  console.log('\n' + passed + ' Google sign-in checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
