'use strict';
const {setTimeout:sleep}=require('node:timers/promises');
const {createLogger}=require('../server/logger');

async function check(url,request=fetch,pause=sleep) {
  const target=new URL(url);
  if (target.protocol!=='https:' || target.username || target.password || target.search || target.hash ||
      !['/api/readyz','/healthz.json'].includes(target.pathname)) throw Error('Use a public HTTPS readiness URL');
  for (let i=0;i<3;i++) {
    try {
      const r=await request(target,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
      const data=await r.json();
      if(r.ok && data.ok===true && (target.pathname==='/api/readyz' || data.app==='holdfast')) return true;
    } catch { /* Retry a transient failure without logging the response. */ }
    if (i<2) await pause(1000*2**i);
  }
  return false;
}
async function main(env) {
  if (await check(env.UPTIME_URL)) return console.log('Holdfast is ready');
  const logger=createLogger(env.MONITOR_LOG_DIR || './monitor-logs',{
    webhook:env.ALERT_WEBHOOK_URL,signingKey:env.ALERT_SIGNING_KEY
  });
  logger.log('error','Readiness failed three times. Check the Holdfast deployment.');
  process.exitCode=1;
}
if(require.main===module) main(process.env).catch(()=>{console.error('Check the uptime monitor configuration.');process.exitCode=1;});
module.exports={check};
