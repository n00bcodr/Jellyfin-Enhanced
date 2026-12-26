(() => {
"use strict";(()=>{var bt=Object.defineProperty;var Ie=(e,t)=>{for(var n in t)bt(e,n,{get:t[n],enumerable:!0})};function Te(e,t,n){let r=t.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,t,n)}function Ee(e){let t=window.JellyfinEnhanced;if(!t)return;let n=t.core??(t.core={}),r=n.sharedModules;r||(r=Object.create(null),Object.defineProperty(n,"sharedModules",{value:r,configurable:!0,writable:!0,enumerable:!1}));for(let[o,i]of Object.entries(e))r[o]??(r[o]=i)}var ke={};Ie(ke,{createLifetime:()=>fe});var ce={};Ie(ce,{bookmarkOperation:()=>$,bookmarksHost:()=>le,findBridge:()=>yt,inTime:()=>W,lease:()=>_,loadBookmarks:()=>Tt,persistBookmarks:()=>de,readItem:()=>ee,readItems:()=>V,readSessions:()=>wt});var ae=e=>!!e&&typeof e=="object"&&!Array.isArray(e),gt=["itemId","tmdbId","tvdbId","mediaType","name","timestamp","label","createdAt","updatedAt","syncedFrom","seasonNumber","episodeNumber","progress"];function Be(e){let t=JSON.parse(e),n=ae(t)?t:{},r=Object.entries(n).find(([o])=>o.toLowerCase()==="bookmarks")?.[1]??{};if(!ae(r))throw new Error("Invalid bookmarks");return{...n,bookmarks:Object.fromEntries(Object.entries(r).map(([o,i])=>[o,ae(i)?Object.fromEntries(Object.entries(i).map(([a,d])=>[gt.find(s=>s.toLowerCase()===a.toLowerCase()&&(a.slice(1)===s.slice(1)||!(s in i||s.charAt(0).toUpperCase()+s.slice(1)in i)))??a,d])):i]))}}function le(){let e=window,t=e.JellyfinEnhanced;if(!t)throw new Error("Bookmarks loaded before Jellyfin Enhanced");return{ctx:Te("bookmarks",t,{facades:["bookmarks","initializeBookmarks","cleanupBookmarks"],internalSlots:["bookmarksLibrary","bookmarkLifetimes"],internalsObject:()=>t.internals??(t.internals={})}),host:e,getApi:()=>{let o=e.ApiClient||e.ConnectionManager?.currentApiClient();if(!o)throw new Error("API client not available");return o}}}function yt(e){if(e.JE)return e.JE;if(e.JellyfinEnhanced)return e.JellyfinEnhanced;for(let t of[window.parent,window.top])try{let n=t,r=n?.JE||n?.JellyfinEnhanced;if(r)return r}catch{}return null}function D(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function ee(e){if(!D(e)||typeof e.Id!="string")throw new Error("Invalid item response");let t=a=>typeof e[a]=="string"?e[a]:void 0,n=a=>typeof e[a]=="number"&&Number.isFinite(e[a])?e[a]:void 0,r=D(e.ProviderIds)?e.ProviderIds:{},o=D(e.ImageTags)?e.ImageTags:{},i=D(e.UserData)?e.UserData:{};return{Id:e.Id,Name:t("Name"),Type:t("Type"),LocationType:t("LocationType"),SeriesId:t("SeriesId"),SeriesName:t("SeriesName"),ProductionYear:n("ProductionYear"),ParentIndexNumber:n("ParentIndexNumber"),IndexNumber:n("IndexNumber"),ProviderIds:{Tmdb:typeof r.Tmdb=="string"?r.Tmdb:void 0,Tvdb:typeof r.Tvdb=="string"?r.Tvdb:void 0},ImageTags:{Primary:typeof o.Primary=="string"?o.Primary:void 0},UserData:{Key:typeof i.Key=="string"?i.Key:void 0}}}function V(e){if(typeof e=="string")return V(JSON.parse(e));if(!D(e)||!Array.isArray(e.Items))throw new Error("Invalid items response");return e.Items.map(ee)}function wt(e){if(!Array.isArray(e))throw new Error("Invalid sessions response");return e.flatMap(t=>D(t)&&typeof t.Id=="string"&&typeof t.DeviceId=="string"?[{Id:t.Id,DeviceId:t.DeviceId}]:[])}function _(e){let t=e.userConfig,n=e.session?.getEpoch();return()=>e.userConfig===t&&(n===void 0||e.session?.isCurrent(n)===!0)}function se(e){if(e===null||typeof e=="string"||typeof e=="boolean"||typeof e=="number"&&Number.isFinite(e))return e;if(Array.isArray(e))return e.map(se);if(D(e))return Object.fromEntries(Object.entries(e).filter(([,t])=>t!==void 0).map(([t,n])=>[t,se(n)]));throw new Error("Invalid bookmark edit value")}function $(e,t,n,r){return{Kind:e,Id:t??null,SourceId:null,ExpectedItemId:r??null,Offset:null,Fields:n?se(n):null}}function je(e,...t){return D(e)&&Object.keys(e).length===t.length&&t.every(n=>typeof e[n]=="string")}var ht=e=>je(e,"Revision"),vt=e=>je(e,"Document","Revision"),xt=15e3;async function W(e){let t,n=new Promise((r,o)=>{t=setTimeout(()=>{o(Object.assign(new Error("No answer from Jellyfin"),{name:"TimeoutError"}))},xt)});try{return await Promise.race([e,n])}finally{clearTimeout(t)}}function de(e,t,n,r){let o=It(e,t,n,r);return e.live?.wrote(o)??o}async function It(e,t,n,r){let o=t(),i=o.getCurrentUserId(),a=o.accessToken?.(),d=o.getUrl("/"),s=_(e),h=()=>s()&&t()===o&&o.getCurrentUserId()===i&&o.accessToken?.()===a&&o.getUrl("/")===d,l=n.bookmarkRevision?void 0:"bookmark_not_loaded_retry";try{if(!s()||e.userConfig!==n||!i)throw new Error("Bookmark owner changed before saving");let u=n.bookmarkBinding;if(u&&(u.client!==o||u.userId!==i||u.token!==a||u.baseUrl!==d))throw new Error("Bookmark identity changed before saving");let c=o.getUrl(`/JellyfinEnhanced/user-settings/${i}/bookmark-document`),f=j=>{n.bookmarkRevision=j,n.bookmarkBinding??(n.bookmarkBinding={client:o,userId:i,token:a,baseUrl:d})},T=async j=>{let L=r.operations();if(!L.length)return;let F;try{F=await W(o.ajax({type:"POST",url:c,contentType:"application/json",dataType:"json",data:JSON.stringify({Revision:j,Operations:L})}))}catch(v){if(!D(v)||v.name!=="TimeoutError")throw v;if(r.arrived(await A()))return;throw v}if(!ht(F)||!F.Revision)throw new Error("Invalid bookmark save receipt");f(F.Revision)},A=async()=>{let{document:j,revision:L}=await Me(o,i);if(!h())throw new Error("Bookmark owner changed before saving");return f(L),j},k=async()=>{r.stored(await A()),await T(n.bookmarkRevision??"")};try{await(n.bookmarkRevision?T(n.bookmarkRevision):k())}catch(j){let L=D(j)&&(j.status===409||j.statusCode===409);if(L&&(l="bookmark_changed_elsewhere"),!L||!h())throw j;await k()}}catch(u){throw D(u)&&u.status===413&&(l="save_too_large"),r.explain({...l?{problem:l}:{},sameUser:h()}),u}}async function Me(e,t){let n=await W(e.ajax({type:"GET",url:e.getUrl(`/JellyfinEnhanced/user-settings/${t}/bookmark-document?_=${Date.now()}`),dataType:"json"}));if(!vt(n))throw new Error("Invalid bookmark document");return{document:Be(n.Document),revision:n.Revision}}async function Tt(e,t){let n=t(),r=n.getCurrentUserId(),o=n.accessToken?.(),i=n.getUrl("/"),a=e.userConfig,d=_(e);if(!r)return!1;try{let{document:s,revision:h}=await Me(n,r);d()&&!a.bookmarkRevision&&Object.assign(a,{bookmark:s,bookmarkRevision:h,bookmarkBinding:{client:n,userId:r,token:o,baseUrl:i}})}catch(s){console.warn("\u{1FABC} Jellyfin Enhanced: The bookmarks could not be loaded:",s)}return d()&&!!a.bookmarkRevision}var Et=e=>e.key==="Enter"||e.key===" "||e.keyCode===195;function ue(){window.addEventListener("keydown",Se,!0),window.addEventListener("keyup",me,!0)}function me(){window.removeEventListener("keydown",Se,!0),window.removeEventListener("keyup",me,!0)}function Se(e){if(!e.repeat){me();return}Et(e)&&(e.preventDefault(),e.stopImmediatePropagation())}function Le(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461}var Bt='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',jt="[data-je-window]";function Pe(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Bt)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function Mt(e,t){let n=document.activeElement,r=e.core?.ui?.isTvLayout?.()?Pe(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!r||(ue(),(r??t).focus({preventScroll:!0}))}function Ce(e,t,n,r){let o=document.activeElement,i=e.core?.ui,a=window.location.href,d=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),d&&!t.hasAttribute("aria-label")&&(d.id||(d.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",d.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let s=l=>{if([...document.querySelectorAll(jt)].pop()!==t)return;if(Le(l)){if(l.key==="Escape"&&document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;l.preventDefault(),l.stopImmediatePropagation(),n(),i?.swallowTvBack?.();return}if(l.key!=="Tab")return;let u=Pe(t),c=u[0]??t,f=u[u.length-1]??t,T=document.activeElement,A=!t.contains(T),k=l.shiftKey?T===c||T===t||A?f:null:T===f||A?c:null;k&&(l.preventDefault(),k.focus())},h=()=>{window.location.href!==a&&n()};return document.addEventListener("keydown",s,!0),window.addEventListener("popstate",h),Mt(e,t),()=>{document.removeEventListener("keydown",s,!0),window.removeEventListener("popstate",h),t.removeAttribute("data-je-window");let l=document.activeElement;if(l&&l!==document.body&&!t.contains(l))return;let u=o instanceof HTMLElement&&o!==document.body&&o.isConnected?o:r?.();u&&(ue(),u.focus({preventScroll:!0}))}}function fe(e,t){let n=e.core,r=e.own;r.bookmarkLifetimes??(r.bookmarkLifetimes={}),r.bookmarkLifetimes[t]?.dispose();let o=new Set,i=new Set,a=!1,d=0,s=k=>{if(typeof k=="function")o.add(()=>k());else if(typeof k=="object"&&k!==null&&"unsubscribe"in k&&typeof k.unsubscribe=="function"){let j=k.unsubscribe.bind(k);o.add(()=>j())}},h=k=>{if(typeof k=="object"&&k!==null&&"teardown"in k&&typeof k.teardown=="function"){let j=k.teardown.bind(k);o.add(()=>j())}else s(k)},l=(k,j,L,F=!1)=>{k.addEventListener(j,L,F),o.add(()=>k.removeEventListener(j,L,F))},u=(k,j)=>{let L=window.setInterval(()=>{a||k()},j);return o.add(()=>window.clearInterval(L)),L},c=(k,j)=>{let L=()=>{i.delete(L)&&(k.remove(),o.delete(L),document.removeEventListener("viewshow",L),F(),j?.())};o.add(L),i.add(L),document.addEventListener("viewshow",L);let F=Ce(n,k,L);return k.addEventListener("click",v=>{v.target===k&&v.detail<2&&L()}),(k.querySelector("input")||k.querySelector("button")||k).focus(),L},f=()=>{d++;for(let k of i)k()},T=()=>{if(!a){a=!0,f();for(let k of o)k();o.clear()}},A={dispose:T,cancelPending:f,keep:h,listen:l,interval:u,modal:c,current:()=>{let k=_(n),j=d;return()=>!a&&d===j&&k()}};return r.bookmarkLifetimes[t]=A,s(n.session?.onUserChange("bookmarks-"+t,()=>{for(let k of i)k();document.querySelectorAll(".je-bm-player-modal-overlay, .je-bm-library-modal-overlay, .je-bookmark-marker").forEach(k=>k.remove()),document.querySelectorAll(".sections.bookmarks").forEach(k=>k.replaceChildren())})),l(window,"pagehide",k=>{k.target===window&&!k.persisted&&T()}),A}Ee({"features/bookmarks/lifetime":ke,"features/bookmarks/host":ce});function Oe(e,t){let n=!1;return e.live?.switched(t)??(()=>{n||!t.enabled()||(n=!0,t.start(()=>{}))})}function He(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var Ae=6e3;function St(e,t){let n=new Map,r=0;function o(s){try{s()}catch(h){t(h)}}let i=({press:s})=>s.state!==void 0;function a({takeBack:s},{takeBack:h}){return()=>{o(s),o(h)}}async function d(s,h){for(;n.get(s)===h;){let[l]=h;if(!l){n.delete(s);return}let{press:u}=l;try{let c=await u.send();if(n.get(s)!==h)return;h.shift(),o(()=>{u.done?.(c)})}catch(c){if(n.get(s)!==h)return;h.shift();let f=i(l)&&h.find(i);if(f){f.takeBack=a(f,l);continue}r=Date.now()+Ae,o(l.takeBack),o(()=>{let T=u.failed(c);T&&e(T)})}}}return{press(s){let h=n.get(s.key),l=h??[],u=l.filter(i).pop();if(u&&u.press.state===s.state)return;let c={press:s,takeBack(){}};l.push(c),n.set(s.key,l);try{c.takeBack=s.show()}catch(f){throw l.pop(),h||n.delete(s.key),f}if(i(c)&&u&&u!==l[0]&&u===l[l.length-2]){l.splice(-2,1),c.takeBack=a(c,u);let f=l.slice(0,-1).filter(i).pop();f&&f.press.state===s.state&&(l.pop(),f.takeBack=a(c,f))}h||d(s.key,l)},unconfirmed:s=>n.get(s)?.filter(i).pop()?.press.state,busy:()=>n.size>0||Date.now()<r,forget(){n.clear(),r=0}}}function Fe(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:r,...o}=St(i=>{e.toast?.(He(i),Ae,{failed:!0})},i=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",i)});return e.session?.onUserChange?.("answer-first",r),t.answerFirst={...o,press(i){e.session?.checkNow?.("answer-first"),n(i)}}}function Ne(e,t){return{...e,timestamp:Math.max(0,Number(e.timestamp)+t)}}function te(e){return typeof e.Fields=="object"&&e.Fields!==null&&!Array.isArray(e.Fields)?e.Fields:{}}function _e(e,t){let n={...e},r=new Date().toISOString();for(let o of t){if(o.Kind==="delete-all"){n={};continue}if(!o.Id)continue;if(o.Kind==="create"){n[o.Id]={itemId:"",timestamp:0,...te(o),updatedAt:r};continue}let i=o.Kind==="copy"||o.Kind==="replace",a=i?o.SourceId:o.Id,d=a?n[a]:void 0;!a||!d||((o.Kind==="delete"||o.Kind==="replace")&&delete n[a],i?n[o.Id]={...Ne(d,o.Offset??0),createdAt:d.createdAt||r,syncedFrom:d.itemId,...te(o),updatedAt:r}:o.Kind==="edit"?n[o.Id]={...d,...te(o),updatedAt:r}:o.Kind==="offset"?n[o.Id]={...Ne(d,o.Offset??0),syncedFrom:"",updatedAt:r}:o.Kind==="backfill"&&d.episodeNumber==null&&(n[o.Id]={...d,...te(o)}))}return n}var Lt=6e3,Pt=e=>/^[a-z_]+$/.test(e),Ct=(e,t)=>e&&t?["itemId","timestamp","label","seasonNumber","episodeNumber"].every(n=>(e[n]||null)===(t[n]||null)):e===t;function Re(e,t,n){let r=new WeakMap,o=new Set;function i(c){c&&document.dispatchEvent(new CustomEvent("je-bookmarks-updated",{detail:{reason:c}}))}function a(c){var A;let f=(A=c.bookmark??(c.bookmark={bookmarks:{}})).bookmarks??(A.bookmarks={}),T=r.get(c);return T?d(T)&&s(T):r.set(c,T={owner:c,stored:f,shown:f,waiting:[]}),T}function d(c){let f=c.owner.bookmark?.bookmarks;return!f||f===c.shown?!1:(c.stored=f,!0)}function s(c){c.shown=c.waiting.reduce((f,T)=>{try{return h(f,T.operations(f))}catch{return f}},c.stored),c.owner.bookmark&&(c.owner.bookmark.bookmarks=c.shown),c.waiting.length?o.add(c):o.delete(c)}let h=(c,f)=>f?.length?_e(c,f):c;function l(c,f){let T=c.waiting.indexOf(f);return T>=0&&c.waiting.splice(T,1),d(c),s(c),T>=0}let u=()=>{let c=r.get(e.userConfig);c&&d(c)&&s(c)};return window.addEventListener("je-bookmarks-updated",u,!0),n(()=>{window.removeEventListener("je-bookmarks-updated",u,!0)}),n(e.session?.onUserChange("bookmarks-changes",()=>{for(let c of[...o]){let f=c.waiting.filter(T=>!T.sending);c.waiting.length=0,s(c);for(let T of f)T.giveUp()}})),function({operations:f,before:T,result:A,nothing:k,reason:j,failure:L}){let F=e.userConfig,v=_(e),B=a(F),b=null;return new Promise((p,x)=>{let w=m=>{try{p(k(m))}catch(y){x(y instanceof Error?y:new Error(String(y)))}},M=()=>{let m=b?.problem??L?.(),y=m&&Pt(m)?m:"";y&&L&&(b?b.sameUser:v())&&e.toast(e.t(y),Lt,{failed:!0})};try{if(!f(B.shown)?.length){w(!1);return}}catch(m){throw M(),m}let g={operations:f,sending:!1,giveUp:()=>{w(!0)}};async function E(){if(!v()){l(B,g),w(!0);return}if(g.sending=!0,await T?.(),!v()){l(B,g),w(!0);return}d(B)&&s(B);let m=[],y=!1,O=C=>{F.bookmark=C,B.stored=C.bookmarks,s(B),i("elsewhere")};await de(e,t,F,{operations:()=>m=f(B.stored)??[],stored:O,arrived(C){let H=B.stored,S=h(H,m);return y=Object.keys({...H,...S}).every(P=>S[P]===H[P]||Ct(C.bookmarks[P],S[P])),y&&B.waiting.splice(B.waiting.indexOf(g),1),O(C),y},explain(C){b=C}}),y||(B.stored=h(B.stored,m));let I=l(B,g);(m.length?T:I)&&v()&&i(j),m.length?p(A(B.stored,m)):w(!1)}Fe(e).press({key:"bookmarks",show(){return B.waiting.push(g),s(B),i(j),()=>{}},send:()=>E().catch(m=>{throw l(B,g)&&v()&&i(j&&"restored"),x(m),m}),failed(){return M(),null}})})}}function Y(e){let t=Number.isFinite(e)?Math.max(0,e):0,n=Math.floor(t/3600),r=Math.floor(t%3600/60),o=Math.floor(t%60);return n>0?`${n}:${String(r).padStart(2,"0")}:${String(o).padStart(2,"0")}`:`${r}:${String(o).padStart(2,"0")}`}function pe(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function De(e){return typeof e!="object"||e===null?!1:"status"in e&&e.status===404||"statusCode"in e&&e.statusCode===404||"message"in e&&typeof e.message=="string"&&/^404(?:\b|$)/.test(e.message)}var be=50,Ot=4,$e=e=>e.replace(/-/g,"").toLowerCase(),Q={item:null,orphaned:!1,loadFailed:!0};async function Ue(e,t){let n=0,r=async()=>{for(let o=e[n++];o!==void 0;o=e[n++])await t(o)};await Promise.all(Array.from({length:Math.min(Ot,e.length)},r))}async function Ke(e,t,n){let r=new Map,o=t.getCurrentUserId(),i=[...new Set(n)];if(!o)return new Map(i.map(l=>[l,Q]));let a=i.filter(l=>(l||r.set(l,{item:null,orphaned:!0,loadFailed:!1}),!!l)),d=[],s=_(e),h=Array.from({length:Math.ceil(a.length/be)},(l,u)=>a.slice(u*be,(u+1)*be));return await Ue(h,async l=>{if(!s()){for(let u of l)r.set(u,Q);return}try{let u=new Map(V(await t.ajax({type:"GET",url:t.getUrl("/Items",{userId:o,Ids:l.join(",")}),dataType:"json"})).map(c=>[$e(c.Id),c]));for(let c of l){let f=u.get($e(c));f?r.set(c,{item:f,orphaned:!1,loadFailed:!1}):d.push(c)}}catch(u){console.warn(`Failed to fetch ${l.length} items:`,u);for(let c of l)r.set(c,{...Q,error:u})}}),await Ue(d,async l=>{if(!s()){r.set(l,Q);return}try{r.set(l,{item:ee(await(e.helpers?.getItemCached?e.helpers.getItemCached(l,{userId:o}):t.getItem(o,l))),orphaned:!1,loadFailed:!1})}catch(u){console.warn(`Failed to fetch item ${l}:`,u),r.set(l,De(u)?{item:null,orphaned:!0,loadFailed:!1}:{...Q,error:u})}}),r}function qe(e,t,n,r){let o="\u{1FABC} Jellyfin Enhanced: Bookmarks:",i=Re(e,t,r),a=()=>e.userConfig?.bookmark?.bookmarks??{},d=null,s=()=>{d=null};function h(b){let p=d;return p&&p.itemId===b&&p.owner===e.userConfig&&p.epoch===(e.session?.getEpoch()??0)?p.data:null}async function l(b){let p=e.userConfig,x=e.session?e.session.getEpoch():0;(!d||d.owner!==p||d.epoch!==x||d.itemId!==b)&&(d={owner:p,epoch:x,itemId:b,data:null,pending:null});let w=d;if(w.itemId===b&&w.data)return w.data;if(w.pending&&w.itemId===b)return w.pending;let M=(async()=>{try{let g=t().getCurrentUserId?.();if(!g)return null;let E=V(await W(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:b,Fields:"ProviderIds,Type,Name,SeriesId,ParentIndexNumber,IndexNumber"}),dataType:"json"})));if(e.userConfig!==p||e.session&&!e.session.isCurrent(x))return null;let m=E[0];if(!m)return null;let y=m;if((m.Type==="Season"||m.Type==="Episode")&&m.SeriesId)try{let K=V(await W(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:m.SeriesId,Fields:"ProviderIds,Type,Name"}),dataType:"json"})))[0];K&&(y={...m,ProviderIds:{...m.ProviderIds||{},Tmdb:K.ProviderIds?.Tmdb||m.ProviderIds?.Tmdb,Tvdb:m.ProviderIds?.Tvdb||K.ProviderIds?.Tvdb}})}catch(R){console.warn(`${o} Failed to fetch series info:`,R)}let O=y.ProviderIds?.Tmdb||null,I=y.ProviderIds?.Tvdb||null,C=m.Type==="Movie"?"movie":m.Type==="Series"||m.Type==="Episode"||m.Type==="Season"?"tv":(m.Type||"").toString().toLowerCase(),H=m.Type==="Episode"?m.ParentIndexNumber??null:null,S=m.Type==="Episode"?m.IndexNumber??null:null,P={itemId:m.Id,tmdbId:O,tvdbId:I,mediaType:C,name:m.Name||"",type:m.Type,seasonNumber:H,episodeNumber:S};return e.userConfig!==p||e.session&&!e.session.isCurrent(x)?null:(w.data=P,P)}catch(g){return console.warn(`${o} Error fetching item details:`,g),null}finally{w.pending=null}})();return w.itemId=b,w.pending=M,M}function u(){return`bm_${Date.now()}_${Math.random().toString(36).substr(2,9)}`}function c(b,p,x,w=null,M=null,g=null){let E=a(),m=[],y=[],O=M!==null;for(let[S,P]of Object.entries(E))if(!(typeof P!="object"||P===null)){if(P.itemId===b){m.push({...P,id:S,exactMatch:!0});continue}if(!(g&&P.mediaType&&pe(P.mediaType)!==pe(g))&&!(O&&P.episodeNumber!=null&&!(P.episodeNumber===M&&(P.seasonNumber??null)===(w??null)))){if(p&&P.tmdbId===p){y.push({...P,id:S,exactMatch:!1});continue}x&&P.tvdbId===x&&y.push({...P,id:S,exactMatch:!1})}}let I=S=>m.some(P=>!!P.syncedFrom&&P.syncedFrom===S.itemId||!!P.createdAt&&P.createdAt===S.createdAt||P.timestamp===S.timestamp&&(P.label||"")===(S.label||"")),C=[...m,...y.filter(S=>!I(S))],H=m.length===0&&y.length>0;return{bookmarks:C,hasIdMismatch:H,exactMatches:m,providerMatches:y}}async function f(b,p="",x=n()?.itemId??null){if(!Number.isFinite(b)||b<0)throw new Error("Invalid bookmark timestamp");if(!x)return e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0}),null;let w=u(),M=new Date().toISOString(),g=h(x);try{return await i({reason:"add",operations:()=>[$("create",w,{itemId:g?.itemId||x,tmdbId:g?.tmdbId||"",tvdbId:g?.tvdbId||"",mediaType:g?.mediaType||"",name:g?.name||"",timestamp:b,label:p||"",createdAt:M,updatedAt:M,syncedFrom:"",seasonNumber:g?.seasonNumber??null,episodeNumber:g?.episodeNumber??null})],before:g?void 0:async()=>{if(g=await l(x),!g)throw new Error("No details of the item")},result:E=>T(E,w),nothing:()=>null,failure:()=>g?"toast_bookmark_save_failed":"toast_bookmark_fetch_failed"})}catch(E){if(!g)return null;throw console.error(`${o} Failed to save bookmark:`,E),E}}function T(b,p){let x=b[p];return x?{...x,id:p}:null}async function A(b,p){if(p.timestamp!==void 0&&(!Number.isFinite(p.timestamp)||p.timestamp<0))return!1;try{return await i({reason:"update",operations:x=>{let w=x[b];return w?[$("edit",b,p,w.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_save_failed"})}catch(x){return console.error(`${o} Failed to update bookmark:`,x),!1}}async function k(b){try{return await i({reason:"delete",operations:p=>{let x=p[b];return x?[$("delete",b,void 0,x.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_delete_failed"})}catch(p){return console.error(`${o} Failed to delete bookmark:`,p),!1}}async function j(){try{return await i({reason:"delete-all",operations:()=>[$("delete-all")],result:()=>!0,nothing:()=>!1,failure:()=>"bookmark_delete_failed"})}catch(b){throw console.error(`${o} Failed to delete all bookmarks:`,b),b}}async function L(b,p,x=0,{replaceOriginals:w=!1,complete:M,failure:g="bookmark_merge_failed"}={}){if(!Number.isFinite(x))throw new Error("Invalid bookmark offset");if(b.some(y=>!y.id))throw new Error("Stored bookmark identity required for copying");let E=b.map(({id:y,itemId:O})=>({id:y,itemId:O,copyId:u()})),m=p;try{return await i({reason:"sync",operations:y=>E.map(({id:O,itemId:I,copyId:C})=>{let H=y[O];if(!H||H.itemId!==I)throw new Error("Bookmark selection changed before sync");if(!Number.isFinite(H.timestamp)||!Number.isFinite(H.timestamp+x))throw new Error("Invalid bookmark offset");return{...$(w?"replace":"copy",C,{itemId:m.itemId,tmdbId:m.tmdbId??null,tvdbId:m.tvdbId??null,mediaType:m.mediaType??"",name:m.name??"",seasonNumber:m.seasonNumber??null,episodeNumber:m.episodeNumber??null},I),SourceId:O,Offset:x}}),before:M&&(async()=>{m=await M()}),result:y=>E.flatMap(({copyId:O})=>T(y,O)??[]),nothing:y=>{if(y)throw new Error("Bookmark owner changed before sync");return[]},failure:()=>g})}catch(y){throw console.error(`${o} Failed to sync bookmarks:`,y),y}}async function F(b,p){if(!Number.isFinite(p))throw new Error("Invalid offset");let x=b.map(({id:w,itemId:M})=>({id:w,itemId:M}));return i({reason:"offset",operations:w=>x.flatMap(({id:M,itemId:g})=>{let E=w[M];if(!E||E.itemId!==g||!Number.isFinite(E.timestamp))return[];if(!Number.isFinite(E.timestamp+p))throw new Error("Invalid bookmark offset");return[{...$("offset",M,void 0,g),Offset:p}]}),result:(w,M)=>M.length,nothing:w=>{if(w)throw new Error("Bookmark owner changed before offset adjustment");return 0},failure:()=>"bookmark_offset_failed"})}async function v(){let b=e.userConfig,p=_(e),x=b?.bookmark?.bookmarks||{},w=Object.entries(x).filter(([,g])=>g?.mediaType==="tv"&&g.itemId&&g.episodeNumber==null);if(w.length===0)return;let M=[];for(let[g,E]of w){if(!p())return;try{let m=await l(E.itemId);if(!p())return;m?.episodeNumber!=null&&M.push([g,E.itemId,m])}catch{}}if(M.length!==0)try{let g=await i({operations:E=>M.flatMap(([m,y,O])=>{let I=E[m];return I&&I.itemId===y&&I.episodeNumber==null?[$("backfill",m,{seasonNumber:O.seasonNumber,episodeNumber:O.episodeNumber,...O.tvdbId?{tvdbId:O.tvdbId}:{}},y)]:[]}),result:(E,m)=>m.length,nothing:()=>0});g&&console.log(`${o} Backfilled episode metadata for ${g} bookmark(s)`)}catch(g){console.warn(`${o} Failed to save backfilled episode metadata:`,g)}}async function B(){let b=_(e),p=new Set(Object.values(a()).flatMap(y=>y?.itemId||[]));if(!t().getCurrentUserId?.())return{cleaned:0,errors:0};let x=await Ke(e,t(),p);if(!b())return{cleaned:0,errors:0};let w=[...x.values()].filter(y=>y.loadFailed).length,M=y=>!!y&&x.get(y)?.orphaned===!0,g=Object.entries(a()).flatMap(([y,O])=>M(O?.itemId)?[y]:[]),E=0,m=!1;try{E=await i({reason:"delete",operations:y=>g.flatMap(O=>{let I=y[O]?.itemId;return M(I)?[$("delete",O,void 0,I)]:[]}),result:(y,O)=>O.length,nothing:()=>0,failure:()=>"bookmark_cleanup_failed"})}catch(y){console.error(`${o} Failed to delete bookmarks of missing items:`,y),w+=g.length,m=!0}return console.log(`${o} Cleanup: ${E} orphaned bookmarks removed, ${w} errors`),{cleaned:E,errors:w,...m?{told:m}:{}}}return{addBookmark:f,updateBookmark:A,deleteBookmark:k,deleteAllBookmarks:j,syncBookmarks:L,backfillEpisodeMetadata:v,cleanupOrphanedBookmarks:B,findBookmarksForItem:c,fetchItemDetails:l,forgetItemDetails:s,knownDetails:h,formatTimestamp:Y,adjustOffsets:F}}function Ve(){return Array.from(document.querySelectorAll("#videoOsdPage")).find(e=>!e.classList.contains("hide"))||null}function N(e){let t=Ve();return t?t.querySelector(e):document.getElementById("videoOsdPage")?null:document.querySelector(e)}function ze(e){let t=".btnVideoOsdSettings";return e.some(n=>Array.from(n.addedNodes).some(r=>r instanceof Element&&(r.matches(t)||!!r.querySelector(t))))}var We=()=>N(".videoOsdBottom .btnUserRating[data-id]")?.dataset.id||null,Ht=e=>e.replace(/\p{Nd}/gu,t=>{let n=t.codePointAt(0)??0,r=n;for(;/\p{Nd}/u.test(String.fromCodePoint(r-1));)r--;return String((n-r)%10)});function ge(e){let t=Ht(String(e??"")).replace(/\s+/g,""),n=/^(-)?(\d+(?::\d{1,2}){1,2})$/.exec(t);if(!n||!n[2])return null;let r=n[2].split(":").reduce((o,i)=>o*60+Number(i),0);return n[1]?-r:r}function Ge(){let e=N(".osdPositionText");if(!e||e.classList.contains("hide"))return null;let t=ge(e.textContent);return t!==null&&t>=0?t:null}function ne(){let e=N(".osdDurationText");if(!e||e.classList.contains("hide"))return null;let t=ge(e.textContent);if(t===null)return null;if(t>=0)return t>0?t:null;let n=Ge();return n===null?null:n-t}function At(){if(ne()===null)return null;let e=N(".btnUserRating[data-id]");return e&&e.getAttribute("data-id")||""}function Ft(e,t){return!!e&&!!t&&e.key===t.key&&Math.abs(e.duration-t.duration)<=3}function Nt(){let e=N(".btnPause .material-icons");return e?e.classList.contains("play_arrow")?!0:e.classList.contains("pause")?!1:null:null}function Ye(e){let t=N(".osdPositionSlider");return!t||t.disabled||!Number.isFinite(e)||ne()===null?!1:(t.value=String(Math.min(100,Math.max(0,e))),t.dispatchEvent(new Event("change",{bubbles:!0})),!0)}function _t(e){let t=N(".osdPositionSlider"),n=ne();return!t||t.disabled||!n||!Number.isFinite(e)?!1:Ye(Math.max(0,e)/n*100)}var X={activeOsdPage:Ve,parseRunningTime:ge,positionSeconds:Ge,durationSeconds:ne,itemKey:At,sameItem:Ft,isPaused:Nt,seekTo:_t,seekToPercent:Ye};function oe(e){return(e||"").match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/)?.[1]??null}function Qe(e){try{let t=e.indexOf("?");if(t===-1||e.substring(0,t).toLowerCase().endsWith(".m3u8"))return 0;let n=0;for(let[r,o]of new URLSearchParams(e.substring(t+1))){let i=r.toLowerCase();if((i==="static"||i==="copytimestamps")&&String(o).toLowerCase()==="true")return 0;if(i==="starttimeticks"){let a=parseInt(o,10);Number.isFinite(a)&&a>0&&(n=a)}}return n}catch(t){return console.warn("\u{1FABC} Jellyfin Enhanced: auto-skip offset parse failed",t),0}}var Rt=1e7;function Xe({manager:e}){function t(){let n=e();return n?.syncPlayEnabled===!0?n:null}return{active:()=>t()!==null,seek(n,r){let o=t();return o?.seek(Math.round(r*Rt)+Qe(n.currentSrc||n.src||"")),o!==null},play(){let n=t();return n?.unpause(),n!==null}}}var Z=e=>e!==null&&typeof e=="object";function Ze(e){let t;return(n,r)=>{try{t||window.webpackChunk?.push([[e],{},i=>{t=i}]);for(let[i,a]of Object.entries(t?.m??{})){if(!String(a).includes(n))continue;let d=Object.values(t?.(i)??{}).find(r);if(d)return d}}catch{}return null}}var Dt=e=>Z(e)&&typeof e.seek=="function"&&typeof e.unpause=="function",$t=2;function Ut(e,{duration:t,currentSrc:n,src:r}){let o=oe(n||r||"");if(o)return ye(o)===ye(e.Id);let i=e.RunTimeTicks;return typeof i!="number"||!i||!Number.isFinite(t)||Math.abs(i/1e7-t)<=$t}var ye=e=>String(e).replace(/-/g,"").toLowerCase();function Je(e){let t=Ze(e),n;function r(){return n===void 0&&(n=t("seekRelative=",Dt)),n}function o(i){let a=r(),d=a?.getCurrentPlayer?.();if(!a||!Z(d)||d.isLocalPlayer!==!0)return null;let s=a.currentItem?.(d),h=a.currentMediaSource?.(d);if(!Z(s)||!Z(h)||!a.setAudioStreamIndex||!a.setSubtitleStreamIndex||i&&!Ut(s,i))return null;let l=a.playMethod?.(d)==="Transcode",u=d.canSetAudioStreamIndex;return{item:s,source:h,transcoded:l,itemId:ye(s.Id),audioIsInStream:l||typeof u!="function"||!u.call(d),track(c){let f=c==="audio"?a.getAudioStreamIndex?.(d):a.getSubtitleStreamIndex?.(d);return typeof f=="number"?f:-1},choose(c,f){c==="audio"?a.setAudioStreamIndex?.(f,d):a.setSubtitleStreamIndex?.(f,d)}}}return{manager:r,playing:o}}var Kt=Je("je-bookmarks-group"),qt=Xe(Kt),U=()=>document.querySelector(".videoPlayerContainer video");function J(){let e=U(),t=oe(e?.currentSrc||e?.src||"");return t?t.replace(/-/g,"").toLowerCase():We()}function et(e){return e?e.currentTime||0:X.positionSeconds()}function re(e){return e?e.duration:X.durationSeconds()}function ie(e,t){return e?(qt.seek(e,t)||(e.currentTime=t),!0):X.seekTo(t)}function tt(){let e=U();if(e)return`${e.currentSrc||e.src||window.location.href}|${J()??""}`;let t=X.itemKey();return t===null?null:`${window.location.href}|${t}`}var we=3e4,he=()=>document.querySelectorAll(".je-bookmark-marker").forEach(e=>e.remove());function nt(){let e=N(".videoOsdBottom")?.querySelector('.osdPositionSlider, .sliderBubble, .mdl-slider, input[type="range"]');return e?.closest(".osdPositionSliderContainer, .sliderContainer")||e?.parentElement||null}function ot(e){let t=re(e);return t&&Number.isFinite(t)?t:null}function rt(e,t){return function(r,o){let i=t.current(),a=nt(),d=ot(r);return!a||d===null?!1:(window.getComputedStyle(a).position==="static"&&(a.style.position="relative"),a.querySelectorAll(".je-bookmark-marker").forEach(s=>s.remove()),o.forEach(s=>{if(!Number.isFinite(s.timestamp)||s.timestamp<0)return;let h=s.timestamp/d*100,l=s.exactMatch?"#00d4ff":"#ffa500",u=document.createElement("div");u.className="je-bookmark-marker",u.style.cssText=`
        position: absolute;
        left: ${h}%;
        bottom: 0%;
        transform: translate(-50%, -50%);
        z-index: 1000;
        pointer-events: all;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
      `;let c=document.createElement("span");c.className="material-icons",c.setAttribute("aria-hidden","true"),c.textContent="location_pin",c.style.cssText=`
        font-size: 24px;
        color: ${l};
        filter: drop-shadow(0 2px 4px rgba(0,0,0,0.8));
        pointer-events: none;
      `,u.appendChild(c);let f=s.label||e.t("bookmark_no_label"),T=s.exactMatch?"":` ${e.t("bookmark_file_changed")}`;u.title=`${f} - ${Y(s.timestamp)}${T}`,u.addEventListener("click",A=>{!i()||r&&!r.isConnected||(A.stopPropagation(),ie(U()||r,s.timestamp)&&e.toast(`${e.t("toast_jumped_to_bookmark")}: ${Y(s.timestamp)}`,2e3))}),a.appendChild(u)}),!0)}}function it(e,t){let n=null,r="waiting",o=0,i=()=>{n=null,r="waiting",o=0};function a(){let d=tt();if(d!==n&&(n!==null&&he(),i(),n=d),n===null||r!=="waiting"||performance.now()<o||!J()||!nt()||ot(U())===null)return;r="drawing";let s=n;e().catch(()=>!1).then(h=>{n!==s||r!=="drawing"||(r=h?"drawn":"waiting",!h&&(o=performance.now()+we,t()))})}return{inject:a,reset:i}}function at(e,t,n=new Map){let r=new Map;for(let a of t){let d=a.key;for(;r.has(d);)d+="+";let s=n.get(d);s&&a.touch?.(s),r.set(d,s??a.make())}let o=new Set(r.values());for(let a of[...e.childNodes])o.has(a)||a.remove();let i=e.firstChild;for(let a of o)a===i?i=i.nextSibling:e.insertBefore(a,i);return r}var ve="data-row",G=e=>document.importNode(e,!0),st=e=>`${e.tagName}.${e.classList[0]??""}`;function Vt(e,t,n){for(let{name:r,value:o}of n.attributes)if(t.getAttribute(r)!==o){if(r==="class"){for(let i of t.classList)n.classList.contains(i)||e.classList.remove(i);e.classList.add(...n.classList)}else e.setAttribute(r,o);r==="value"&&e instanceof HTMLInputElement&&e.value!==o&&(e.value=o)}for(let{name:r}of[...t.attributes])n.hasAttribute(r)||e.removeAttribute(r)}var lt=e=>e.firstElementChild?.hasAttribute(ve)??null;function zt(e,t,n){let r=new Map,o=new Map;[...t.children].forEach((i,a)=>{let d=e.children[a],s=i.getAttribute(ve)??"";d instanceof HTMLElement&&(r.set(s,i),o.set(s,d))}),at(e,[...n.children].map(i=>{let a=i.getAttribute(ve)??"";return{key:a,make:()=>G(i),touch:d=>{let s=r.get(a);s&&xe(d,s,i)}}}),o)}function xe(e,t,n){if(t.isEqualNode(n))return e;if(st(t)!==st(n)||n.tagName==="IMG"){let s=G(n);return e.replaceWith(s),s}Vt(e,t,n);let r=lt(t),o=lt(n);if(r&&o===!1)return e.replaceChildren(...[...n.childNodes].map(G)),e;if(r||r===null&&o)return zt(e,t,n),e;let i=[...t.childNodes],a=[...n.childNodes],d=[...e.childNodes];a.forEach((s,h)=>{let l=i[h],u=d[h];!l||!u?e.insertBefore(G(s),d[i.length]??null):l instanceof Element&&s instanceof Element&&u instanceof Element?xe(u,l,s):l.isEqualNode(s)||u.replaceWith(G(s))});for(let s of d.slice(a.length,i.length))s.remove();return e}function dt(e,t,n){let r=t.firstElementChild;if(!r)throw new Error("Nothing to draw");return{html:e,parsed:r,live:n?xe(n.live,n.parsed,r):G(r)}}function q(e,t){let n=e.querySelector(t);if(!n)throw new Error("Missing bookmark control: "+t);return n}var Wt=400;function ct(){let e=-1/0;return()=>{let t=performance.now(),n=t-e>=Wt;return e=t,n}}var ut=`.je-bm-player-modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0,0,0,0.85);
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
}
.je-bm-player-modal-container {
  background: #181818;
  border-radius: 12px;
  max-width: 700px;
  width: 90%;
  max-height: 85vh;
  padding: 24px;
  position: relative;
  box-shadow: 0 8px 32px rgba(0,0,0,0.8);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
@media (max-width: 600px) {
  .je-bm-player-modal-container {
    padding: 16px;
    max-height: 90vh;
    width: 95%;
  }
}
.je-bookmark-modal-close {
  position: absolute;
  top: 16px;
  right: 16px;
  background: transparent;
  border: none;
  color: #fff;
  font-size: 32px;
  cursor: pointer;
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: background 0.2s;
}
.je-bookmark-modal-close:hover {
  background: rgba(255,255,255,0.1);
}
.layout-tv .je-bm-player-modal-container button:focus { outline: 3px solid #fff; outline-offset: 2px; }
.je-bookmark-modal-actions {
  display: flex;
  gap: 12px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid rgba(255,255,255,0.08);
  justify-content: flex-end;
  flex-shrink: 0;
}
.je-bookmark-btn-submit,
.je-bookmark-btn-cancel {
  padding: 12px 24px;
  border: none;
  border-radius: 6px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}
.je-bookmark-btn-submit {
  background: #00a86b;
  color: #fff;
}
.je-bookmark-btn-submit:hover {
  background: #00c47a;
}
.je-bookmark-btn-cancel {
  display: flex;
  align-items: center;
  gap: 6px;
  background: rgba(255,255,255,0.1);
  color: #fff;
}
.je-bookmark-btn-cancel:hover {
  background: rgba(255,255,255,0.15);
}
.je-bookmark-modal {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}
.je-bookmark-hero { padding: 0 0 20px 0; border-bottom: 1px solid rgba(255,255,255,0.1); margin-bottom: 20px; }
.je-bookmark-hero-title { font-size: 20px; font-weight: 600; color: #fff; margin: 0 0 6px 0; }
.je-bookmark-hero-subtitle { font-size: 14px; color: #888; margin: 0; min-height: 1.5em; }

.je-bookmark-form-grid { display: grid; gap: 20px; }
.je-bookmark-input-group { position: relative; }
.je-bookmark-input-group label {
  display: block;
  margin-bottom: 8px;
  font-weight: 600;
  color: #e0e0e0;
  font-size: 13px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.je-bookmark-input, .je-bookmark-textarea {
  width: 100%;
  padding: 12px 16px;
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 6px;
  background: rgba(255,255,255,0.05);
  color: #fff;
  font-family: inherit;
  font-size: 15px;
  transition: all 0.2s;
  box-sizing: border-box;
}
.je-bookmark-input:focus, .je-bookmark-textarea:focus {
  outline: none;
  border-color: rgba(255,255,255,0.3);
  background: rgba(255,255,255,0.08);
}
.je-bookmark-input[readonly] {
  background: rgba(0,0,0,0.2);
  cursor: not-allowed;
  border-color: rgba(255,255,255,0.1);
}
.je-bookmark-textarea {
  resize: vertical;
  min-height: 80px;
  font-family: inherit;
}

.je-bookmark-list {
  margin-top: 28px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 8px;
}
@media (max-width: 600px) {
  .je-bookmark-list {
    max-height: 150px;
    margin-top: 16px;
  }
}
.je-bookmark-list::-webkit-scrollbar {
  width: 8px;
}
.je-bookmark-list::-webkit-scrollbar-track {
  background: rgba(255,255,255,0.05);
  border-radius: 4px;
}
.je-bookmark-list::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.2);
  border-radius: 4px;
}
.je-bookmark-list::-webkit-scrollbar-thumb:hover {
  background: rgba(255,255,255,0.3);
}
.je-bookmark-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255,255,255,0.1);
}
.je-bookmark-list-title {
  font-size: 13px;
  font-weight: 600;
  color: #aaa;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.je-bookmark-list-count {
  background: rgba(255,255,255,0.1);
  color: #fff;
  padding: 4px 12px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
}

.je-bookmark-item {
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 8px;
    margin-bottom: 10px;
    transition: all 0.2s;
    flex-wrap: wrap;
    flex-direction: row;
    align-items: center;
    box-shadow: 0 6px 12px rgba(0,0,0,0.35);
    overflow: hidden;
}

.je-bookmark-item:hover {
  background: rgba(255,255,255,0.08);
  border-color: rgba(255,255,255,0.2);
}
.je-bookmark-item-marker {
  width: 3px;
  background: rgba(255,255,255,0.3);
  border-radius: 2px;
  flex-shrink: 0;
}
.je-bookmark-item-content { flex: 1; min-width: 0; }
.je-bookmark-item-time {
  font-weight: 600;
  color: #fff;
  font-size: 15px;
  margin-bottom: 4px;
}
.je-bookmark-item-label {
  font-size: 14px;
  color: #ccc;
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.je-bookmark-item-warning {
  color: #ffa500;
  font-size: 12px;
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 4px;
}
.je-bookmark-item-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.je-bookmark-btn {
  padding: 8px;
  font-size: 20px;
  border-radius: 50%;
  cursor: pointer;
  border: none;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
}
.je-bookmark-btn:hover {
  opacity: 0.9;
  color: #fff;
}
.je-bookmark-btn-jump:hover {
  background: #00a86b;
}
.je-bookmark-btn-delete:hover {
  background: #b60505;
}

.je-bookmark-empty {
  text-align: center;
  padding: 40px 20px;
  color: #888;
  font-size: 14px;
}
.je-bookmark-empty-icon {
  font-size: 48px;
  margin-bottom: 12px;
  opacity: 0.5;
}
`;var Yt=["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"];function mt(e,t,n,r){let{escapeHtml:o}=e,i=ct(),a=null;async function d(l="add",u=null){s(l,u,null)}function s(l,u,c){let f=l==="edit"?u:null;if(a?.element.isConnected){if(a.edits===(f?.id??null)){q(a.element,"#bookmark-label").focus();return}a.close()}let T=t.current(),A=U(),k=c?.timestamp??et(A);if(l==="add"&&k===null){e.toast(e.t("toast_player_unsupported"),3e3);return}let j=r()?.itemId;if(!j){e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0});return}let L=f?f.timestamp:k??0,F=f?e.t("bookmark_edit_title"):e.t(l==="view"?"bookmark_existing_title":"bookmark_add_title"),v=document.createElement("div");v.className="je-bm-player-modal-overlay",v.innerHTML=`
      <div class="je-bm-player-modal-container">
        <button class="je-bookmark-modal-close" aria-label="${o(e.t("awards_close"))}">\xD7</button>
        <div class="je-bookmark-modal">
          <div class="je-bookmark-hero">
            <div class="je-bookmark-hero-title" role="heading" aria-level="2">
              <span>${o(F)}</span>
            </div>
            <div class="je-bookmark-hero-subtitle"></div>
          </div>
          <div class="je-bookmark-form-grid">
            <div class="je-bookmark-input-group">
              <label for="bookmark-time">${e.t("bookmark_time_label")}</label>
              <input
                type="text"
                id="bookmark-time"
                class="je-bookmark-input"
                value="${o(n.formatTimestamp(L))}"
                readonly>
            </div>
            <div class="je-bookmark-input-group">
              <label for="bookmark-label">${e.t("bookmark_label_label")}</label>
              <input
                type="text"
                id="bookmark-label"
                class="je-bookmark-input"
                placeholder="${o(e.t("bookmark_label_placeholder"))}"
                value="${o(c?.label??f?.label)}"
                maxlength="100">
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-submit">${f?e.t("bookmark_save"):e.t("bookmark_add")}</button>
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${o(e.t("remove_confirm_cancel"))}</span>
          </button>
        </div>
      </div>
    `,v.setAttribute("aria-label",F);let B=document.createElement("style");B.textContent=ut,v.prepend(B);for(let I of["keydown","keyup","keypress","wheel","command"])v.addEventListener(I,C=>C.stopPropagation(),{passive:!0});v.addEventListener("keydown",I=>{let C=Yt[I.keyCode-37];if(!C||!e.core?.ui?.isTvLayout?.())return;let H=new KeyboardEvent("keydown",{key:C,code:C,cancelable:!0});window.dispatchEvent(H),H.defaultPrevented&&I.preventDefault()});let b=q(v,".je-bookmark-modal"),p=q(v,"#bookmark-label"),x=[],w;function M(){let I=n.knownDetails(j??"");q(v,".je-bookmark-hero-subtitle").textContent=I?I.name||e.t("requests_unknown"):"";let{bookmarks:C}=I?n.findBookmarksForItem(I.itemId,I.tmdbId,I.tvdbId,I.seasonNumber,I.episodeNumber,I.mediaType):n.findBookmarksForItem(j??"");x=C.sort((R,K)=>R.timestamp-K.timestamp);let H=document.createElement("template"),S=h(x),P=v.contains(document.activeElement);H.innerHTML=S,w=dt(S,H.content,w),w.live.parentElement!==b&&b.appendChild(w.live),P&&!v.contains(document.activeElement)&&p.focus()}M(),document.body.appendChild(v);let g=()=>{if(f&&!e.userConfig?.bookmark?.bookmarks[f.id]){E();return}M(),y()};document.addEventListener("je-bookmarks-updated",g);let E=t.modal(v,()=>{document.removeEventListener("je-bookmarks-updated",g),a?.element===v&&(a=null)});a={element:v,close:E,edits:f?.id??null};let m=()=>T()&&a?.element===v,y=()=>{n.knownDetails(j)||n.fetchItemDetails(j).then(I=>{I&&m()&&M()})};p.focus(),y(),q(v,".je-bookmark-modal-close").addEventListener("click",E),q(v,".je-bookmark-btn-cancel").addEventListener("click",E),q(v,".je-bookmark-btn-submit").addEventListener("click",()=>{m()&&O({itemId:j,timestamp:L,label:p.value.trim()})});async function O(I){E();let C=await(f?n.updateBookmark(f.id,{label:I.label}):n.addBookmark(I.timestamp,I.label,I.itemId).catch(()=>null));if(T()){if(C){e.toast(e.t("toast_bookmark_updated"),2e3);return}if(f&&(C===null||!e.userConfig?.bookmark?.bookmarks[f.id])){e.toast(e.t("bookmark_gone"),4e3,{failed:!0});return}!document.querySelector("[data-je-window]")&&r()?.itemId===I.itemId&&s(l,u,I)}}b.addEventListener("click",I=>{let C=I.target instanceof Element?I.target.closest(".je-bookmark-btn[data-bookmark-id]"):null,H=C&&x.find(S=>S.id===C.dataset.bookmarkId);if(!(!H||!m()))if(C.classList.contains("je-bookmark-btn-delete")){if(!i())return;n.deleteBookmark(H.id).then(S=>{S&&T()&&e.toast(e.t("toast_bookmark_deleted"),2e3)})}else ie(U()||A,H.timestamp)&&(e.toast(`${e.t("toast_jumped_to_bookmark")}: ${o(n.formatTimestamp(H.timestamp))}`,2e3),E())})}function h(l){return l.length?`<div class="je-bookmark-list">
      <div class="je-bookmark-list-header">
        <div class="je-bookmark-list-title">${e.t("bookmark_existing_title")}</div>
        <div class="je-bookmark-list-count">${Number(l.length)}</div>
      </div>
      <div>${l.map(u=>`
        <div class="je-bookmark-item" data-row="${o(u.id)}">
          <div class="je-bookmark-item-marker"></div>
          <div class="je-bookmark-item-content">
            <div class="je-bookmark-item-time">${o(n.formatTimestamp(u.timestamp))}</div>
            ${u.label?`<div class="je-bookmark-item-label">${o(u.label)}</div>`:""}
            ${u.exactMatch?"":`<div class="je-bookmark-item-warning">${e.t("bookmark_file_changed")}</div>`}
          </div>
          <div class="je-bookmark-item-actions">
            <button class="je-bookmark-btn je-bookmark-btn-jump" data-bookmark-id="${o(u.id)}" title="${o(e.t("bookmark_jump"))}">
              <span class="material-icons" aria-hidden="true">forward</span>
            </button>
            <button class="je-bookmark-btn je-bookmark-btn-delete" data-bookmark-id="${o(u.id)}" title="${o(e.t("bookmark_delete_confirm"))}">
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </div>
        </div>`).join("")}</div>
    </div>`:`<div class="je-bookmark-empty"><div>${e.t("bookmark_none")}</div></div>`}return d}function ft(e,t){let r=document.createElement.call(document,e,t);return r.getAttribute("is")!==t&&r.setAttribute("is",t),r}var{ctx:z,getApi:Qt}=le();function Xt(e){let t=fe(z,"bookmarks");if(!e.pluginConfig?.BookmarksEnabled){console.log("\u{1FABC} Jellyfin Enhanced: Bookmarks feature is disabled");return}let n="\u{1FABC} Jellyfin Enhanced: Bookmarks:";function r(){let v=J();return v||console.debug(`${n} No item ID found`),v?{itemId:v}:null}let o=qe(e,Qt,r,t.keep),{addBookmark:i,updateBookmark:a,deleteBookmark:d,deleteAllBookmarks:s,syncBookmarks:h,backfillEpisodeMetadata:l,cleanupOrphanedBookmarks:u,findBookmarksForItem:c,fetchItemDetails:f,formatTimestamp:T,adjustOffsets:A}=o;t.listen(window,"je:spoiler-state-changed",o.forgetItemDetails);let k=mt(e,t,o,r),j=rt(e,t);async function L(){let v=t.current(),B=U();if(!B&&re(null)===null)return!1;let b=r();if(!b)return!1;let p=await f(b.itemId);if(!v()||r()?.itemId!==b.itemId)return!1;if(!p)return console.log(`${n} Failed to fetch item details`),!1;let{bookmarks:x}=c(p.itemId,p.tmdbId,p.tvdbId,p.seasonNumber,p.episodeNumber,p.mediaType);return document.querySelector(".videoPlayerContainer video")!==B?!1:j(B,x)}t.listen(document,"je-bookmarks-updated",()=>{L()}),z.own.bookmarks={add:i,update:a,delete:d,deleteAll:s,findForItem:c,showModal:k,updateMarkers:L,formatTimestamp:T,syncBookmarks:h,itemDetails:f,cleanupOrphaned:u,backfillEpisodeMetadata:l,adjustOffsets:A};function F(){if(N("#jeBookmarkBtn"))return;let v=N(".videoOsdBottom .buttons.focuscontainer-x");if(!v)return;let B=v.querySelector(".btnVideoOsdSettings");if(!B)return;let b=ft("button","paper-icon-button-light");b.id="jeBookmarkBtn",b.classList.add("autoSize","paper-icon-button-light"),b.title=e.t("shortcut_BookmarkCurrentTime"),b.innerHTML='<span class="largePaperIconButton material-icons" aria-hidden="true">bookmark_add</span>',b.onclick=p=>{p.stopPropagation(),k("add")},B.parentElement?.insertBefore(b,B),console.log(`${n} \u2713 Added OSD bookmark button`)}z.own.initializeBookmarks=(function(){let v=!1,B=[];return Oe(e,{name:"bookmarks-player",config:["BookmarksEnabled"],words:!0,enabled:()=>!!e.pluginConfig?.BookmarksEnabled,start(p){return b(),p(()=>{z.own.cleanupBookmarks?.()}),x=>{let w=x.words&&N("#jeBookmarkBtn");w&&(w.title=e.t("shortcut_BookmarkCurrentTime"))}}});function b(){if(v){console.log(`${n} Already initialized, skipping...`);return}v=!0,console.log(`${n} Initializing enhanced bookmarks...`);let p=null,x=()=>{p!==e.userConfig&&(p=e.userConfig,l().catch(S=>console.warn(`${n} Backfill failed:`,S)))};x(),document.addEventListener("je:user-data-loaded",x),B.push(()=>document.removeEventListener("je:user-data-loaded",x));let w=it(L,()=>m()),M="je-bookmarks-osd";function g(S,P){let R,K=()=>{R!==void 0&&window.clearTimeout(R),R=void 0};return B.push(K),(...kt)=>{K();let pt=t.current();R=window.setTimeout(()=>{R=void 0,v&&pt()&&S(...kt)},P)}}let E=g(()=>{!e.isVideoPage()||!N(".videoOsdBottom")||(F(),w.inject())},200),m=g(E,we),y=e.helpers.onBodyMutation("je-bookmarks-button",S=>{e.isVideoPage()&&ze(S)&&F()},{priority:1,outsideCards:!0});B.push(()=>y.unsubscribe());function O(){if(!e.isVideoPage()){e.helpers.disconnectObserver(M);return}e.helpers.createObserver(M,E,document.body,{childList:!0,subtree:!0})}let I=g(S=>{S.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),C=g(S=>{S.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),H=()=>{e.isVideoPage()?(w.reset(),O(),E()):(w.reset(),e.helpers.disconnectObserver(M))};document.addEventListener("playing",I,!0),B.push(()=>document.removeEventListener("playing",I,!0)),document.addEventListener("loadedmetadata",C,!0),B.push(()=>document.removeEventListener("loadedmetadata",C,!0)),document.addEventListener("viewshow",H),B.push(()=>document.removeEventListener("viewshow",H)),e.isVideoPage()&&(O(),E()),z.own.cleanupBookmarks=function(){t.cancelPending(),B.forEach(S=>S()),he(),document.querySelectorAll("#jeBookmarkBtn, .je-bm-player-modal-overlay").forEach(S=>S.remove()),B=[],e.helpers.disconnectObserver(M),v=!1,console.log(`${n} Cleaned up`)},t.keep(z.own.cleanupBookmarks),console.log(`${n} \u2713 Initialized`)}})()}Xt(z.core);})();
})();
