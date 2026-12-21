import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
let sequence=0;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function page(fetcher=async (url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'automation_accepted'}),search='?intent=comfort') {
  const dom=new JSDOM(readFileSync('dist/start/index.html','utf8'),{url:'https://wazoozie.com/start/'+search}),d=dom.window.document;
  const previous=new Map(),requests=[],timers=new Map();
  for(const name of ['document','location','history','navigator','FormData','sessionStorage']){
    previous.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{value:dom.window[name],configurable:true});
  }
  const originalFetch=globalThis.fetch,originalTimer=globalThis.setTimeout,originalClear=globalThis.clearTimeout;
  globalThis.fetch=async(url,options)=>{requests.push({url,options});return fetcher(url,options);};
  globalThis.setTimeout=(callback,delay)=>{if([12000,20000].includes(delay)){const token={};timers.set(token,{callback,delay});return token;}return originalTimer(callback,delay);};
  globalThis.clearTimeout=token=>{if(timers.has(token))timers.delete(token);else originalClear(token);};
  await import(`../dist/assets/project.js?quality=${++sequence}`);await tick();
  const form=d.querySelector('#projectForm');
  return {dom,d,form,requests,timers,$:id=>d.getElementById(id),posts:()=>requests.filter(r=>r.options?.method==='POST'),
    input(name,value){const field=form.elements[name];if(field.type==='checkbox')field.checked=value;else field.value=value;field.dispatchEvent(new dom.window.Event('input',{bubbles:true}));},
    review(){d.querySelector('#projectNext1').click();form.elements.details.value='Synthetic test: one room is not comfortable.';d.querySelector('#projectNext2').click();},
    complete(){for(const [name,value] of Object.entries({name:'Synthetic Test',phone:'202-555-0100',town:'Media',zip:'19063'}))form.elements[name].value=value;form.elements.consent.checked=true;},
    submit(){form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));},
    expire(delay){const timer=[...timers.values()].find(t=>t.delay===delay);assert.ok(timer,'expected request deadline');timer.callback();},
    close(){dom.window.close();globalThis.fetch=originalFetch;globalThis.setTimeout=originalTimer;globalThis.clearTimeout=originalClear;for(const [name,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];}}
  };
}

test('persistent project errors link to the field, announce the problem and clear after correction',async()=>{
  const e=await page();try{
    e.$('projectNext1').click();e.$('projectNext2').click();
    const field=e.form.elements.details;
    assert.equal(e.$('projectStep2').hidden,false);assert.equal(field.getAttribute('aria-invalid'),'true');
    assert.match(e.d.getElementById(field.getAttribute('aria-describedby')).textContent,/at least 15/);
    assert.equal(e.d.activeElement,e.$('projectError'));e.$('projectError').querySelector('a').click();assert.equal(e.d.activeElement,field);
    e.input('details','    ');assert.equal(field.getAttribute('aria-invalid'),'true');
    e.input('details','Synthetic test: the room feels too cold.');assert.equal(field.hasAttribute('aria-invalid'),false);assert.equal(e.$('projectError').textContent,'');
    e.$('projectNext2').click();assert.equal(e.$('projectStep3').hidden,false);assert.equal(e.posts().length,0);
  }finally{e.close();}
});

test('contact validation shows all useful errors without sending and preserves existing descriptions',async()=>{
  const e=await page();try{
    e.review();const phone=e.form.elements.phone;phone.setAttribute('aria-describedby','projectContactNote');
    e.input('name','  ');e.input('phone','123');e.input('email','person@example');e.input('town',' ');e.input('zip','12');e.submit();await tick();
    assert.equal(e.posts().length,0);assert.equal(e.$('projectError').querySelectorAll('li').length,6);
    assert.match(e.$('projectError').textContent,/permission box/);assert.match(phone.getAttribute('aria-describedby'),/projectContactNote/);
    for(const [name,value] of Object.entries({name:'Synthetic Test',phone:'202-555-0100',email:'',town:'Media',zip:'19063',consent:true}))e.input(name,value);
    assert.equal(e.$('projectError').textContent,'');assert.equal(phone.getAttribute('aria-describedby'),'projectContactNote');
    e.submit();await tick();assert.equal(e.posts().length,1);assert.equal(e.$('projectReceipt').hidden,false);
    assert.match(e.$('receiptDelivery').textContent,/Wazoozie Help/);
    const body=new URLSearchParams(e.$('receiptShare').querySelector('a[href^="mailto:"]').href.split('?')[1]).get('body');assert.match(body,/Wazoozie Help/);assert.doesNotMatch(body,/Zapier accepted the Middletown/);
    e.submit();await tick();assert.equal(e.posts().length,1,'a hidden completed form cannot submit twice');
  }finally{e.close();}
});

test('Enter on a planning step never submits hidden contact fields',async()=>{
  const e=await page();try{e.complete();e.submit();await tick();assert.equal(e.posts().length,0);e.$('projectNext1').click();e.form.elements.details.value='Synthetic planning notes about the room.';e.submit();await tick();assert.equal(e.posts().length,0);assert.equal(e.$('projectError').textContent,'');}finally{e.close();}
});

test('a late sending capability clears earlier consent, and failed retry cannot retain a stale delivery route',async()=>{
  let resolve,mode='pending';const e=await page(async()=>mode==='pending'?new Promise(r=>{resolve=r;}):mode==='failed'?Promise.reject(Error('offline')):Response.json({captureReady:true,emailProviders:[]}));
  try{
    e.review();e.form.elements.consent.checked=true;
    resolve(Response.json({captureReady:true,emailProviders:['middletown','invented']}));await tick();
    assert.equal(e.form.elements.consent.checked,false);assert.match(e.$('captureStatus').textContent,/permission text again/);
    mode='failed';e.$('retryCapture').click();await tick();assert.equal(e.$('projectSave').disabled,true);assert.equal(e.$('retryCapture').hidden,false);assert.match(e.$('submissionConsent').textContent,/for review and follow-up/);
    mode='save';e.$('retryCapture').click();e.$('retryCapture').click();await tick();assert.equal(e.$('projectSave').disabled,false);assert.match(e.$('projectSave').textContent,/Save my project brief/);assert.equal(e.requests.length,3);
  }finally{e.close();}
});

test('capability timeout keeps direct contact and an explicit retry without sending a lead',async()=>{
  const e=await page(async()=>new Promise(()=>{}));try{
    assert.equal(e.$('projectSave').disabled,true);e.expire(12000);await tick();
    assert.equal(e.$('retryCapture').hidden,false);assert.equal(e.$('retryCapture').disabled,false);assert.match(e.$('captureStatus').textContent,/have not been sent/);
    assert.ok(e.$('projectQuickConnect').querySelector('a[href="tel:+16105006416"]'));assert.equal(e.posts().length,0);assert.equal(e.requests[0].options.signal.aborted,true);
  }finally{e.close();}
});

test('malformed capabilities fail closed without throwing away the direct-contact route',async()=>{
  const e=await page(async()=>Response.json(null));try{assert.equal(e.$('projectSave').disabled,true);assert.equal(e.$('retryCapture').hidden,false);assert.ok(e.$('projectQuickConnect').querySelector('a[href^="tel:"]'));}finally{e.close();}
});

test('timed-out submissions preserve the exact payload for one user-triggered retry, with no automatic resend',async()=>{
  let posts=0,late;const e=await page(async (url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):++posts===1?new Promise(resolve=>{late=resolve;}):Response.json({reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'automation_accepted'}));
  try{
    e.review();e.complete();e.submit();e.submit();await tick();assert.equal(e.posts().length,1);assert.equal(e.form.getAttribute('aria-busy'),'true');assert.equal(e.form.elements.name.disabled,true);assert.equal(e.$('projectSave').disabled,true);
    assert.ok(e.$('reviewConnections').querySelector('a[href^="tel:"]'));assert.equal([...e.$('reviewConnections').querySelectorAll('button')].find(b=>b.textContent==='Copy my brief').disabled,false);
    e.expire(20000);await tick();assert.equal(e.form.hasAttribute('aria-busy'),false);assert.equal(e.$('projectSave').disabled,false);assert.equal(e.form.elements.name.disabled,true);assert.match(e.$('projectError').textContent,/could not confirm whether/);assert.match(e.$('projectSave').textContent,/Retry the same/);assert.equal(e.posts().length,1);
    late(Response.json({reference:JSON.parse(e.posts()[0].options.body).id,status:'saved',providerDelivery:'automation_accepted'}));await tick();assert.equal(e.$('projectReceipt').hidden,true,'late response cannot claim completion after timeout');
    e.submit();await tick();assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);assert.equal(e.$('projectReceipt').hidden,false);assert.equal(e.timers.size,0);
  }finally{e.close();}
});

test('a definite validation rejection unlocks fields while an uncertain save leaves the same request intact',async()=>{
  let mode='reject';const e=await page(async url=>url.includes('capabilities')?Response.json({captureReady:true}):mode==='reject'?Response.json({error:'Please check your town.'},{status:400}):Response.json({error:'Unknown save outcome.'},{status:503}));
  try{e.review();e.complete();e.submit();await tick();assert.equal(e.form.elements.town.disabled,false);assert.match(e.$('projectError').textContent,/check your town/);assert.match(e.$('projectSave').textContent,/Save my/);mode='uncertain';e.submit();await tick();assert.equal(e.form.elements.town.disabled,true);assert.match(e.$('projectSave').textContent,/Retry the same/);assert.equal(e.$('projectReceipt').hidden,true);}finally{e.close();}
});

test('incomplete planner receipts never claim success and retain the identical request for retry',async()=>{
 for(const mode of ['missing-reference','wrong-reference','missing-delivery','unknown-delivery']){
  let retry=false;
  const e=await page(async(url,options)=>{
   if(url.includes('capabilities'))return Response.json({captureReady:true,emailProviders:['middletown']});
   const result={status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending'};
   if(!retry){if(mode==='missing-reference')delete result.reference;if(mode==='wrong-reference')result.reference='other-request';if(mode==='missing-delivery')delete result.providerDelivery;if(mode==='unknown-delivery')result.providerDelivery='delivered';}
   return Response.json(result);
  });
  try{
   e.review();e.complete();e.submit();await tick();
   assert.equal(e.$('projectReceipt').hidden,true,mode);assert.equal(e.form.hidden,false);
   assert.equal(e.form.elements.name.disabled,true);assert.match(e.$('projectSave').textContent,/Retry the same/);
   assert.match(e.$('projectError').textContent,/could not confirm whether/);
   assert.ok(e.$('reviewConnections').querySelector('a[href="tel:+16105006416"]'));
   assert.equal(e.posts().length,1,'no automatic resend');
   retry=true;e.submit();await tick();
   assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);
   assert.equal(e.$('projectReceipt').hidden,false);assert.match(e.$('receiptDelivery').textContent,/waiting for retry/);
  }finally{e.close();}
 }
});

test('a conflicting planner reference remains locked and cannot turn edits into a different retry payload',async()=>{
 let retry=false;
 const e=await page(async(url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):retry?Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'automation_accepted'}):Response.json({error:'Reference conflict'},{status:409}));
 try{
  e.review();e.complete();e.submit();await tick();assert.equal(e.$('projectReceipt').hidden,true);
  assert.equal(e.form.elements.details.disabled,true);assert.equal(e.form.elements.name.disabled,true);
  assert.match(e.$('projectSave').textContent,/Retry the same/);
  e.form.elements.details.value='Synthetic programmatic edit while locked';retry=true;e.submit();await tick();
  assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);
  assert.equal(e.$('projectReceipt').hidden,false);assert.match(e.$('receiptDelivery').textContent,/Inbox delivery is not confirmed/);
 }finally{e.close();}
});

test('the no-script fallback reaches the actual contact directory',()=>{
  const dom=new JSDOM(readFileSync('dist/start/index.html','utf8'));assert.ok(dom.window.document.querySelector('noscript a[href="/book/"]'));dom.window.close();
});

 test('coverage and urgent-contact notices remain visible where the visitor makes the sending decision',async()=>{
 const e=await page();try{e.review();e.$('projectStep3').querySelector('[data-back]').click();e.form.elements.timing.value='Urgent';e.form.elements.timing.dispatchEvent(new e.dom.window.Event('change'));e.$('projectNext2').click();assert.match(e.$('projectReview').textContent,/not emergency dispatch/);e.form.elements.state.value='NJ';e.form.elements.state.dispatchEvent(new e.dom.window.Event('change'));assert.ok(e.$('projectStep3').contains(e.$('coverageNotice')));assert.match(e.$('coverageNotice').textContent,/coverage is not confirmed/);assert.equal(e.$('projectStep3').hidden,false);assert.equal(e.posts().length,0);}finally{e.close();}
});

test('an uncertain request cannot be retried across the server monthly storage boundary',async()=>{
 const OriginalDate=globalThis.Date;let nextMonth=false;
 const e=await page(async url=>url.includes('capabilities')?Response.json({captureReady:true}):Response.json({error:'Uncertain save'},{status:503}));
 try{globalThis.Date=class extends OriginalDate { constructor(...args){super(...(args.length?args:[nextMonth?'2027-02-01T00:00:00Z':'2027-01-31T23:59:59Z']));} static now(){return new OriginalDate(nextMonth?'2027-02-01T00:00:00Z':'2027-01-31T23:59:59Z').getTime();}};
 e.review();e.complete();e.submit();await tick();assert.equal(e.posts().length,1);nextMonth=true;e.submit();await tick();assert.equal(e.posts().length,1);assert.match(e.$('projectError').textContent,/confirm receipt before starting another brief/);
 }finally{globalThis.Date=OriginalDate;e.close();}
});


test('navigation protection exists only while the exact request awaits confirmation, without device storage or automatic sends',async()=>{
 let mode=400;
 const e=await page(async(url,options)=>{
  if(url.includes('capabilities'))return Response.json({captureReady:true,emailProviders:['middletown']});
  if(mode==='wait')return new Promise(()=>{});
  if(mode==='incomplete')return Response.json({status:'saved',reference:'wrong-reference',providerDelivery:'pending'});
  if(mode==='saved')return Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending'});
  return Response.json({error:'Synthetic definite rejection'},{status:mode});
 });
 const leaving=()=>{const event=new e.dom.window.Event('beforeunload',{cancelable:true});e.dom.window.dispatchEvent(event);return event.defaultPrevented;};
 try{
  assert.equal(leaving(),false,'browsing must not trigger a leave-page warning');
  e.review();e.complete();
  for(const status of [400,422,429]){
   mode=status;e.submit();assert.equal(leaving(),true,'protect a request while its POST is unresolved');await tick();
   assert.equal(leaving(),false,'definite rejection must remove the warning');
  }
  mode='wait';e.submit();await tick();assert.equal(leaving(),true);
  e.expire(20000);await tick();assert.equal(leaving(),true,'a timeout must retain the warning and frozen retry');
  const attempts=e.posts().length,body=e.posts().at(-1).options.body;
  assert.ok(e.$('projectError').textContent.includes('WZ-'+JSON.parse(body).id.slice(0,8).toUpperCase()));
  leaving();await tick();assert.equal(e.posts().length,attempts,'leaving must never trigger another POST');
  for(const failure of [503,409,'incomplete',400,422,429]){mode=failure;e.submit();await tick();assert.equal(leaving(),true);assert.equal(e.posts().at(-1).options.body,body);}
  mode='saved';e.submit();await tick();assert.equal(e.posts().at(-1).options.body,body);
  assert.equal(e.$('projectReceipt').hidden,false);assert.equal(leaving(),false,'a matching saved receipt must remove the warning');
  assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
 }finally{e.close();}
});


test('saved planner receipts, email drafts, copies and downloads include only explicitly confirmed, opted-in neighbor attribution',async()=>{
 const code='e'.repeat(32);
 for(const [confirmation,keep] of [[true,true],[false,true],[undefined,true],['true',true],[1,true],[true,false]]){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'pending',referralAttributed:confirmation}),'?intent=comfort&neighbor='+code);
  let copied,downloaded;const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
  try{
   Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(text){copied=text;}},configurable:true});
   URL.createObjectURL=blob=>{downloaded=blob;return 'blob:synthetic';};URL.revokeObjectURL=()=>{};
   e.d.addEventListener('click',event=>{if(event.target.closest('a'))event.preventDefault();});
   e.$('keepNeighborCredit').checked=keep;e.review();e.complete();e.submit();await tick();
   const input=JSON.parse(e.posts()[0].options.body);assert.equal(input.neighborCode,keep?code:undefined);assert.equal(input.provider,'middletown');
   const confirmed=confirmation===true&&keep;
   if(keep)assert.match(e.$('receiptNeighborStatus').textContent,confirmed?/was attached.*requires office verification/:/could not be confirmed/);
   e.$('keepNeighborCredit').checked=!keep;e.form.elements.name.value='UNSUBMITTED EDIT';
   const draft=new URL(e.$('receiptShare').querySelector('a[href^="mailto:"]').href);
   assert.equal(draft.pathname,'wazooziehelp@gmail.com');
   [...e.$('receiptShare').querySelectorAll('button')].find(b=>b.textContent==='Copy my brief').click();await tick();
   e.$('downloadBrief').click();const file=await downloaded.text();
   for(const text of [draft.searchParams.get('body'),copied,file]){
    assert.equal(text.includes(code),confirmed);assert.match(text,/No appointment has been booked/);
    assert.ok(text.includes('WZ-'+input.id.slice(0,8).toUpperCase()));assert.doesNotMatch(text,/UNSUBMITTED EDIT/);
    if(confirmed)assert.match(text,/service credit requires office verification/);
   }
   assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;e.close();}
 }
});


test('manual planner follow-ups identify the saved reference and prevent confusion with a new inquiry',async()=>{
 for(const [delivery,notify] of [['automation_accepted',true],['pending',true],['failed',true],['not_sent',true],['not_sent',false]]){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:notify?['middletown']:[]}:{status:'saved',reference:JSON.parse(options.body).id,providerDelivery:delivery}));
  try{
   e.review();e.complete();e.form.elements.name.value='Synthetic original homeowner';
   e.form.elements.name.dispatchEvent(new e.dom.window.Event('input',{bubbles:true}));
   const draftBefore=new URL(e.$('reviewConnections').querySelector('a[href^="mailto:"]').href);
   assert.equal(draftBefore.pathname,'wazooziehelp@gmail.com');assert.match(draftBefore.searchParams.get('subject'),/project inquiry WZ-[A-F0-9]{8}/);
   assert.match(draftBefore.searchParams.get('body'),/Prepared in the homeowner/);assert.doesNotMatch(draftBefore.searchParams.get('body'),/OFFICE FOLLOW-UP|automatic alert may also arrive|Saved with Wazoozie/);
   assert.equal(e.posts().length,0);
   e.submit();await tick();assert.equal(e.$('projectReceipt').hidden,false);
   const data=JSON.parse(e.posts()[0].options.body),reference='WZ-'+data.id.slice(0,8).toUpperCase();assert.equal(data.notifyProvider,notify);
   e.form.elements.name.value='UNSUBMITTED EDIT';
   const draft=new URL(e.$('receiptShare').querySelector('a[href^="mailto:"]').href),body=draft.searchParams.get('body');
   assert.equal(draft.pathname,'wazooziehelp@gmail.com');assert.ok(draft.searchParams.get('subject').includes('request follow-up '+reference));
   assert.ok(body.includes('Reference: '+reference));assert.match(body,/Match this reference to the saved request before creating another record/);
   assert.equal(body.includes('automatic alert may also arrive'),notify&&delivery!=='not_sent');assert.match(body,/Synthetic original homeowner/);assert.doesNotMatch(body,/UNSUBMITTED EDIT/);
   assert.match(body,/No appointment has been booked/);assert.match(e.$('receiptShare').textContent,/Keep the same reference/);
   assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});


test('a later rejection cannot unlock an earlier uncertain save or change its retry payload',async()=>{
 for(const rejection of [400,422,429]){
  let attempt=0;const e=await page(async(url,options)=>{
   if(url.includes('capabilities'))return Response.json({captureReady:true,emailProviders:['middletown']});
   attempt++;
   if(attempt===1)return Response.json({error:'Synthetic uncertain save'},{status:503});
   if(attempt===2)return Response.json({error:'Please reopen the form and try again.'},{status:rejection});
   return Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending'});
  });
  try{
   e.review();e.complete();e.submit();await tick();const original=e.posts()[0].options.body;
   assert.equal(e.form.elements.name.disabled,true);e.submit();await tick();
   assert.equal(e.posts().length,2);assert.equal(e.posts()[1].options.body,original);
   assert.equal(e.form.elements.name.disabled,true,'a retry rejection must not unlock an uncertain original');
   assert.equal(e.form.elements.details.disabled,true);
   assert.doesNotMatch(e.$('projectError').textContent,/Please reopen/);
   assert.ok(e.$('projectError').textContent.includes('WZ-'+JSON.parse(original).id.slice(0,8).toUpperCase()));
   assert.equal(e.$('projectReceipt').hidden,true);
   const leaving=new e.dom.window.Event('beforeunload',{cancelable:true});e.dom.window.dispatchEvent(leaving);assert.equal(leaving.defaultPrevented,true);
   // Programmatic edits cannot replace the frozen request during the next retry.
   e.form.elements.name.value='UNSUBMITTED EDIT';e.form.elements.details.value='Different unsubmitted project.';
   e.submit();await tick();assert.equal(e.posts().length,3);assert.equal(e.posts()[2].options.body,original);
   assert.equal(e.$('projectReceipt').hidden,false);
   assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});
