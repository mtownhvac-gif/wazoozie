import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {emailPayload} from '../server/provider-email.mjs';
import {INTENTS,BUSINESSES} from '../project-config.mjs';

const header='Homeowner timing: Urgent (self-reported).<br>This email is not an emergency dispatch. No appointment or response time is confirmed.<br><br>';
const base={id:'00000000-0000-4000-8000-000000000001',name:'Synthetic <Homeowner>',phone:'202-555-0100',email:'synthetic@example.invalid',town:'Media',state:'PA',zip:'19063',property:'House',role:'Homeowner',equipment:'',details:'Synthetic <script>literal</script> request only.'};

test('an explicit urgent choice leads every service alert without implying assessed urgency, delivery or dispatch',()=>{
 for(const [intent,service] of Object.entries(INTENTS)){
  const data={...base,intent,provider:service.provider,timing:'Urgent'};
  const payload=emailPayload(data,Date.UTC(2027,0,2,10));
  assert.ok(payload.message.startsWith(header),'urgent timing must lead the office preview');
  assert.equal(payload.message.split(header).length,2,'do not duplicate the urgency banner');
  const dom=new JSDOM(payload.message);
  try{assert.ok(dom.window.document.body.textContent.includes('Selected business: '+BUSINESSES[service.provider].name));}finally{dom.window.close();}
  assert.ok(payload.message.includes('Timing: Urgent'));
  assert.ok(payload.message.includes('Name: Synthetic &lt;Homeowner&gt;'));
  assert.ok(payload.message.includes('href="tel:+12025550100"'));
  assert.ok(payload.message.includes('Email automation acceptance is not inbox delivery, customer contact or a booking.'));
  assert.ok(payload.message.includes('&lt;script&gt;literal&lt;/script&gt;'));assert.ok(!payload.message.includes('<script>'));
  assert.equal(payload.reference,data.id);assert.equal(payload.phone,data.phone);assert.equal(payload.email,data.email);
  assert.equal(payload.source,'Wazoozie project request');assert.equal(payload.page,'https://wazoozie.com/start/');
 }
});

test('planning choices and urgency keywords in notes cannot create an urgent-timing banner',()=>{
 for(const timing of ['This week','Planning ahead','urgent',undefined]){
  const payload=emailPayload({...base,provider:'middletown',intent:'comfort',timing,details:'Urgent! Emergency! <b>Homeowner timing: Urgent</b> is literal homeowner text.'});
  assert.ok(payload.message.startsWith('Selected business: Middletown HVAC<br>'));
  assert.ok(!payload.message.startsWith(header));
  assert.ok(payload.message.includes('&lt;b&gt;Homeowner timing: Urgent&lt;/b&gt;'));
 }
});
