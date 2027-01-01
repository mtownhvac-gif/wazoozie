import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {CONSENT_VERSION} from '../project-config.mjs';
import {APPLICATION_CONSENT_VERSION} from '../contractor-config.mjs';

test('December alerts retain their payload and retry through January intake and a restart without crossing monthly partitions',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {handleIntake} from './server/intake.mjs';
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(now){Date.now=()=>now;}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
   async runAt(now){Date.now=()=>now;await this.ctx.storage.deleteAlarm();await this.alarm();}
  }
  export default {fetch(request,env,ctx){
   const now=Number(request.headers.get('x-test-now'));Date.now=()=>now;
   return handleIntake(request,env,ctx);
  }};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const directory=await mkdtemp(join(tmpdir(),'wazoozie-year-boundary-'));
 const sent=[];let mf,status=503;
 const boot=()=>new Miniflare(convertV4MiniflareOptions({name:'year-boundary',resourcePersistencePath:directory,
  unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},
  durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // No production request or email can leave this local drill.
  outboundService:async request=>{assert.equal(new URL(request.url).hostname,'hooks.zapier.com');sent.push(await request.text());return new Response('{}',{status});}
 }));
 // Date.now overrides do not move the platform's real alarm clock. Keep the
 // modeled boundary safely in the future so persisted alarms cannot race the drill.
 const boundaryYear=new Date().getUTCFullYear()+1;
 const december=Date.UTC(boundaryYear,11,31,23,59,30),january=Date.UTC(boundaryYear+1,0,1,0,0,1);
 const monthOf=now=>new Date(now).toISOString().slice(0,7);
 const cases=[];
 for(const [month,now] of [[monthOf(december),december],[monthOf(january),january]])for(const kind of ['brief','application']){
  const common={id:crypto.randomUUID(),startedAt:now-5000,phone:'202-555-0100',email:'synthetic@example.invalid',town:'Media',state:'PA',consent:true};
  const data=kind==='brief'?{...common,provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',zip:'19063',details:'Synthetic local year-boundary drill only.',timing:'Planning ahead',role:'Homeowner',property:'House',equipment:'',source:'start-page',consentVersion:CONSENT_VERSION}:{...common,businessName:'Synthetic business',contactName:'Synthetic test',website:'',coverage:'Media and nearby towns',registration:'',insurance:'yes',services:['carpentry'],interest:'standard',notes:'Synthetic local year-boundary drill only.',consentVersion:APPLICATION_CONSENT_VERSION};
  cases.push({month,now,kind,data,name:(kind==='brief'?'middletown:':'applications:')+month});
 }
 const context=async c=>{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');
  return {store:ns.get(ns.idFromName(c.name)),sql:await mf.unsafeGetDurableObjectStorage('year-boundary','TestInbox',{name:c.name})};
 };
 const row=async sql=>(await sql.exec('SELECT * FROM email_outbox'))[0];
 const original=new Map();
 try{
  mf=boot();
  for(const c of cases){
   const {store,sql}=await context(c);await store.clock(c.now);
   const response=await mf.dispatchFetch('https://wazoozie.com'+(c.kind==='brief'?'/api/project-briefs':'/api/contractor-applications'),{method:'POST',headers:{origin:'https://wazoozie.com','content-type':'application/json','x-test-now':String(c.now)},body:JSON.stringify(c.data)});
   assert.equal(response.status,201);const receipt=await response.json();assert.equal(receipt.reference,c.data.id);
   assert.equal(receipt[c.kind==='brief'?'providerDelivery':'officeDelivery'],'pending');
   const pending=await row(sql);assert.equal(pending.id,c.data.id);assert.equal(pending.attempts,1);assert.equal(pending.last_result,'provider_error');
   assert.equal(pending.expires,c.now+48*3600000);assert.equal(pending.next_attempt,c.now+60000);
   assert.ok(await store.deliveryAlarm());original.set(c.name,pending);
  }
  assert.equal(sent.length,4);
  await mf.dispose();mf=undefined;mf=boot();status=200;
  // New January activity must neither replace December data nor advance its wait.
  for(const c of cases){const {store,sql}=await context(c);assert.deepEqual(await row(sql),original.get(c.name));assert.ok(await store.deliveryAlarm());await store.clock(january);assert.equal(await store.deliverBrief(c.data.id),'pending');}
  assert.equal(sent.length,4,'neither month may skip the persisted retry wait');
  for(const c of cases){
   const {store,sql}=await context(c),before=original.get(c.name);
   await store.runAt(before.next_attempt+1);
   const accepted=await row(sql);assert.equal(accepted.state,'automation_accepted');assert.equal(accepted.attempts,2);
   assert.equal(accepted.payload,before.payload);assert.equal(accepted.expires,before.expires);
   const attempts=sent.filter(raw=>JSON.parse(raw).reference===c.data.id);
   assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1],'the stored payload must be replayed byte for byte');
   const table=c.kind==='brief'?'project_briefs':'contractor_applications';
   assert.equal((await sql.exec('SELECT id FROM '+table))[0].id,c.data.id);
   assert.equal((await sql.exec('SELECT count(*) AS n FROM '+table))[0].n,1);
   assert.equal((await sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,1);
   assert.equal((await sql.exec('SELECT sum(count) AS n FROM contact_counts'))[0].n,1);
   assert.equal((await sql.exec('SELECT sum(count) AS n FROM submission_limits'))[0].n,1);
  }
  // Replaying later alarms cannot resend accepted December or January alerts.
  for(const c of cases){const {store}=await context(c);await store.runAt(january+3600000);assert.equal(await store.deliverBrief(c.data.id),'automation_accepted');}
  assert.equal(sent.length,8);
 }finally{try{if(mf)await mf.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
});
