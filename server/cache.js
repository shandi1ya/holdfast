'use strict';
const {promisify} = require('node:util');
const zlib = require('node:zlib');
const {queue,breaker} = require('./jobs');
const compress = promisify(zlib.brotliCompress);
const decompress = promisify(zlib.brotliDecompress);
const submit = queue(2,32);

function publicCache(url, client) {
  if (url && !client) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'rediss:' && !(parsed.protocol === 'redis:' && ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)))
      throw new Error('Use rediss:// for remote Redis');
    client = require('@redis/client').createClient({
      url, disableOfflineQueue:true, commandsQueueMaxLength:16,
      socket:{connectTimeout:400,reconnectStrategy:false}
    });
    client.on('error',()=>{}); // Optional cache. Never log connection credentials.
  }
  const attempt = breaker();
  let connecting;
  async function remote(fn) {
    if (!client) return;
    try {
      return await attempt(async()=>{
        let timer;
        const timeout = new Promise((_,reject)=>{
          timer = setTimeout(()=>reject(new Error('Cache timeout')),500);
        });
        try {
          if (!client.isReady) {
            connecting ||= client.connect().finally(()=>{ connecting = null; });
            await Promise.race([connecting,timeout]);
          }
          return await Promise.race([fn(),timeout]);
        } finally { clearTimeout(timer); }
      });
    } catch { return undefined; }
  }
  function encode(source,hash) {
    return submit(async()=>{
      const key = 'hf:static:br:v1:'+hash;
      const hit = await remote(()=>client.get(key));
      if (hit && hit.length <= source.length*2) {
        try {
          const bytes = Buffer.from(hit,'base64');
          // Never serve cached scripts unless they match this build byte for byte.
          if ((await decompress(bytes,{maxOutputLength:source.length})).equals(source)) return bytes;
        } catch { /* regenerate damaged entries */ }
      }
      const bytes = await compress(source,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}});
      await remote(()=>client.set(key,bytes.toString('base64'),{EX:86400}));
      return bytes;
    });
  }
  return {encode,close(){ if (client?.isOpen) client.destroy(); }};
}
module.exports = {publicCache};
