'use strict';
const crypto = require('node:crypto');
const OTP = require('otpauth');
const web = require('@simplewebauthn/server');

function security(origin, encodedKey, clock = Date.now) {
  const rpID = new URL(origin).hostname;
  const key = encodedKey && Buffer.from(encodedKey, 'base64');
  if (key && key.length !== 32) throw Error('MFA_KEY must be 32 random bytes in base64');
  const digest = v => crypto.createHash('sha256').update(v).digest('hex');
  const random = () => crypto.randomBytes(16).toString('hex');
  const pending = new Map();
  function challenge(record) {
    for (const [id, value] of pending) if (value.until <= clock()) pending.delete(id);
    if (pending.size >= 2000) throw Error('Busy');
    const id = random();
    pending.set(id, {...record, until: clock()+120000});
    return id;
  }
  function consume(id, purpose, session) {
    const value = pending.get(id);
    pending.delete(id);
    if (!value || value.until <= clock() || value.purpose !== purpose || value.session !== session) throw Error('Expired request');
    return value;
  }
  function seal(secret, uid) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(uid));
    const data = Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
  }
  function open(box, uid) {
    const raw = Buffer.from(box,'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
    decipher.setAAD(Buffer.from(uid));
    decipher.setAuthTag(raw.subarray(12,28));
    return Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8');
  }
  function check(u, value) {
    const token = String(value || '').trim();
    const m = u.mfa, now = clock();
    if (!m || m.lockedUntil > now) return false;
    const recovery = m.recovery.indexOf(digest(token));
    let valid = false;
    if (recovery >= 0) {
      m.recovery.splice(recovery,1);
      valid = true;
    } else if (key && /^\d{6}$/.test(token)) {
      const totp = new OTP.TOTP({secret:open(m.secret,u.id)});
      const delta = totp.validate({token,window:1,timestamp:now});
      const counter = Math.floor(now/30000) + delta;
      if (delta !== null && counter > (m.last ?? -1)) { m.last = counter; valid = true; }
    }
    m.errors = valid ? 0 : (m.errors || 0)+1;
    if (m.errors>=5) { m.lockedUntil=now+600000; m.errors=0; }
    return valid;
  }
  function begin(u) {
    const secret = new OTP.Secret({size:20}).base32;
    return {secret,id:challenge({purpose:'otp',session:u._sessionKey,uid:u.id,secret})};
  }
  function enroll(u, id, code) {
    let p;
    try { p = consume(id,'otp',u._sessionKey); } catch { return null; }
    if (p.uid !== u.id || u.mfa) return null;
    const recovery = Array.from({length:8},random);
    const mfa = {secret:seal(p.secret,u.id),recovery:recovery.map(digest)};
    if (!check({id:u.id,mfa},code)) return null;
    u.mfa=mfa;
    return recovery;
  }
  async function passkey(path, body, token, ctx, app, store) {
    const error = {status:400,body:{error:'Passkey check failed or expired. Try again.'}};
    try {
      const user = () => store.users[app.userIdFor(token)];
      const binding = token ? digest(token) : '';
      if (path==='register') {
        const authorized = app.handle('POST','/api/account/authorize-key',body,token,ctx);
        if (authorized.status!==200) return authorized;
        const u=user();
        if (!u || u.passkey) return error;
        const options=await web.generateRegistrationOptions({rpName:'Holdfast',rpID,userName:u.email,
          userID:Buffer.from(u.id),attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'}});
        return {status:200,body:{options,id:challenge({purpose:path,session:binding,uid:u.id,challenge:options.challenge})}};
      }
      if (path==='save') {
        const request=consume(body.id,'register',binding);
        const result=await web.verifyRegistrationResponse({response:body.response,expectedChallenge:request.challenge,
          expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});
        const u=user();
        if (!result.verified || !u || u.id!==request.uid || u.passkey) return error;
        const cred=result.registrationInfo.credential;
        if (Object.values(store.users).some(x=>x.passkey?.id===cred.id)) return error;
        u.passkey={id:cred.id,publicKey:Buffer.from(cred.publicKey).toString('base64'),counter:cred.counter};
        app.securityNotice(u,'Passkey added');
        return {status:200,body:{ok:true}};
      }
      if (path==='login') {
        const options=await web.generateAuthenticationOptions({rpID,userVerification:'required'});
        return {status:200,body:{options,id:challenge({purpose:path,session:binding,challenge:options.challenge})}};
      }
      if (path==='verify') {
        const request=consume(body.id,'login',binding);
        const u=Object.values(store.users).find(x=>x.passkey && x.passkey.id===body.response?.id);
        if (!u || u.deleted || u.frozen || !u.emailVerified) return error;
        const saved=u.passkey, counter=saved.counter;
        const result=await web.verifyAuthenticationResponse({response:body.response,expectedChallenge:request.challenge,
          expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,
          credential:{...saved,publicKey:Buffer.from(saved.publicKey,'base64')}});
        if (!result.verified || store.users[u.id]!==u || saved!==u.passkey || saved.counter!==counter || u.deleted || u.frozen) return error;
        saved.counter=result.authenticationInfo.newCounter;
        if (u.mfa && !check(u,body.otp)) return {status:403,body:{error:'Enter a fresh authenticator or recovery code before using the passkey.'}};
        return {status:200,body:{token:app.passkeySession(u,ctx)}};
      }
    } catch { return error; }
    return error;
  }
  return {enabled:!!key,begin,enroll,check,passkey};
}
module.exports={security};
