/* JSON-lines logging with file rotation, plus optional alerts to a Slack/Discord/Teams webhook. */
const {signAlert}=require('./alerts');
const fs = require('fs');
const path = require('path');

function createLogger(dir, { webhook, signingKey, maxBytes = 5 * 1024 * 1024, keep = 5 } = {}) {
  if (webhook && new URL(webhook).protocol!=='https:') throw Error('Use an HTTPS alert webhook');
  if (signingKey && Buffer.byteLength(signingKey)<32) throw Error('ALERT_SIGNING_KEY is too short');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'holdfast.log');
  let lastAlert = 0;
  function rotate() {
    try {
      if (fs.statSync(file).size < maxBytes) return;
      for (let i = keep - 1; i >= 1; i--) if (fs.existsSync(file + '.' + i)) fs.renameSync(file + '.' + i, file + '.' + (i + 1));
      fs.renameSync(file, file + '.1');
    } catch (e) { /* no file yet */ }
  }
  function log(level, msg, fields) {
    const line = JSON.stringify(Object.assign({ t: new Date().toISOString(), level, msg }, fields || {}));
    rotate();
    try { fs.appendFileSync(file, line + '\n'); } catch (e) { /* disk full etc. — still print below */ }
    if (level !== 'debug' && !(level === 'info' && fields && fields.req)) console[level === 'error' ? 'error' : 'log']('  [' + level + '] ' + msg + (fields && fields.error ? ' — ' + fields.error : ''));
    if (level === 'error') alert(msg);
  }
  function alert(text) {
    if (!webhook || Date.now() - lastAlert < 60000) return;
    lastAlert = Date.now();
    const body=JSON.stringify({text:'[Holdfast] '+text,content:'[Holdfast] '+text});
    const headers={'Content-Type':'application/json',...(signingKey?signAlert(signingKey,body):{})};
    fetch(webhook,{signal:AbortSignal.timeout(5000),redirect:'error',method:'POST',headers,body})
      .then(res=>{if(!res.ok) log('warn','Alert delivery failed',{status:res.status});})
      .catch(()=>log('warn','Alert delivery failed'));
  }
  return { log, alert, file };
}
module.exports = { createLogger };
