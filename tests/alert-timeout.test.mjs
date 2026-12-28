import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {CONSENT_VERSION} from '../project-config.mjs';

test('a hung office handoff times out after a saved receipt, retains backoff, and recovers through an actual alarm', {timeout:45000},async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import worker from './worker.mjs';
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async armDue(){
    this.ctx.storage.sql.exec("UPDATE email_outbox SET next_attempt=0 WHERE state='pending'");
    await this.ctx.storage.setAlarm(Date.now()+50);
   }
  }
  export default worker;
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 let calls=0,release,healthy=false;const releases=[];
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // Intercept every outbound request. The first never responds until the
  // production fetch has aborted; subsequent sends model upstream recovery.
  outboundService:async request=>{assert.equal(new URL(request.url).hostname,'hooks.zapier.com');calls++;if(healthy)return new Response('{}');return new Promise(resolve=>{release=()=>resolve(new Response('{}'));releases.push(release);});}
 }));
 const data={id:crypto.randomUUID(),startedAt:Date.now()-5000,provider:'middletown',intent:'comfort',name:'Synthetic timeout test',phone:'202-555-0100',email:'test@example.invalid',town:'Media',zip:'19063',state:'PA',details:'Synthetic local timeout drill only. No real customer.',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consent:true,consentVersion:CONSENT_VERSION,notifyProvider:true};
 const call=()=>mf.dispatchFetch('https://wazoozie.com/api/project-briefs',{method:'POST',headers:{Origin:'https://wazoozie.com','Content-Type':'application/json'},body:JSON.stringify(data)});
 try{
  const response=await call();assert.equal(response.status,201);const receipt=await response.json();assert.equal(receipt.reference,data.id);assert.equal(receipt.providerDelivery,'pending');
  const name='middletown:'+new Date().toISOString().slice(0,7);
  const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
  const row=async()=>(await sql.exec('SELECT state,attempts,next_attempt,last_attempt,last_result,last_http_status FROM email_outbox'))[0];
  const initial=await row();assert.deepEqual({state:initial.state,attempts:initial.attempts},{state:'pending',attempts:1},'receipt must return while the reserved upstream attempt is still hung');
  assert.equal(calls,1);
  let pending;
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){pending=await row();if(pending.last_result==='transport_error')break;await delay(100);}
  assert.equal(pending.attempts,1,'the production fetch deadline must finish the failed attempt');
  assert.equal(pending.state,'pending');assert.equal(pending.last_result,'transport_error');assert.equal(pending.last_http_status,null);
  assert.ok(pending.next_attempt-pending.last_attempt>=60000,'transport time must not consume ordinary retry backoff');
  assert.equal(calls,1,'an alarm overlapping the original send must honor persisted backoff');

  // A late success cannot turn an already timed-out fetch into acceptance.
  assert.equal(typeof release,'function');release();release=undefined;
  const duplicate=await call();assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).providerDelivery,'pending');assert.equal(calls,1);
  assert.equal((await row()).next_attempt,pending.next_attempt);

  healthy=true;
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');await ns.get(ns.idFromName(name)).armDue();
  let accepted;const recoveredBy=Date.now()+5000;
  while(Date.now()<recoveredBy){accepted=await row();if(accepted.state==='automation_accepted')break;await delay(25);}
  assert.equal(accepted.state,'automation_accepted');assert.equal(accepted.attempts,2);assert.equal(accepted.last_result,'accepted');assert.equal(accepted.last_http_status,200);assert.equal(calls,2);
  const again=await call();assert.equal(again.status,200);assert.equal((await again.json()).providerDelivery,'automation_accepted');assert.equal(calls,2);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,1);
  assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,1);
 }finally{for(const finish of releases)finish();await mf.dispose();}
});
