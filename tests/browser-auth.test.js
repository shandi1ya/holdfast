// Exercise the static client with WebCrypto and a simulated Google SDK. No network or credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '../public/ui.js'), 'utf8');
function part(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert(a >= 0 && b > a);
  return source.slice(a, b);
}
const client = '1234567890-abcdefgh12.apps.googleusercontent.com';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
function token(nonce, kid) {
  const data = b64({ alg: 'RS256', kid }) + '.' + b64({
    aud: client, iss: 'https://accounts.google.com', exp: Math.floor(Date.now()/1000)+60,
    nonce, email: 'demo@example.test', sub: 'google-profile', email_verified: true
  });
  return data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
}
async function run() {
  let mode = 'server', kid = 'first', options, finished, attempts = 0;
  const box = { getBoundingClientRect: () => ({ width: 300 }), firstChild: {} };
  const context = vm.createContext({
    crypto: crypto.webcrypto, navigator: { userAgent: 'Test' }, TextEncoder, TextDecoder, atob, AbortSignal,
    GLOGO: '', TrustCore: require('../public/core'), Store: { get: () => null, set() {} },
    $: sel => sel === '#gsi-btn' ? box : { getAttribute: () => client, setAttribute() {} },
    window: { addEventListener() {} }, setInterval() {}, setTimeout, clearTimeout,
    document: { querySelector: () => ({ getAttribute: () => mode }), documentElement: { getAttribute: () => 'light' },
      createElement: () => ({}), head: { appendChild: sc => { attempts++; queueMicrotask(() => sc.onerror()); } } },
    fetch: async url => {
      if (url === '/api/health') throw new Error('outage');
      return { ok: true, json: async () => ({ keys: [{ ...jwk, kid }] }) };
    },
    finishGoogle: code => { finished = code; }, toast: msg => { throw new Error(msg); }
  });
  vm.runInContext(part('  var Api = {', '  /* ---------------- helpers') +
    part('  var GOOGLE_CLIENT =', '  // Back from Google:'), context);
  const { Api } = context;
  await assert.rejects(Api.init(), /outage/);
  assert.equal(Api.mode, null);
  assert.equal(Api.local, null);
  mode = 'static';
  await Api.init();
  assert.equal(Api.mode, 'local');
  context.mountGoogle();
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  assert.equal(attempts, 1);
  assert.match(box.innerHTML, /Retry Google/);
  context.window.google = { accounts: { id: { initialize: o => { options = o; }, renderButton() {} } } };
  box.firstChild.onclick();
  await flush();
  assert.equal(options.client_id, client);
  await assert.rejects(context.verifyGoogleToken(token('other', kid)), /another attempt/);
  const first = token(options.nonce, kid);
  async function exchange(credential) {
    finished = null;
    options.callback({ credential });
    for (let i = 0; !finished && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert(finished);
    return Api.call('POST', '/api/google/exchange', { code: finished });
  }
  assert((await exchange(first)).signup);
  const created = await Api.call('POST', '/api/google/complete', { code: finished, role: 'client' });
  assert(created.token);
  await assert.rejects(context.verifyGoogleToken(first), /another attempt/);
  kid = 'rotated';
  context.mountGoogle();
  await flush();
  assert((await exchange(token(options.nonce, kid))).token);
  console.log('Static Google signup, returning login, retry, nonce, key refresh and server outage checks passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
