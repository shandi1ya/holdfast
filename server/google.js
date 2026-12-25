/*
 * Google sign-in (OAuth 2.0 / OpenID Connect, "authorization code" flow).
 *
 *   1. /auth/google           → we send the browser to Google with a random "state" value
 *   2. Google asks the person to pick an account and agree
 *   3. /auth/google/callback  → Google sends back a one-time "code"
 *   4. The server swaps the code for an "ID token" (a signed message from Google)
 *   5. We check that token's signature with Google's public keys, and that it was made
 *      for our app (audience), by Google (issuer), is not expired, and the email is verified.
 *
 * Uses only Node's built-in crypto and fetch. Nothing to install.
 */
const crypto = require('crypto');

// The *_URL overrides exist only so tests can point at a stand-in Google. Leave them unset.
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const CERTS_URL = process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

function b64urlDecode(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function authUrl({ clientId, redirectUri, state, nonce }) {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
    scope: 'openid email profile', state, nonce, prompt: 'select_account'
  });
  return AUTH_URL + '?' + q.toString();
}

async function exchangeCode({ code, clientId, clientSecret, redirectUri, fetchFn = fetch }) {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }).toString()
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.id_token) throw new Error('Google did not accept the sign-in code' + (j.error ? ' (' + j.error + ')' : ''));
  return j.id_token;
}

// Google rotates its signing keys, so cache them for an hour.
let jwksCache = { at: 0, keys: null };
async function googleKeys(fetchFn = fetch, refresh = false) {
  if (!refresh && jwksCache.keys && Date.now() - jwksCache.at < 3600 * 1000) return jwksCache.keys;
  const res = await fetchFn(CERTS_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Could not load Google signing keys');
  const j = await res.json();
  jwksCache = { at: Date.now(), keys: j.keys };
  return j.keys;
}

async function verifyCurrentToken(token, options) {
  try { return verifyIdToken(token, { ...options, keys: await googleKeys() }); }
  catch (err) {
    if (err.message !== 'Unknown signing key') throw err;
    return verifyIdToken(token, { ...options, keys: await googleKeys(fetch, true) });
  }
}

/* Verify a Google ID token. `keys` is a list of public keys in JWK format. Throws if anything is wrong. */
function verifyIdToken(idToken, { keys, clientId, nonce, now = Date.now() }) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token');
  let header, payload;
  try {
    header = JSON.parse(b64urlDecode(parts[0]).toString('utf8'));
    payload = JSON.parse(b64urlDecode(parts[1]).toString('utf8'));
  } catch (e) { throw new Error('Malformed ID token'); }
  if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm');
  const jwk = (keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');
  const pub = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), pub, b64urlDecode(parts[2]));
  if (!ok) throw new Error('Bad token signature');
  if (!ISSUERS.includes(payload.iss)) throw new Error('Token was not issued by Google');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(clientId)) throw new Error('Token was made for a different app');
  const t = Math.floor(now / 1000);
  if (!payload.exp || payload.exp < t - 60) throw new Error('Token has expired');
  if (payload.iat && payload.iat > t + 300) throw new Error('Token is from the future');
  if (nonce && payload.nonce !== nonce) throw new Error('Token nonce does not match');
  if (payload.email_verified !== true && payload.email_verified !== 'true') throw new Error('Google has not verified this email address');
  return { sub: payload.sub, email: payload.email, name: payload.name, picture: payload.picture };
}

module.exports = { verifyCurrentToken, authUrl, exchangeCode, googleKeys, verifyIdToken, _resetCache: () => { jwksCache = { at: 0, keys: null }; } };
