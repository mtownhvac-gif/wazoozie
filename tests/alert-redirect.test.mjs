import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {CONSENT_VERSION} from '../project-config.mjs';

test('office webhook redirects never forward homeowner payloads and remain queued for recovery at the configured destination',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  import {handleIntake} from './server/intake.mjs';
  export class TestInbox extends ProjectInbox {async runAlarm(){await this.ctx.storage.deleteAlarm();await this.alarm();}}
  export default {fetch:handleIntake};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const hook='https://hooks.zapier.com/hooks/catch/123/test/',redirect='https://unapproved.example.invalid/receive';
 const sent=[];let status=301;
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:hook},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // Intercept every outbound URL, including any accidental redirect follow.
  outboundService:async request=>{
   sent.push({url:request.url,method:request.method,body:await request.text()});
   if(request.url!==hook)return new Response('Unexpected redirect destination');
   return status===200?new Response('{}'):new Response(null,{status,headers:{Location:redirect}});
  }
 }));
 const data=()=>({id:crypto.randomUUID(),startedAt:Date.now()-5000,provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic homeowner',phone:'202-555-0100',email:'synthetic@example.invalid',town:'Media',zip:'19063',state:'PA',details:'Synthetic local redirect privacy drill only.',timing:'Planning ahead',role:'Homeowner',property:'House',source:'start-page',consent:true,consentVersion:CONSENT_VERSION});
 const post=body=>mf.dispatchFetch('https://wazoozie.com/api/project-briefs',{method:'POST',headers:{Origin:'https://wazoozie.com','Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
  const name='middletown:'+new Date().toISOString().slice(0,7),sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
  const inputs=[];
  for(const redirectStatus of [301,302,303,307,308]){
   status=redirectStatus;const input=data();inputs.push(input);let response=await post(input);assert.equal(response.status,201);
   let receipt=await response.json();assert.equal(receipt.providerDelivery,'pending');assert.equal(receipt.reference,input.id);
   assert.ok(sent.every(request=>request.url===hook&&request.method==='POST'),'redirects must never leave the configured webhook');
   assert.equal(sent.length,inputs.length,'each brief must make only one configured-destination attempt');
   const row=(await sql.exec('SELECT state,attempts,last_result,last_http_status,next_attempt FROM email_outbox WHERE id=?',input.id))[0];
   assert.equal(row.state,'pending');assert.equal(row.attempts,1);assert.equal(row.last_result,'rejected');assert.equal(row.last_http_status,redirectStatus);assert.ok(row.next_attempt>Date.now());
   response=await post(input);assert.equal(response.status,200);receipt=await response.json();assert.equal(receipt.providerDelivery,'pending');assert.equal(sent.length,inputs.length,'an identical retry must retain backoff');
  }
  status=200;await sql.exec('UPDATE email_outbox SET next_attempt=0');
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX'),store=ns.get(ns.idFromName(name));await store.runAlarm();
  assert.equal(sent.length,10);assert.ok(sent.every(request=>request.url===hook&&request.method==='POST'));
  for(const input of inputs){
   const payloads=sent.filter(request=>JSON.parse(request.body).reference===input.id);assert.equal(payloads.length,2);assert.equal(payloads[0].body,payloads[1].body);
   const row=(await sql.exec('SELECT state,attempts,last_result FROM email_outbox WHERE id=?',input.id))[0];assert.deepEqual(row,{state:'automation_accepted',attempts:2,last_result:'accepted'});
   const response=await post(input);assert.equal(response.status,200);assert.equal((await response.json()).providerDelivery,'automation_accepted');
  }
  await store.runAlarm();assert.equal(sent.length,10,'accepted work must not send again');
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,5);assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,5);
 }finally{await mf.dispose();}
});
