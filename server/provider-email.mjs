import {entryContext} from '../lead-context.mjs';
import {neighborCode} from '../neighbor-config.mjs';
import {BUSINESSES,INTENTS} from '../project-config.mjs';
// Zapier's inherited email action renders HTML: escape every homeowner value.
const escape = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Escape user markup first; preserve textarea line breaks only in the HTML body.
const bodyLine = value => escape(value).replace(/\r\n?|\n/g, '<br>');
// Explicit actions in the private alert; never turn project text into links.
function callbackActions(data) {
  const actions = [];
  const phone = typeof data.phone === 'string' ? data.phone.trim() : '';
  const digits = phone.replace(/\D/g, '');
  // Local ten-digit and country-prefixed numbers have an unambiguous target.
  // Leave extensions and other ambiguous entries as the existing plain text.
  const target = /^\+?[\d().\s-]+$/.test(phone)
    ? phone.startsWith('+') && digits.length >= 10 && digits.length <= 15 ? '+' + digits
    : digits.length === 10 ? '+1' + digits
    : digits.length === 11 && digits.startsWith('1') ? '+' + digits : '' : '';
  if (target) actions.push(`<a href="tel:${target}">Call ${escape(phone)}</a>`);
  const email = typeof data.email === 'string' ? data.email.trim() : '';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    actions.push(`<a href="${escape('mailto:' + encodeURIComponent(email))}">Email ${escape(email)}</a>`);
  }
  return actions.length ? '<br><br>Callback actions: ' + actions.join(' · ') : '';
}
export function validWebhook(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'hooks.zapier.com' && /^\/hooks\/catch\/\d+\/[A-Za-z0-9_-]+\/$/.test(u.pathname) && !u.username && !u.password && !u.search && !u.hash && !u.port; } catch { return false; }
}
export function emailPayload(b,receivedAt=Date.now()) {
  const lines = [`Selected business: ${BUSINESSES[b.provider].name}`,'Wazoozie Help: review and forward this request manually.',`Reference: WZ-${b.id.slice(0,8).toUpperCase()}`,`Project: ${INTENTS[b.intent].label}`,`Received (UTC): ${new Date(receivedAt).toISOString()}`,`Request-link context: ${entryContext(b.entryContext)}`,`Referral source: ${['partner-ryan','partner-liberator','partner-cooke','neighbor'].includes(b.source)?b.source:'start-page'}`,`Location: ${b.town}, ${b.state} ${b.zip}`,`Timing: ${b.timing}`,`Property: ${b.property} / ${b.role}`,`Equipment: ${b.equipment || 'Not supplied'}`,'',b.details,'','Homeowner explicitly requested this email. No appointment has been booked.','','FOLLOW-UP CHECKLIST','1. Record this reference in the private follow-up tracker; exclude tests from customer totals.','2. Confirm service fit and coverage, then record an actual contact attempt and next action.','3. Mark contacted only after reaching the customer; mark booked only after an appointment is agreed.','4. Record completion or the reason the request closed without a booking.','Email automation acceptance is not inbox delivery, customer contact or a booking.'];
  // The message must remain actionable if a template or manual forward omits
  // the separate contact fields. Escape these values with the rest of the body.
  lines.splice(3,0,`Name: ${b.name}`,`Phone: ${b.phone}`,`Email: ${b.email || 'Not supplied'}`);
  const introduction = neighborCode(b.neighborCode);
  if (introduction) lines.splice(6,0,`Neighbor introduction code: ${introduction}`,'Attribution only. The office must verify a qualifying paid referral under the existing terms before any service credit.');
  // Surface only the validated timing choice, not keywords in free-text notes.
  // The office still has to assess the request; this is never a dispatch promise.
  if (b.timing === 'Urgent') lines.unshift('Homeowner timing: Urgent (self-reported).', 'This email is not an emergency dispatch. No appointment or response time is confirmed.', '');
  return {reference:b.id,name:escape(b.name),phone:escape(b.phone),email:escape(b.email),source:'Wazoozie project request',page:'https://wazoozie.com/start/',message:lines.map(bodyLine).join('<br>') + callbackActions(b),transcript:''};
}

export function applicationEmailPayload(a) {
 const message=['WAZOOZIE BUSINESS APPLICATION - manual review',...Object.entries(a).map(([key,value])=>key+': '+(Array.isArray(value)?value.join(', '):value)),'No listing has been published and no payment is authorized.'];
 return {reference:a.id,name:escape(a.contactName),phone:escape(a.phone),email:escape(a.email),source:'Wazoozie contractor application',page:'https://wazoozie.com/for-contractors/',message:message.map(bodyLine).join('<br>') + callbackActions(a),transcript:''};
}
