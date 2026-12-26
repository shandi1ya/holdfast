'use strict';
// Outbound monitoring only. This protocol cannot authorize a contract or a payment.
const {createHmac,randomUUID,timingSafeEqual}=require('node:crypto');
const windowMs=5*60*1000;

function digest(secret,time,id,body) {
  if (!secret || Buffer.byteLength(secret)<32) throw Error('Use at least 32 random bytes for ALERT_SIGNING_KEY');
  return createHmac('sha256',secret).update('v1.'+time+'.'+id+'.').update(body).digest();
}
function signAlert(secret,body,now=Date.now()) {
  const id=randomUUID(), time=String(now);
  return {
    'x-holdfast-id':id,'x-holdfast-time':time,
    'x-holdfast-signature':'v1='+digest(secret,time,id,body).toString('hex')
  };
}

// Instantiate once per receiver. Verify the raw bytes before parsing the JSON.
// Replicated receivers must also persist the event ID with a unique constraint.
function alertVerifier(secret,clock=Date.now) {
  const seen=new Map();
  return function verify(headers,body) {
    const id=headers['x-holdfast-id'],time=headers['x-holdfast-time'],sig=headers['x-holdfast-signature'];
    const now=clock();
    if (typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id) ||
        typeof time!=='string' || !/^\d{13}$/.test(time) || Math.abs(now-Number(time))>windowMs ||
        typeof sig!=='string' || !/^v1=[a-f0-9]{64}$/.test(sig) || !Buffer.isBuffer(body)) return false;
    if (!timingSafeEqual(digest(secret,time,id,body),Buffer.from(sig.slice(3),'hex'))) return false;
    for (const [key,expiry] of seen) if (now>expiry) seen.delete(key);
    if (seen.has(id) || seen.size>=10000) return false;
    seen.set(id,Number(time)+windowMs);
    return true;
  };
}
module.exports={signAlert,alertVerifier};
