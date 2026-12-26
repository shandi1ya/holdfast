'use strict';
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

function reconcile({users, contracts, txns}) {
  const balances = new Map(), seen = new Set(), rows = [];
  const balance = name => balances.get(name) ?? 0;
  for (const t of txns) {
    assert(t.id && !seen.has(t.id), 'Duplicate or missing transaction ID');
    seen.add(t.id);
    assert(Number.isSafeInteger(t.amount) && users[t.userId], 'Invalid transaction');
    if (t.contractId) assert(contracts[t.contractId], 'Missing contract');
    const wallet = 'wallet:'+t.userId;
    const counter = t.contractId ? 'contract:'+t.contractId : 'practice:issuance';
    const entries = [{account:wallet,amount:t.amount},{account:counter,amount:-t.amount}];
    // Old rows contain the same wallet movement but predate explicit postings.
    if ('postings' in t) assert.deepEqual(t.postings,entries,'Posting mismatch for '+t.id);
    entries.forEach(({account,amount},i)=>{
      const next = balance(account)+amount;
      assert(Number.isSafeInteger(next),'Balance overflow');
      balances.set(account,next);
      rows.push([t.id,i,account,amount,t.at]);
    });
    assert(t.balance>=0 && balance(wallet)===t.balance,'Running balance mismatch for '+t.id);
  }
  for (const u of Object.values(users)) assert.equal(balance('wallet:'+u.id),u.wallet,'Wallet mismatch for '+u.id);
  for (const c of Object.values(contracts)) {
    const held = c.milestones.filter(m=>['funded','revision','submitted','disputed'].includes(m.status))
      .reduce((sum,m)=>sum+m.amount,c.stake.status==='held'?c.stake.amount:0);
    assert.equal(balance('contract:'+c.id),held,'Held funds mismatch for '+c.id);
  }
  return rows;
}

function snapshot(file) {
  const db = new DatabaseSync(file,{readOnly:true});
  const out = {users:{},contracts:{},txns:[]};
  try {
    for (const row of db.prepare("SELECT col,id,json FROM docs WHERE col IN ('users','contracts','txns') ORDER BY col,ord").iterate()) {
      const data=JSON.parse(row.json);
      if(row.col==='txns') out.txns.push(data);
      else out[row.col][row.id]=data;
    }
    return out;
  } finally { db.close(); }
}

// A separate, append-only practice mirror. An inconsistent destination aborts the whole import.
async function mirror(client,rows,readOnly=false) {
  await client.query(readOnly?'BEGIN READ ONLY':'BEGIN');
  try {
    const guard = await client.query(`
      SELECT row_security_active(oid) AND relowner <> current_user::regrole AS active
      FROM pg_catalog.pg_class WHERE oid='public.holdfast_practice_postings'::regclass`);
    assert.equal(guard.rows[0]?.active,true,'Use a restricted role and enable mirror row security');
    if (readOnly) {
      const rights=await client.query("SELECT has_table_privilege(current_user,'public.holdfast_practice_postings','INSERT,UPDATE,DELETE,TRUNCATE') AS editable");
      assert.equal(rights.rows[0]?.editable,false,'Use a read-only mirror login');
    } else {
      // Serialize imports without granting UPDATE or DELETE to the writer.
      await client.query('SELECT pg_advisory_xact_lock(120081,1)');
      for (const row of rows) {
        await client.query('INSERT INTO public.holdfast_practice_postings (tx,leg,account,amount,at_ms) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',row);
      }
    }
    const result = await client.query('SELECT tx,leg,account,amount,at_ms FROM public.holdfast_practice_postings');
    assert.equal(result.rows.length,rows.length,'Mirror size mismatch');
    const expected = new Map(rows.map(([id,i,a,n,t])=>[id+':'+i,[a,String(n),String(t)]]));
    for(const r of result.rows) assert.deepEqual(expected.get(r.tx+':'+r.leg),[r.account,String(r.amount),String(r.at_ms)],'Mirror content mismatch');
    await client.query('COMMIT');
  } catch(e) { await client.query('ROLLBACK'); throw e; }
}

async function main() {
  const rows=reconcile(snapshot(path.resolve(process.env.DATA_DIR || 'data','holdfast.db')));
  console.log('Reconciled '+rows.length/2+' practice transactions.');
  const readOnly=process.argv.includes('--verify-replica');
  if (readOnly && process.argv.includes('--mirror')) throw Error('Choose either verification or import');
  if (!readOnly && !process.argv.includes('--mirror')) return;
  const connectionString=readOnly?process.env.PRACTICE_REPLICA_URL:process.env.PRACTICE_MIRROR_URL;
  if (readOnly && !connectionString) throw Error('Set PRACTICE_REPLICA_URL');
  if(!connectionString) throw Error('Set PRACTICE_MIRROR_URL for a dedicated PostgreSQL database');
  const target=new URL(connectionString);
  if(target.search || !['postgres:','postgresql:'].includes(target.protocol)) throw Error('Use a PostgreSQL URL without query options');
  const pool=new (require('pg').Pool)({
    connectionString,ssl:{rejectUnauthorized:true},max:2,
    connectionTimeoutMillis:10000,idleTimeoutMillis:10000,statement_timeout:30000
  });
  try { await importMirror(pool,rows,readOnly); console.log('Verified PostgreSQL practice mirror.'); }
  finally { await pool.end(); }
}
async function importMirror(pool,rows,readOnly=false) {
  const client=await pool.connect();
  try { await mirror(client,rows,readOnly); }
  catch(e) { client.release(true); throw e; }
  client.release();
}
if(require.main===module) main().catch(e=>{console.error('Reconciliation failed',e.code || e.name);process.exitCode=1;});
module.exports={reconcile,mirror,snapshot,importMirror};
