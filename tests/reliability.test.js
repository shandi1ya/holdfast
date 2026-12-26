'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {DatabaseSync} = require('node:sqlite');
const {alertVerifier} = require('../server/alerts');
const {createLogger} = require('../server/logger');
const {importMirror} = require('../scripts/reconcile');
const {emptyStore} = require('../public/core');
const root=path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hf-check-'));

async function alerts() {
  const secret=crypto.randomBytes(32).toString('base64');
  const verify=alertVerifier(secret);
  const original=global.fetch;
  let request;
  try {
    global.fetch=async (_url,opts)=>{request=opts;return {ok:true};};
    const log=createLogger(temp,{webhook:'https://example.invalid/alerts',signingKey:secret});
    log.alert('Test event');
    const bytes=Buffer.from(request.body);
    const headers=request.headers;
    assert.equal(request.redirect,'error');
    assert(!verify({},bytes));
    assert(!verify(headers,Buffer.from(request.body+' ')));
    assert(!verify({...headers,'x-holdfast-id':crypto.randomUUID()},bytes));
    assert(!alertVerifier(secret,()=>Date.now()+360000)(headers,bytes));
    assert(!alertVerifier('0'.repeat(32))(headers,bytes));
    assert(verify(headers,bytes));
    assert(!verify(headers,bytes),'replay rejected');
    assert.throws(()=>createLogger(temp,{webhook:'http://example.invalid'}));
  } finally { global.fetch=original; }
}

async function database() {
  const storage=require('../server/db').open(temp,emptyStore,()=>{});
  storage.close();
  const db=new DatabaseSync(path.join(temp,'holdfast.db'),{readOnly:true});
  const plan=db.prepare('EXPLAIN QUERY PLAN SELECT col,id,ord,json FROM docs ORDER BY col,ord').all();
  assert(plan.some(row=>row.detail.includes('docs_collection_order')));
  db.close();
  for (const active of [true,false]) {
    const statements=[],releases=[];
    const pool={connect:async()=>({
      query:async sql=>{
        statements.push(sql);
        if (sql.includes('row_security_active')) return {rows:[{active}]};
        return {rows:[]};
      },
      release:destroy=>releases.push(!!destroy)
    })};
    if (active) await importMirror(pool,[]);
    else await assert.rejects(importMirror(pool,[]),/restricted role/);
    assert.deepEqual(releases,[!active]);
    assert.equal(statements.at(-1),active?'COMMIT':'ROLLBACK');
    if (!active) assert(!statements.some(x=>x.includes('SELECT tx')));
  }
}

async function preview() {
  const out=path.join(temp,'preview');
  execFileSync(process.execPath,[path.join(root,'scripts/build-static.js'),out],{
    env:{...process.env,VERCEL_ENV:'preview',ANALYTICS:'vercel',REVIEW_WEBP:'false',GOOGLE_CLIENT_ID:'do-not-render'}
  });
  const read=name=>fs.readFileSync(path.join(out,name),'utf8');
  const html=read('index.html');
  assert(html.includes('noindex,nofollow') && html.includes('hf-stage') && html.includes('hf-webp'));
  assert(!html.includes('do-not-render') && !html.includes('content="vercel"'));
  assert.equal(JSON.parse(read('healthz.json')).mode,'preview');
  assert(read('robots.txt').includes('Disallow: /'));
  const assets=fs.readdirSync(path.join(out,'assets'));
  assert.equal(assets.length,6);
  for (const asset of assets) {
    const src=read('assets/'+asset);
    assert(html.includes('/assets/'+asset));
    assert(asset.startsWith(crypto.createHash('sha256').update(src).digest('hex').slice(0,20)+'-'));
    if(asset.endsWith('-ui.js')) assert.equal(src.split("import('../chunks/").length,5);
  }
  const ui=read('ui.js');
  const chunks=fs.readdirSync(path.join(out,'chunks'));
  assert.equal(chunks.length,4);
  for (const chunk of chunks) {
    const file='chunks/'+chunk;
    const digest=crypto.createHash('sha256').update(read(file)).digest('hex').slice(0,20);
    assert(chunk.startsWith(digest+'-') && ui.includes('./'+file));
    assert.equal(typeof (await import(require('node:url').pathToFileURL(path.join(out,file)).href)).mount,'function');
  }
}
(async()=>{
  try {
    await alerts();await database();await preview();
    console.log('Signed alerts, replay filtering, database access, staging and page bundles passed');
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
