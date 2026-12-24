import {BUSINESSES, INTENTS, CONSENT_VERSION} from './project-config.mjs';
import {takeEstimateHandoff} from './estimate-handoff.mjs';
import {entryContext} from './lead-context.mjs';
import {neighborCode} from './neighbor-config.mjs';
const $ = id => document.getElementById(id);
const form = $('quickRequest'), service = form.elements.intent;
const params = new URLSearchParams(location.search);
const incomingNeighbor = neighborCode(params.get('neighbor'));
$('request-neighbor').hidden = !incomingNeighbor;
const startedAt = Date.now(), id = crypto.randomUUID();
let ready = false, providers = [], pending, pendingMonth, busy = false, complete = false;
let receiptText = '', savedRequest, savedNeighborCode = '';
for (const [value, intent] of Object.entries(INTENTS)) {
  const option = document.createElement('option'); option.value = value; option.textContent = intent.label; service.append(option);
}
if (Object.hasOwn(INTENTS, params.get('intent'))) service.value = params.get('intent');
if(params.get('entry')==='estimate-check'){let notes=null;try{notes=takeEstimateHandoff(sessionStorage,service.value);}catch{}if(notes){form.elements.details.value=notes;form.elements.consent.checked=false;const notice=document.createElement('p');notice.className='request-note';notice.textContent='Your selected estimate questions are below. Review them before sending. Nothing has been sent yet.';form.prepend(notice);}}
function selectedBusiness() { return BUSINESSES[INTENTS[service.value]?.provider]; }
function contacts(business) {
  const box = document.createElement('div');
  for (const [href, text] of [[`tel:${business.tel}`, `Call ${business.phone}`], [`/businesses/${business.slug}/`, 'Business details →']]) {
    const link = document.createElement('a'); link.href = href; link.textContent = text; box.append(link);
  }
  return box;
}
function showError(message) {
  const error = $('request-error');
  error.replaceChildren(document.createTextNode(message));
  // An uncertain save keeps its original business even while the form is locked.
  const business = BUSINESSES[pending?.provider || INTENTS[service.value]?.provider];
  if (business) {
    const call = document.createElement('a'); call.className = 'request-error-call';
    call.href = `tel:${business.tel}`; call.textContent = `Call ${business.name}: ${business.phone}`;
    error.append(call);
  }
  error.hidden = false; error.focus();
}
function update() {
  const business = selectedBusiness(), container = $('request-business');
  container.replaceChildren();
  const text = document.createElement('p');
  if (business) {
    const name = document.createElement('strong'); name.textContent = business.name;
    text.textContent = 'Your request is for:'; container.append(text, name, contacts(business));
    $('request-permission').textContent = `I agree to Wazoozie saving these details and emailing them to wazooziehelp@gmail.com for review and forwarding to ${business.name}.`;
  } else { text.textContent = 'Choose a service to see the business and its phone number.'; container.append(text); }
  const available = ready && providers.includes(INTENTS[service.value]?.provider);
  $('request-send').disabled = busy || complete || (!pending && !available);
  $('request-send').textContent = busy ? 'Sending…' : pending ? 'Retry the same request →' : 'Send request →';
  $('request-status').textContent = busy ? 'Sending your request…' : pending ? 'We could not confirm receipt. Retry the same request below, or call the business with your reference. Your details are kept here until you leave this page.' : available ? 'Ready when you are. Wazoozie Help reviews and forwards your request.' : ready && !business ? 'Choose a service to continue.' : 'Online requests are unavailable for this service right now. Please call directly or email wazooziehelp@gmail.com.';
  $('request-recheck').hidden = busy || complete || !!pending || available;
  $('request-urgent').hidden = form.elements.timing.value !== 'Urgent';
  $('request-coverage').textContent = form.elements.state.value === 'PA' ? 'The business confirms coverage for your address before scheduling.' : 'Service in New Jersey and Delaware is not confirmed. Call the business to check coverage before sending.';
}
function lock(locked) {
  for (const input of form.querySelectorAll('input,select,textarea')) input.disabled = locked;
}
function validateRequest() {
  // Match the server's trimmed minimums before sending contact details.
  for (const [name, minimum, message] of [
    ['name', 2, 'Enter your name (at least 2 characters).'],
    ['town', 2, 'Enter your town (at least 2 characters).'],
    ['details', 15, 'Describe the job in at least 15 characters.']
  ]) form.elements[name].setCustomValidity(form.elements[name].value.trim().length < minimum ? message : '');
  const phone = form.elements.phone, email = form.elements.email;
  phone.setCustomValidity(/^\d{10,15}$/.test(phone.value.replace(/\D/g, '')) ? '' : 'Enter a phone number with 10 to 15 digits.');
  email.setCustomValidity(!email.value.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()) ? '' : 'Enter a complete email address, or leave it blank.');
  if (form.reportValidity()) return true;
  form.querySelector(':invalid')?.focus();
  return false;
}
// Reveal optional fields before native validation tries to focus them.
form.addEventListener('invalid', event => event.target.closest('details')?.setAttribute('open', ''), true);
form.addEventListener('input', event => event.target.setCustomValidity?.(''));
function protectPendingRequest(event) {
  event.preventDefault(); event.returnValue = '';
}
async function requestJSON(url, options = {}, timeout = 12000) {
  const controller = new AbortController(); let timer;
  try {
    return await Promise.race([
      (async () => {const response = await fetch(url, {...options, signal:controller.signal}); return {response, result:await response.json()};})(),
      new Promise((_, reject) => { timer = setTimeout(() => {controller.abort(); reject(new Error('The request timed out.'));}, timeout); })
    ]);
  } finally { clearTimeout(timer); }
}
async function check() {
  if (busy || pending || complete) return;
  ready = false; providers = []; busy = true; update();
  $('request-status').textContent = 'Checking request availability…';
  try {
    const {response, result} = await requestJSON('/api/project-capabilities', {cache:'no-store'});
    ready = response.ok && result?.captureReady === true;
    providers = ready && Array.isArray(result.emailProviders) ? result.emailProviders.filter(key => Object.hasOwn(BUSINESSES,key)) : [];
  } catch { ready = false; }
  busy = false; update();
}
service.addEventListener('change', () => { form.elements.consent.checked = false; update(); });
for (const field of ['state', 'timing']) form.elements[field].addEventListener('change', update);
$('request-recheck').addEventListener('click', check);
$('receipt-copy').addEventListener('click', async () => {
  if (!complete || !receiptText) return;
  try {
    const clipboard = document.defaultView.navigator.clipboard;
    if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
    await clipboard.writeText(receiptText);
    $('receipt-copy-fallback').hidden = true;
    $('receipt-copy-status').textContent = 'Receipt copied. Keep it handy if you need to call.';
  } catch {
    $('receipt-copy-text').value = receiptText;
    $('receipt-copy-fallback').hidden = false;
    $('receipt-copy-text').focus(); $('receipt-copy-text').select();
    $('receipt-copy-status').textContent = 'Automatic copying was unavailable. Your receipt is selected below so you can copy it yourself.';
  }
});
function savedFollowupText() {
  if (!complete || !savedRequest) return '';
  const data = savedRequest;
  return ['WAZOOZIE REQUEST FOLLOW-UP', `Reference: WZ-${data.id.slice(0,8).toUpperCase()}`,
    `Selected business: ${BUSINESSES[data.provider].name}`, `Service: ${INTENTS[data.intent].label}`,
    `Referral source: ${data.source}`, `Request-link context: ${data.entryContext}`,
    ...(savedNeighborCode ? [`Neighbor introduction code: ${savedNeighborCode}`, 'Attribution only. The office must verify a qualifying paid referral under the existing terms before any service credit.'] : []),
    `Name: ${data.name}`, `Phone: ${data.phone}`, `Email: ${data.email || 'Not supplied'}`,
    `Location: ${data.town}, ${data.state} ${data.zip}`, `Timing: ${data.timing}`, `Property: ${data.property} / ${data.role}`, '', data.details, '',
    'This request was saved with Wazoozie. Its automatic alert may also arrive. Please match the reference before creating another request.',
    'No appointment has been booked.'].join('\n');
}
$('receipt-email').addEventListener('click', event => {
  const message = savedFollowupText();
  if (!message) {event.preventDefault(); return;}
  const data = savedRequest;
  event.currentTarget.href = 'mailto:wazooziehelp@gmail.com?subject=' + encodeURIComponent('Wazoozie request follow-up WZ-' + data.id.slice(0,8).toUpperCase()) + '&body=' + encodeURIComponent(message);
  $('receipt-email-note').textContent = 'Review the recipient and all request details in your email app, then send only if you want to follow up. Opening this draft does not confirm delivery.';
});
$('receipt-details-copy')?.addEventListener('click', async () => {
  const message = savedFollowupText();
  if (!message) return;
  try {
    const clipboard = document.defaultView.navigator.clipboard;
    if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
    await clipboard.writeText(message);
    $('receipt-details-fallback').hidden = true;
    $('receipt-details-status').textContent = 'Saved request details copied. Paste them into your email to wazooziehelp@gmail.com, review them and send it yourself. Copying does not send an email.';
  } catch {
    const text = $('receipt-details-text'); text.value = message;
    $('receipt-details-fallback').hidden = false; text.focus(); text.select();
    $('receipt-details-status').textContent = 'Automatic copying was unavailable. Select and copy the saved details below, then review them in your email before sending.';
  }
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || complete || (!pending && (!ready || !providers.includes(INTENTS[service.value]?.provider) || !validateRequest()))) return;
  const error = $('request-error'); error.hidden = true;
  if (pending && pendingMonth !== new Date().toISOString().slice(0,7)) {
    showError(`Please call the business with reference WZ-${id.slice(0,8).toUpperCase()} to check receipt before starting another request.`); return;
  }
  const retrying = Boolean(pending);
  if (!pending) {
    if (Date.now() - startedAt < 2100) {showError('Please take a moment to review your details, then send.'); return;}
    const data = Object.fromEntries(new FormData(form));
    pending = {...data,...(incomingNeighbor && $('request-neighbor-keep').checked ? {neighborCode:incomingNeighbor} : {}),id,startedAt,provider:INTENTS[data.intent].provider,notifyProvider:true,consent:form.elements.consent.checked,consentVersion:CONSENT_VERSION,equipment:'',source:['partner-ryan','partner-liberator','partner-cooke','neighbor'].includes(params.get('ref'))?params.get('ref'):'start-page',entryContext:entryContext(params.get('entry'))};
    pendingMonth = new Date().toISOString().slice(0,7);
  }
  // No device storage: warn before navigation can discard the exact safe retry.
  document.defaultView.addEventListener('beforeunload', protectPendingRequest);
  busy = true; lock(true); form.setAttribute('aria-busy','true'); update();
  try {
    const {response, result} = await requestJSON('/api/project-briefs', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending)},20000);
    if (!response.ok) {
      // A retry rejection cannot rule out an earlier committed save.
      if ([400,422,429].includes(response.status)) {
        if (retrying) throw new Error('We could not confirm the original request. Keep this reference and call the business before starting another request.');
        pending = undefined; lock(false);
      }
      throw new Error(result?.error || 'We could not confirm receipt. Please retry or call directly.');
    }
    if (result?.status !== 'saved' || result.reference !== id || !['automation_accepted','pending','failed','not_sent'].includes(result.providerDelivery)) throw new Error('We could not confirm receipt. Please retry the same request or call directly.');
    savedRequest = pending; complete = true;
    savedNeighborCode = result.referralAttributed === true ? neighborCode(savedRequest.neighborCode) : '';
    if (savedRequest.neighborCode) {
      $('receipt-neighbor').hidden = false;
      $('receipt-neighbor').textContent = result.referralAttributed === true
        ? 'Your neighbor introduction was attached to this request. Any service credit still requires office verification of a qualifying paid job.'
        : 'Your request was saved, but this neighbor introduction could not be confirmed. It may have expired. Ask the office before assuming any credit.';
    }
    $('receipt-email').dataset.requestProvider = savedRequest.provider;
    $('receipt-email-fallback').hidden = false;
    $('receipt-details-copy')?.removeAttribute('disabled');
    $('request-reference').textContent = `Reference: WZ-${id.slice(0,8).toUpperCase()}`;
    $('request-delivery').textContent = result.providerDelivery === 'automation_accepted' ? 'The email service accepted your request for Wazoozie Help to review and forward. Inbox delivery is not yet confirmed.' : result.providerDelivery === 'pending' ? 'Your request is saved. The email alert is waiting for another delivery attempt. Please call if you need help soon.' : 'Your request is saved, but the email alert could not be confirmed. Please call the business directly.';
    $('receipt-contact').replaceChildren(contacts(selectedBusiness()));
    const business = selectedBusiness();
    receiptText = ['Wazoozie request receipt', $('request-reference').textContent,
      `Service: ${INTENTS[service.value].label}`, `Business: ${business.name}`, `Phone: ${business.phone}`,
      $('request-delivery').textContent, 'No appointment has been booked.',
      'If you need help soon, call the business and give your reference.'].join('\n');
    form.hidden = true; $('request-receipt').hidden = false; $('request-receipt').focus(); pending = undefined;
  } catch (exception) {
    showError(`${exception.message}${pending ? ` Reference: WZ-${id.slice(0,8).toUpperCase()}.` : ''}`);
  } finally {
    if (!pending) document.defaultView.removeEventListener('beforeunload', protectPendingRequest);
    busy = false; form.removeAttribute('aria-busy'); update();
  }
});
update(); check();
