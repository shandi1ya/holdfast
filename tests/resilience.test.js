'use strict';
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),vm=require('node:vm');
const {setTimeout:sleep}=require('node:timers/promises');
const {migrate}=require('../server/migrations');
const {createMailer}=require('../server/mailer');
const {check}=require('../scripts/uptime');
const {importMirror}=require('../scripts/reconcile');

function upgrade() {
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE schema_info(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO schema_info VALUES('schema','1');
    CREATE TABLE docs(col TEXT,id TEXT,ord INTEGER,json TEXT,PRIMARY KEY(col,id));
    INSERT INTO docs VALUES('users','existing',1,'{}')`);
  migrate(db);
  migrate(db);
  assert.equal(db.prepare("SELECT value FROM schema_info WHERE key='schema'").get().value,'3');
  assert.equal(db.prepare('SELECT id FROM docs').get().id,'existing');
  db.exec("UPDATE schema_info SET value='4'");
  assert.throws(()=>migrate(db),/Unsupported/);
  assert.equal(db.prepare('SELECT value FROM schema_info').get().value,'4');
  db.close();
}
async function requests() {
  const source=fs.readFileSync(require.resolve('../public/ui.js'),'utf8');
  let calls=0, status=503;
  const delays=[];
  const ctx=vm.createContext({
    AbortSignal,Store:{set(){}},setTimeout(cb,ms){delays.push(ms);queueMicrotask(cb);},
    fetch:async()=>{
      calls++;
      const code=calls===3?200:status;
      return {ok:code===200,status:code,json:async()=>({error:'test'})};
    }
  });
  vm.runInContext(source.slice(source.indexOf('  var Api = {'),source.indexOf('  /* ---------------- helpers')),ctx);
  const api=ctx.Api;
  api.mode='server';
  const read=()=>api.call('GET','/api/me');
  const first=read();
  assert.equal(first,read());
  await first;
  assert.equal(calls,3);
  assert(delays[0]>=250 && delays[0]<350 && delays[1]>=500 && delays[1]<600);
  await assert.rejects(api.call('POST','/api/contracts',{}));
  assert.equal(calls,4);
  const stale=read();
  api.setToken('changed');
  await assert.rejects(stale);
  assert.equal(calls,5);
  status=401;
  await assert.rejects(read());
  assert.equal(calls,6);
}
async function delivery() {
  const failures=[];
  const mailer=createMailer({host:'example.invalid'},()=>{},(...args)=>failures.push(args),{
    baseMs:1,capacity:1,deliver:async()=>{throw Error('secret');}
  });
  mailer.send({text:'secret'});
  mailer.send({text:'secret'});
  for(let n=0;n<100 && mailer.pending();n++) await sleep(10);
  assert.deepEqual(failures.map(row=>row.slice(1)),[[0,'overload'],[3,'exhausted']]);
  mailer.send({});
  await mailer.close();
  assert.equal(failures[2][2],'shutdown');
  assert(!JSON.stringify(failures).includes('secret'));
  assert.equal(mailer.pending(),0);
}
async function monitoring() {
  const url='https://example.invalid/healthz.json';
  let calls=0;
  await assert.rejects(check('http://example.invalid/api/readyz'));
  assert.equal(await check(url,async()=>{calls++;throw Error();},()=>{}),false);
  assert.equal(calls,3);
  assert(await check(url,async()=>({ok:true,json:async()=>({ok:true,app:'holdfast'})})));
  const sql=[];
  await importMirror({connect:async()=>({
    async query(q) {
      sql.push(q);
      if (q.includes('row_security_active')) return {rows:[{active:true}]};
      if (q.includes('has_table_privilege')) return {rows:[{editable:false}]};
      return {rows:[]};
    },release(){}
  })},[],true);
  assert.equal(sql[0],'BEGIN READ ONLY');
  assert(!sql.some(q=>/^(INSERT|UPDATE|DELETE)|advisory/.test(q)));
}
(async()=>{
  upgrade();
  await requests();
  await delivery();
  await monitoring();
  console.log('Session-scoped reads, retries, mail failures, upgrades, probes and replica checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
