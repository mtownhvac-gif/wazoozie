import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {CONSENT_VERSION} from '../project-config.mjs';
import {NEIGHBOR_CONSENT_VERSION} from '../neighbor-config.mjs';
import {emailPayload} from '../server/provider-email.mjs';

test('office alerts retain only verified neighbor codes through durable retries, without referrer contact details or a credit promise',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  import {handleIntake} from './server/intake.mjs';
  export class TestInbox extends ProjectInbox {async runDeliveryAlarm(){await this.ctx.storage.deleteAlarm();await this.alarm();}}
  export default {fetch:handleIntake};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const sent=[];let status=503;
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  outboundService:async request=>{sent.push(await request.json());return new Response('{}',{status});}
 }));
 const post=(path,data)=>mf.dispatchFetch('https://wazoozie.com/api/'+path,{method:'POST',headers:{Origin:'https://wazoozie.com','Content-Type':'application/json'},body:JSON.stringify(data)});
 const base=()=>({id:crypto.randomUUID(),startedAt:Date.now()-5000,provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic homeowner',phone:'202-555-0100',email:'homeowner@example.invalid',town:'Media',zip:'19063',state:'PA',details:'Synthetic local office attribution drill only.',timing:'Planning ahead',role:'Homeowner',property:'House',source:'start-page',consent:true,consentVersion:CONSENT_VERSION});
 try{
  const issued=await post('neighbor-referrals',{id:crypto.randomUUID(),startedAt:Date.now()-5000,name:'PRIVATE REFERRER',email:'private-referrer@example.invalid',phone:'',consent:true,consentVersion:NEIGHBOR_CONSENT_VERSION});
  assert.equal(issued.status,201);const {code}=await issued.json();assert.match(code,/^[a-f0-9]{32}$/);
  const data={...base(),neighborCode:code};let response=await post('project-briefs',data);assert.equal(response.status,201);
  let receipt=await response.json();assert.equal(receipt.referralAttributed,true);assert.equal(receipt.providerDelivery,'pending');assert.ok(!JSON.stringify(receipt).includes(code));
  response=await post('project-briefs',data);assert.equal(response.status,200);assert.equal(sent.length,1,'duplicate must respect retry backoff');
  const message=sent[0].message;assert.match(message,new RegExp('Neighbor introduction code: '+code));assert.match(message,/Attribution only.*verify a qualifying paid referral/);
  assert.match(message,/Selected business: Middletown HVAC/);assert.match(message,new RegExp('Reference: WZ-'+data.id.slice(0,8).toUpperCase()));
  assert.doesNotMatch(JSON.stringify(sent[0]),/PRIVATE REFERRER|private-referrer@example.invalid/);
  const name='middletown:'+new Date().toISOString().slice(0,7),sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
  const row=(await sql.exec('SELECT payload FROM email_outbox WHERE id=?',data.id))[0];assert.deepEqual(JSON.parse(row.payload),sent[0]);
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX'),store=ns.get(ns.idFromName(name));await sql.exec('UPDATE email_outbox SET next_attempt=0');status=200;await store.runDeliveryAlarm();
  assert.equal(sent.length,2);assert.deepEqual(sent[1],sent[0]);
  response=await post('project-briefs',data);receipt=await response.json();assert.equal(receipt.providerDelivery,'automation_accepted');assert.equal(receipt.referralAttributed,true);assert.equal(sent.length,2);
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,1);
  // A valid-looking but unknown code must not appear in the queued alert.
  for(const input of [{...base(),neighborCode:'f'.repeat(32)},base()]){
   response=await post('project-briefs',input);assert.equal(response.status,201);receipt=await response.json();assert.equal(receipt.referralAttributed,false);
   const payload=sent.at(-1);assert.equal(payload.reference,input.id);assert.doesNotMatch(payload.message,/Neighbor introduction code:|f{32}/);
  }
  for(const invalid of ['<script>','https://example.invalid/private','x'.repeat(32)])assert.doesNotMatch(emailPayload({...base(),neighborCode:invalid}).message,/Neighbor introduction code:|<script>|example.invalid\/private/);
 }finally{await mf.dispose();}
});
