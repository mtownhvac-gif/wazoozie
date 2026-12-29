import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {emailPayload,applicationEmailPayload} from '../server/provider-email.mjs';

const common={id:'00000000-0000-4000-8000-000000000001',name:'Synthetic <Homeowner>',contactName:'Synthetic <Contact>',businessName:'Synthetic business',provider:'middletown',intent:'comfort',town:'Media',state:'PA',zip:'19063',timing:'Planning ahead',role:'Homeowner',property:'House',phone:'(202) 555-0100',email:'test+callback@example.invalid',details:'Literal <a href="https://example.invalid">project</a>',notes:'Literal <img src=x onerror="alert(1)">'};
function links(payload){
 const dom=new JSDOM(payload.message);
 try{
  assert.equal(dom.window.document.querySelector('script,img'),null);
  return [...dom.window.document.querySelectorAll('a')].map(a=>({href:a.getAttribute('href'),text:a.textContent,attributes:[...a.attributes].map(x=>x.name)}));
 }finally{dom.window.close();}
}

test('private homeowner and application alerts offer explicit callback actions while retaining escaped contact fields and routing',()=>{
 for(const format of [emailPayload,applicationEmailPayload]){
  const payload=format(common),actions=links(payload);
  assert.deepEqual(actions,[
   {href:'tel:+12025550100',text:'Call (202) 555-0100',attributes:['href']},
   {href:'mailto:test%2Bcallback%40example.invalid',text:'Email test+callback@example.invalid',attributes:['href']}
  ]);
  assert.equal(payload.reference,common.id);assert.equal(payload.phone,common.phone);assert.equal(payload.email,common.email);
  assert.ok(payload.message.includes('&lt;'),'typed markup must remain escaped text');
  assert.ok(payload.message.includes('Callback actions:'));
  assert.equal(payload.transcript,'');
 }
 const homeowner=emailPayload(common);assert.equal(homeowner.source,'Wazoozie project request');
 assert.match(homeowner.message,/Selected business: Middletown HVAC/);assert.match(homeowner.message,/acceptance is not inbox delivery/);
 const application=applicationEmailPayload(common);assert.equal(application.source,'Wazoozie contractor application');
 assert.match(application.message,/No listing has been published and no payment is authorized/);
});

test('callback actions preserve explicit country codes and leave ambiguous phone entries as plain text',()=>{
 for(const [phone,target] of [['1-202-555-0100','+12025550100'],['+44 20 7946 0100','+442079460100'],['+1 (202) 555-0100','+12025550100']]){
  assert.deepEqual(links(emailPayload({...common,phone,email:''})).map(x=>x.href),['tel:'+target]);
 }
 for(const phone of ['', '555-0100','202-555-0100 ext 42','442079460100','2025550100;phone-context=evil','<img src=x>2025550100']){
  const payload=emailPayload({...common,phone,email:''});assert.deepEqual(links(payload),[]);
  assert.equal(payload.phone,phone.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));
 }
});

test('email callback targets encode address punctuation and never accept draft headers or typed markup as attributes',()=>{
 const email='test+"<&?subject=literal@example.invalid';
 const payload=emailPayload({...common,email,phone:''}),actions=links(payload);
 assert.equal(actions.length,1);assert.equal(actions[0].text,'Email '+email);assert.deepEqual(actions[0].attributes,['href']);
 assert.equal(decodeURIComponent(actions[0].href.slice(7)),email);
 assert.ok(!actions[0].href.includes('?'));assert.ok(!actions[0].href.includes('"'));
 for(const email of ['', 'invalid','test@example.invalid\r\nBcc:other@example.invalid'])assert.deepEqual(links(emailPayload({...common,email,phone:''})),[]);
});
