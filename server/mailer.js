/*
 * Sends email over SMTP using only Node's built-in net/tls modules.
 * Works with Gmail (smtp.gmail.com, port 465 + app password), Brevo, SendGrid, Mailgun, Zoho, Amazon SES, etc.
 * Messages are queued and retried 3 times with back-off.
 */
const net = require('net');
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');

function encodeHeader(s) { return /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?='; }
function wrap76(b64) { return b64.replace(/.{1,76}/g, (x) => x + '\r\n'); }
function cleanAddr(a) { return String(a || '').replace(/[\r\n<>]/g, '').trim(); }

function buildMessage({ from, to, subject, text }) {
  const domain = (cleanAddr(from).split('@')[1] || 'localhost').replace(/>.*/, '');
  return [
    'From: ' + from, 'To: ' + cleanAddr(to), 'Subject: ' + encodeHeader(String(subject).replace(/[\r\n]/g, ' ')),
    'Date: ' + new Date().toUTCString(), 'Message-ID: <' + crypto.randomBytes(12).toString('hex') + '@' + domain + '>',
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(text, 'utf8').toString('base64'))
  ].join('\r\n');
}

function smtpSend(cfg, msg) {
  return new Promise((resolve, reject) => {
    let sock, buf = '', waiting = null, done = false;
    const timer = setTimeout(() => fail(new Error('SMTP timed out')), cfg.timeout || 30000);
    function fail(e) { if (done) return; done = true; clearTimeout(timer); try { sock.destroy(); } catch (x) { /* closed */ } reject(e); }
    function attach(s) {
      s.setEncoding('utf8');
      s.on('data', (d) => {
        buf += d;
        let m;
        while ((m = buf.match(/^(\d{3})([ -])(.*)\r?\n/m)) && waiting) {
          const lines = []; let full = null;
          // collect a complete (possibly multi-line) reply
          const all = buf.split(/\r?\n/);
          for (let i = 0; i < all.length - 1; i++) { lines.push(all[i]); if (/^\d{3} /.test(all[i])) { full = i; break; } }
          if (full === null) return;
          buf = all.slice(full + 1).join('\n');
          const code = Number(lines[lines.length - 1].slice(0, 3));
          const w = waiting; waiting = null; w(code, lines.join('\n'));
        }
      });
      s.on('error', fail);
      s.on('close', () => { if (!done) fail(new Error('SMTP connection closed')); });
    }
    function expect(okCodes) { return new Promise((res, rej) => { waiting = (code, text) => (okCodes.includes(code) ? res(text) : rej(new Error('SMTP ' + code + ': ' + text.slice(0, 200)))); }); }
    async function cmd(line, okCodes) { const p = expect(okCodes); sock.write(line + '\r\n'); return p; }
    async function run() {
      const host = os.hostname().replace(/[^a-z0-9.-]/gi, '') || 'holdfast';
      let p = expect([220]);
      sock = cfg.secure ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }) : net.connect({ host: cfg.host, port: cfg.port });
      attach(sock);
      await p;
      let ehlo = await cmd('EHLO ' + host, [250]);
      if (!cfg.secure && /STARTTLS/i.test(ehlo)) {
        await cmd('STARTTLS', [220]);
        sock.removeAllListeners('data'); sock.removeAllListeners('close'); sock.removeAllListeners('error');
        sock = tls.connect({ socket: sock, servername: cfg.host });
        await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
        attach(sock);
        ehlo = await cmd('EHLO ' + host, [250]);
      } else if (!cfg.secure && !cfg.allowPlain) throw new Error('The mail server does not offer encryption (STARTTLS). Set SMTP_SECURE=true for port 465.');
      if (cfg.user) {
        await cmd('AUTH LOGIN', [334]);
        await cmd(Buffer.from(cfg.user).toString('base64'), [334]);
        await cmd(Buffer.from(cfg.pass || '').toString('base64'), [235]);
      }
      const fromAddr = (cfg.from.match(/<([^>]+)>/) || [null, cfg.from])[1];
      await cmd('MAIL FROM:<' + cleanAddr(fromAddr) + '>', [250]);
      await cmd('RCPT TO:<' + cleanAddr(msg.to) + '>', [250, 251]);
      await cmd('DATA', [354]);
      const body = buildMessage({ from: cfg.from, to: msg.to, subject: msg.subject, text: msg.text }).replace(/\r\n\./g, '\r\n..');
      await cmd(body + '\r\n.', [250]);
      try { await cmd('QUIT', [221]); } catch (e) { /* some servers just close */ }
      done = true; clearTimeout(timer); sock.end(); resolve();
    }
    run().catch(fail);
  });
}

function createMailer(cfg, log, deadLetter=()=>{}, options={}) {
  if (!cfg.host) return null;
  const deliver=options.deliver || smtpSend;
  const queue=[], pending=new Set();
  let busy=false, stopping=false;
  function failed(job,reason) {
    clearTimeout(job.timer);
    pending.delete(job);
    // Never store the payload or an SMTP response containing the recipient.
    try { deadLetter(job.id,job.tries,reason); }
    catch { log('error','Could not record failed email'); }
    log('error','Email delivery stopped',{reason});
  }
  async function pump() {
    if (busy) return;
    busy=true;
    while (queue.length) {
      const job=queue.shift();
      job.tries++;
      try {
        await deliver(cfg,job.msg);
        pending.delete(job);
      } catch {
        if (!pending.has(job)) continue;
        if (stopping || job.tries>=3) { failed(job,stopping?'shutdown':'exhausted'); continue; }
        const delay=(options.baseMs || 30000)*2**(job.tries-1)*(1+Math.random()/4);
        job.timer=setTimeout(()=>{
          job.timer=null;
          queue.push(job);
          pump();
        },delay).unref();
      }
    }
    busy=false;
  }
  return {
    send(msg) {
      const job={id:require('node:crypto').randomUUID(),msg,tries:0};
      if (stopping || pending.size>=(options.capacity || 100)) return failed(job,stopping?'shutdown':'overload');
      pending.add(job);
      queue.push(job);
      pump();
    },
    pending:()=>pending.size,
    smtpSend:msg=>deliver(cfg,msg),
    async close(timeout=2500) {
      stopping=true;
      for (const job of pending) if (job.timer) failed(job,'shutdown');
      const until=Date.now()+timeout;
      while (pending.size && Date.now()<until) await new Promise(resolve=>setTimeout(resolve,20));
      queue.length=0;
      for (const job of pending) failed(job,'shutdown');
    }
  };
}

module.exports = { createMailer, buildMessage, smtpSend };
