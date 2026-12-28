import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('expiry wakes a backed-off queue, closes expired briefs and applications without sending, and leaves room for live alerts',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(value){this.time=value;Date.now=()=>this.time;}
   async rearm(){await this.ctx.storage.deleteAlarm();await this.scheduleEmailAlarm();return this.ctx.storage.getAlarm();}
   async runAlarm(){await this.ctx.storage.deleteAlarm();return this.alarm();}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
  }
  export default {fetch(){return new Response('Local expiry drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const sent=[];
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // All outbound requests are intercepted; no real office inbox is contacted.
  outboundService:async request=>{sent.push((await request.json()).reference);return new Response('{}');}
 }));
 try{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX'),store=ns.get(ns.idFromName('expiry'));
  const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name:'expiry'});
  const now=Date.now()+3600000,expiry=now+60000;await store.clock(now);
  const base={provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local expiry drill only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
  const ids=Array.from({length:11},()=>crypto.randomUUID());
  for(const [i,id] of ids.entries())assert.equal((await store.saveBrief({...base,id},'same-'+i,'client-'+i,now)).status,201);
  const application={id:crypto.randomUUID(),businessName:'Synthetic business',contactName:'Synthetic test',email:'test@example.invalid',phone:'202-555-0100',website:'',town:'Media',state:'PA',coverage:'Media and nearby towns',registration:'',insurance:'yes',services:['carpentry'],interest:'standard',notes:'',consentVersion:'test'};
  assert.equal((await store.saveApplication(application,'same-app','app-client',now)).status,201);
  await sql.exec("UPDATE email_outbox SET next_attempt=?,expires=?,attempts=2,last_result='provider_error'",now+3600000,expiry);
  assert.equal(await store.rearm(),expiry,'expiry must wake the queue before the later retry deadline');

  const accepted=crypto.randomUUID();await store.saveBrief({...base,id:accepted},'accepted','accepted-client',now);
  await sql.exec("UPDATE email_outbox SET state='automation_accepted',attempts=1,last_result='accepted',expires=? WHERE id=?",expiry,accepted);
  const live=crypto.randomUUID();await store.saveBrief({...base,id:live},'live','live-client',now);
  await sql.exec('UPDATE email_outbox SET next_attempt=?,expires=? WHERE id=?',expiry,now+7200000,live);

  await store.clock(expiry-1);assert.equal(await store.deliverBrief(ids[0]),'pending');await store.runAlarm();assert.equal(sent.length,0);
  assert.equal((await sql.exec("SELECT count(*) AS n FROM email_outbox WHERE state='pending'"))[0].n,13);
  await store.clock(expiry);
  // Direct delivery checks the terminal deadline before respecting future backoff.
  assert.equal(await store.deliverBrief(ids[0]),'failed');assert.equal(sent.length,0);
  await store.runAlarm();assert.deepEqual(sent,[live],'more than a batch of expired alerts must not delay the live one');
  const expired=await sql.exec("SELECT attempts,last_result FROM email_outbox WHERE state='failed'");assert.equal(expired.length,12);assert.ok(expired.every(row=>row.attempts===2&&row.last_result==='expired'));
  assert.equal((await sql.exec('SELECT state FROM email_outbox WHERE id=?',application.id))[0].state,'failed');
  assert.deepEqual((await sql.exec('SELECT state,attempts,last_result FROM email_outbox WHERE id=?',accepted))[0],{state:'automation_accepted',attempts:1,last_result:'accepted'});
  const cleanupAt=await store.deliveryAlarm();assert.ok(cleanupAt>expiry&&cleanupAt<=expiry+86400000,'the reserved wake-up may run cleanup early without an immediate retry loop');

  assert.equal((await store.saveBrief({...base,id:ids[0]},'same-0','client-0',expiry)).status,200);
  assert.equal((await store.saveApplication(application,'same-app','app-client',expiry)).status,200);
  assert.equal(await store.deliverBrief(ids[0]),'failed');assert.equal(await store.deliverBrief(accepted),'automation_accepted');assert.deepEqual(sent,[live]);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,13);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM contractor_applications'))[0].n,1);
  assert.equal((await sql.exec('SELECT sum(count) AS n FROM contact_counts'))[0].n,14);
 }finally{await mf.dispose();}
});
