import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('an interrupted handoff preserves its attempt and wait across restart, including the final send budget',async()=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async clock(now){Date.now=()=>now;}
   async interruptResult(id){
    const original=this.ctx;
    // Model a storage/runtime interruption after external I/O but before its
    // result commits. Leave all earlier real SQLite writes and alarms intact.
    this.ctx={storage:{sql:{exec:(query,...args)=>{
     if(query.startsWith('UPDATE email_outbox SET state=?,'))throw Error('Synthetic result-write interruption');
     return original.storage.sql.exec(query,...args);
    }},getAlarm:()=>original.storage.getAlarm(),setAlarm:t=>original.storage.setAlarm(t)}};
    try{await this.deliverBrief(id);return false;}catch{return true;}
    finally{this.ctx=original;}
   }
  }
  export default {fetch(){return new Response('Local interrupted-send drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']});
 const directory=await mkdtemp(join(tmpdir(),'wazoozie-interrupted-'));
 const sent=[];let mf,status=503;
 const boot=()=>new Miniflare(convertV4MiniflareOptions({name:'interrupted-send',resourcePersistencePath:directory,
  unsafeInspectDurableObjects:true,modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-11-04',
  bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},
  durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  outboundService:async request=>{sent.push(await request.json());return new Response('{}',{status});}
 }));
 const contexts=async()=>{
  const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');
  return Promise.all([0,9].flatMap(attempts=>[200,503].map(async http=>{
   const name=attempts+'-'+http;
   return {attempts,http,name,store:ns.get(ns.idFromName(name)),sql:await mf.unsafeGetDurableObjectStorage('interrupted-send','TestInbox',{name})};
  })));
 };
 const now=Date.now()+3600000,original=new Map();
 const row=async c=>(await c.sql.exec('SELECT * FROM email_outbox'))[0];
 try{
  mf=boot();
  for(const c of await contexts()){
   await c.store.clock(now);
   const data={id:crypto.randomUUID(),provider:'middletown',intent:'comfort',notifyProvider:true,name:'Synthetic test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',state:'PA',details:'Synthetic local interruption drill only',timing:'Planning ahead',role:'Other',property:'Other',equipment:'',source:'start-page',consentVersion:'test'};
   assert.equal((await c.store.saveBrief(data,'same','client',now)).status,201);
   await c.sql.exec('UPDATE email_outbox SET attempts=?',c.attempts);
   status=c.http;assert.equal(await c.store.interruptResult(data.id),true);
   const interrupted=await row(c);original.set(c.name,interrupted);
   assert.equal(interrupted.state,'pending');assert.equal(interrupted.attempts,c.attempts+1);
   assert.equal(interrupted.last_result,'in_flight');assert.equal(interrupted.last_http_status,null);
   assert.equal(interrupted.last_attempt,now);assert.ok(interrupted.next_attempt>=now+68000);
  }
  assert.equal(sent.length,4);
  await mf.dispose();mf=undefined;
  mf=boot();status=200;
  for(const c of await contexts()){
   const before=await row(c),saved=original.get(c.name);assert.deepEqual(before,saved);
   await c.store.clock(now);
   const count=sent.length;
   if(c.attempts===9){
    assert.equal(await c.store.deliverBrief(before.id),'failed');
    assert.equal((await row(c)).last_result,'attempt_limit');
   }else{
    assert.equal(await c.store.deliverBrief(before.id),'pending');
    assert.equal(sent.length,count,'restart must retain the uncertain handoff wait');
    await c.store.clock(before.next_attempt);
    assert.equal(await c.store.deliverBrief(before.id),'automation_accepted');
    assert.equal((await row(c)).attempts,2);
    assert.equal(sent.length,count+1);
    const payloads=sent.filter(p=>p.reference===before.id);assert.deepEqual(payloads[0],payloads[1]);
   }
   assert.equal(await c.store.deliverBrief(before.id),c.attempts===9?'failed':'automation_accepted');
   assert.equal((await c.sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,1);
   assert.equal((await c.sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,1);
  }
  assert.equal(sent.length,6,'the exhausted budget must not send an eleventh attempt');
 }finally{try{if(mf)await mf.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
});
