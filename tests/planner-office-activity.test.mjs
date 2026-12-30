import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {BUSINESSES} from '../project-config.mjs';
import {pageContext,contactActivityForURL,validateActivity} from '../activity-config.mjs';
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('only an explicit confirmed planner follow-up counts, with its selected business and no request data',async()=>{
 for(const [provider,business] of Object.entries(BUSINESSES)){
  const dom=new JSDOM(readFileSync('dist/start/index.html','utf8'),{url:'https://wazoozie.com/start/?intent='+business.defaultIntent+'&private=PRIVATE-URL',runScripts:'outside-only'});
  const w=dom.window,d=w.document,previous=new Map(),events=[],submissions=[];
  assert.ok(d.querySelector('script[src="/assets/contact-activity.js"]'),'the published planner must load the measurement handler');
  for(const key of ['document','location','history','navigator','FormData']){
   previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value:w[key],configurable:true});
  }
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=>{
   if(url.includes('capabilities'))return Response.json({captureReady:true,emailProviders:Object.keys(BUSINESSES)});
   assert.equal(url,'/api/project-briefs');const data=JSON.parse(options.body);submissions.push(data);
   return Response.json({reference:data.id,status:'saved',providerDelivery:'pending'});
  };
  Object.assign(w,{pageContext,contactActivityForURL});
  w.fetch=async(url,options)=>{events.push({url,options});return {ok:true};};
  try{
   await import('../dist/assets/project.js?officeActivity='+provider);await tick();
   w.eval(readFileSync('dist/assets/contact-activity.js','utf8').replace(/^import[^\n]+\n/,''));
   // Prevent mail-app navigation only after the real delegated measurement handler.
   d.addEventListener('click',event=>event.preventDefault());
   const form=d.querySelector('#projectForm');d.querySelector('#projectNext1').click();
   for(const [key,value] of Object.entries({name:'PRIVATE-NAME',phone:'202-555-0100',email:'private@example.invalid',town:'Media',zip:'19063',details:'PRIVATE-PROJECT synthetic local drill only.'}))form.elements[key].value=value;
   d.querySelector('#projectNext2').click();
   const unsaved=d.querySelector('#reviewConnections a[href^="mailto:"]');assert.ok(unsaved);
   assert.equal(unsaved.dataset.requestProvider,undefined);unsaved.click();assert.equal(events.length,0);
   assert.equal(d.querySelector('#project-office-followup'),null);
   form.elements.consent.checked=true;form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();
   assert.equal(submissions.length,1);assert.equal(submissions[0].provider,provider);
   assert.equal(events.length,0,'a save or populated email draft is not a contact click');
   const saved=d.querySelector('#receiptShare #project-office-followup');assert.ok(saved);
   assert.equal(saved.dataset.requestProvider,provider);assert.equal(new URL(saved.href).pathname,'wazooziehelp@gmail.com');
   saved.click();assert.equal(events.length,1);
   const expected={action:'office_email_draft_click',provider,context:'planner'};
   assert.deepEqual(JSON.parse(events[0].options.body),expected);assert.deepEqual(validateActivity(expected),expected);
   assert.equal(events[0].url,'/api/contact-activity');assert.equal(events[0].options.referrerPolicy,'no-referrer');
   assert.doesNotMatch(events[0].options.body,/PRIVATE|WZ-|mailto:|gmail|subject|body|202-555|example.invalid/);
   assert.equal(w.localStorage.length,0);assert.equal(w.sessionStorage.length,0);
   saved.dataset.requestProvider='unknown';saved.click();assert.equal(events.length,1);
   saved.dataset.requestProvider=provider;saved.href='mailto:other@example.invalid';saved.click();assert.equal(events.length,1);
   saved.href='mailto:wazooziehelp@gmail.com';saved.id='unrelated';saved.click();assert.equal(events.length,1);
  }finally{
   w.close();globalThis.fetch=originalFetch;
   for(const [key,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
  }
 }
});
