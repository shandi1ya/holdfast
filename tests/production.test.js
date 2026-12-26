'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const http=require('node:http');
const zlib=require('node:zlib');
const {EventEmitter,once}=require('node:events');
const {queue,breaker}=require('../server/jobs');
process.env.OTEL_TRACES_SAMPLER='always_on';
delete process.env.OTEL_TRACES_SAMPLER_ARG;
delete process.env.OTEL_RESOURCE_ATTRIBUTES;
delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
delete process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS;
const {monitor}=require('../server/telemetry');
const {publicCache}=require('../server/cache');
const {assets}=require('../server/assets');
const {prepare}=require('../server/passwords');
const {emptyStore,createApp}=require('../public/core');

async function serve(handler,test) {
  const server=http.createServer(handler);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {await test('http://127.0.0.1:'+server.address().port);}
  finally {server.close();server.closeAllConnections();}
}

async function passwords() {
  const store=emptyStore(), app=createApp(store,{asyncPasswords:true});
  app.seedDemo();
  const email='client@demo.in', password='test-mountain-sunbeam';
  const u=Object.values(store.users).find(x=>x.email===email);
  u.salt='s2$'+crypto.randomUUID();
  u.pass=crypto.scryptSync(password,u.salt,32,{N:32768,r:8,p:1,maxmem:67108864}).toString('hex');
  const post=async(path,body,token)=>{
    const credentials=await prepare('api/'+path,body,token,app,store);
    return app.handle('POST','/api/'+path,body,token,{credentials});
  };
  const stale=await prepare('api/login',{email,password},null,app,store);
  assert.equal((await post('login',{email,password:'bad'})).status,401);
  assert(u.salt.startsWith('s2$'));
  const session=await post('login',{email,password});
  assert.equal(session.status,200);
  assert(u.pass.startsWith('$argon2id$'));
  assert(!stale.matches(u,password));
  const token=session.body.token;
  const next='saffron-sunlight-test';
  assert.equal((await post('account/password',{current:password,password:next},token)).status,200);
  assert.equal((await post('login',{email,password})).status,401);
  assert.equal((await post('login',{email,password:next})).status,200);
  const requestId=crypto.randomUUID(), amount=300, prior=u.wallet;
  await post('wallet/topup',{requestId,amount},token);
  assert((await post('wallet/topup',{requestId,amount},token)).body.replay);
  assert.equal(u.wallet,prior+amount);
  assert.equal((await post('wallet/topup',{requestId,amount:400},token)).status,409);
  const draft={requestId,title:'Brand',freelancerEmail:'freelancer@demo.in',milestones:[{title:'Design',amount:300,dueDays:4,checklist:['Files ready']}]};
  const first=await post('contracts',draft,token);
  assert.equal(first.status,200,first.body.error);
  assert((await post('contracts',draft,token)).body.replay);
  assert.equal((await post('contracts',{...draft,title:'Changed'},token)).status,409);
  assert.equal(Object.keys(store.contracts).length,1);
}

async function assetsTest() {
  const source=Buffer.from('sample '.repeat(500)), hash=crypto.hash('sha256',source);
  let value=zlib.brotliCompressSync(Buffer.from('wrong')).toString('base64'), writes=0;
  const cache=publicCache(null,{isReady:true,get:async()=>value,set:async(k,v)=>{writes++;value=v;}});
  for(let i=0;i<2;i++) assert.deepEqual(zlib.brotliDecompressSync(await cache.encode(source,hash)),source);
  assert.equal(writes,1);
  const down=publicCache(null,{isReady:true,get:async()=>{throw Error();},set:async()=>{throw Error();}});
  assert.deepEqual(zlib.brotliDecompressSync(await down.encode(source,hash)),source);
  const web=assets('https://example.org');
  await serve(web.serveStatic,async base=>{
    const get=(encoding,tag='')=>fetch(base+'/ui.js',{headers:{'Accept-Encoding':encoding,'If-None-Match':tag}});
    const a=await get('br;q=0'),b=await get('gzip, br');
    assert.equal(a.headers.get('content-encoding'),null);
    assert.equal(b.headers.get('content-encoding'),'br');
    assert.equal(b.headers.get('vary'),'Accept-Encoding');
    assert.notEqual(a.headers.get('etag'),b.headers.get('etag'));
    assert.equal(await a.text(),await b.text());
    assert.equal((await get('br',b.headers.get('etag'))).status,304);
  });
  web.close();
}

async function telemetry() {
  let now=0;
  function record(m,time) {
    const res=Object.assign(new EventEmitter(),{statusCode:200,writableFinished:true});
    m.observe({url:'/api/contracts/private-id?q=private-query',method:'GET'},res);
    now+=time;
    res.emit('finish');res.emit('close');
  }
  const m=monitor(()=>{},null,()=>now);
  for(let i=1;i<=100;i++) record(m,i);
  assert.deepEqual(m.stats(),{samples:100,p95Ms:95});
  for(let i=0;i<1024;i++) record(m,8);
  assert.deepEqual(m.stats(),{samples:1024,p95Ms:8});
  await m.close();
  let data='';
  await serve((req,res)=>{
    req.on('data',b=>{data+=b;});
    req.on('end',()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end('{}');});
  },async base=>{
    const t=monitor(()=>{},base+'/v1/traces');
    record(t,10);
    await t.close();
    assert(data.includes('GET /api/contracts') && !data.includes('private-'));
  });
}

async function jobs() {
  let now=0;
  const run=breaker(1,10,()=>now);
  await assert.rejects(run(()=>Promise.reject(Error('offline'))));
  await assert.rejects(run(()=>true),{code:'HF_OPEN'});
  now=11;assert.equal(await run(()=>true),true);
  const submit=queue(1,1);
  let release;
  const a=submit(()=>new Promise(resolve=>{release=resolve;}));
  const b=submit(()=>2);
  await assert.rejects(submit(()=>3),{code:'HF_BUSY'});
  release(1);
  assert.deepEqual(await Promise.all([a,b]),[1,2]);
}
(async()=>{
  await jobs();await assetsTest();await telemetry();await passwords();
  console.log('Queue limits, recovery, public caching, tracing, migration and retry checks passed');
})().catch(err=>{console.error(err);process.exitCode=1;});
