import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {pageContext,contactActivityForURL,validateActivity} from '../activity-config.mjs';

test('published planning pages count explicit handoffs by category without source URLs, queries or form text',()=>{
 for(const [path,context] of [['pricing-guide','pricing'],['good-call-club','quiz'],['home-tips','field-guide'],['guides/one-room-too-hot-too-cold','situation-guide'],['ask','ask'],['same-job','estimate-check']]){
  const dom=new JSDOM(readFileSync('dist/'+path+'/index.html','utf8'),{url:'https://wazoozie.com/'+path+'/?private=PRIVATE-SOURCE',runScripts:'outside-only'});
  try{
   const w=dom.window,d=w.document,calls=[];
   assert.ok(d.querySelector('script[src="/assets/contact-activity.js"]'),path);
   Object.assign(w,{pageContext,contactActivityForURL});w.fetch=(url,options)=>{calls.push({url,options});return Promise.resolve({ok:true});};
   w.eval(readFileSync('dist/assets/contact-activity.js','utf8').replace(/^import[^\n]+\n/,''));
   const field=d.createElement('input');field.value='PRIVATE-HOMEOWNER';d.body.append(field);
   const link=d.createElement('a');link.href='https://www.mtownhvac.com/install-estimate/?private=PRIVATE-DESTINATION';link.innerHTML='<span>Plan my installation</span>';d.body.append(link);
   d.addEventListener('click',event=>event.preventDefault());assert.equal(calls.length,0);
   link.querySelector('span').dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0}));
   assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/contact-activity');assert.equal(calls[0].options.referrerPolicy,'no-referrer');
   const expected={action:'pricing_tool_click',provider:'middletown',context};assert.deepEqual(JSON.parse(calls[0].options.body),expected);assert.deepEqual(validateActivity(expected),expected);
   assert.doesNotMatch(calls[0].options.body,/PRIVATE|https:|install-estimate|private=/);assert.equal(w.localStorage.length,0);assert.equal(w.sessionStorage.length,0);
  }finally{dom.window.close();}
 }
});

test('request-page direct calls are counted separately without transmitting form values, query strings or URLs',()=>{
  const dom=new JSDOM(readFileSync('dist/request/index.html','utf8'),{
    url:'https://wazoozie.com/request/?intent=comfort&entry=home&private=DO-NOT-SEND',runScripts:'outside-only'
  });
  try{
    const w=dom.window,d=w.document,calls=[];
    assert.ok(d.querySelector('script[src="/assets/contact-activity.js"]'),'the published request page must load contact measurement');
    Object.assign(w,{pageContext,contactActivityForURL});
    w.fetch=(url,options)=>{calls.push({url,options});return Promise.resolve({ok:true});};
    d.querySelector('#request-name').value='PRIVATE HOMEOWNER';
    d.querySelector('#request-details').value='PRIVATE PROJECT';
    const source=readFileSync('dist/assets/contact-activity.js','utf8').replace(/^import[^\n]+\n/,'');
    w.eval(source);
    // These contacts are added by the form after its service selection changes.
    const link=d.createElement('a');link.href='tel:+16105006416';link.innerHTML='<span>Call</span>';d.body.append(link);
    d.addEventListener('click',event=>event.preventDefault());
    assert.equal(calls.length,0,'viewing or filling the form must not count a contact');
    link.querySelector('span').dispatchEvent(new w.MouseEvent('click',{bubbles:true,cancelable:true,button:0}));
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'/api/contact-activity');
    assert.equal(calls[0].options.referrerPolicy,'no-referrer');
    const expected={action:'call_click',provider:'middletown',context:'request'};
    assert.deepEqual(JSON.parse(calls[0].options.body),expected);
    assert.deepEqual(validateActivity(JSON.parse(calls[0].options.body)),expected);
    assert.doesNotMatch(calls[0].options.body,/PRIVATE|DO-NOT-SEND|tel:|intent=|entry=/);
    // A different selected business retains its own identity in the same context.
    link.href='tel:+14452589962';link.click();
    assert.deepEqual(JSON.parse(calls[1].options.body),{...expected,provider:'ryan'});
  }finally{dom.window.close();}
});

test('office fallback drafts count only an explicit attributed click and exclude the saved details and reference',()=>{
 const dom=new JSDOM(readFileSync('dist/request/index.html','utf8'),{url:'https://wazoozie.com/request/?intent=comfort&private=PRIVATE-URL',runScripts:'outside-only'});
 try{
  const w=dom.window,d=w.document,calls=[],link=d.querySelector('#receipt-email');
  Object.assign(w,{pageContext,contactActivityForURL});w.fetch=(url,options)=>{calls.push({url,options});return Promise.resolve({ok:true});};
  w.eval(readFileSync('dist/assets/contact-activity.js','utf8').replace(/^import[^\n]+\n/,''));
  d.addEventListener('click',event=>event.preventDefault());
  link.click();assert.equal(calls.length,0,'unconfirmed saves have no attributed fallback');
  // The request form sets only this fixed business key after a matching saved receipt.
  link.dataset.requestProvider='middletown';link.href='mailto:wazooziehelp@gmail.com?subject=WZ-PRIVATE-REFERENCE&body=PRIVATE-NAME%20PRIVATE-PHONE%20PRIVATE-PROJECT';
  assert.equal(calls.length,0,'a saved receipt or populated draft is not a contact click');
  link.click();assert.equal(calls.length,1);
  const expected={action:'office_email_draft_click',provider:'middletown',context:'request'};
  assert.deepEqual(JSON.parse(calls[0].options.body),expected);assert.deepEqual(validateActivity(expected),expected);
  assert.equal(calls[0].url,'/api/contact-activity');assert.equal(calls[0].options.referrerPolicy,'no-referrer');assert.doesNotMatch(calls[0].options.body,/PRIVATE|WZ-|mailto:|gmail|subject|body|intent=/);
  link.dataset.requestProvider='ryan';link.click();assert.equal(JSON.parse(calls[1].options.body).provider,'ryan');
  link.dataset.requestProvider='unknown';link.click();assert.equal(calls.length,2);
  link.dataset.requestProvider='middletown';link.href='mailto:someone@example.invalid';link.click();assert.equal(calls.length,2);
  link.href='mailto:wazooziehelp@gmail.com';link.id='another-email-link';link.click();assert.equal(calls.length,2,'general office email links have no assumed business attribution');
 }finally{dom.window.close();}
});
