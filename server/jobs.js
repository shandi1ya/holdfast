'use strict';

// Bound native worker-pool submissions and the number of requests retaining bodies.
function queue(limit, backlog, maxWaitMs = 5000) {
  const pending = [];
  let active = 0;
  const busy = () => Object.assign(new Error('Server busy. Please retry.'), { code: 'HF_BUSY' });
  function pump() {
    while (active < limit && pending.length) {
      const job = pending.shift();
      clearTimeout(job.timer);
      active++;
      Promise.resolve().then(job.work).then(job.resolve,job.reject).finally(() => { active--; pump(); });
    }
  }
  return work => new Promise((resolve,reject) => {
    if (active >= limit && pending.length >= backlog) return reject(busy());
    const job = {work,resolve,reject};
    job.timer = setTimeout(() => {
      const i = pending.indexOf(job);
      if (i >= 0) { pending.splice(i,1); reject(busy()); }
    }, maxWaitMs);
    pending.push(job);
    pump();
  });
}

function breaker(threshold = 3, cooldown = 30000, clock = Date.now) {
  let failures = 0, until = 0, probing = false;
  return async work => {
    if (clock() < until || probing) throw Object.assign(new Error('Dependency cooling down'), {code:'HF_OPEN'});
    if (until) probing = true;
    try {
      const result = await work();
      failures = until = 0;
      return result;
    } catch (e) {
      if (++failures >= threshold) until = clock()+cooldown;
      throw e;
    } finally { probing = false; }
  };
}
module.exports = {queue,breaker};
