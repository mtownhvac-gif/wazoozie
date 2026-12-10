import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('missing alert configuration preserves the send budget, recovers briefs and applications, and still expires pending work',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(value){this.time=value;Date.now=()=>this.time;}
   async hook(value){this.env={...this.env,MIDDLETOWN_ZAPIER_WEBHOOK:value};}
   async runAlarm(){await this.ctx.storage.deleteAlarm();await this.alarm();}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
  }
  export default {fetch(){return new Response('Local configuration recovery drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const sent=[];let status=503;
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  outboundService:async request=>{assert.equal(new URL(request.url).hostname,'hooks.zapier.com');sent.push(await request.json());return new Response('{}',{status});}
 }));
 try{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX'),store=ns.get(ns.idFromName('configuration'));
  const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name:'configuration'});
  let now=Date.now()+3600000;await store.clock(now);
  const common={phone:'202-555-0100',email:'test@example.invalid',town:'Media',state:'PA',consentVersion:'test'};
  const brief={...common,id:crypto.randomUUID(),provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',zip:'19063',details:'Synthetic local configuration recovery drill only',timing:'Planning ahead',role:'Homeowner',property:'House',equipment:'',source:'start-page'};
  const application={...common,id:crypto.randomUUID(),businessName:'Synthetic business',contactName:'Synthetic test',website:'',coverage:'Media',registration:'',insurance:'yes',services:['carpentry'],interest:'standard',notes:''};
  const rows=()=>sql.exec('SELECT id,state,attempts,last_attempt,last_result,last_http_status,next_attempt,expires FROM email_outbox ORDER BY id');
  const save=async()=>{await store.saveBrief(brief,'same-brief','brief-client',now);await store.saveApplication(application,'same-application','application-client',now);};
  await save();
  for(let check=0;check<12;check++){
   await store.hook(check%2?'https://example.invalid/hooks/catch/123/test/':undefined);await store.runAlarm();
   for(const row of await rows()){
    assert.equal(row.state,'pending');assert.equal(row.attempts,0,'configuration checks are not HTTP attempts');assert.equal(row.last_attempt,null);
    assert.equal(row.last_result,'configuration_error');assert.equal(row.last_http_status,null);assert.equal(row.next_attempt,now+900000);
   }
   assert.equal(sent.length,0);
   // An already-armed earlier wake may remain; it must settle onto the new
   // deadline without sending or consuming another attempt.
   await store.runAlarm();assert.equal(await store.deliveryAlarm(),now+900000);
   await save();await store.deliverBrief(brief.id);assert.equal(sent.length,0);
   now+=900000;await store.clock(now);
  }
  const hook='https://hooks.zapier.com/hooks/catch/123/test/';await store.hook(hook);await store.runAlarm();
  assert.equal(sent.length,2);const failedAt=now;
  for(const row of await rows()){assert.equal(row.state,'pending');assert.equal(row.attempts,1);assert.equal(row.last_attempt,failedAt);assert.equal(row.last_result,'provider_error');}
  // A later configuration outage must preserve the real HTTP attempt history.
  now=(await rows())[0].next_attempt;await store.clock(now);await store.hook(undefined);await store.runAlarm();
  for(const row of await rows()){assert.equal(row.attempts,1);assert.equal(row.last_attempt,failedAt);assert.equal(row.last_result,'configuration_error');assert.equal(row.next_attempt,now+900000);}
  now+=900000;await store.clock(now);await store.hook(hook);status=200;await store.runAlarm();assert.equal(sent.length,4);
  for(const row of await rows()){assert.equal(row.state,'automation_accepted');assert.equal(row.attempts,2);assert.equal(row.last_result,'accepted');const payloads=sent.filter(p=>p.reference===row.id);assert.deepEqual(payloads[0],payloads[1]);}
  await save();await store.runAlarm();assert.equal(sent.length,4,'accepted work must not resend');
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);assert.equal((await sql.exec('SELECT count(*) AS n FROM contractor_applications'))[0].n,1);
  assert.equal((await sql.exec('SELECT sum(count) AS n FROM contact_counts'))[0].n,2);
  const expiring={...brief,id:crypto.randomUUID()};await store.hook(undefined);await store.saveBrief(expiring,'expires','expiry-client',now);await store.deliverBrief(expiring.id);
  const expiry=(await rows()).find(row=>row.id===expiring.id).expires;now=expiry;await store.clock(now);await store.runAlarm();
  const terminal=(await rows()).find(row=>row.id===expiring.id);assert.equal(terminal.state,'failed');assert.equal(terminal.last_result,'expired');assert.equal(terminal.attempts,0);assert.equal(sent.length,4);
 }finally{await mf.dispose();}
});
