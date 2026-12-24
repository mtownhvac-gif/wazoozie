import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {saveEstimateHandoff} from '../assets/estimate-handoff.mjs';
import {validateBrief} from '../server/brief-validation.mjs';
import {emailPayload} from '../server/provider-email.mjs';
let sequence=0;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function page(handler,{search='?intent=comfort&entry=home',notes,intent='secondopinion',age=0,legacyMarkup=false}={}) {
 const dom=new JSDOM(readFileSync('dist/request/index.html','utf8'),{url:'https://wazoozie.com/request/'+search}),d=dom.window.document,previous=new Map(),requests=[],timers=new Map();
 for(const key of ['document','location','FormData','sessionStorage']){previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value:dom.window[key],configurable:true});}
 if(legacyMarkup)for(const id of ['receipt-details-copy','receipt-details-note','receipt-details-status','receipt-details-fallback'])d.getElementById(id)?.remove();
 const originalFetch=globalThis.fetch,originalNow=Date.now,originalTimer=setTimeout,originalClear=clearTimeout;let now=originalNow();Date.now=()=>now;
 globalThis.fetch=async(url,options)=>{requests.push({url,options});if(handler)return handler(url,options);return Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown','ryan']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'automation_accepted'});};
 globalThis.setTimeout=(callback,delay)=>{if([12000,20000].includes(delay)){const token={};timers.set(token,{callback,delay});return token;}return originalTimer(callback,delay);};globalThis.clearTimeout=token=>timers.has(token)?timers.delete(token):originalClear(token);
 if(notes)saveEstimateHandoff(dom.window.sessionStorage,intent,notes,now-age);
 await import(`../dist/assets/quick-request.js?test=${++sequence}`);await tick();now+=2200;
 const form=d.getElementById('quickRequest');
 return {dom,d,form,$:id=>d.getElementById(id),posts:()=>requests.filter(x=>x.options?.method==='POST'),
 complete(){for(const [key,value] of Object.entries({name:'Synthetic Test',phone:'202-555-0100',town:'Media',zip:'19063',timing:'This week',details:'Synthetic test. Please ignore this heating request.'}))form.elements[key].value=value;form.elements.consent.checked=true;},
 submit(){form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));},
 expire(delay){const timer=[...timers.values()].find(t=>t.delay===delay);assert.ok(timer);timer.callback();},
 close(){dom.window.close();globalThis.fetch=originalFetch;Date.now=originalNow;globalThis.setTimeout=originalTimer;globalThis.clearTimeout=originalClear;for(const [key,value] of previous){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}}
 };
}
test('the short request names the recipient, requires consent, and produces a valid backend payload without assuming homeowner status',async()=>{
 const e=await page();try{assert.match(e.$('request-business').textContent,/Middletown HVAC/);assert.ok(e.$('request-business').querySelector('a[href="tel:+16105006416"]'));e.complete();e.form.elements.consent.checked=false;e.submit();await tick();assert.equal(e.posts().length,0);e.form.elements.consent.checked=true;e.submit();await tick();assert.equal(e.posts().length,1);const payload=JSON.parse(e.posts()[0].options.body);const result=validateBrief(payload);assert.equal(result.error,undefined);assert.equal(payload.role,'Other');assert.equal(payload.property,'Other');assert.equal(payload.notifyProvider,true);assert.equal(payload.entryContext,'home');assert.equal(e.$('request-receipt').hidden,false);assert.match(e.$('request-delivery').textContent,/Inbox delivery is not yet confirmed/);assert.match(e.$('request-receipt').textContent,/No appointment has been booked/);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);}finally{e.close();}
});
test('the form fails closed when alerts are not configured, while direct phone contact stays available',async()=>{
 const e=await page(async()=>Response.json({captureReady:true,emailProviders:[]}));try{e.complete();e.submit();await tick();assert.equal(e.posts().length,0);assert.equal(e.$('request-send').disabled,true);assert.ok(e.$('request-business').querySelector('a[href^="tel:"]'));assert.match(e.$('request-status').textContent,/unavailable/);}finally{e.close();}
});

test('short requests offer optional neighbor attribution and report only confirmed attachment',async()=>{
 const code='a'.repeat(32);
 for(const confirmation of [true,false,undefined,'true']){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'pending',referralAttributed:confirmation}),{search:'?intent=comfort&neighbor='+code});
  try{
   assert.equal(e.$('request-neighbor').hidden,false);assert.equal(e.$('request-neighbor-keep').checked,true);assert.equal(e.posts().length,0);
   e.complete();e.submit();await tick();const payload=JSON.parse(e.posts()[0].options.body);
   assert.equal(payload.neighborCode,code);assert.equal(payload.provider,'middletown');assert.equal(validateBrief(payload).error,undefined);
   assert.equal(e.$('receipt-neighbor').hidden,false);
   assert.match(e.$('receipt-neighbor').textContent,confirmation===true?/was attached.*requires office verification/:/could not be confirmed/);
   assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});

test('declining or malformed neighbor links do not attach a code or change the selected recipient',async()=>{
 for(const code of ['b'.repeat(32),'bad-code','https://example.invalid/private','']){
  const valid=code==='b'.repeat(32),e=await page(undefined,{search:'?intent=electrical&neighbor='+encodeURIComponent(code)});
  try{
   assert.equal(e.$('request-neighbor').hidden,!valid);e.$('request-neighbor-keep').checked=false;
   e.complete();e.submit();await tick();const payload=JSON.parse(e.posts()[0].options.body);
   assert.equal(Object.hasOwn(payload,'neighborCode'),false);assert.equal(payload.provider,'ryan');assert.equal(payload.intent,'electrical');
   assert.equal(e.$('receipt-neighbor').hidden,true);assert.equal(validateBrief(payload).error,undefined);
  }finally{e.close();}
 }
});
test('changing service changes the named recipient and clears consent',async()=>{
 const e=await page();try{e.complete();e.form.elements.intent.value='electrical';e.form.elements.intent.dispatchEvent(new e.dom.window.Event('change'));assert.equal(e.form.elements.consent.checked,false);assert.match(e.$('request-permission').textContent,/Ryan Dugan/);e.form.elements.consent.checked=true;e.submit();await tick();assert.equal(JSON.parse(e.posts()[0].options.body).provider,'ryan');}finally{e.close();}
});

test('short requests retain only recognized referral tags in the saved alert without changing the selected business',async()=>{
 for(const ref of ['partner-ryan','partner-liberator','partner-cooke','neighbor','unknown','https://example.invalid/private?name=PRIVATE','']){
  const e=await page(undefined,{search:'?intent=comfort&entry=pricing&ref='+encodeURIComponent(ref)+'&private=PRIVATE'});
  try{
   e.complete();e.submit();await tick();assert.equal(e.posts().length,1);
   const payload=JSON.parse(e.posts()[0].options.body),expected=['partner-ryan','partner-liberator','partner-cooke','neighbor'].includes(ref)?ref:'start-page';
   assert.equal(payload.source,expected);assert.equal(payload.provider,'middletown');assert.equal(payload.intent,'comfort');assert.equal(payload.entryContext,'pricing');
   const {brief,error}=validateBrief(payload);assert.equal(error,undefined);assert.equal(brief.source,expected);
   assert.match(emailPayload(brief).message,new RegExp('Referral source: '+expected));
   assert.doesNotMatch(e.posts()[0].options.body,/PRIVATE|example.invalid\/private/);
   assert.equal(Object.hasOwn(payload,'neighborCode'),false,'a source tag must not invent individual referral credit');
   assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});
test('timeouts lock the exact request, ignore a late response, prevent double sends and retry with identical content',async()=>{
 let posts=0,late;const e=await page(async(url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):++posts===1?new Promise(resolve=>{late=resolve;}):Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending'}),{search:'?intent=comfort&entry=home&ref=partner-ryan&neighbor='+ 'c'.repeat(32)});
 try{e.complete();e.submit();e.submit();await tick();assert.equal(e.posts().length,1);assert.equal(e.form.elements.name.disabled,true);assert.equal(e.$('request-neighbor-keep').disabled,true);assert.match(e.$('request-status').textContent,/Sending your request/);e.expire(20000);await tick();assert.match(e.$('request-send').textContent,/Retry the same/);assert.equal(e.$('request-send').disabled,false);late(Response.json({status:'saved',reference:JSON.parse(e.posts()[0].options.body).id,providerDelivery:'automation_accepted'}));await tick();assert.equal(e.$('request-receipt').hidden,true);e.submit();await tick();assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);assert.equal(JSON.parse(e.posts()[1].options.body).source,'partner-ryan');assert.equal(JSON.parse(e.posts()[1].options.body).neighborCode,'c'.repeat(32));assert.equal(e.$('request-receipt').hidden,false);assert.match(e.$('request-delivery').textContent,/another delivery attempt/);}finally{e.close();}
});
test('mismatched receipts never show success and definite validation errors allow correction',async()=>{
 let mode='invalid';const e=await page(async(url)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):mode==='invalid'?Response.json({error:'Please check your phone.'},{status:400}):Response.json({status:'saved',reference:'wrong-reference',providerDelivery:'automation_accepted'}));
 try{e.complete();e.submit();await tick();assert.equal(e.form.elements.phone.disabled,false);assert.match(e.$('request-error').textContent,/check your phone/);mode='wrong';e.submit();await tick();assert.equal(e.$('request-receipt').hidden,true);assert.equal(e.form.elements.phone.disabled,true);assert.match(e.$('request-send').textContent,/Retry/);}finally{e.close();}
});

test('copying a saved receipt keeps the reference and chosen contact without copying homeowner details or sending again',async()=>{
 const e=await page(undefined,{search:'?intent=electrical&entry=home&private=DO-NOT-COPY'});let copied;
 try{
  Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(text){copied=text;}},configurable:true});
  e.$('receipt-copy').click();await tick();assert.equal(copied,undefined,'no receipt before a confirmed save');
  e.complete();e.form.elements.name.value='PRIVATE HOMEOWNER';e.form.elements.details.value='PRIVATE PROJECT';e.submit();await tick();
  assert.equal(copied,undefined,'saving must not write the clipboard automatically');
  e.$('receipt-copy').click();await tick();
  assert.ok(copied.includes(e.$('request-reference').textContent));
  assert.match(copied,/Ryan Dugan Electric LLC/);assert.match(copied,/445-258-9962/);
  assert.match(copied,/Inbox delivery is not yet confirmed/);assert.match(copied,/No appointment has been booked/);
  assert.doesNotMatch(copied,/PRIVATE|DO-NOT-COPY|202-555-0100|19063|Middletown HVAC/);
  assert.match(e.$('receipt-copy-status').textContent,/Receipt copied/);
  assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
 }finally{e.close();}
});

test('blocked or missing clipboard access leaves a selectable honest receipt and does not disturb the saved request',async()=>{
 for(const delivery of ['pending','failed','not_sent']){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:delivery}));
  try{
   if(delivery!=='not_sent')Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(){throw Error('Permission denied');}},configurable:true});
   e.complete();e.submit();await tick();e.$('receipt-copy').click();await tick();
   const text=e.$('receipt-copy-text');
   assert.equal(e.$('receipt-copy-fallback').hidden,false);assert.equal(text.readOnly,true);
   assert.equal(e.d.activeElement,text);assert.equal(text.selectionStart,0);assert.equal(text.selectionEnd,text.value.length);
   assert.ok(text.value.includes(e.$('request-delivery').textContent));assert.match(text.value,/Middletown HVAC/);
   assert.match(text.value,/No appointment has been booked/);assert.doesNotMatch(e.$('receipt-copy-status').textContent,/Receipt copied/);
   assert.equal(e.$('request-receipt').hidden,false);assert.equal(e.posts().length,1);
  }finally{e.close();}
 }
});

test('mobile contact controls lead directly to requests and all service choices remain reachable',()=>{
 const dom=new JSDOM(readFileSync('dist/index.html','utf8')),d=dom.window.document;
 assert.equal(d.querySelector('.account-top-link').getAttribute('href'),'/request/');
 assert.ok(d.querySelector('a.btn.primary[href="/request/"]'));
 assert.equal(d.querySelectorAll('.project-finder-choice').length,6);
 assert.ok(d.querySelector('.local-proof a[href="/projects/"]'));
 assert.equal(d.querySelectorAll('.local-proof figure img').length,2);
 dom.window.close();
});

test('estimate questions arrive only through a fresh matching handoff, with new consent and no automatic post',async()=>{
 const notes='Synthetic selected question: who handles the permit?';const e=await page(undefined,{search:'?intent=secondopinion&entry=estimate-check',notes});try{assert.equal(e.form.elements.details.value,notes);assert.equal(e.form.elements.consent.checked,false);assert.equal(e.posts().length,0);assert.equal(e.dom.window.sessionStorage.length,0);assert.match(e.form.textContent,/Nothing has been sent yet/);assert.doesNotMatch(e.dom.window.location.href,/permit/);e.complete();e.form.elements.details.value=notes;e.submit();await tick();const payload=JSON.parse(e.posts()[0].options.body);assert.equal(payload.entryContext,'estimate-check');assert.equal(payload.details,notes);assert.equal(payload.provider,'middletown');assert.equal(validateBrief(payload).error,undefined);}finally{e.close();}
});
test('expired and wrong-service estimate handoffs are removed without prefilling or submitting',async()=>{
 for(const [search,age] of [['?intent=water&entry=estimate-check',0],['?intent=secondopinion&entry=estimate-check',600001]]){const e=await page(undefined,{search,notes:'Synthetic selected questions',age});try{assert.equal(e.form.elements.details.value,'');assert.equal(e.posts().length,0);assert.equal(e.dom.window.sessionStorage.length,0);assert.equal(e.form.elements.consent.checked,false);}finally{e.close();}}
});

test('a confirmed saved request offers an explicit email fallback using the frozen details and same reference',async()=>{
 for(const state of ['pending','failed','automation_accepted','not_sent']){
  const e=await page(async(url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown','ryan']}):Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:state}),{search:'?intent=electrical&entry=home&private=NEVER-COPY'});
  try{
   const link=e.$('receipt-email');link.addEventListener('click',event=>event.preventDefault());
   assert.equal(e.$('receipt-email-fallback').hidden,true);assert.equal(link.dataset.requestProvider,undefined);link.click();assert.equal(new URL(link.href).search,'');
   e.complete();e.form.elements.name.value='Synthetic & Test';e.form.elements.details.value='Synthetic request: breaker & switch questions?';e.form.elements.email.value='test@example.invalid';
   e.submit();await tick();assert.equal(e.$('receipt-email-fallback').hidden,false);assert.equal(link.dataset.requestProvider,'ryan');
   assert.equal(new URL(link.href).search,'','saving must not populate or open an email draft');
   const saved=JSON.parse(e.posts()[0].options.body);
   e.form.elements.name.value='Unsubmitted edit';e.form.elements.details.value='Unsubmitted changes';
   link.click();const draft=new URL(link.href),body=draft.searchParams.get('body');
   assert.equal(draft.protocol,'mailto:');assert.equal(draft.pathname,'wazooziehelp@gmail.com');
   assert.match(body,/Selected business: Ryan Dugan Electric LLC/);assert.match(body,/Name: Synthetic & Test\n/);assert.match(body,/Phone: 202-555-0100/);assert.match(body,/Email: test@example.invalid/);assert.ok(body.includes(saved.details));
   assert.ok(body.includes('Reference: WZ-'+saved.id.slice(0,8).toUpperCase()));assert.match(body,/automatic alert may also arrive/);assert.match(body,/No appointment has been booked/);
   assert.doesNotMatch(body,/Unsubmitted|NEVER-COPY|consentVersion|startedAt/);assert.match(e.$('receipt-email-note').textContent,/does not confirm delivery/);
   assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});
test('an uncertain save never exposes an email draft containing unconfirmed request data',async()=>{
 const e=await page(async url=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):Response.json({error:'Synthetic temporary failure'},{status:503}));
 try{e.complete();e.submit();await tick();assert.equal(e.$('request-receipt').hidden,true);assert.equal(e.$('receipt-email-fallback').hidden,true);const link=e.$('receipt-email');link.addEventListener('click',event=>event.preventDefault());link.click();assert.equal(new URL(link.href).search,'');assert.equal(e.posts().length,1);}finally{e.close();}
});

test('office fallback drafts retain bounded saved context and only confirmed, opted-in neighbor introductions',async()=>{
 const code='d'.repeat(32);
 for(const [confirmation,keep] of [[true,true],[false,true],[undefined,true],['true',true],[true,false]]){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown']}:{status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending',referralAttributed:confirmation}),{search:'?intent=comfort&entry=pricing&ref=partner-ryan&neighbor='+code+'&private=NEVER-COPY'});
  try{
   const link=e.$('receipt-email');link.addEventListener('click',event=>event.preventDefault());
   e.$('request-neighbor-keep').checked=keep;e.complete();e.submit();await tick();
   assert.equal(new URL(link.href).search,'','a save alone must not prepare or send a draft');
   e.$('request-neighbor-keep').checked=!keep;e.form.elements.name.value='UNSUBMITTED EDIT';
   link.click();const draft=new URL(link.href),body=draft.searchParams.get('body');
   assert.equal(draft.pathname,'wazooziehelp@gmail.com');assert.match(body,/Selected business: Middletown HVAC/);
   assert.match(body,/Referral source: partner-ryan\n/);assert.match(body,/Request-link context: pricing\n/);
   if(confirmation===true&&keep){assert.ok(body.includes('Neighbor introduction code: '+code));assert.match(body,/Attribution only.*verify a qualifying paid referral/);}
   else assert.doesNotMatch(body,/Neighbor introduction code:|d{32}/);
   assert.match(body,/automatic alert may also arrive/);assert.match(body,/No appointment has been booked/);assert.doesNotMatch(body,/NEVER-COPY|UNSUBMITTED|https:\/\/wazoozie.com\/request/);
   assert.equal(e.posts().length,1);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
 for(const ref of ['unknown','https://example.invalid/private']){
  const e=await page(undefined,{search:'?intent=comfort&entry=PRIVATE&ref='+encodeURIComponent(ref)});
  try{e.complete();e.submit();await tick();const link=e.$('receipt-email');link.addEventListener('click',event=>event.preventDefault());link.click();const body=new URL(link.href).searchParams.get('body');assert.match(body,/Referral source: start-page\n/);assert.match(body,/Request-link context: direct\n/);assert.doesNotMatch(body,/unknown|example.invalid\/private|PRIVATE/);}finally{e.close();}
 }
});

test('uncertain saves focus an actionable error with the chosen business phone and keep the exact retry',async()=>{
 for(const [intent,provider,tel,name] of [['comfort','middletown','+16105006416','Middletown HVAC'],['electrical','ryan','+14452589962','Ryan Dugan Electric LLC']]){
  let succeed=false;
  const e=await page(async(url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown','ryan']}):succeed?Response.json({reference:JSON.parse(options.body).id,status:'saved',providerDelivery:'pending'}):Response.json({error:'Synthetic connection failure'},{status:503}),{search:'?intent='+intent});
  try{
   e.complete();e.submit();await tick();const error=e.$('request-error'),link=error.querySelector('a');
   assert.equal(e.d.activeElement,error);assert.equal(error.hidden,false);assert.equal(link.getAttribute('href'),'tel:'+tel);assert.ok(link.textContent.includes(name));
   const saved=JSON.parse(e.posts()[0].options.body);assert.equal(saved.provider,provider);assert.ok(error.textContent.includes('WZ-'+saved.id.slice(0,8).toUpperCase()));assert.equal(e.form.elements.name.disabled,true);
   // A normal click leaves sending to the homeowner's dialer and adds no intake POST.
   link.addEventListener('click',event=>event.preventDefault());link.click();assert.equal(e.posts().length,1);
   succeed=true;e.submit();await tick();assert.equal(e.posts()[1].options.body,e.posts()[0].options.body);assert.equal(error.hidden,true);assert.equal(e.$('request-receipt').hidden,false);
  }finally{e.close();}
 }
});

test('definite validation errors offer the selected contact without taking away editable corrections',async()=>{
 const e=await page(async url=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):Response.json({error:'Check your phone number.'},{status:400}));
 try{e.complete();e.submit();await tick();assert.equal(e.d.activeElement,e.$('request-error'));assert.match(e.$('request-error').textContent,/Check your phone number/);assert.ok(e.$('request-error').querySelector('a[href="tel:+16105006416"]'));assert.equal(e.form.elements.phone.disabled,false);assert.equal(e.$('request-receipt').hidden,true);assert.equal(e.posts().length,1);}finally{e.close();}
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
  e.complete();
  for(const status of [400,422,429]){
   mode=status;e.submit();assert.equal(leaving(),true,'protect a request while its POST is unresolved');await tick();
   assert.equal(leaving(),false,'definite rejection must remove the warning');
  }
  mode='wait';e.submit();await tick();assert.equal(leaving(),true);
  e.expire(20000);await tick();assert.equal(leaving(),true,'a timeout must retain the warning and frozen retry');
  const attempts=e.posts().length,body=e.posts().at(-1).options.body;
  leaving();await tick();assert.equal(e.posts().length,attempts,'leaving must never trigger another POST');
  for(const failure of [503,409,'incomplete',400,422,429]){mode=failure;e.submit();await tick();assert.equal(leaving(),true);assert.equal(e.posts().at(-1).options.body,body);}
  mode='saved';e.submit();await tick();assert.equal(e.posts().at(-1).options.body,body);
  assert.equal(e.$('request-receipt').hidden,false);assert.equal(leaving(),false,'a matching saved receipt must remove the warning');
  assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
 }finally{e.close();}
});


test('invalid callback details are corrected in place before any POST, including fields inside collapsed optional details',async()=>{
 for(const [name,value,message] of [
  ['phone','202-555-010','10 to 15 digits'],['phone','1234567890123456','10 to 15 digits'],
  ['phone','call me','10 to 15 digits'],['name','  ','your name'],['town',' M ','your town'],
  ['details','               ','at least 15 characters'],['details','short','at least 15 characters'],
  ['email','synthetic@example','complete email address']
 ]){
  const e=await page();try{
   e.complete();const field=e.form.elements[name];field.value=value;e.submit();await tick();
   assert.equal(e.posts().length,0,name);assert.equal(field.validity.customError,true);assert.ok(field.validationMessage.includes(message));
   assert.equal(e.d.activeElement,field);assert.equal(field.disabled,false);assert.equal(e.$('request-receipt').hidden,true);
   if(name==='email')assert.equal(field.closest('details').open,true);
   assert.ok(e.$('request-business').querySelector('a[href="tel:+16105006416"]'));
   assert.equal(e.$('request-send').disabled,false);
   const corrected={phone:'(202) 555-0100',name:'Synthetic Test',town:'Media',details:'Synthetic test: the heating needs attention.',email:'synthetic@example.invalid'}[name];
   field.value=corrected;field.dispatchEvent(new e.dom.window.Event('input',{bubbles:true}));assert.equal(field.validity.customError,false);
   // Use a real button click so a stale custom error cannot silently block a corrected request.
   e.$('request-send').click();await tick();assert.equal(e.posts().length,1);assert.equal(validateBrief(JSON.parse(e.posts()[0].options.body)).error,undefined);
   assert.equal(e.$('request-receipt').hidden,false);assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});

test('supported phone formatting remains unchanged in the selected-business request and uncertain retries',async()=>{
 for(const phone of ['2025550100','(202) 555-0100','+1 202 555 0100','+44 20 7946 0958']){
  let succeed=false;const e=await page(async(url,options)=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):succeed?Response.json({status:'saved',reference:JSON.parse(options.body).id,providerDelivery:'pending'}):Response.json({error:'Synthetic uncertain save'},{status:503}));
  try{
   e.complete();e.form.elements.phone.value=phone;e.$('request-send').click();await tick();assert.equal(e.posts().length,1);
   const data=JSON.parse(e.posts()[0].options.body);assert.equal(data.phone,phone);assert.equal(data.provider,'middletown');assert.equal(validateBrief(data).error,undefined);
   e.form.elements.phone.value='Unsubmitted edit';succeed=true;e.$('request-send').click();await tick();
   assert.equal(e.posts().length,2);assert.equal(e.posts()[0].options.body,e.posts()[1].options.body);assert.equal(e.$('request-receipt').hidden,false);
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
   e.complete();e.submit();await tick();const original=e.posts()[0].options.body;
   assert.equal(e.form.elements.name.disabled,true);e.submit();await tick();
   assert.equal(e.posts().length,2);assert.equal(e.posts()[1].options.body,original);
   assert.equal(e.form.elements.name.disabled,true,'a retry rejection must not unlock an uncertain original');
   assert.equal(e.form.elements.details.disabled,true);
   assert.doesNotMatch(e.$('request-error').textContent,/Please reopen/);
   assert.ok(e.$('request-error').textContent.includes('WZ-'+JSON.parse(original).id.slice(0,8).toUpperCase()));
   assert.equal(e.$('request-receipt').hidden,true);
   const leaving=new e.dom.window.Event('beforeunload',{cancelable:true});e.dom.window.dispatchEvent(leaving);assert.equal(leaving.defaultPrevented,true);
   // Programmatic edits cannot replace the frozen request during the next retry.
   e.form.elements.name.value='UNSUBMITTED EDIT';e.form.elements.details.value='Different unsubmitted project.';
   e.submit();await tick();assert.equal(e.posts().length,3);assert.equal(e.posts()[2].options.body,original);
   assert.equal(e.$('request-receipt').hidden,false);
   assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});


test('full saved request details copy only after an explicit click and use the same frozen office follow-up as the email draft',async()=>{
 for(const delivery of ['pending','failed','automation_accepted','not_sent']){
  const e=await page(async(url,options)=>Response.json(url.includes('capabilities')?{captureReady:true,emailProviders:['middletown','ryan']}:{reference:JSON.parse(options.body).id,status:'saved',providerDelivery:delivery}),{search:'?intent=electrical&entry=pricing&private=DO-NOT-COPY'});
  let copied;try{
   Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(text){copied=text;}},configurable:true});
   const button=e.$('receipt-details-copy');assert.equal(button.disabled,true);assert.equal(button.type,'button');assert.equal(button.getAttribute('aria-describedby'),'receipt-details-note');assert.match(e.$('receipt-details-note').textContent,/contact and project details/);
   button.click();await tick();assert.equal(copied,undefined);assert.equal(e.$('receipt-email-fallback').hidden,true);
   e.complete();e.form.elements.email.value='test@example.invalid';e.submit();await tick();assert.equal(button.disabled,false);assert.equal(copied,undefined,'saving must not touch the clipboard');
   const saved=JSON.parse(e.posts()[0].options.body);e.form.elements.name.value='UNSUBMITTED EDIT';e.form.elements.details.value='UNSUBMITTED DETAILS';
   button.click();await tick();assert.match(copied,/Selected business: Ryan Dugan Electric LLC/);assert.ok(copied.includes(saved.details));assert.ok(copied.includes('Reference: WZ-'+saved.id.slice(0,8).toUpperCase()));
   assert.match(copied,/Name: Synthetic Test/);assert.match(copied,/Phone: 202-555-0100/);assert.match(copied,/Email: test@example.invalid/);assert.match(copied,/Please match the reference/);assert.match(copied,/No appointment has been booked/);
   assert.doesNotMatch(copied,/UNSUBMITTED|DO-NOT-COPY|consentVersion|startedAt/);
   const email=e.$('receipt-email');email.addEventListener('click',event=>event.preventDefault());email.click();assert.equal(new URL(email.href).searchParams.get('body'),copied);
   assert.match(e.$('receipt-details-status').textContent,/Copying does not send an email/);assert.equal(e.posts().length,1);
   assert.equal(e.dom.window.localStorage.length,0);assert.equal(e.dom.window.sessionStorage.length,0);
  }finally{e.close();}
 }
});

test('missing or denied clipboard access leaves selectable saved details without claiming they were copied',async()=>{
 for(const blocked of [false,true]){
  const e=await page();try{
   if(blocked)Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(){throw Error('Permission denied');}},configurable:true});
   e.complete();e.submit();await tick();e.$('receipt-details-copy').click();await tick();
   const text=e.$('receipt-details-text');assert.equal(e.$('receipt-details-fallback').hidden,false);assert.equal(text.readOnly,true);assert.equal(e.d.activeElement,text);
   assert.equal(text.selectionStart,0);assert.equal(text.selectionEnd,text.value.length);assert.match(text.value,/WAZOOZIE REQUEST FOLLOW-UP/);assert.match(text.value,/Name: Synthetic Test/);
   assert.match(e.$('receipt-details-status').textContent,/Automatic copying was unavailable/);assert.doesNotMatch(e.$('receipt-details-status').textContent,/details copied/);assert.equal(e.posts().length,1);
  }finally{e.close();}
 }
});

test('uncertain or mismatched saves cannot expose full contact details through the copy fallback',async()=>{
 for(const mode of ['uncertain','mismatch']){
  const e=await page(async url=>url.includes('capabilities')?Response.json({captureReady:true,emailProviders:['middletown']}):mode==='uncertain'?Response.json({error:'Synthetic uncertain save'},{status:503}):Response.json({status:'saved',reference:'wrong-reference',providerDelivery:'pending'}));
  let copied;try{
   Object.defineProperty(e.dom.window.navigator,'clipboard',{value:{async writeText(text){copied=text;}},configurable:true});e.complete();e.submit();await tick();
   e.$('receipt-details-copy').dispatchEvent(new e.dom.window.Event('click'));await tick();assert.equal(copied,undefined);assert.equal(e.$('receipt-email-fallback').hidden,true);assert.equal(e.$('receipt-details-fallback').hidden,true);assert.equal(e.$('receipt-details-text').value,'');assert.equal(e.posts().length,1);
  }finally{e.close();}
 }
});


test('cached older request markup still submits with the new script when full-detail copy controls are absent',async()=>{
 const e=await page(undefined,{legacyMarkup:true});try{
  assert.equal(e.$('receipt-details-copy'),null);e.complete();e.submit();await tick();
  assert.equal(e.posts().length,1);assert.equal(e.$('request-receipt').hidden,false);
  const email=e.$('receipt-email');email.addEventListener('click',event=>event.preventDefault());email.click();
  assert.equal(new URL(email.href).pathname,'wazooziehelp@gmail.com');assert.match(new URL(email.href).searchParams.get('body'),/Name: Synthetic Test/);
 }finally{e.close();}
});
