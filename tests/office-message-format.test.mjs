import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {emailPayload,applicationEmailPayload} from '../server/provider-email.mjs';

const notes='First & second\r\n\r\nNext <b>literal</b>\nLast "quoted"\rEnd <br> <script>synthetic</script>';
const formatted='First &amp; second<br><br>Next &lt;b&gt;literal&lt;/b&gt;<br>Last &quot;quoted&quot;<br>End &lt;br&gt; &lt;script&gt;synthetic&lt;/script&gt;';
function checkBody(payload){
 assert.ok(payload.message.includes(formatted),'mixed and blank textarea lines must survive HTML rendering');
 assert.doesNotMatch(payload.message,/\r|\n|&amp;lt;/);
 const dom=new JSDOM(payload.message);try{
  assert.equal(dom.window.document.querySelector('b,script,img,a'),null,'typed markup must remain text');
  assert.ok(dom.window.document.body.textContent.includes('Next <b>literal</b>'));
 }finally{dom.window.close();}
}
test('homeowner alert HTML preserves multiline descriptions without changing contact fields or routing',()=>{
 const data={id:crypto.randomUUID(),provider:'middletown',intent:'comfort',name:'Synthetic <Homeowner>',phone:'202-555-0100',email:'test@example.invalid',town:'Media',state:'PA',zip:'19063',timing:'Planning ahead',property:'House',role:'Homeowner',details:notes};
 const payload=emailPayload(data,Date.UTC(2026,11,26,10));checkBody(payload);
 assert.equal(payload.reference,data.id);assert.equal(payload.name,'Synthetic &lt;Homeowner&gt;');assert.equal(payload.phone,data.phone);assert.equal(payload.email,data.email);
 assert.equal(payload.source,'Wazoozie project request');assert.equal(payload.page,'https://wazoozie.com/start/');
 assert.match(payload.message,/Selected business: Middletown HVAC/);assert.match(payload.message,/No appointment has been booked/);assert.match(payload.message,/acceptance is not inbox delivery/);
});
test('application alert HTML preserves multiline business notes while keeping literal HTML escaped',()=>{
 const data={id:crypto.randomUUID(),businessName:'Synthetic business',contactName:'Synthetic <Contact>',phone:'202-555-0100',email:'test@example.invalid',services:['carpentry','painting'],notes};
 const payload=applicationEmailPayload(data);checkBody(payload);
 assert.equal(payload.reference,data.id);assert.equal(payload.name,'Synthetic &lt;Contact&gt;');assert.equal(payload.phone,data.phone);assert.equal(payload.email,data.email);
 assert.equal(payload.source,'Wazoozie contractor application');assert.equal(payload.page,'https://wazoozie.com/for-contractors/');
 assert.ok(payload.message.includes('services: carpentry, painting'));assert.match(payload.message,/No listing has been published and no payment is authorized/);
});
