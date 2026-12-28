import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

test('legacy stored office alerts upgrade without losing payloads or backoff, and terminal alerts are never resent',{timeout:45000},async()=>{
 // Fixture schema from dd05ccb: before entry_context and outbox diagnostics.
 const legacy=`
  import {DurableObject} from 'cloudflare:workers';
  export class TestInbox extends DurableObject {
   constructor(ctx,env){super(ctx,env);this.ctx=ctx;
    ctx.storage.sql.exec("CREATE TABLE project_briefs(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,provider TEXT NOT NULL,intent TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',name TEXT NOT NULL,phone TEXT NOT NULL,email TEXT,town TEXT NOT NULL,zip TEXT NOT NULL,state TEXT NOT NULL,details TEXT NOT NULL,timing TEXT NOT NULL,role TEXT NOT NULL,property TEXT NOT NULL,equipment TEXT,source TEXT,consent_version TEXT NOT NULL,fingerprint TEXT NOT NULL,neighbor_code TEXT)");
    ctx.storage.sql.exec("CREATE TABLE email_outbox(id TEXT PRIMARY KEY,payload TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL,expires INTEGER NOT NULL)");
    ctx.storage.sql.exec('CREATE TABLE contact_counts(day TEXT NOT NULL,action TEXT NOT NULL,provider TEXT NOT NULL,context TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(day,action,provider,context))');
    ctx.storage.sql.exec('CREATE TABLE submission_limits(client_hash TEXT PRIMARY KEY,day TEXT NOT NULL,count INTEGER NOT NULL)');
   }
   async seed(rows,now){
    for(const r of rows){
     this.ctx.storage.sql.exec("INSERT INTO project_briefs(id,created_at,provider,intent,name,phone,email,town,zip,state,details,timing,role,property,equipment,source,consent_version,fingerprint) VALUES (?,?,'middletown','comfort','Synthetic test','202-555-0100','','Media','19063','PA','Synthetic local migration drill','Planning ahead','Other','Other','','start-page','test',?)",r.id,now,r.id);
     this.ctx.storage.sql.exec('INSERT INTO email_outbox(id,payload,state,attempts,next_attempt,expires) VALUES (?,?,?,?,?,?)',r.id,r.payload,r.state,r.attempts,r.next_attempt,r.expires);
    }
    const day=new Date(now).toISOString().slice(0,10);
    this.ctx.storage.sql.exec("INSERT INTO contact_counts VALUES (?,'brief_saved','middletown','planner',3)",day);
    this.ctx.storage.sql.exec("INSERT INTO submission_limits VALUES ('client',?,3)",day);
    await this.ctx.storage.setAlarm(now+60000);
   }
   async alarm(){}
  }
  export default {fetch(){return new Response('Local legacy fixture');}};
 `;
 const current=(await build({stdin:{resolveDir:process.cwd(),contents:`
  import {ProjectInbox} from './server/project-store.mjs';
  export class TestInbox extends ProjectInbox {
   async ready(){return true;}
   async armDue(id){this.ctx.storage.sql.exec("UPDATE email_outbox SET next_attempt=0 WHERE id=? AND state='pending'",id);await this.ctx.storage.setAlarm(Date.now()+50);}
  }
  export default {fetch(){return new Response('Local migration drill');}};
 `},bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers']})).outputFiles[0].text;
 const directory=await mkdtemp(join(tmpdir(),'wazoozie-schema-upgrade-')),sent=[];let mf,status=503;
 const boot=script=>new Miniflare(convertV4MiniflareOptions({name:'office-schema-upgrade',resourcePersistencePath:directory,unsafeInspectDurableObjects:true,modules:true,script,compatibilityDate:'2026-11-04',bindings:{MIDDLETOWN_ZAPIER_WEBHOOK:'https://hooks.zapier.com/hooks/catch/123/test/'},durableObjects:{PROJECT_INBOX:{className:'TestInbox',useSQLite:true}},
  // No network request can reach a real webhook or mailbox.
  outboundService:async request=>{assert.equal(request.url,'https://hooks.zapier.com/hooks/catch/123/test/');sent.push(await request.text());return new Response('{}',{status});}
 }));
 const context=async()=>{const ns=await mf.getDurableObjectNamespace('PROJECT_INBOX');return {store:ns.get(ns.idFromName('legacy')),sql:await mf.unsafeGetDurableObjectStorage('office-schema-upgrade','TestInbox',{name:'legacy'})};};
 const now=Date.now(),rows=['pending','automation_accepted','failed'].map((state,i)=>{const id=crypto.randomUUID();return {id,payload:JSON.stringify({reference:id,message:'Synthetic legacy payload '+i}),state,attempts:[2,1,10][i],next_attempt:now+300000,expires:now+48*3600000};});
 const pending=rows[0];
 const snapshot=async sql=>sql.exec('SELECT id,payload,state,attempts,next_attempt,expires FROM email_outbox ORDER BY id');
 const expected=rows.slice().sort((a,b)=>a.id.localeCompare(b.id));
 const waitFor=async(sql,attempts,state)=>{for(let i=0;i<200;i++){const row=(await sql.exec('SELECT * FROM email_outbox WHERE id=?',pending.id))[0];if(row.attempts===attempts&&row.state===state&&row.last_result!=='in_flight')return row;await delay(25);}assert.fail('Local scheduled retry did not finish');};
 try{
  mf=boot(legacy);let c=await context();await c.store.seed(rows,now);
  assert.equal((await c.sql.exec('PRAGMA table_info(email_outbox)')).some(x=>x.name==='last_result'),false);
  assert.equal((await c.sql.exec('PRAGMA table_info(project_briefs)')).some(x=>x.name==='entry_context'),false);
  await mf.dispose();mf=undefined;

  mf=boot(current);c=await context();await c.store.ready();
  assert.deepEqual(await snapshot(c.sql),expected);
  const columns=(await c.sql.exec('PRAGMA table_info(email_outbox)')).map(x=>x.name);for(const name of ['last_attempt','last_result','last_http_status'])assert.ok(columns.includes(name));
  assert.ok((await c.sql.exec('SELECT entry_context FROM project_briefs')).every(x=>x.entry_context==='direct'));
  assert.ok((await c.sql.exec('SELECT last_attempt,last_result,last_http_status FROM email_outbox')).every(x=>x.last_attempt===null&&x.last_result==='queued'&&x.last_http_status===null));
  for(const row of rows)assert.equal(await c.store.deliverBrief(row.id),row.state);assert.equal(sent.length,0,'upgrade must not bypass backoff or revive terminal work');
  await c.store.armDue(pending.id);const failed=await waitFor(c.sql,3,'pending');assert.equal(failed.last_http_status,503);assert.equal(failed.last_result,'provider_error');assert.equal(failed.expires,pending.expires);assert.equal(sent[0],pending.payload);
  await mf.dispose();mf=undefined;

  mf=boot(current);c=await context();await c.store.ready();
  assert.deepEqual((await c.sql.exec('SELECT * FROM email_outbox WHERE id=?',pending.id))[0],failed,'reopening an upgraded schema must preserve its retry state');
  assert.equal(await c.store.deliverBrief(pending.id),'pending');assert.equal(sent.length,1);
  status=200;await c.store.armDue(pending.id);const accepted=await waitFor(c.sql,4,'automation_accepted');assert.equal(accepted.expires,pending.expires);assert.equal(accepted.payload,pending.payload);assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
  for(const row of rows)assert.equal(await c.store.deliverBrief(row.id),row.state==='pending'?'automation_accepted':row.state);assert.equal(sent.length,2);
  for(const row of rows.slice(1))assert.deepEqual((await snapshot(c.sql)).find(x=>x.id===row.id),row);
  assert.equal((await c.sql.exec('SELECT count(*) AS n FROM project_briefs'))[0].n,3);assert.equal((await c.sql.exec('SELECT count(*) AS n FROM email_outbox'))[0].n,3);
  assert.equal((await c.sql.exec('SELECT count FROM contact_counts'))[0].count,3);assert.equal((await c.sql.exec('SELECT count FROM submission_limits'))[0].count,3);
 }finally{try{if(mf)await mf.dispose();}finally{await rm(directory,{recursive:true,force:true});}}
});
