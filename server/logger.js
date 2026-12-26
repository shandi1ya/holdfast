/* JSON-lines logging with file rotation, plus optional alerts to a Slack/Discord/Teams webhook. */
const fs = require('fs');
const path = require('path');

function createLogger(dir, { webhook, maxBytes = 5 * 1024 * 1024, keep = 5 } = {}) {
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
    if (level === 'error') alert(msg + (fields && fields.error ? ': ' + fields.error : ''));
  }
  function alert(text) {
    if (!webhook || Date.now() - lastAlert < 60000) return;
    lastAlert = Date.now();
    fetch(webhook, { signal: AbortSignal.timeout(5000), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '[Holdfast] ' + text, content: '[Holdfast] ' + text }) }).catch(() => {});
  }
  return { log, alert, file };
}
module.exports = { createLogger };
