import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('outage recovery serves the oldest due alerts first across bounded batches without duplicate saves or accepted sends',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(value){this.time=value;Date.now=()=>this.time;}
   async runAlarm(){return this.alarm();}
  }
  export default {fetch(){return new Response('Local backlog drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 let store,now=Date.now()+3600000,status=503;const sent=[];
 const mf=new Miniflare(convertV4MiniflareOptions({unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // Every send stays local. Advance logical time to model slow failed requests
  // without real waits, notifications, or flaky wall-clock timing assertions.
  outboundService:async request=>{sent.push((await request.json()).reference);now+=8000;await store.clock(now);return new Response('{}',{status});}
 }));
 try{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');store=ns.get(ns.idFromName('backlog'));await store.clock(now);
  const sql=await mf.unsafeGetDurableObjectStorage(undefined,'TestInbox',{name:'backlog'});
  const base={provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local backlog drill only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
  const ids=Array.from({length:12},()=>crypto.randomUUID());
  for(const [i,id] of ids.entries()){
   assert.equal((await store.saveBrief({...base,id},'same-'+i,'client-'+i,now)).status,201);
   // Later-inserted records deliberately have the oldest scheduled deadlines.
   await sql.exec('UPDATE email_outbox SET next_attempt=? WHERE id=?',i===10?now-60000:i===11?now-50000:now-1000+i,id);
  }
  assert.equal(sent.length,0);
  await store.runAlarm();
  assert.deepEqual(sent,[ids[10],ids[11],...ids.slice(0,8)]);
  assert.equal(sent.length,10,'one alarm must retain the existing batch limit');
  assert.deepEqual((await sql.exec('SELECT attempts FROM email_outbox WHERE id=?',ids[8]))[0],{attempts:0});
  // Slow failures made the first retries due again. The two untouched alerts
  // must still run ahead of those newer retry deadlines on the next alarm.
  await store.runAlarm();assert.deepEqual(sent.slice(10,12),ids.slice(8,10));
  assert.equal(new Set(sent).size,12,'every waiting request must receive an attempt');
  assert.equal(sent.length,14,'only retries already due at batch start may join this batch');

  // Once the upstream recovers, drain all pending work and leave accepted rows alone.
  status=200;now+=3600000;await store.clock(now);
  await store.runAlarm();assert.equal(sent.length,24);await store.runAlarm();assert.equal(sent.length,26);
  const states=await sql.exec('SELECT state FROM email_outbox');assert.equal(states.length,12);assert.ok(states.every(row=>row.state==='automation_accepted'));
  await store.runAlarm();assert.equal(sent.length,26,'accepted alerts must not be sent again');
  assert.equal((await sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,12);
  assert.equal((await sql.exec('SELECT count FROM contact_counts'))[0].count,12);
 }finally{await mf.dispose();}
});
