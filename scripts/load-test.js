'use strict';
// This command never accepts a remote target or inherits the deployment's secrets.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {once}=require('node:events');
const {setTimeout:sleep}=require('node:timers/promises');
const {spawn}=require('node:child_process');

async function run() {
  const host='127.0.0.1';
  const listener=require('node:net').createServer().listen(0,host);
  await once(listener,'listening');
  const {port}=listener.address();
  await new Promise(resolve=>listener.close(resolve));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'holdfast-load-'));
  const base='http://'+host+':'+port;
  const child=spawn(process.execPath,[path.join(__dirname,'../server/index.js')],{
    env:{HOST:host,PORT:String(port),DATA_DIR:dir,ENV_FILE:path.join(dir,'none'),DEMO_MODE:'true',VIRUS_SCAN:'off'},
    stdio:['ignore','ignore','inherit']
  });
  const stopped=once(child,'exit');
  try {
    for(let i=0;i<100;i++) {
      if (child.exitCode!==null) throw Error('Local demo did not start');
      if (await fetch(base+'/api/readyz',{signal:AbortSignal.timeout(1000)}).then(r=>r.ok).catch(()=>false)) break;
      if(i===99) throw Error('Timed out starting demo');
      await sleep(100);
    }
    const headers={'Content-Type':'application/json','X-Holdfast':'api'};
    async function post(route,body) {
      const r=await fetch(base+route,{headers,method:'POST',body:JSON.stringify(body),redirect:'error'});
      if (!r.ok) throw Error(route+' failed with '+r.status);
      return r.json();
    }
    const {token}=await post('/api/login',{email:'client@demo.in',password:'demo123'});
    if (!token) throw Error('Missing demo session');
    headers.Authorization='Bearer '+token;
    for(let i=0;i<5;i++) await post('/api/contracts',{
      title:'Sample '+i,freelancerEmail:'freelancer@demo.in',
      milestones:[{title:'Review',amount:500,dueDays:7,checklist:['Proof received']}]
    });
    const paths=['/api/contracts?status=open&per=20','/api/me','/api/wallet','/ui.js'];
    const times=[], total=200, concurrency=8;
    let next=0,errors=0;
    const start=performance.now();
    await Promise.all(Array.from({length:concurrency},async()=>{
      while(next<total) {
        const route=paths[next++%paths.length], t=performance.now();
        try {
          const r=await fetch(base+route,{headers,redirect:'error',signal:AbortSignal.timeout(5000)});
          if (!r.ok) throw Error('Bad response');
          if (route==='/ui.js') {
            if (!(await r.text()).includes('var Api')) throw Error('Missing UI');
          } else {
            const body=await r.json();
            if (!(body.user || body.txns || body.contracts)) throw Error('Missing data');
          }
        } catch { errors++; }
        times.push(performance.now()-t);
      }
    }));
    const seconds=(performance.now()-start)/1000;
    times.sort((a,b)=>a-b);
    const pct=q=>Number(times[Math.ceil(total*q)-1].toFixed(1));
    console.log({total,concurrency,errors,p50ms:pct(.5),p95ms:pct(.95),requestsPerSecond:Math.round(total/seconds)});
    if(errors) process.exitCode=1;
  } finally {
    child.kill('SIGTERM');
    const [code]=await stopped;
    fs.rmSync(dir,{recursive:true,force:true});
    if(code!==0) throw Error('Local server did not stop cleanly');
  }
}
run().catch(error=>{ console.error(error.message); process.exitCode=1; });
