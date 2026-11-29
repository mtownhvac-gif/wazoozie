import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('slow failures start persisted retry waits at completion and identical retries honor the full delay',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(value){this.time=value;Date.now=()=>this.time;}
   async runAlarm(){return this.alarm();}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
  }
  export default {fetch(){return new Response('Local clock-controlled test');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 let arrived,release,calls=0,status=503,retryAfter='120';
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  outboundService:async()=>{calls++;arrived();return new Promise(resolve=>{release=()=>resolve(new Response('{}',{status,headers:retryAfter?{'Retry-After':retryAfter}:{}}));});}
 }));
 const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX'),store=ns.get(ns.idFromName('slow-response'));
 const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name:'slow-response'});
 // Future logical times keep automatic alarms outside this deterministic drill.
 let now=Date.now()+3600000;await store.clock(now);
 const data={id:crypto.randomUUID(),provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local backoff test only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
 const row=async()=>(await sql.exec('SELECT state,attempts,next_attempt,last_attempt,last_result FROM email_outbox'))[0];
 const send=async elapsed=>{
  const entered=new Promise(resolve=>{arrived=resolve;});
  const task=store.deliverBrief(data.id);await entered;
  now+=elapsed;await store.clock(now);release();release=undefined;return task;
 };
 try{
  assert.equal((await store.saveBrief(data,'same','client',now)).status,201);
  const started=now;
  assert.equal(await send(5000),'pending');
  let pending=await row();assert.equal(pending.last_attempt,started);assert.equal(pending.next_attempt,now+120000);assert.equal(pending.last_result,'provider_error');
  // The old start-based deadline has passed, but the full response-based wait has not.
  now=started+120001;await store.clock(now);assert.equal((await store.saveBrief(data,'same','client',now)).status,200);
  assert.equal(await store.deliverBrief(data.id),'pending');await store.runAlarm();assert.equal(calls,1);
  assert.equal((await row()).next_attempt,pending.next_attempt);assert.ok(await store.deliveryAlarm()<=pending.next_attempt);

  // A missing header still receives the full exponential delay after a slow response.
  now=pending.next_attempt;await store.clock(now);retryAfter='';status=503;
  assert.equal(await send(6000),'pending');pending=await row();assert.equal(pending.next_attempt,now+120000);assert.equal(pending.attempts,2);

  // HTTP-date Retry-After remains an absolute deadline unless normal backoff is longer.
  now=pending.next_attempt;await store.clock(now);status=429;
  const requested=now+600000;retryAfter=new Date(requested).toUTCString();
  assert.equal(await send(7000),'pending');pending=await row();assert.equal(pending.next_attempt,Date.parse(retryAfter));assert.equal(pending.last_result,'rate_limited');
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);
  assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,1);
 }finally{release?.();await mf.dispose();}
});
