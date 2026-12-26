'use strict';
const crypto = require('node:crypto');
const scrypt = require('node:util').promisify(crypto.scrypt);
const argon = require('@node-rs/argon2');
const submit = require('./jobs').queue(2,16);
const options = { algorithm:argon.Algorithm.Argon2id, memoryCost:32768, timeCost:3, parallelism:1, outputLen:32 };
const normalize = pw => String(pw || '').slice(0,1024);
async function verify(stored,salt,password) {
  if (!stored) {
    await argon.hash(password,options);
    return false;
  }
  if (salt==='argon2id') return argon.verify(stored,password);
  const params = String(salt).startsWith('s2$') ? {N:32768,r:8,p:1,maxmem:67108864} : {};
  const old = await scrypt(password,salt,32,params);
  const expected = Buffer.from(stored,'hex');
  return old.length===expected.length && crypto.timingSafeEqual(old,expected);
}

// Slow work happens before the synchronous state transition. Bind the result to
// the exact credential snapshot so a concurrent password change invalidates it.
async function prepare(path,body,token,app,store) {
  const [,route,action] = path.split('/');
  const signIn = route==='login';
  const account = route==='account' && ['password','authorize-key','remove-key','email','delete','setup-mfa','confirm-mfa','remove-mfa'].includes(action)
    || path==='api/auth/key/register';
  const create = route==='register' || route==='password' && action==='reset' || route==='account' && action==='password';
  if (!signIn && !account && !create) return;
  const email = String(body.email || '').trim().toLowerCase();
  const user = signIn ? Object.values(store.users).find(u=>u.email===email && !u.deleted) : account && store.users[app.userIdFor(token)];
  if (account && !user) return;
  if (signIn && user?.loginLock?.until>Date.now()) return;
  const {id,pass,salt} = user || {};
  const input = normalize(route==='account' && action==='password' ? body.current : body.password);
  const replacement = String(body.password || '');
  return submit(async () => {
    const valid = (signIn || account) && await verify(pass,salt,input);
    const migrate = signIn && valid && salt!=='argon2id' && !/^demo-/.test(salt);
    const next = migrate || (create && replacement.length>=8 && replacement.length<=200 && (!account || !pass || valid))
      ? await argon.hash(migrate ? input : replacement,options) : null;
    return {
      matches(u,pw) {
        return !!(valid && u && u.id===id && u.pass===pass && u.salt===salt && normalize(pw)===input);
      },
      hashFor(pw) { return String(pw)===(migrate ? input : replacement) ? next : null; }
    };
  });
}
module.exports = {prepare,verify};
