import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {CONSENT_VERSION} from '../project-config.mjs';

test('concurrent identical requests share one saved brief and office alert across an in-flight send, failure backoff and alarm recovery',{timeout:30000},async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import worker from './worker.mjs';
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async armDue(id){this.ctx.storage.sql.exec("UPDATE email_outbox SET next_attempt=0 WHERE id=? AND state='pending'",id);await this.ctx.storage.setAlarm(Date.now()+50);}
  }
  export default worker;
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const hook='https://hooks.zapier.com/hooks/catch/123/test/',sent=[];
 let mode='held',release;
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:hook},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // All outbound traffic is intercepted, including accidental extra sends.
  outboundService:async request=>{
   assert.equal(request.url,hook);sent.push(await request.text());
   if(mode==='held')return new Promise(resolve=>{release=()=>resolve(new Response('{}'));});
   return new Response('{}',{status:mode==='failed'?503:200});
  }
 }));
 const data=()=>({id:crypto.randomUUID(),startedAt:Date.now()-5000,provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic concurrency test',phone:'202-555-0100',email:'test@example.invalid',town:'Media',zip:'19063',state:'PA',details:'Synthetic local concurrent request drill only.',timing:'Planning ahead',role:'Other',property:'Other',source:'start-page',consent:true,consentVersion:CONSENT_VERSION});
 const post=async body=>{const response=await mf.dispatchFetch('https://wazoozie.com/api/project-briefs',{method:'POST',headers:{Origin:'https://wazoozie.com','Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,receipt:await response.json()};};
 const burst=body=>Promise.all(Array.from({length:5},()=>post(body)));
 try{
  const name='middletown:'+new Date().toISOString().slice(0,7),sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
  const row=async id=>(await sql.exec('SELECT state,attempts,next_attempt,payload FROM email_outbox WHERE id=?',id))[0];
  const waitFor=async(id,state)=>{for(let i=0;i<200;i++){const value=await row(id);if(value?.state===state)return value;await delay(25);}assert.fail('Local alarm did not reach '+state);};
  const first=data(),held=await burst(first);
  assert.deepEqual(held.map(x=>x.status).sort(),[200,200,200,200,201]);
  assert.ok(held.every(x=>x.receipt.reference===first.id&&x.receipt.status==='saved'&&x.receipt.providerDelivery==='pending'));
  assert.equal(sent.length,1);assert.equal((await row(first.id)).attempts,1,'save receipts must not wait for the reserved webhook attempt');
  const conflict=await post({...first,details:'Different synthetic details under the same reference.'});assert.equal(conflict.status,409);assert.equal(sent.length,1);
  assert.equal(typeof release,'function');mode='healthy';release();
  const accepted=await waitFor(first.id,'automation_accepted');assert.equal(accepted.attempts,1);
  const acceptedAgain=await burst(first);assert.ok(acceptedAgain.every(x=>x.status===200&&x.receipt.providerDelivery==='automation_accepted'));assert.equal(sent.length,1);

  mode='failed';const second=data(),failed=await burst(second);
  assert.deepEqual(failed.map(x=>x.status).sort(),[200,200,200,200,201]);assert.ok(failed.every(x=>x.receipt.providerDelivery==='pending'));
  const pending=await row(second.id);assert.equal(pending.state,'pending');assert.equal(pending.attempts,1);assert.ok(pending.next_attempt>Date.now());assert.equal(sent.length,2);
  const retry=await burst(second);assert.ok(retry.every(x=>x.status===200&&x.receipt.providerDelivery==='pending'));
  assert.deepEqual(await row(second.id),pending,'a duplicate burst must preserve payload, attempt count and backoff');assert.equal(sent.length,2);
  mode='healthy';const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');await ns.get(ns.idFromName(name)).armDue(second.id);
  const recovered=await waitFor(second.id,'automation_accepted');assert.equal(recovered.attempts,2);assert.equal(sent.length,3);assert.equal(sent[1],sent[2]);
  assert.ok((await burst(second)).every(x=>x.status===200&&x.receipt.providerDelivery==='automation_accepted'));assert.equal(sent.length,3);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,2);assert.equal((await sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,2);
  assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,2);assert.equal((await sql.exec('SELECT count FROM submission_limits'))[0].count,2);
 }finally{release?.();await mf.dispose();}
});
