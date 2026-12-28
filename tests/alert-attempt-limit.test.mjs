import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('office alerts stop after ten failures but preserve success on the final attempt without duplicate saves',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(value){this.time=value;Date.now=()=>this.time;}
   async runAlarm(){await this.ctx.storage.deleteAlarm();await this.alarm();}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
  }
  export default {fetch(){return new Response('Local retry-limit drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const sent=[];let status=503;
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // Every outbound request is intercepted; no office or customer is contacted.
  outboundService:async request=>{sent.push(await request.json());return new Response('{}',{status});}
 }));
 try{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');
  for(const finalSuccess of [false,true]){
   const name=finalSuccess?'last-attempt-success':'exhausted';
   const store=ns.get(ns.idFromName(name)),sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
   let now=Date.now()+3600000;await store.clock(now);
   const data={id:crypto.randomUUID(),provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local attempt-limit drill only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
   const row=async()=>(await sql.exec('SELECT state,attempts,last_result,last_http_status,next_attempt,expires FROM email_outbox'))[0];
   assert.equal((await store.saveBrief(data,'same','client',now)).status,201);
   for(let attempt=1;attempt<=10;attempt++){
    status=finalSuccess&&attempt===10?200:503;
    await store.runAlarm();
    const current=await row();assert.equal(current.attempts,attempt);assert.equal(current.last_http_status,status);
    assert.equal(current.state,attempt<10?'pending':finalSuccess?'automation_accepted':'failed');
    assert.equal(current.last_result,status===200?'accepted':'provider_error');
    // An identical homeowner retry must not bypass a persisted retry wait.
    assert.equal((await store.saveBrief(data,'same','client',now)).status,200);
    assert.equal(await store.deliverBrief(data.id),current.state);
    assert.equal((await row()).attempts,attempt);
    if(attempt<10){assert.ok(current.next_attempt>now);assert.ok(await store.deliveryAlarm()<=current.next_attempt);now=current.next_attempt;await store.clock(now);}
   }
   const terminal=await row();assert.ok(now<terminal.expires,'attempt limit must be tested before expiry');
   const cleanupAt=await store.deliveryAlarm();
   assert.ok(cleanupAt>now&&cleanupAt<=now+86400000,'the reserved wake-up may run cleanup early, without an immediate retry loop');
   // Neither an alarm nor a homeowner retry may resurrect terminal work.
   now+=86400000;await store.clock(now);status=200;
   await store.runAlarm();assert.equal((await store.saveBrief(data,'same','client',now)).status,200);
   assert.equal(await store.deliverBrief(data.id),terminal.state);
   const final=await row();assert.equal(final.state,terminal.state);assert.equal(final.attempts,10);assert.equal(final.last_result,terminal.last_result);
   const payloads=sent.filter(payload=>payload.reference===data.id);assert.equal(payloads.length,10);assert.ok(payloads.every(payload=>JSON.stringify(payload)===JSON.stringify(payloads[0])));
   assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);
   assert.equal((await sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,1);
   assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,1);
   assert.equal((await sql.exec('SELECT count FROM submission_limits'))[0].count,1);
  }
 }finally{await mf.dispose();}
});
