import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
let sequence=0;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function page(handler){
 const dom=new JSDOM(readFileSync('dist/for-contractors/index.html','utf8'),{url:'https://wazoozie.com/for-contractors/'}),d=dom.window.document,previous=new Map(),requests=[],timers=new Map();
 for(const key of ['document','location','FormData']){previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true});}
 const originalFetch=fetch,originalNow=Date.now,originalTimer=setTimeout,originalClear=clearTimeout;let now=originalNow();Date.now=()=>now;
 globalThis.fetch=async(url,options)=>{requests.push({url,options});return handler(url,options);};
 globalThis.setTimeout=(callback,delay)=>{if([12000,20000].includes(delay)){const token={};timers.set(token,{callback,delay});return token;}return originalTimer(callback,delay);};
 globalThis.clearTimeout=token=>timers.has(token)?timers.delete(token):originalClear(token);
 await import(`../dist/assets/contractors.js?retry=${++sequence}`);await tick();
 const form=d.querySelector('#contractorForm');
 return {dom,d,form,$:id=>d.getElementById(id),posts:()=>requests.filter(x=>x.options?.method==='POST'),
 fill(){for(const [key,value] of Object.entries({businessName:'Synthetic business',contactName:'Synthetic Test',phone:'202-555-0100',email:'test@example.invalid',town:'Media',coverage:'Media and nearby towns',insurance:'yes',notes:'Synthetic test only'}))form.elements[key].value=value;form.querySelector('input[value="carpentry"]').checked=true;form.elements.consent.checked=true;},
 submit(){form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));},
 expire(delay){const timer=[...timers.values()].find(t=>t.delay===delay);assert.ok(timer);timer.callback();},
 nextMonth(){const date=new Date(now);now=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);},
 close(){dom.window.close();globalThis.fetch=originalFetch;Date.now=originalNow;globalThis.setTimeout=originalTimer;globalThis.clearTimeout=originalClear;for(const [key,value] of previous){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}}
 };
}
const capability=()=>Response.json({captureReady:true});
const receipt=options=>({reference:JSON.parse(options.body).id,status:'awaiting_review',published:false,charged:false,officeDelivery:'pending'});

test('a stalled application holds its exact payload for retry, ignores late success, and keeps a useful manual email draft',async()=>{
 let calls=0,late;const e=await page(async(url,options)=>url.includes('capabilities')?capability():++calls===1?new Promise(resolve=>{late=resolve;}):Response.json(receipt(options)));
 try{
  e.fill();e.submit();e.submit();await tick();assert.equal(e.posts().length,1);assert.equal(e.form.elements.businessName.disabled,true);
  e.expire(20000);await tick();assert.equal(e.posts()[0].options.signal.aborted,true);assert.match(e.$('submitApplication').textContent,/Retry the same application/);assert.equal(e.$('submitApplication').disabled,false);
  late(Response.json(receipt(e.posts()[0].options)));await tick();assert.equal(e.$('applicationReceipt').hidden,true);
  // Even a programmatic edit cannot alter the frozen retry payload.
  e.form.elements.businessName.value='Changed after uncertain save';e.$('retryApplication').click();e.submit();await tick();
  assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);assert.equal(e.$('applicationReceipt').hidden,false);
  assert.match(e.$('applicationReceipt').textContent,/office notification is not confirmed/);
  const draft=e.$('applicationReceipt').querySelector('a.btn.primary');draft.addEventListener('click',event=>event.preventDefault());draft.click();
  const body=new URL(draft.href).searchParams.get('body');assert.match(body,/businessName: Synthetic business\n/);assert.match(body,/services: carpentry/);assert.match(body,/phone: 202-555-0100/);assert.doesNotMatch(body,/Changed after|consentVersion|startedAt|fax:/);
  e.submit();await tick();assert.equal(e.posts().length,2);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
 }finally{e.close();}
});

test('validation errors allow corrections; conflicts and incomplete delivery receipts keep a safe retry',async()=>{
 let mode='validation';const e=await page(async(url,options)=>url.includes('capabilities')?capability():mode==='validation'?Response.json({error:'Check your phone.'},{status:400}):mode==='conflict'?Response.json({error:'Reference conflict.'},{status:409}):mode==='incomplete'?Response.json({...receipt(options),officeDelivery:undefined}):Response.json(receipt(options)));
 try{
  e.fill();e.submit();await tick();assert.equal(e.form.elements.phone.disabled,false);assert.match(e.$('applicationError').textContent,/Check your phone/);
  e.form.elements.phone.value='202-555-0101';mode='conflict';e.submit();await tick();assert.equal(e.form.elements.phone.disabled,true);assert.equal(e.$('applicationReceipt').hidden,true);
  mode='incomplete';e.submit();await tick();assert.equal(e.$('applicationReceipt').hidden,true);assert.equal(e.posts()[1].options.body,e.posts()[2].options.body);
  mode='success';e.submit();await tick();assert.equal(e.$('applicationReceipt').hidden,false);assert.equal(e.posts()[2].options.body,e.posts()[3].options.body);
 }finally{e.close();}
});

test('uncertain applications are not resubmitted into a new monthly storage partition',async()=>{
 const e=await page(async url=>url.includes('capabilities')?capability():Response.json({error:'Synthetic failure'},{status:503}));
 try{e.fill();e.submit();await tick();e.nextMonth();e.submit();await tick();assert.equal(e.posts().length,1);assert.match(e.$('applicationError').textContent,/confirm reference WZ-B-/);assert.equal(e.form.elements.businessName.disabled,true);}finally{e.close();}
});

test('a stalled availability check times out and can be explicitly checked again',async()=>{
 let calls=0;const e=await page(async()=>++calls===1?new Promise(()=>{}):capability());
 try{assert.equal(e.$('submitApplication').disabled,true);e.expire(12000);await tick();assert.equal(e.$('retryApplication').hidden,false);e.$('retryApplication').click();await tick();assert.equal(e.$('submitApplication').disabled,false);assert.equal(e.posts().length,0);}finally{e.close();}
});


test('a later application rejection cannot discard an earlier uncertain save or change its office follow-up',async()=>{
 for(const uncertainty of ['server','timeout'])for(const rejection of [400,422,429]){
  let attempt=0;const e=await page(async(url,options)=>{
   if(url.includes('capabilities'))return capability();attempt++;
   if(attempt===1)return uncertainty==='timeout'?new Promise(()=>{}):Response.json({error:'Synthetic uncertain save'},{status:503});
   if(attempt===2)return Response.json({error:'Please reopen the application.'},{status:rejection});
   return Response.json(receipt(options));
  });
  try{
   e.fill();e.submit();await tick();if(uncertainty==='timeout'){e.expire(20000);await tick();}
   const original=e.posts()[0].options.body,data=JSON.parse(original);assert.equal(e.form.elements.businessName.disabled,true);
   e.submit();await tick();assert.equal(e.posts().length,2);assert.equal(e.posts()[1].options.body,original);
   assert.equal(e.form.elements.businessName.disabled,true,'a retry rejection must not unlock an uncertain application');
   assert.equal(e.form.elements.phone.disabled,true);assert.equal(e.$('applicationReceipt').hidden,true);
   assert.match(e.$('submitApplication').textContent,/Retry the same application/);assert.equal(e.$('submitApplication').disabled,false);
   assert.doesNotMatch(e.$('applicationError').textContent,/Please reopen/);
   assert.ok(e.$('applicationError').textContent.includes('WZ-B-'+data.id.slice(0,8).toUpperCase()));
   e.form.elements.businessName.value='UNSUBMITTED EDIT';e.form.elements.phone.value='202-555-0199';
   e.submit();await tick();assert.equal(e.posts().length,3);assert.equal(e.posts()[2].options.body,original);
   assert.equal(e.$('applicationReceipt').hidden,false);
   const draft=e.$('applicationReceipt').querySelector('a.btn.primary');draft.addEventListener('click',event=>event.preventDefault());draft.click();
   const url=new URL(draft.href),body=url.searchParams.get('body');assert.equal(url.pathname,'wazooziehelp@gmail.com');
   assert.match(body,/businessName: Synthetic business/);assert.match(body,/phone: 202-555-0100/);assert.doesNotMatch(body,/UNSUBMITTED EDIT|202-555-0199/);
   assert.match(e.$('applicationReceipt').textContent,/review|published/);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});

test('first-attempt application rejections still allow corrections before a new save attempt',async()=>{
 for(const rejection of [400,422,429]){
  let attempt=0;const e=await page(async(url,options)=>url.includes('capabilities')?capability():++attempt===1?Response.json({error:'Synthetic first-attempt rejection'},{status:rejection}):Response.json(receipt(options)));
  try{
   e.fill();e.submit();await tick();assert.equal(e.form.elements.phone.disabled,false);assert.equal(e.$('applicationReceipt').hidden,true);
   e.form.elements.phone.value='202-555-0101';e.submit();await tick();assert.equal(e.posts().length,2);
   assert.equal(JSON.parse(e.posts()[1].options.body).phone,'202-555-0101');assert.equal(e.$('applicationReceipt').hidden,false);
  }finally{e.close();}
 }
});


test('the saved application email fallback is a keyboard-focusable link and prepares only frozen details on activation',async()=>{
 for(const delivery of ['pending','failed','automation_accepted','not_sent']){
  const e=await page(async(url,options)=>url.includes('capabilities')?capability():Response.json({...receipt(options),officeDelivery:delivery}));
  try{
   e.fill();e.submit();await tick();assert.equal(e.$('applicationReceipt').hidden,false);
   const link=e.$('applicationReceipt').querySelector('a.btn.primary'),saved=JSON.parse(e.posts()[0].options.body);
   link.focus();assert.equal(e.d.activeElement,link,'keyboard users must be able to focus the email fallback');
   assert.equal(link.getAttribute('href'),'mailto:wazooziehelp@gmail.com','the fallback must be a native link before activation');
   assert.equal(new URL(link.href).search,'','focus alone must not prepare an email containing private details');
   e.form.elements.businessName.value='UNSUBMITTED EDIT';
   link.addEventListener('click',event=>event.preventDefault());link.click();
   const draft=new URL(link.href),body=draft.searchParams.get('body');assert.equal(draft.pathname,'wazooziehelp@gmail.com');
   assert.ok(body.includes('Reference WZ-B-'+saved.id.slice(0,8).toUpperCase()));assert.match(body,/businessName: Synthetic business/);assert.match(body,/phone: 202-555-0100/);assert.doesNotMatch(body,/UNSUBMITTED EDIT|consentVersion|startedAt/);
   assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});

test('activating the application email fallback before a matching save cancels navigation and includes no private details',async()=>{
 for(const mode of ['uncertain','mismatched']){
  const e=await page(async(url,options)=>url.includes('capabilities')?capability():mode==='uncertain'?Response.json({error:'Synthetic uncertain save'},{status:503}):Response.json({...receipt(options),reference:'wrong-reference'}));
  try{
   const link=e.$('applicationReceipt').querySelector('a.btn.primary');
   const activate=()=>{const event=new e.dom.window.MouseEvent('click',{bubbles:true,cancelable:true});const allowed=link.dispatchEvent(event);assert.equal(allowed,false);assert.equal(event.defaultPrevented,true);assert.equal(new URL(link.href).search,'');};
   activate();assert.equal(e.posts().length,0);e.fill();e.submit();await tick();activate();
   assert.equal(e.$('applicationReceipt').hidden,true);assert.equal(e.posts().length,1);assert.doesNotMatch(link.href,/Synthetic|202-555/);
  }finally{e.close();}
 }
});
