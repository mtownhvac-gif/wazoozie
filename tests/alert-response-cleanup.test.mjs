import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('response cleanup cannot replace an HTTP result or hold the office alert queue open',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async configure(status,cleanup){
    this.calls=0;this.cancellations=0;
    globalThis.fetch=async()=>{
     this.calls++;
     return new Response(new ReadableStream({cancel:()=>{
      this.cancellations++;
      return cleanup==='reject'?Promise.reject(new Error('Synthetic cleanup failure')):new Promise(()=>{});
     }}),{status,headers:{'Retry-After':'120'}});
    };
   }
   async counts(){return {calls:this.calls,cancellations:this.cancellations};}
   async deliveryAlarm(){return this.ctx.storage.getAlarm();}
  }
  export default {fetch(){return new Response('Local response cleanup drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  outboundService:()=>{assert.fail('This drill must not contact any external service');}
 }));
 try{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');
  for(const cleanup of ['reject','pending'])for(const status of [200,503,429]){
   const name=cleanup+'-'+status,store=ns.get(ns.idFromName(name));
   const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name});
   await store.configure(status,cleanup);
   const now=Date.now(),data={id:crypto.randomUUID(),provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local cleanup drill only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
   assert.equal((await store.saveBrief(data,'same','client',now)).status,201);
   let timer;
   const deliver=()=>Promise.race([store.deliverBrief(data.id),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Response cleanup blocked delivery')),1500);})]).finally(()=>clearTimeout(timer));
   const expected=status===200?'automation_accepted':'pending';
   assert.equal(await deliver(),expected);
   const row=(await sql.exec('SELECT state,attempts,last_result,last_http_status,next_attempt FROM email_outbox'))[0];
   assert.equal(row.state,expected);assert.equal(row.attempts,1);assert.equal(row.last_http_status,status);
   assert.equal(row.last_result,status===200?'accepted':status===429?'rate_limited':'provider_error');
   if(status!==200){assert.ok(row.next_attempt>=now+120000);assert.ok(await store.deliveryAlarm()<=row.next_attempt);}
   assert.equal((await store.saveBrief(data,'same','client',Date.now())).status,200);
   assert.equal(await deliver(),expected);const counts=await store.counts();assert.equal(counts.calls,1);assert.equal(counts.cancellations,1);
   assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);
   assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,1);
  }
 }finally{await mf.dispose();}
});
