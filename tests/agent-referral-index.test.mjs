import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const profiles=JSON.parse(execFileSync('python3',['-c',"import json;from local_help import PEOPLE;print(json.dumps([dict(name=p['name'],slug=p['slug'],category=p['category'],vehiclewrap=p.get('vehiclewrap',False)) for p in PEOPLE]))"],{encoding:'utf8'}));
const summary=readFileSync('dist/llms.txt','utf8');
test('the public agent summary lists each canonical referral as a distinct profile in its own industry',()=>{
 const section=summary.split('## Expanded local referrals')[1].split('## Public daily learning game')[0];
 const groups=[['Auto repair','/auto-mechanics/',p=>p.category==='automotive'&&!p.vehiclewrap],['Real estate','/real-estate-agents/',p=>p.category==='realestate'],['Vehicle wraps','/vehicle-wraps/',p=>p.vehiclewrap]];
 for(const [title,path,belongs] of groups){
  const heading='### ['+title+'](https://wazoozie.com'+path+')';assert.ok(section.includes(heading));
  const group=section.split(heading)[1].split('### ')[0];
  const entries=group.split('\n').filter(line=>line.startsWith('- ['));
  const expected=profiles.filter(belongs);assert.equal(entries.length,expected.length);
  for(const profile of expected){
   assert.ok(entries.includes('- ['+profile.name+'](https://wazoozie.com/businesses/'+profile.slug+'/)'));
   assert.ok(existsSync('dist/businesses/'+profile.slug+'/index.html'));
   assert.ok(existsSync('dist/agent-content/businesses/'+profile.slug+'/index.md'));
  }
 }
 assert.equal(section.split('\n').filter(line=>line.startsWith('- [')).length,profiles.length);
 assert.doesNotMatch(section,/Upper Chichester Authority Auto Repair/);
});
test('the referral index retains direct-contact and evidence limits without changing the home-service delivery description',()=>{
 assert.match(summary,/These profiles use their published contact methods/);
 assert.match(summary,/home-service request form does not submit an inquiry to them/);
 assert.match(summary,/do not claim independent credential inspections/);
 assert.match(summary,/wazooziehelp@gmail.com/);assert.match(summary,/Email-service acceptance does not confirm inbox receipt|Email-service acceptance does not prove inbox receipt/);
 assert.doesNotMatch(summary,/hart-builders|Hart Builders/);
});
