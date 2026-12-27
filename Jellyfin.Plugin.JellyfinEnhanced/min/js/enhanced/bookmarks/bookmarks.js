(() => {
"use strict";(()=>{var bt=Object.defineProperty;var Ie=(e,t)=>{for(var n in t)bt(e,n,{get:t[n],enumerable:!0})};function Te(e,t,n){let r=t.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,t,n)}function Ee(e){let t=window.JellyfinEnhanced;if(!t)return;let n=t.core??(t.core={}),r=n.sharedModules;r||(r=Object.create(null),Object.defineProperty(n,"sharedModules",{value:r,configurable:!0,writable:!0,enumerable:!1}));for(let[o,i]of Object.entries(e))r[o]??(r[o]=i)}var ke={};Ie(ke,{createLifetime:()=>fe});var ce={};Ie(ce,{bookmarkOperation:()=>$,bookmarksHost:()=>le,findBridge:()=>yt,inTime:()=>W,lease:()=>_,loadBookmarks:()=>Tt,persistBookmarks:()=>de,readItem:()=>ee,readItems:()=>V,readSessions:()=>wt});var ae=e=>!!e&&typeof e=="object"&&!Array.isArray(e),gt=["itemId","tmdbId","tvdbId","mediaType","name","timestamp","label","createdAt","updatedAt","syncedFrom","seasonNumber","episodeNumber","progress"];function Be(e){let t=JSON.parse(e),n=ae(t)?t:{},r=Object.entries(n).find(([o])=>o.toLowerCase()==="bookmarks")?.[1]??{};if(!ae(r))throw new Error("Invalid bookmarks");return{...n,bookmarks:Object.fromEntries(Object.entries(r).map(([o,i])=>[o,ae(i)?Object.fromEntries(Object.entries(i).map(([a,d])=>[gt.find(u=>u.toLowerCase()===a.toLowerCase()&&(a.slice(1)===u.slice(1)||!(u in i||u.charAt(0).toUpperCase()+u.slice(1)in i)))??a,d])):i]))}}function le(){let e=window,t=e.JellyfinEnhanced;if(!t)throw new Error("Bookmarks loaded before Jellyfin Enhanced");return{ctx:Te("bookmarks",t,{facades:["bookmarks","initializeBookmarks","cleanupBookmarks"],internalSlots:["bookmarksLibrary","bookmarkLifetimes"],internalsObject:()=>t.internals??(t.internals={})}),host:e,getApi:()=>{let o=e.ApiClient||e.ConnectionManager?.currentApiClient();if(!o)throw new Error("API client not available");return o}}}function yt(e){if(e.JE)return e.JE;if(e.JellyfinEnhanced)return e.JellyfinEnhanced;for(let t of[window.parent,window.top])try{let n=t,r=n?.JE||n?.JellyfinEnhanced;if(r)return r}catch{}return null}function D(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function ee(e){if(!D(e)||typeof e.Id!="string")throw new Error("Invalid item response");let t=a=>typeof e[a]=="string"?e[a]:void 0,n=a=>typeof e[a]=="number"&&Number.isFinite(e[a])?e[a]:void 0,r=D(e.ProviderIds)?e.ProviderIds:{},o=D(e.ImageTags)?e.ImageTags:{},i=D(e.UserData)?e.UserData:{};return{Id:e.Id,Name:t("Name"),Type:t("Type"),LocationType:t("LocationType"),SeriesId:t("SeriesId"),SeriesName:t("SeriesName"),ProductionYear:n("ProductionYear"),ParentIndexNumber:n("ParentIndexNumber"),IndexNumber:n("IndexNumber"),ProviderIds:{Tmdb:typeof r.Tmdb=="string"?r.Tmdb:void 0,Tvdb:typeof r.Tvdb=="string"?r.Tvdb:void 0},ImageTags:{Primary:typeof o.Primary=="string"?o.Primary:void 0},UserData:{Key:typeof i.Key=="string"?i.Key:void 0}}}function V(e){if(typeof e=="string")return V(JSON.parse(e));if(!D(e)||!Array.isArray(e.Items))throw new Error("Invalid items response");return e.Items.map(ee)}function wt(e){if(!Array.isArray(e))throw new Error("Invalid sessions response");return e.flatMap(t=>D(t)&&typeof t.Id=="string"&&typeof t.DeviceId=="string"?[{Id:t.Id,DeviceId:t.DeviceId}]:[])}function _(e){let t=e.userConfig,n=e.session?.getEpoch();return()=>e.userConfig===t&&(n===void 0||e.session?.isCurrent(n)===!0)}function se(e){if(e===null||typeof e=="string"||typeof e=="boolean"||typeof e=="number"&&Number.isFinite(e))return e;if(Array.isArray(e))return e.map(se);if(D(e))return Object.fromEntries(Object.entries(e).filter(([,t])=>t!==void 0).map(([t,n])=>[t,se(n)]));throw new Error("Invalid bookmark edit value")}function $(e,t,n,r){return{Kind:e,Id:t??null,SourceId:null,ExpectedItemId:r??null,Offset:null,Fields:n?se(n):null}}function je(e,...t){return D(e)&&Object.keys(e).length===t.length&&t.every(n=>typeof e[n]=="string")}var ht=e=>je(e,"Revision"),vt=e=>je(e,"Document","Revision"),xt=15e3;async function W(e){let t,n=new Promise((r,o)=>{t=setTimeout(()=>{o(Object.assign(new Error("No answer from Jellyfin"),{name:"TimeoutError"}))},xt)});try{return await Promise.race([e,n])}finally{clearTimeout(t)}}function de(e,t,n,r){let o=It(e,t,n,r);return e.live?.wrote(o)??o}async function It(e,t,n,r){let o=t(),i=o.getCurrentUserId(),a=o.accessToken?.(),d=o.getUrl("/"),u=_(e),S=()=>u()&&t()===o&&o.getCurrentUserId()===i&&o.accessToken?.()===a&&o.getUrl("/")===d,s=n.bookmarkRevision?void 0:"bookmark_not_loaded_retry";try{if(!u()||e.userConfig!==n||!i)throw new Error("Bookmark owner changed before saving");let c=n.bookmarkBinding;if(c&&(c.client!==o||c.userId!==i||c.token!==a||c.baseUrl!==d))throw new Error("Bookmark identity changed before saving");let l=o.getUrl(`/JellyfinEnhanced/user-settings/${i}/bookmark-document`),f=T=>{n.bookmarkRevision=T,n.bookmarkBinding??(n.bookmarkBinding={client:o,userId:i,token:a,baseUrl:d})},w=async T=>{let L=r.operations();if(!L.length)return;let F;try{F=await W(o.ajax({type:"POST",url:l,contentType:"application/json",dataType:"json",data:JSON.stringify({Revision:T,Operations:L})}))}catch(v){if(!D(v)||v.name!=="TimeoutError")throw v;if(r.arrived(await C()))return;throw v}if(!ht(F)||!F.Revision)throw new Error("Invalid bookmark save receipt");f(F.Revision)},C=async()=>{let{document:T,revision:L}=await Me(o,i);if(!S())throw new Error("Bookmark owner changed before saving");return f(L),T},k=async()=>{r.stored(await C()),await w(n.bookmarkRevision??"")};try{await(n.bookmarkRevision?w(n.bookmarkRevision):k())}catch(T){let L=D(T)&&(T.status===409||T.statusCode===409);if(L&&(s="bookmark_changed_elsewhere"),!L||!S())throw T;await k()}}catch(c){throw D(c)&&c.status===413&&(s="save_too_large"),r.explain({...s?{problem:s}:{},sameUser:S()}),c}}async function Me(e,t){let n=await W(e.ajax({type:"GET",url:e.getUrl(`/JellyfinEnhanced/user-settings/${t}/bookmark-document?_=${Date.now()}`),dataType:"json"}));if(!vt(n))throw new Error("Invalid bookmark document");return{document:Be(n.Document),revision:n.Revision}}async function Tt(e,t){let n=t(),r=n.getCurrentUserId(),o=n.accessToken?.(),i=n.getUrl("/"),a=e.userConfig,d=_(e);if(!r)return!1;try{let{document:u,revision:S}=await Me(n,r);d()&&!a.bookmarkRevision&&Object.assign(a,{bookmark:u,bookmarkRevision:S,bookmarkBinding:{client:n,userId:r,token:o,baseUrl:i}})}catch(u){console.warn("\u{1FABC} Jellyfin Enhanced: The bookmarks could not be loaded:",u)}return d()&&!!a.bookmarkRevision}var Et=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function ue(){window.addEventListener("keydown",Se,!0),window.addEventListener("keyup",me,!0)}function me(){window.removeEventListener("keydown",Se,!0),window.removeEventListener("keyup",me,!0)}function Se(e){if(!e.repeat){me();return}Et(e)&&(e.preventDefault(),e.stopImmediatePropagation())}function Le(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461}var Bt='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',jt="[data-je-window]";function Ce(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Bt)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function Mt(e,t){let n=document.activeElement,r=e.core?.ui?.isTvLayout?.()?Ce(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!r||(ue(),(r??t).focus({preventScroll:!0}))}function Pe(e,t,n,r){let o=document.activeElement,i=e.core?.ui,a=window.location.href,d=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),d&&!t.hasAttribute("aria-label")&&(d.id||(d.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",d.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let u=s=>{if([...document.querySelectorAll(jt)].pop()!==t)return;if(Le(s)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;s.preventDefault(),s.stopImmediatePropagation(),n(),i?.swallowTvBack?.();return}if(s.key!=="Tab")return;let c=Ce(t),l=c[0]??t,f=c[c.length-1]??t,w=document.activeElement,C=!t.contains(w),k=s.shiftKey?w===l||w===t||C?f:null:w===f||C?l:null;k&&(s.preventDefault(),k.focus())},S=()=>{window.location.href!==a&&n()};return document.addEventListener("keydown",u,!0),window.addEventListener("popstate",S),Mt(e,t),()=>{document.removeEventListener("keydown",u,!0),window.removeEventListener("popstate",S),t.removeAttribute("data-je-window");let s=document.activeElement;if(s&&s!==document.body&&!t.contains(s))return;let c=o instanceof HTMLElement&&o!==document.body&&o.isConnected?o:r?.();c&&(ue(),c.focus({preventScroll:!0}))}}function fe(e,t){let n=e.core,r=e.own;r.bookmarkLifetimes??(r.bookmarkLifetimes={}),r.bookmarkLifetimes[t]?.dispose();let o=new Set,i=new Set,a=!1,d=0,u=k=>{if(typeof k=="function")o.add(()=>k());else if(typeof k=="object"&&k!==null&&"unsubscribe"in k&&typeof k.unsubscribe=="function"){let T=k.unsubscribe.bind(k);o.add(()=>T())}},S=k=>{if(typeof k=="object"&&k!==null&&"teardown"in k&&typeof k.teardown=="function"){let T=k.teardown.bind(k);o.add(()=>T())}else u(k)},s=(k,T,L,F=!1)=>{k.addEventListener(T,L,F),o.add(()=>k.removeEventListener(T,L,F))},c=(k,T)=>{let L=window.setInterval(()=>{a||k()},T);return o.add(()=>window.clearInterval(L)),L},l=(k,T)=>{let L=()=>{i.delete(L)&&(k.remove(),o.delete(L),document.removeEventListener("viewshow",L),F(),T?.())};o.add(L),i.add(L),document.addEventListener("viewshow",L);let F=Pe(n,k,L);return k.addEventListener("click",v=>{v.target===k&&v.detail<2&&L()}),(k.querySelector("input")||k.querySelector("button")||k).focus(),L},f=()=>{d++;for(let k of i)k()},w=()=>{if(!a){a=!0,f();for(let k of o)k();o.clear()}},C={dispose:w,cancelPending:f,keep:S,listen:s,interval:c,modal:l,current:()=>{let k=_(n),T=d;return()=>!a&&d===T&&k()}};return r.bookmarkLifetimes[t]=C,u(n.session?.onUserChange("bookmarks-"+t,()=>{for(let k of i)k();document.querySelectorAll(".je-bm-player-modal-overlay, .je-bm-library-modal-overlay, .je-bookmark-marker").forEach(k=>k.remove()),document.querySelectorAll(".sections.bookmarks").forEach(k=>k.replaceChildren())})),s(window,"pagehide",k=>{k.target===window&&!k.persisted&&w()}),C}Ee({"features/bookmarks/lifetime":ke,"features/bookmarks/host":ce});function Oe(e,t){let n=!1;return e.live?.switched(t)??(()=>{n||!t.enabled()||(n=!0,t.start(()=>{}))})}function He(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var Ae=6e3;function St(e,t,n=()=>{}){let r=new Map,o=0;function i(s){try{s()}catch(c){t(c)}}let a=({press:s})=>s.state!==void 0;function d({takeBack:s},{takeBack:c}){return()=>{i(s),i(c)}}function u(){r.clear(),o=0}async function S(s,c){for(;r.get(s)===c;){let[l]=c;if(!l){r.delete(s);return}let{press:f}=l,w=f.own?n(u):void 0;try{let C=await f.send();if(r.get(s)!==c)return;c.shift(),i(()=>{f.done?.(C)}),w?.()}catch(C){if(r.get(s)!==c)return;c.shift();let k=a(l)&&c.find(a);if(k){k.takeBack=d(k,l),w?.();continue}o=Date.now()+Ae,i(l.takeBack),i(()=>{let T=f.failed(C);T!==""&&w?.(Object(C)),T&&e(T)}),w?.()}}}return{press(s){let c=r.get(s.key),l=c??[],f=l.filter(a).pop();if(f&&f.press.state===s.state)return;let w={press:s,takeBack(){}};l.push(w),r.set(s.key,l);try{w.takeBack=s.show()}catch(C){throw l.pop(),c||r.delete(s.key),C}if(a(w)&&f&&f!==l[0]&&f===l[l.length-2]){l.splice(-2,1),w.takeBack=d(w,f);let C=l.slice(0,-1).filter(a).pop();C&&C.press.state===s.state&&(l.pop(),C.takeBack=d(w,C))}c||S(s.key,l)},unconfirmed:s=>r.get(s)?.filter(a).pop()?.press.state,busy:()=>r.size>0||Date.now()<o,forget:u}}function Fe(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:r,...o}=St(i=>{e.toast?.(He(i),Ae,{failed:!0})},i=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",i)},i=>e.stillSaving?.(i));return e.session?.onUserChange?.("answer-first",r),t.answerFirst={...o,press(i){e.session?.checkNow?.("answer-first"),n(i)}}}function Ne(e,t){return{...e,timestamp:Math.max(0,Number(e.timestamp)+t)}}function te(e){return typeof e.Fields=="object"&&e.Fields!==null&&!Array.isArray(e.Fields)?e.Fields:{}}function _e(e,t){let n={...e},r=new Date().toISOString();for(let o of t){if(o.Kind==="delete-all"){n={};continue}if(!o.Id)continue;if(o.Kind==="create"){n[o.Id]={itemId:"",timestamp:0,...te(o),updatedAt:r};continue}let i=o.Kind==="copy"||o.Kind==="replace",a=i?o.SourceId:o.Id,d=a?n[a]:void 0;!a||!d||((o.Kind==="delete"||o.Kind==="replace")&&delete n[a],i?n[o.Id]={...Ne(d,o.Offset??0),createdAt:d.createdAt||r,syncedFrom:d.itemId,...te(o),updatedAt:r}:o.Kind==="edit"?n[o.Id]={...d,...te(o),updatedAt:r}:o.Kind==="offset"?n[o.Id]={...Ne(d,o.Offset??0),syncedFrom:"",updatedAt:r}:o.Kind==="backfill"&&d.episodeNumber==null&&(n[o.Id]={...d,...te(o)}))}return n}var Lt=6e3,Ct=e=>/^[a-z_]+$/.test(e),Pt=(e,t)=>e&&t?["itemId","timestamp","label","seasonNumber","episodeNumber"].every(n=>(e[n]||null)===(t[n]||null)):e===t;function Re(e,t,n){let r=new WeakMap,o=new Set;function i(l){l&&document.dispatchEvent(new CustomEvent("je-bookmarks-updated",{detail:{reason:l}}))}function a(l){var C;let f=(C=l.bookmark??(l.bookmark={bookmarks:{}})).bookmarks??(C.bookmarks={}),w=r.get(l);return w?d(w)&&u(w):r.set(l,w={owner:l,stored:f,shown:f,waiting:[]}),w}function d(l){let f=l.owner.bookmark?.bookmarks;return!f||f===l.shown?!1:(l.stored=f,!0)}function u(l){l.shown=l.waiting.reduce((f,w)=>{try{return S(f,w.operations(f))}catch{return f}},l.stored),l.owner.bookmark&&(l.owner.bookmark.bookmarks=l.shown),l.waiting.length?o.add(l):o.delete(l)}let S=(l,f)=>f?.length?_e(l,f):l;function s(l,f){let w=l.waiting.indexOf(f);return w>=0&&l.waiting.splice(w,1),d(l),u(l),w>=0}let c=()=>{let l=r.get(e.userConfig);l&&d(l)&&u(l)};return window.addEventListener("je-bookmarks-updated",c,!0),n(()=>{window.removeEventListener("je-bookmarks-updated",c,!0)}),n(e.session?.onUserChange("bookmarks-changes",()=>{for(let l of[...o]){let f=l.waiting.filter(w=>!w.sending);l.waiting.length=0,u(l);for(let w of f)w.giveUp()}})),function({operations:f,before:w,result:C,nothing:k,reason:T,failure:L}){let F=e.userConfig,v=_(e),B=a(F),b=null;return new Promise((p,x)=>{let h=m=>{try{p(k(m))}catch(y){x(y instanceof Error?y:new Error(String(y)))}},j=()=>{let m=b?.problem??L?.(),y=m&&Ct(m)?m:"";y&&L&&(b?b.sameUser:v())&&e.toast(e.t(y),Lt,{failed:!0})};try{if(!f(B.shown)?.length){h(!1);return}}catch(m){throw j(),m}let g={operations:f,sending:!1,giveUp:()=>{h(!0)}};async function E(){if(!v()){s(B,g),h(!0);return}if(g.sending=!0,await w?.(),!v()){s(B,g),h(!0);return}d(B)&&u(B);let m=[],y=!1,H=O=>{F.bookmark=O,B.stored=O.bookmarks,u(B),i("elsewhere")};await de(e,t,F,{operations:()=>m=f(B.stored)??[],stored:H,arrived(O){let A=B.stored,M=S(A,m);return y=Object.keys({...A,...M}).every(P=>M[P]===A[P]||Pt(O.bookmarks[P],M[P])),y&&B.waiting.splice(B.waiting.indexOf(g),1),H(O),y},explain(O){b=O}}),y||(B.stored=S(B.stored,m));let I=s(B,g);(m.length?w:I)&&v()&&i(T),m.length?p(C(B.stored,m)):h(!1)}Fe(e).press({key:"bookmarks",own:!!L,show(){return B.waiting.push(g),u(B),i(T),()=>{}},send:()=>E().catch(m=>{throw s(B,g)&&v()&&i(T&&"restored"),x(m),m}),failed(){return j(),null}})})}}function Y(e){let t=Number.isFinite(e)?Math.max(0,e):0,n=Math.floor(t/3600),r=Math.floor(t%3600/60),o=Math.floor(t%60);return n>0?`${n}:${String(r).padStart(2,"0")}:${String(o).padStart(2,"0")}`:`${r}:${String(o).padStart(2,"0")}`}function pe(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function De(e){return typeof e!="object"||e===null?!1:"status"in e&&e.status===404||"statusCode"in e&&e.statusCode===404||"message"in e&&typeof e.message=="string"&&/^404(?:\b|$)/.test(e.message)}var be=50,Ot=4,$e=e=>e.replace(/-/g,"").toLowerCase(),Q={item:null,orphaned:!1,loadFailed:!0};async function Ue(e,t){let n=0,r=async()=>{for(let o=e[n++];o!==void 0;o=e[n++])await t(o)};await Promise.all(Array.from({length:Math.min(Ot,e.length)},r))}async function Ke(e,t,n){let r=new Map,o=t.getCurrentUserId(),i=[...new Set(n)];if(!o)return new Map(i.map(s=>[s,Q]));let a=i.filter(s=>(s||r.set(s,{item:null,orphaned:!0,loadFailed:!1}),!!s)),d=[],u=_(e),S=Array.from({length:Math.ceil(a.length/be)},(s,c)=>a.slice(c*be,(c+1)*be));return await Ue(S,async s=>{if(!u()){for(let c of s)r.set(c,Q);return}try{let c=new Map(V(await t.ajax({type:"GET",url:t.getUrl("/Items",{userId:o,Ids:s.join(",")}),dataType:"json"})).map(l=>[$e(l.Id),l]));for(let l of s){let f=c.get($e(l));f?r.set(l,{item:f,orphaned:!1,loadFailed:!1}):d.push(l)}}catch(c){console.warn(`Failed to fetch ${s.length} items:`,c);for(let l of s)r.set(l,{...Q,error:c})}}),await Ue(d,async s=>{if(!u()){r.set(s,Q);return}try{r.set(s,{item:ee(await(e.helpers?.getItemCached?e.helpers.getItemCached(s,{userId:o}):t.getItem(o,s))),orphaned:!1,loadFailed:!1})}catch(c){console.warn(`Failed to fetch item ${s}:`,c),r.set(s,De(c)?{item:null,orphaned:!0,loadFailed:!1}:{...Q,error:c})}}),r}function qe(e,t,n,r){let o="\u{1FABC} Jellyfin Enhanced: Bookmarks:",i=Re(e,t,r),a=()=>e.userConfig?.bookmark?.bookmarks??{},d=null,u=()=>{d=null};function S(b){let p=d;return p&&p.itemId===b&&p.owner===e.userConfig&&p.epoch===(e.session?.getEpoch()??0)?p.data:null}async function s(b){let p=e.userConfig,x=e.session?e.session.getEpoch():0;(!d||d.owner!==p||d.epoch!==x||d.itemId!==b)&&(d={owner:p,epoch:x,itemId:b,data:null,pending:null});let h=d;if(h.itemId===b&&h.data)return h.data;if(h.pending&&h.itemId===b)return h.pending;let j=(async()=>{try{let g=t().getCurrentUserId?.();if(!g)return null;let E=V(await W(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:b,Fields:"ProviderIds,Type,Name,SeriesId,ParentIndexNumber,IndexNumber"}),dataType:"json"})));if(e.userConfig!==p||e.session&&!e.session.isCurrent(x))return null;let m=E[0];if(!m)return null;let y=m;if((m.Type==="Season"||m.Type==="Episode")&&m.SeriesId)try{let K=V(await W(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:m.SeriesId,Fields:"ProviderIds,Type,Name"}),dataType:"json"})))[0];K&&(y={...m,ProviderIds:{...m.ProviderIds||{},Tmdb:K.ProviderIds?.Tmdb||m.ProviderIds?.Tmdb,Tvdb:m.ProviderIds?.Tvdb||K.ProviderIds?.Tvdb}})}catch(R){console.warn(`${o} Failed to fetch series info:`,R)}let H=y.ProviderIds?.Tmdb||null,I=y.ProviderIds?.Tvdb||null,O=m.Type==="Movie"?"movie":m.Type==="Series"||m.Type==="Episode"||m.Type==="Season"?"tv":(m.Type||"").toString().toLowerCase(),A=m.Type==="Episode"?m.ParentIndexNumber??null:null,M=m.Type==="Episode"?m.IndexNumber??null:null,P={itemId:m.Id,tmdbId:H,tvdbId:I,mediaType:O,name:m.Name||"",type:m.Type,seasonNumber:A,episodeNumber:M};return e.userConfig!==p||e.session&&!e.session.isCurrent(x)?null:(h.data=P,P)}catch(g){return console.warn(`${o} Error fetching item details:`,g),null}finally{h.pending=null}})();return h.itemId=b,h.pending=j,j}function c(){return`bm_${Date.now()}_${Math.random().toString(36).substr(2,9)}`}function l(b,p,x,h=null,j=null,g=null){let E=a(),m=[],y=[],H=j!==null;for(let[M,P]of Object.entries(E))if(!(typeof P!="object"||P===null)){if(P.itemId===b){m.push({...P,id:M,exactMatch:!0});continue}if(!(g&&P.mediaType&&pe(P.mediaType)!==pe(g))&&!(H&&P.episodeNumber!=null&&!(P.episodeNumber===j&&(P.seasonNumber??null)===(h??null)))){if(p&&P.tmdbId===p){y.push({...P,id:M,exactMatch:!1});continue}x&&P.tvdbId===x&&y.push({...P,id:M,exactMatch:!1})}}let I=M=>m.some(P=>!!P.syncedFrom&&P.syncedFrom===M.itemId||!!P.createdAt&&P.createdAt===M.createdAt||P.timestamp===M.timestamp&&(P.label||"")===(M.label||"")),O=[...m,...y.filter(M=>!I(M))],A=m.length===0&&y.length>0;return{bookmarks:O,hasIdMismatch:A,exactMatches:m,providerMatches:y}}async function f(b,p="",x=n()?.itemId??null){if(!Number.isFinite(b)||b<0)throw new Error("Invalid bookmark timestamp");if(!x)return e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0}),null;let h=c(),j=new Date().toISOString(),g=S(x);try{return await i({reason:"add",operations:()=>[$("create",h,{itemId:g?.itemId||x,tmdbId:g?.tmdbId||"",tvdbId:g?.tvdbId||"",mediaType:g?.mediaType||"",name:g?.name||"",timestamp:b,label:p||"",createdAt:j,updatedAt:j,syncedFrom:"",seasonNumber:g?.seasonNumber??null,episodeNumber:g?.episodeNumber??null})],before:g?void 0:async()=>{if(g=await s(x),!g)throw new Error("No details of the item")},result:E=>w(E,h),nothing:()=>null,failure:()=>g?"toast_bookmark_save_failed":"toast_bookmark_fetch_failed"})}catch(E){if(!g)return null;throw console.error(`${o} Failed to save bookmark:`,E),E}}function w(b,p){let x=b[p];return x?{...x,id:p}:null}async function C(b,p){if(p.timestamp!==void 0&&(!Number.isFinite(p.timestamp)||p.timestamp<0))return!1;try{return await i({reason:"update",operations:x=>{let h=x[b];return h?[$("edit",b,p,h.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_save_failed"})}catch(x){return console.error(`${o} Failed to update bookmark:`,x),!1}}async function k(b){try{return await i({reason:"delete",operations:p=>{let x=p[b];return x?[$("delete",b,void 0,x.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_delete_failed"})}catch(p){return console.error(`${o} Failed to delete bookmark:`,p),!1}}async function T(){try{return await i({reason:"delete-all",operations:()=>[$("delete-all")],result:()=>!0,nothing:()=>!1,failure:()=>"bookmark_delete_failed"})}catch(b){throw console.error(`${o} Failed to delete all bookmarks:`,b),b}}async function L(b,p,x=0,{replaceOriginals:h=!1,complete:j,failure:g="bookmark_merge_failed"}={}){if(!Number.isFinite(x))throw new Error("Invalid bookmark offset");if(b.some(y=>!y.id))throw new Error("Stored bookmark identity required for copying");let E=b.map(({id:y,itemId:H})=>({id:y,itemId:H,copyId:c()})),m=p;try{return await i({reason:"sync",operations:y=>E.map(({id:H,itemId:I,copyId:O})=>{let A=y[H];if(!A||A.itemId!==I)throw new Error("Bookmark selection changed before sync");if(!Number.isFinite(A.timestamp)||!Number.isFinite(A.timestamp+x))throw new Error("Invalid bookmark offset");return{...$(h?"replace":"copy",O,{itemId:m.itemId,tmdbId:m.tmdbId??null,tvdbId:m.tvdbId??null,mediaType:m.mediaType??"",name:m.name??"",seasonNumber:m.seasonNumber??null,episodeNumber:m.episodeNumber??null},I),SourceId:H,Offset:x}}),before:j&&(async()=>{m=await j()}),result:y=>E.flatMap(({copyId:H})=>w(y,H)??[]),nothing:y=>{if(y)throw new Error("Bookmark owner changed before sync");return[]},failure:()=>g})}catch(y){throw console.error(`${o} Failed to sync bookmarks:`,y),y}}async function F(b,p){if(!Number.isFinite(p))throw new Error("Invalid offset");let x=b.map(({id:h,itemId:j})=>({id:h,itemId:j}));return i({reason:"offset",operations:h=>x.flatMap(({id:j,itemId:g})=>{let E=h[j];if(!E||E.itemId!==g||!Number.isFinite(E.timestamp))return[];if(!Number.isFinite(E.timestamp+p))throw new Error("Invalid bookmark offset");return[{...$("offset",j,void 0,g),Offset:p}]}),result:(h,j)=>j.length,nothing:h=>{if(h)throw new Error("Bookmark owner changed before offset adjustment");return 0},failure:()=>"bookmark_offset_failed"})}async function v(){let b=e.userConfig,p=_(e),x=b?.bookmark?.bookmarks||{},h=Object.entries(x).filter(([,g])=>g?.mediaType==="tv"&&g.itemId&&g.episodeNumber==null);if(h.length===0)return;let j=[];for(let[g,E]of h){if(!p())return;try{let m=await s(E.itemId);if(!p())return;m?.episodeNumber!=null&&j.push([g,E.itemId,m])}catch{}}if(j.length!==0)try{let g=await i({operations:E=>j.flatMap(([m,y,H])=>{let I=E[m];return I&&I.itemId===y&&I.episodeNumber==null?[$("backfill",m,{seasonNumber:H.seasonNumber,episodeNumber:H.episodeNumber,...H.tvdbId?{tvdbId:H.tvdbId}:{}},y)]:[]}),result:(E,m)=>m.length,nothing:()=>0});g&&console.log(`${o} Backfilled episode metadata for ${g} bookmark(s)`)}catch(g){console.warn(`${o} Failed to save backfilled episode metadata:`,g)}}async function B(){let b=_(e),p=new Set(Object.values(a()).flatMap(y=>y?.itemId||[]));if(!t().getCurrentUserId?.())return{cleaned:0,errors:0};let x=await Ke(e,t(),p);if(!b())return{cleaned:0,errors:0};let h=[...x.values()].filter(y=>y.loadFailed).length,j=y=>!!y&&x.get(y)?.orphaned===!0,g=Object.entries(a()).flatMap(([y,H])=>j(H?.itemId)?[y]:[]),E=0,m=!1;try{E=await i({reason:"delete",operations:y=>g.flatMap(H=>{let I=y[H]?.itemId;return j(I)?[$("delete",H,void 0,I)]:[]}),result:(y,H)=>H.length,nothing:()=>0,failure:()=>"bookmark_cleanup_failed"})}catch(y){console.error(`${o} Failed to delete bookmarks of missing items:`,y),h+=g.length,m=!0}return console.log(`${o} Cleanup: ${E} orphaned bookmarks removed, ${h} errors`),{cleaned:E,errors:h,...m?{told:m}:{}}}return{addBookmark:f,updateBookmark:C,deleteBookmark:k,deleteAllBookmarks:T,syncBookmarks:L,backfillEpisodeMetadata:v,cleanupOrphanedBookmarks:B,findBookmarksForItem:l,fetchItemDetails:s,forgetItemDetails:u,knownDetails:S,formatTimestamp:Y,adjustOffsets:F}}function Ve(){return Array.from(document.querySelectorAll("#videoOsdPage")).find(e=>!e.classList.contains("hide"))||null}function N(e){let t=Ve();return t?t.querySelector(e):document.getElementById("videoOsdPage")?null:document.querySelector(e)}function ze(e){let t=".btnVideoOsdSettings";return e.some(n=>Array.from(n.addedNodes).some(r=>r instanceof Element&&(r.matches(t)||!!r.querySelector(t))))}var We=()=>N(".videoOsdBottom .btnUserRating[data-id]")?.dataset.id||null,Ht=e=>e.replace(/\p{Nd}/gu,t=>{let n=t.codePointAt(0)??0,r=n;for(;/\p{Nd}/u.test(String.fromCodePoint(r-1));)r--;return String((n-r)%10)});function ge(e){let t=Ht(String(e??"")).replace(/\s+/g,""),n=/^(-)?(\d+(?::\d{1,2}){1,2})$/.exec(t);if(!n||!n[2])return null;let r=n[2].split(":").reduce((o,i)=>o*60+Number(i),0);return n[1]?-r:r}function Ge(){let e=N(".osdPositionText");if(!e||e.classList.contains("hide"))return null;let t=ge(e.textContent);return t!==null&&t>=0?t:null}function ne(){let e=N(".osdDurationText");if(!e||e.classList.contains("hide"))return null;let t=ge(e.textContent);if(t===null)return null;if(t>=0)return t>0?t:null;let n=Ge();return n===null?null:n-t}function At(){if(ne()===null)return null;let e=N(".btnUserRating[data-id]");return e&&e.getAttribute("data-id")||""}function Ft(e,t){return!!e&&!!t&&e.key===t.key&&Math.abs(e.duration-t.duration)<=3}function Nt(){let e=N(".btnPause .material-icons");return e?e.classList.contains("play_arrow")?!0:e.classList.contains("pause")?!1:null:null}function Ye(e){let t=N(".osdPositionSlider");return!t||t.disabled||!Number.isFinite(e)||ne()===null?!1:(t.value=String(Math.min(100,Math.max(0,e))),t.dispatchEvent(new Event("change",{bubbles:!0})),!0)}function _t(e){let t=N(".osdPositionSlider"),n=ne();return!t||t.disabled||!n||!Number.isFinite(e)?!1:Ye(Math.max(0,e)/n*100)}var X={activeOsdPage:Ve,parseRunningTime:ge,positionSeconds:Ge,durationSeconds:ne,itemKey:At,sameItem:Ft,isPaused:Nt,seekTo:_t,seekToPercent:Ye};function oe(e){return(e||"").match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/)?.[1]??null}function Qe(e){try{let t=e.indexOf("?");if(t===-1||e.substring(0,t).toLowerCase().endsWith(".m3u8"))return 0;let n=0;for(let[r,o]of new URLSearchParams(e.substring(t+1))){let i=r.toLowerCase();if((i==="static"||i==="copytimestamps")&&String(o).toLowerCase()==="true")return 0;if(i==="starttimeticks"){let a=parseInt(o,10);Number.isFinite(a)&&a>0&&(n=a)}}return n}catch(t){return console.warn("\u{1FABC} Jellyfin Enhanced: auto-skip offset parse failed",t),0}}var Rt=1e7;function Xe({manager:e}){function t(){let n=e();return n?.syncPlayEnabled===!0?n:null}return{active:()=>t()!==null,seek(n,r){let o=t();return o?.seek(Math.round(r*Rt)+Qe(n.currentSrc||n.src||"")),o!==null},play(){let n=t();return n?.unpause(),n!==null}}}var Z=e=>e!==null&&typeof e=="object";function Ze(e){let t;return(n,r)=>{try{t||window.webpackChunk?.push([[e],{},i=>{t=i}]);for(let[i,a]of Object.entries(t?.m??{})){if(!String(a).includes(n))continue;let d=Object.values(t?.(i)??{}).find(r);if(d)return d}}catch{}return null}}var Dt=e=>Z(e)&&typeof e.seek=="function"&&typeof e.unpause=="function",$t=2;function Ut(e,{duration:t,currentSrc:n,src:r}){let o=oe(n||r||"");if(o)return ye(o)===ye(e.Id);let i=e.RunTimeTicks;return typeof i!="number"||!i||!Number.isFinite(t)||Math.abs(i/1e7-t)<=$t}var ye=e=>String(e).replace(/-/g,"").toLowerCase();function Je(e){let t=Ze(e),n;function r(){return n===void 0&&(n=t("seekRelative=",Dt)),n}function o(i){let a=r(),d=a?.getCurrentPlayer?.();if(!a||!Z(d)||d.isLocalPlayer!==!0)return null;let u=a.currentItem?.(d),S=a.currentMediaSource?.(d);if(!Z(u)||!Z(S)||!a.setAudioStreamIndex||!a.setSubtitleStreamIndex||i&&!Ut(u,i))return null;let s=a.playMethod?.(d)==="Transcode",c=d.canSetAudioStreamIndex;return{item:u,source:S,transcoded:s,itemId:ye(u.Id),audioIsInStream:s||typeof c!="function"||!c.call(d),track(l){let f=l==="audio"?a.getAudioStreamIndex?.(d):a.getSubtitleStreamIndex?.(d);return typeof f=="number"?f:-1},choose(l,f){l==="audio"?a.setAudioStreamIndex?.(f,d):a.setSubtitleStreamIndex?.(f,d)}}}return{manager:r,playing:o}}var Kt=Je("je-bookmarks-group"),qt=Xe(Kt),U=()=>document.querySelector(".videoPlayerContainer video");function J(){let e=U(),t=oe(e?.currentSrc||e?.src||"");return t?t.replace(/-/g,"").toLowerCase():We()}function et(e){return e?e.currentTime||0:X.positionSeconds()}function re(e){return e?e.duration:X.durationSeconds()}function ie(e,t){return e?(qt.seek(e,t)||(e.currentTime=t),!0):X.seekTo(t)}function tt(){let e=U();if(e)return`${e.currentSrc||e.src||window.location.href}|${J()??""}`;let t=X.itemKey();return t===null?null:`${window.location.href}|${t}`}var we=3e4,he=()=>document.querySelectorAll(".je-bookmark-marker").forEach(e=>e.remove());function nt(){let e=N(".videoOsdBottom")?.querySelector('.osdPositionSlider, .sliderBubble, .mdl-slider, input[type="range"]');return e?.closest(".osdPositionSliderContainer, .sliderContainer")||e?.parentElement||null}function ot(e){let t=re(e);return t&&Number.isFinite(t)?t:null}function rt(e,t){return function(r,o){let i=t.current(),a=nt(),d=ot(r);return!a||d===null?!1:(window.getComputedStyle(a).position==="static"&&(a.style.position="relative"),a.querySelectorAll(".je-bookmark-marker").forEach(u=>u.remove()),o.forEach(u=>{if(!Number.isFinite(u.timestamp)||u.timestamp<0)return;let S=u.timestamp/d*100,s=u.exactMatch?"#00d4ff":"#ffa500",c=document.createElement("div");c.className="je-bookmark-marker",c.style.cssText=`
        position: absolute;
        left: ${S}%;
        bottom: 0%;
        transform: translate(-50%, -50%);
        z-index: 1000;
        pointer-events: all;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
      `;let l=document.createElement("span");l.className="material-icons",l.setAttribute("aria-hidden","true"),l.textContent="location_pin",l.style.cssText=`
        font-size: 24px;
        color: ${s};
        filter: drop-shadow(0 2px 4px rgba(0,0,0,0.8));
        pointer-events: none;
      `,c.appendChild(l);let f=u.label||e.t("bookmark_no_label"),w=u.exactMatch?"":` ${e.t("bookmark_file_changed")}`;c.title=`${f} - ${Y(u.timestamp)}${w}`,c.addEventListener("click",C=>{!i()||r&&!r.isConnected||(C.stopPropagation(),ie(U()||r,u.timestamp)&&e.toast(`${e.t("toast_jumped_to_bookmark")}: ${Y(u.timestamp)}`,2e3))}),a.appendChild(c)}),!0)}}function it(e,t){let n=null,r="waiting",o=0,i=()=>{n=null,r="waiting",o=0};function a(){let d=tt();if(d!==n&&(n!==null&&he(),i(),n=d),n===null||r!=="waiting"||performance.now()<o||!J()||!nt()||ot(U())===null)return;r="drawing";let u=n;e().catch(()=>!1).then(S=>{n!==u||r!=="drawing"||(r=S?"drawn":"waiting",!S&&(o=performance.now()+we,t()))})}return{inject:a,reset:i}}function at(e,t,n=new Map){let r=new Map;for(let a of t){let d=a.key;for(;r.has(d);)d+="+";let u=n.get(d);u&&a.touch?.(u),r.set(d,u??a.make())}let o=new Set(r.values());for(let a of[...e.childNodes])o.has(a)||a.remove();let i=e.firstChild;for(let a of o)a===i?i=i.nextSibling:e.insertBefore(a,i);return r}var ve="data-row",G=e=>document.importNode(e,!0),st=e=>`${e.tagName}.${e.classList[0]??""}`;function Vt(e,t,n){for(let{name:r,value:o}of n.attributes)if(t.getAttribute(r)!==o){if(r==="class"){for(let i of t.classList)n.classList.contains(i)||e.classList.remove(i);e.classList.add(...n.classList)}else e.setAttribute(r,o);r==="value"&&e instanceof HTMLInputElement&&e.value!==o&&(e.value=o)}for(let{name:r}of[...t.attributes])n.hasAttribute(r)||e.removeAttribute(r)}var lt=e=>e.firstElementChild?.hasAttribute(ve)??null;function zt(e,t,n){let r=new Map,o=new Map;[...t.children].forEach((i,a)=>{let d=e.children[a],u=i.getAttribute(ve)??"";d instanceof HTMLElement&&(r.set(u,i),o.set(u,d))}),at(e,[...n.children].map(i=>{let a=i.getAttribute(ve)??"";return{key:a,make:()=>G(i),touch:d=>{let u=r.get(a);u&&xe(d,u,i)}}}),o)}function xe(e,t,n){if(t.isEqualNode(n))return e;if(st(t)!==st(n)||n.tagName==="IMG"){let u=G(n);return e.replaceWith(u),u}Vt(e,t,n);let r=lt(t),o=lt(n);if(r&&o===!1)return e.replaceChildren(...[...n.childNodes].map(G)),e;if(r||r===null&&o)return zt(e,t,n),e;let i=[...t.childNodes],a=[...n.childNodes],d=[...e.childNodes];a.forEach((u,S)=>{let s=i[S],c=d[S];!s||!c?e.insertBefore(G(u),d[i.length]??null):s instanceof Element&&u instanceof Element&&c instanceof Element?xe(c,s,u):s.isEqualNode(u)||c.replaceWith(G(u))});for(let u of d.slice(a.length,i.length))u.remove();return e}function dt(e,t,n){let r=t.firstElementChild;if(!r)throw new Error("Nothing to draw");return{html:e,parsed:r,live:n?xe(n.live,n.parsed,r):G(r)}}function q(e,t){let n=e.querySelector(t);if(!n)throw new Error("Missing bookmark control: "+t);return n}var Wt=400;function ct(){let e=-1/0;return()=>{let t=performance.now(),n=t-e>=Wt;return e=t,n}}var ut=`.je-bm-player-modal-overlay {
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
`;var Yt=["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"];function mt(e,t,n,r){let{escapeHtml:o}=e,i=ct(),a=null;async function d(s="add",c=null){u(s,c,null)}function u(s,c,l){let f=s==="edit"?c:null;if(a?.element.isConnected){if(a.edits===(f?.id??null)){q(a.element,"#bookmark-label").focus();return}a.close()}let w=t.current(),C=U(),k=l?.timestamp??et(C);if(s==="add"&&k===null){e.toast(e.t("toast_player_unsupported"),3e3);return}let T=r()?.itemId;if(!T){e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0});return}let L=f?f.timestamp:k??0,F=f?e.t("bookmark_edit_title"):e.t(s==="view"?"bookmark_existing_title":"bookmark_add_title"),v=document.createElement("div");v.className="je-bm-player-modal-overlay",v.innerHTML=`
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
                value="${o(l?.label??f?.label)}"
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
    `,v.setAttribute("aria-label",F);let B=document.createElement("style");B.textContent=ut,v.prepend(B);for(let I of["keydown","keyup","keypress","wheel","command"])v.addEventListener(I,O=>O.stopPropagation(),{passive:!0});v.addEventListener("keydown",I=>{let O=Yt[I.keyCode-37];if(!O||!e.core?.ui?.isTvLayout?.())return;let A=new KeyboardEvent("keydown",{key:O,code:O,cancelable:!0});window.dispatchEvent(A),A.defaultPrevented&&I.preventDefault()});let b=q(v,".je-bookmark-modal"),p=q(v,"#bookmark-label"),x=[],h;function j(){let I=n.knownDetails(T??"");q(v,".je-bookmark-hero-subtitle").textContent=I?I.name||e.t("requests_unknown"):"";let{bookmarks:O}=I?n.findBookmarksForItem(I.itemId,I.tmdbId,I.tvdbId,I.seasonNumber,I.episodeNumber,I.mediaType):n.findBookmarksForItem(T??"");x=O.sort((R,K)=>R.timestamp-K.timestamp);let A=document.createElement("template"),M=S(x),P=v.contains(document.activeElement);A.innerHTML=M,h=dt(M,A.content,h),h.live.parentElement!==b&&b.appendChild(h.live),P&&!v.contains(document.activeElement)&&p.focus()}j(),document.body.appendChild(v);let g=()=>{if(f&&!e.userConfig?.bookmark?.bookmarks[f.id]){E();return}j(),y()};document.addEventListener("je-bookmarks-updated",g);let E=t.modal(v,()=>{document.removeEventListener("je-bookmarks-updated",g),a?.element===v&&(a=null)});a={element:v,close:E,edits:f?.id??null};let m=()=>w()&&a?.element===v,y=()=>{n.knownDetails(T)||n.fetchItemDetails(T).then(I=>{I&&m()&&j()})};p.focus(),y(),q(v,".je-bookmark-modal-close").addEventListener("click",E),q(v,".je-bookmark-btn-cancel").addEventListener("click",E),q(v,".je-bookmark-btn-submit").addEventListener("click",()=>{m()&&H({itemId:T,timestamp:L,label:p.value.trim()})});async function H(I){E();let O=await(f?n.updateBookmark(f.id,{label:I.label}):n.addBookmark(I.timestamp,I.label,I.itemId).catch(()=>null));if(w()){if(O){e.toast(e.t("toast_bookmark_updated"),2e3);return}if(f&&(O===null||!e.userConfig?.bookmark?.bookmarks[f.id])){e.toast(e.t("bookmark_gone"),4e3,{failed:!0});return}!document.querySelector("[data-je-window]")&&r()?.itemId===I.itemId&&u(s,c,I)}}b.addEventListener("click",I=>{let O=I.target instanceof Element?I.target.closest(".je-bookmark-btn[data-bookmark-id]"):null,A=O&&x.find(M=>M.id===O.dataset.bookmarkId);if(!(!A||!m()))if(O.classList.contains("je-bookmark-btn-delete")){if(!i())return;n.deleteBookmark(A.id).then(M=>{M&&w()&&e.toast(e.t("toast_bookmark_deleted"),2e3)})}else ie(U()||C,A.timestamp)&&(e.toast(`${e.t("toast_jumped_to_bookmark")}: ${o(n.formatTimestamp(A.timestamp))}`,2e3),E())})}function S(s){return s.length?`<div class="je-bookmark-list">
      <div class="je-bookmark-list-header">
        <div class="je-bookmark-list-title">${e.t("bookmark_existing_title")}</div>
        <div class="je-bookmark-list-count">${Number(s.length)}</div>
      </div>
      <div>${s.map(c=>`
        <div class="je-bookmark-item" data-row="${o(c.id)}">
          <div class="je-bookmark-item-marker"></div>
          <div class="je-bookmark-item-content">
            <div class="je-bookmark-item-time">${o(n.formatTimestamp(c.timestamp))}</div>
            ${c.label?`<div class="je-bookmark-item-label">${o(c.label)}</div>`:""}
            ${c.exactMatch?"":`<div class="je-bookmark-item-warning">${e.t("bookmark_file_changed")}</div>`}
          </div>
          <div class="je-bookmark-item-actions">
            <button class="je-bookmark-btn je-bookmark-btn-jump" data-bookmark-id="${o(c.id)}" title="${o(e.t("bookmark_jump"))}">
              <span class="material-icons" aria-hidden="true">forward</span>
            </button>
            <button class="je-bookmark-btn je-bookmark-btn-delete" data-bookmark-id="${o(c.id)}" title="${o(e.t("bookmark_delete_confirm"))}">
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </div>
        </div>`).join("")}</div>
    </div>`:`<div class="je-bookmark-empty"><div>${e.t("bookmark_none")}</div></div>`}return d}function ft(e,t){let r=document.createElement.call(document,e,t);return r.getAttribute("is")!==t&&r.setAttribute("is",t),r}var{ctx:z,getApi:Qt}=le();function Xt(e){let t=fe(z,"bookmarks");if(!e.pluginConfig?.BookmarksEnabled){console.log("\u{1FABC} Jellyfin Enhanced: Bookmarks feature is disabled");return}let n="\u{1FABC} Jellyfin Enhanced: Bookmarks:";function r(){let v=J();return v||console.debug(`${n} No item ID found`),v?{itemId:v}:null}let o=qe(e,Qt,r,t.keep),{addBookmark:i,updateBookmark:a,deleteBookmark:d,deleteAllBookmarks:u,syncBookmarks:S,backfillEpisodeMetadata:s,cleanupOrphanedBookmarks:c,findBookmarksForItem:l,fetchItemDetails:f,formatTimestamp:w,adjustOffsets:C}=o;t.listen(window,"je:spoiler-state-changed",o.forgetItemDetails);let k=mt(e,t,o,r),T=rt(e,t);async function L(){let v=t.current(),B=U();if(!B&&re(null)===null)return!1;let b=r();if(!b)return!1;let p=await f(b.itemId);if(!v()||r()?.itemId!==b.itemId)return!1;if(!p)return console.log(`${n} Failed to fetch item details`),!1;let{bookmarks:x}=l(p.itemId,p.tmdbId,p.tvdbId,p.seasonNumber,p.episodeNumber,p.mediaType);return document.querySelector(".videoPlayerContainer video")!==B?!1:T(B,x)}t.listen(document,"je-bookmarks-updated",()=>{L()}),z.own.bookmarks={add:i,update:a,delete:d,deleteAll:u,findForItem:l,showModal:k,updateMarkers:L,formatTimestamp:w,syncBookmarks:S,itemDetails:f,cleanupOrphaned:c,backfillEpisodeMetadata:s,adjustOffsets:C};function F(){if(N("#jeBookmarkBtn"))return;let v=N(".videoOsdBottom .buttons.focuscontainer-x");if(!v)return;let B=v.querySelector(".btnVideoOsdSettings");if(!B)return;let b=ft("button","paper-icon-button-light");b.id="jeBookmarkBtn",b.classList.add("autoSize","paper-icon-button-light"),b.title=e.t("shortcut_BookmarkCurrentTime"),b.innerHTML='<span class="largePaperIconButton material-icons" aria-hidden="true">bookmark_add</span>',b.onclick=p=>{p.stopPropagation(),k("add")},B.parentElement?.insertBefore(b,B),console.log(`${n} \u2713 Added OSD bookmark button`)}z.own.initializeBookmarks=(function(){let v=!1,B=[];return Oe(e,{name:"bookmarks-player",config:["BookmarksEnabled"],words:!0,enabled:()=>!!e.pluginConfig?.BookmarksEnabled,start(p){return b(),p(()=>{z.own.cleanupBookmarks?.()}),x=>{let h=x.words&&N("#jeBookmarkBtn");h&&(h.title=e.t("shortcut_BookmarkCurrentTime"))}}});function b(){if(v){console.log(`${n} Already initialized, skipping...`);return}v=!0,console.log(`${n} Initializing enhanced bookmarks...`);let p=null,x=()=>{p!==e.userConfig&&(p=e.userConfig,s().catch(M=>console.warn(`${n} Backfill failed:`,M)))};x(),document.addEventListener("je:user-data-loaded",x),B.push(()=>document.removeEventListener("je:user-data-loaded",x));let h=it(L,()=>m()),j="je-bookmarks-osd";function g(M,P){let R,K=()=>{R!==void 0&&window.clearTimeout(R),R=void 0};return B.push(K),(...kt)=>{K();let pt=t.current();R=window.setTimeout(()=>{R=void 0,v&&pt()&&M(...kt)},P)}}let E=g(()=>{!e.isVideoPage()||!N(".videoOsdBottom")||(F(),h.inject())},200),m=g(E,we),y=e.helpers.onBodyMutation("je-bookmarks-button",M=>{e.isVideoPage()&&ze(M)&&F()},{priority:1,outsideCards:!0});B.push(()=>y.unsubscribe());function H(){if(!e.isVideoPage()){e.helpers.disconnectObserver(j);return}e.helpers.createObserver(j,E,document.body,{childList:!0,subtree:!0})}let I=g(M=>{M.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),O=g(M=>{M.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),A=()=>{e.isVideoPage()?(h.reset(),H(),E()):(h.reset(),e.helpers.disconnectObserver(j))};document.addEventListener("playing",I,!0),B.push(()=>document.removeEventListener("playing",I,!0)),document.addEventListener("loadedmetadata",O,!0),B.push(()=>document.removeEventListener("loadedmetadata",O,!0)),document.addEventListener("viewshow",A),B.push(()=>document.removeEventListener("viewshow",A)),e.isVideoPage()&&(H(),E()),z.own.cleanupBookmarks=function(){t.cancelPending(),B.forEach(M=>M()),he(),document.querySelectorAll("#jeBookmarkBtn, .je-bm-player-modal-overlay").forEach(M=>M.remove()),B=[],e.helpers.disconnectObserver(j),v=!1,console.log(`${n} Cleaned up`)},t.keep(z.own.cleanupBookmarks),console.log(`${n} \u2713 Initialized`)}})()}Xt(z.core);})();
})();
