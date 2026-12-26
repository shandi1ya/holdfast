'use strict';
// Optional public replicas behind a TLS proxy. No DB, tokens or server secrets.
const fs = require('node:fs');
const path = require('node:path');
const {assets,securityHeaders} = require('./assets');
const env = process.env;
const url = new URL(env.PUBLIC_URL);
if (url.protocol!=='https:') throw new Error('Set PUBLIC_URL to the HTTPS site');
for (const name of ['index.html','ui.js','pages/admin.mjs','pages/contract.mjs','pages/new.mjs','pages/wallet.mjs','core.js','styles.css','studio.css','vendor/pdf.min.mjs','vendor/pdf.worker.min.mjs']) {
  fs.accessSync(path.join(__dirname,'../public',name),fs.constants.R_OK);
}
const web = assets(url.origin,env.CONTACT_EMAIL,env.REDIS_URL);
const server = require('node:http').createServer((req,res)=>{
  securityHeaders(res,true);
  if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
  if (req.url==='/readyz') { res.writeHead(200,{'Cache-Control':'no-store'}); return res.end('ready'); }
  if (/^\/(api|auth)(\/|\?|$)/.test(req.url)) { res.writeHead(404); return res.end(); }
  web.serveStatic(req,res);
});
server.headersTimeout=15000;
server.requestTimeout=30000;
server.listen(Number(env.PORT||3000),env.HOST||'127.0.0.1');
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close(()=>web.close()));
