import {BUSINESSES} from './project-config.mjs';
import {requestPageContext} from './lead-context.mjs';
export const CONTACT_ACTIONS = ['call_click', 'booking_click', 'email_draft_click', 'office_email_draft_click', 'website_click', 'pricing_tool_click', 'reported_reply', 'reported_no_reply', 'reported_not_a_fit', 'reported_appointment'];
export const PAGE_CONTEXTS = ['home', 'planner', 'request', 'help', 'profile', 'service', 'guide', 'other', 'pricing', 'quiz', 'field-guide', 'situation-guide', 'ask', 'estimate-check'];

export function validateActivity(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const keys = Object.keys(input).sort().join(',');
  if (keys !== 'action,context,provider') return null;
  if (!CONTACT_ACTIONS.includes(input.action) || !PAGE_CONTEXTS.includes(input.context) || !Object.hasOwn(BUSINESSES, input.provider)) return null;
  return {action: input.action, context: input.context, provider: input.provider};
}

export function pageContext(path) {
  if (path === '/start/') return 'planner';
  if (path === '/request/') return 'request';
  if (path === '/help/') return 'help';
  if (path === '/before-you-approve/') return 'guide';
  const context = requestPageContext(path);
  return PAGE_CONTEXTS.includes(context) ? context : 'other';
}

// Classify only known business destinations; never retain the URL or its parameters.
export function contactActivityForURL(url, requestProvider) {
  // Central-office follow-up is a draft click, never proof of an email or reply.
  if (url.protocol === 'mailto:' && url.pathname.toLowerCase() === 'wazooziehelp@gmail.com'
      && typeof requestProvider === 'string' && Object.hasOwn(BUSINESSES, requestProvider)) {
    return {action:'office_email_draft_click',provider:requestProvider};
  }
  for (const [provider,business] of Object.entries(BUSINESSES)) {
    if (url.protocol === 'tel:' && url.pathname.replace(/\D/g, '') === business.tel.replace(/\D/g, '')) return {action:'call_click',provider};
    if (url.protocol === 'mailto:' && business.email && url.pathname.toLowerCase() === business.email.toLowerCase()) return {action:'email_draft_click',provider};
    if (business.booking && url.origin === new URL(business.booking).origin && url.pathname === new URL(business.booking).pathname) return {action:'booking_click',provider};
  }
  if (url.protocol === 'https:' && ['mtownhvac.com','www.mtownhvac.com'].includes(url.hostname)) {
    const path=url.pathname.replace(/\/$/,'')||'/';
    if (['/install-estimate','/ductless-estimator'].includes(path)) return {action:'pricing_tool_click',provider:'middletown'};
    if (path==='/' || path==='/conversion' || path==='/services' || path.startsWith('/services/')) return {action:'website_click',provider:'middletown'};
  }
  return null;
}
