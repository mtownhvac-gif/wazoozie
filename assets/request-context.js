import {requestPageContext} from './lead-context.mjs';
function decorateRequestLink(anchor){
 if(!anchor)return;
 let url;try{url=new URL(anchor.href,location.origin);}catch{return;}
 const requestPaths=['/start/','/request/'];
 if(url.origin!==location.origin||!requestPaths.includes(url.pathname)||requestPaths.includes(location.pathname))return;
 url.searchParams.set('entry',requestPageContext(location.pathname));anchor.href=url.href;
}
// Prepare published links before the browser captures them for native menus,
// middle-click or keyboard navigation. Keep click support for later-added links.
for(const anchor of document.querySelectorAll('a[href]'))decorateRequestLink(anchor);
document.addEventListener('click',event=>{
 if(event.defaultPrevented||event.button>0)return;
 decorateRequestLink(event.target.closest('a[href]'));
});
