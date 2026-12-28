(() => {
"use strict";(()=>{var yt=Object.defineProperty;var Te=(e,t)=>{for(var n in t)yt(e,n,{get:t[n],enumerable:!0})};function Ee(e,t,n){let r=t.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,t,n)}function Be(e){let t=window.JellyfinEnhanced;if(!t)return;let n=t.core??(t.core={}),r=n.sharedModules;r||(r=Object.create(null),Object.defineProperty(n,"sharedModules",{value:r,configurable:!0,writable:!0,enumerable:!1}));for(let[o,i]of Object.entries(e))r[o]??(r[o]=i)}var pe={};Te(pe,{createLifetime:()=>ke});var ue={};Te(ue,{bookmarkOperation:()=>$,bookmarksHost:()=>le,findBridge:()=>ht,inTime:()=>K,lease:()=>_,loadBookmarks:()=>ce,persistBookmarks:()=>de,readItem:()=>ee,readItems:()=>z,readSessions:()=>vt});var ae=e=>!!e&&typeof e=="object"&&!Array.isArray(e),wt=["itemId","tmdbId","tvdbId","mediaType","name","timestamp","label","createdAt","updatedAt","syncedFrom","seasonNumber","episodeNumber","progress"];function je(e){let t=JSON.parse(e),n=ae(t)?t:{},r=Object.entries(n).find(([o])=>o.toLowerCase()==="bookmarks")?.[1]??{};if(!ae(r))throw new Error("Invalid bookmarks");return{...n,bookmarks:Object.fromEntries(Object.entries(r).map(([o,i])=>[o,ae(i)?Object.fromEntries(Object.entries(i).map(([a,l])=>[wt.find(u=>u.toLowerCase()===a.toLowerCase()&&(a.slice(1)===u.slice(1)||!(u in i||u.charAt(0).toUpperCase()+u.slice(1)in i)))??a,l])):i]))}}function le(){let e=window,t=e.JellyfinEnhanced;if(!t)throw new Error("Bookmarks loaded before Jellyfin Enhanced");return{ctx:Ee("bookmarks",t,{facades:["bookmarks","initializeBookmarks","cleanupBookmarks"],internalSlots:["bookmarksLibrary","bookmarkLifetimes"],internalsObject:()=>t.internals??(t.internals={})}),host:e,getApi:()=>{let o=e.ApiClient||e.ConnectionManager?.currentApiClient();if(!o)throw new Error("API client not available");return o}}}function ht(e){if(e.JE)return e.JE;if(e.JellyfinEnhanced)return e.JellyfinEnhanced;for(let t of[window.parent,window.top])try{let n=t,r=n?.JE||n?.JellyfinEnhanced;if(r)return r}catch{}return null}function D(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function ee(e){if(!D(e)||typeof e.Id!="string")throw new Error("Invalid item response");let t=a=>typeof e[a]=="string"?e[a]:void 0,n=a=>typeof e[a]=="number"&&Number.isFinite(e[a])?e[a]:void 0,r=D(e.ProviderIds)?e.ProviderIds:{},o=D(e.ImageTags)?e.ImageTags:{},i=D(e.UserData)?e.UserData:{};return{Id:e.Id,Name:t("Name"),Type:t("Type"),LocationType:t("LocationType"),SeriesId:t("SeriesId"),SeriesName:t("SeriesName"),ProductionYear:n("ProductionYear"),ParentIndexNumber:n("ParentIndexNumber"),IndexNumber:n("IndexNumber"),ProviderIds:{Tmdb:typeof r.Tmdb=="string"?r.Tmdb:void 0,Tvdb:typeof r.Tvdb=="string"?r.Tvdb:void 0},ImageTags:{Primary:typeof o.Primary=="string"?o.Primary:void 0},UserData:{Key:typeof i.Key=="string"?i.Key:void 0}}}function z(e){if(typeof e=="string")return z(JSON.parse(e));if(!D(e)||!Array.isArray(e.Items))throw new Error("Invalid items response");return e.Items.map(ee)}function vt(e){if(!Array.isArray(e))throw new Error("Invalid sessions response");return e.flatMap(t=>D(t)&&typeof t.Id=="string"&&typeof t.DeviceId=="string"?[{Id:t.Id,DeviceId:t.DeviceId}]:[])}function _(e){let t=e.userConfig,n=e.session?.getEpoch();return()=>e.userConfig===t&&(n===void 0||e.session?.isCurrent(n)===!0)}function se(e){if(e===null||typeof e=="string"||typeof e=="boolean"||typeof e=="number"&&Number.isFinite(e))return e;if(Array.isArray(e))return e.map(se);if(D(e))return Object.fromEntries(Object.entries(e).filter(([,t])=>t!==void 0).map(([t,n])=>[t,se(n)]));throw new Error("Invalid bookmark edit value")}function $(e,t,n,r){return{Kind:e,Id:t??null,SourceId:null,ExpectedItemId:r??null,Offset:null,Fields:n?se(n):null}}function Me(e,...t){return D(e)&&Object.keys(e).length===t.length&&t.every(n=>typeof e[n]=="string")}var xt=e=>Me(e,"Revision"),It=e=>Me(e,"Document","Revision"),Tt=15e3;async function K(e){let t,n=new Promise((r,o)=>{t=setTimeout(()=>{o(Object.assign(new Error("No answer from Jellyfin"),{name:"TimeoutError"}))},Tt)});try{return await Promise.race([e,n])}finally{clearTimeout(t)}}function de(e,t,n,r){let o=Et(e,t,n,r);return e.live?.wrote(o)??o}async function Et(e,t,n,r){let o=t(),i=o.getCurrentUserId(),a=o.accessToken?.(),l=o.getUrl("/"),u=_(e),S=()=>u()&&t()===o&&o.getCurrentUserId()===i&&o.accessToken?.()===a&&o.getUrl("/")===l,c=n.bookmarkRevision?void 0:"bookmark_not_loaded_retry";try{if(!u()||e.userConfig!==n||!i)throw new Error("Bookmark owner changed before saving");let d=n.bookmarkBinding;if(d&&(d.client!==o||d.userId!==i||d.token!==a||d.baseUrl!==l))throw new Error("Bookmark identity changed before saving");let s=o.getUrl(`/JellyfinEnhanced/user-settings/${i}/bookmark-document`),m=I=>{n.bookmarkRevision=I,n.bookmarkBinding??(n.bookmarkBinding={client:o,userId:i,token:a,baseUrl:l})},h=async I=>{let C=r.operations();if(!C.length)return;let F;try{F=await K(o.ajax({type:"POST",url:s,contentType:"application/json",dataType:"json",data:JSON.stringify({Revision:I,Operations:C})}))}catch(v){if(!D(v)||v.name!=="TimeoutError")throw v;if(r.arrived(await L()))return;throw v}if(!xt(F)||!F.Revision)throw new Error("Invalid bookmark save receipt");m(F.Revision)},L=async()=>{let{document:I,revision:C}=await Se(o,i);if(!S())throw new Error("Bookmark owner changed before saving");return m(C),I},k=async()=>{r.stored(await L()),await h(n.bookmarkRevision??"")};try{await(n.bookmarkRevision?h(n.bookmarkRevision):k())}catch(I){let C=D(I)&&(I.status===409||I.statusCode===409);if(C&&(c="bookmark_changed_elsewhere"),!C||!S())throw I;await k()}}catch(d){throw D(d)&&d.status===413&&(c="save_too_large"),r.explain({...c?{problem:c}:{},sameUser:S()}),d}}async function Se(e,t){let n=await K(e.ajax({type:"GET",url:e.getUrl(`/JellyfinEnhanced/user-settings/${t}/bookmark-document?_=${Date.now()}`),dataType:"json"}));if(!It(n))throw new Error("Invalid bookmark document");return{document:je(n.Document),revision:n.Revision}}async function ce(e,t){let n=t(),r=n.getCurrentUserId(),o=n.accessToken?.(),i=n.getUrl("/"),a=e.userConfig,l=_(e);if(!r)return!1;try{let{document:u,revision:S}=await Se(n,r);l()&&!a.bookmarkRevision&&Object.assign(a,{bookmark:u,bookmarkRevision:S,bookmarkBinding:{client:n,userId:r,token:o,baseUrl:i}})}catch(u){console.warn("\u{1FABC} Jellyfin Enhanced: The bookmarks could not be loaded:",u)}return l()&&!!a.bookmarkRevision}var Bt=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function me(){window.addEventListener("keydown",Le,!0),window.addEventListener("keyup",fe,!0)}function fe(){window.removeEventListener("keydown",Le,!0),window.removeEventListener("keyup",fe,!0)}function Le(e){if(!e.repeat){fe();return}Bt(e)&&(e.preventDefault(),e.stopImmediatePropagation())}function Ce(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return n!==229&&(t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461)}var jt='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',Mt="[data-je-window]";function Pe(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(jt)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function St(e,t){let n=document.activeElement,r=e.core?.ui?.isTvLayout?.()?Pe(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!r||(me(),(r??t).focus({preventScroll:!0}))}function Oe(e,t,n,r){let o=document.activeElement,i=e.core?.ui,a=window.location.href,l=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),l&&!t.hasAttribute("aria-label")&&(l.id||(l.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",l.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let u=d=>{if([...document.querySelectorAll(Mt)].pop()!==t)return;if(Ce(d)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;d.preventDefault(),d.stopImmediatePropagation(),n(),i?.swallowTvBack?.();return}if(d.key!=="Tab")return;let s=Pe(t),m=s[0]??t,h=s[s.length-1]??t,L=document.activeElement,k=!t.contains(L),I=d.shiftKey?L===m||L===t||k?h:null:L===h||k?m:null;I&&(d.preventDefault(),I.focus())},S=()=>{window.location.href!==a&&n()};document.addEventListener("keydown",u,!0),window.addEventListener("popstate",S);let c=i?.windowStep?.(t,n);return St(e,t),d=>{document.removeEventListener("keydown",u,!0),window.removeEventListener("popstate",S),c?.(d),t.removeAttribute("data-je-window");let s=document.activeElement;if(s&&s!==document.body&&!t.contains(s))return;let m=o instanceof HTMLElement&&o!==document.body&&o.isConnected?o:r?.();m&&(me(),m.focus({preventScroll:!0}))}}function ke(e,t){let n=e.core,r=e.own;r.bookmarkLifetimes??(r.bookmarkLifetimes={}),r.bookmarkLifetimes[t]?.dispose();let o=new Set,i=new Set,a=!1,l=0,u=k=>{if(typeof k=="function")o.add(()=>k());else if(typeof k=="object"&&k!==null&&"unsubscribe"in k&&typeof k.unsubscribe=="function"){let I=k.unsubscribe.bind(k);o.add(()=>I())}},S=k=>{if(typeof k=="object"&&k!==null&&"teardown"in k&&typeof k.teardown=="function"){let I=k.teardown.bind(k);o.add(()=>I())}else u(k)},c=(k,I,C,F=!1)=>{k.addEventListener(I,C,F),o.add(()=>k.removeEventListener(I,C,F))},d=(k,I)=>{let C=window.setInterval(()=>{a||k()},I);return o.add(()=>window.clearInterval(C)),C},s=(k,I)=>{let C=()=>{i.delete(C)&&(k.remove(),o.delete(C),document.removeEventListener("viewshow",C),F(),I?.())};o.add(C),i.add(C),document.addEventListener("viewshow",C);let F=Oe(n,k,C);return k.addEventListener("click",v=>{v.target===k&&v.detail<2&&C()}),(k.querySelector("input")||k.querySelector("button")||k).focus(),C},m=()=>{l++;for(let k of i)k()},h=()=>{if(!a){a=!0,m();for(let k of o)k();o.clear()}},L={dispose:h,cancelPending:m,keep:S,listen:c,interval:d,modal:s,current:()=>{let k=_(n),I=l;return()=>!a&&l===I&&k()}};return r.bookmarkLifetimes[t]=L,u(n.session?.onUserChange("bookmarks-"+t,()=>{for(let k of i)k();document.querySelectorAll(".je-bm-player-modal-overlay, .je-bm-library-modal-overlay, .je-bookmark-marker").forEach(k=>k.remove()),document.querySelectorAll(".sections.bookmarks").forEach(k=>k.replaceChildren())})),c(window,"pagehide",k=>{k.target===window&&!k.persisted&&h()}),L}Be({"features/bookmarks/lifetime":pe,"features/bookmarks/host":ue});function He(e,t){let n=!1;return e.live?.switched(t)??(()=>{n||!t.enabled()||(n=!0,t.start(()=>{}))})}function Ae(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var Fe=6e3;function Lt(e,t,n=()=>{}){let r=new Map,o=0;function i(c){try{c()}catch(d){t(d)}}let a=({press:c})=>c.state!==void 0;function l({takeBack:c},{takeBack:d}){return()=>{i(c),i(d)}}function u(){r.clear(),o=0}async function S(c,d){for(;r.get(c)===d;){let[s]=d;if(!s){r.delete(c);return}let{press:m}=s,h=m.own?n(u):void 0;try{let L=await m.send();if(r.get(c)!==d)return;d.shift(),i(()=>{m.done?.(L)}),h?.()}catch(L){if(r.get(c)!==d)return;d.shift();let k=a(s)&&d.find(a);if(k){k.takeBack=l(k,s),h?.();continue}o=Date.now()+Fe,i(s.takeBack),i(()=>{let I=m.failed(L);I!==""&&h?.(Object(L)),I&&e(I)}),h?.()}}}return{press(c){let d=r.get(c.key),s=d??[],m=s.filter(a).pop();if(m&&m.press.state===c.state)return;let h={press:c,takeBack(){}};s.push(h),r.set(c.key,s);try{h.takeBack=c.show()}catch(L){throw s.pop(),d||r.delete(c.key),L}if(a(h)&&m&&m!==s[0]&&m===s[s.length-2]){s.splice(-2,1),h.takeBack=l(h,m);let L=s.slice(0,-1).filter(a).pop();L&&L.press.state===c.state&&(s.pop(),L.takeBack=l(h,L))}d||S(c.key,s)},unconfirmed:c=>r.get(c)?.filter(a).pop()?.press.state,busy:()=>r.size>0||Date.now()<o,forget:u}}function Ne(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:r,...o}=Lt(i=>{e.toast?.(Ae(i),Fe,{failed:!0})},i=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",i)},i=>e.stillSaving?.(i));return e.session?.onUserChange?.("answer-first",r),t.answerFirst={...o,press(i){e.session?.checkNow?.("answer-first"),n(i)}}}function _e(e,t){return{...e,timestamp:Math.max(0,Number(e.timestamp)+t)}}function te(e){return typeof e.Fields=="object"&&e.Fields!==null&&!Array.isArray(e.Fields)?e.Fields:{}}function Re(e,t){let n={...e},r=new Date().toISOString();for(let o of t){if(o.Kind==="delete-all"){n={};continue}if(!o.Id)continue;if(o.Kind==="create"){n[o.Id]={itemId:"",timestamp:0,...te(o),updatedAt:r};continue}let i=o.Kind==="copy"||o.Kind==="replace",a=i?o.SourceId:o.Id,l=a?n[a]:void 0;!a||!l||((o.Kind==="delete"||o.Kind==="replace")&&delete n[a],i?n[o.Id]={..._e(l,o.Offset??0),createdAt:l.createdAt||r,syncedFrom:l.itemId,...te(o),updatedAt:r}:o.Kind==="edit"?n[o.Id]={...l,...te(o),updatedAt:r}:o.Kind==="offset"?n[o.Id]={..._e(l,o.Offset??0),syncedFrom:"",updatedAt:r}:o.Kind==="backfill"&&l.episodeNumber==null&&(n[o.Id]={...l,...te(o)}))}return n}var Ct=6e3,Pt=e=>/^[a-z_]+$/.test(e),Ot=(e,t)=>e&&t?["itemId","timestamp","label","seasonNumber","episodeNumber"].every(n=>(e[n]||null)===(t[n]||null)):e===t;function De(e,t,n){let r=new WeakMap,o=new Set;function i(s){s&&document.dispatchEvent(new CustomEvent("je-bookmarks-updated",{detail:{reason:s}}))}function a(s){var L;let m=(L=s.bookmark??(s.bookmark={bookmarks:{}})).bookmarks??(L.bookmarks={}),h=r.get(s);return h?l(h)&&u(h):r.set(s,h={owner:s,stored:m,shown:m,waiting:[]}),h}function l(s){let m=s.owner.bookmark?.bookmarks;return!m||m===s.shown?!1:(s.stored=m,!0)}function u(s){s.shown=s.waiting.reduce((m,h)=>{try{return S(m,h.operations(m))}catch{return m}},s.stored),s.owner.bookmark&&(s.owner.bookmark.bookmarks=s.shown),s.waiting.length?o.add(s):o.delete(s)}let S=(s,m)=>m?.length?Re(s,m):s;function c(s,m){let h=s.waiting.indexOf(m);return h>=0&&s.waiting.splice(h,1),l(s),u(s),h>=0}let d=()=>{let s=r.get(e.userConfig);s&&l(s)&&u(s)};return window.addEventListener("je-bookmarks-updated",d,!0),n(()=>{window.removeEventListener("je-bookmarks-updated",d,!0)}),n(e.session?.onUserChange("bookmarks-changes",()=>{for(let s of[...o]){let m=s.waiting.filter(h=>!h.sending);s.waiting.length=0,u(s);for(let h of m)h.giveUp()}})),function({operations:m,before:h,result:L,nothing:k,reason:I,failure:C}){let F=e.userConfig,v=_(e),B=a(F),b=null;return new Promise((p,x)=>{let w=f=>{try{p(k(f))}catch(y){x(y instanceof Error?y:new Error(String(y)))}},M=()=>{let f=b?.problem??C?.(),y=f&&Pt(f)?f:"";y&&C&&(b?b.sameUser:v())&&e.toast(e.t(y),Ct,{failed:!0})};try{if(!m(B.shown)?.length){w(!1);return}}catch(f){throw M(),f}let g={operations:m,sending:!1,giveUp:()=>{w(!0)}};async function E(){if(!v()){c(B,g),w(!0);return}if(g.sending=!0,await h?.(),!v()){c(B,g),w(!0);return}l(B)&&u(B);let f=[],y=!1,H=O=>{F.bookmark=O,B.stored=O.bookmarks,u(B),i("elsewhere")};await de(e,t,F,{operations:()=>f=m(B.stored)??[],stored:H,arrived(O){let A=B.stored,j=S(A,f);return y=Object.keys({...A,...j}).every(P=>j[P]===A[P]||Ot(O.bookmarks[P],j[P])),y&&B.waiting.splice(B.waiting.indexOf(g),1),H(O),y},explain(O){b=O}}),y||(B.stored=S(B.stored,f));let T=c(B,g);(f.length?h:T)&&v()&&i(I),f.length?p(L(B.stored,f)):w(!1)}Ne(e).press({key:"bookmarks",own:!!C,show(){return B.waiting.push(g),u(B),i(I),()=>{}},send:()=>E().catch(f=>{throw c(B,g)&&v()&&i(I&&"restored"),x(f),f}),failed(){return M(),null}})})}}function Y(e){let t=Number.isFinite(e)?Math.max(0,e):0,n=Math.floor(t/3600),r=Math.floor(t%3600/60),o=Math.floor(t%60);return n>0?`${n}:${String(r).padStart(2,"0")}:${String(o).padStart(2,"0")}`:`${r}:${String(o).padStart(2,"0")}`}function be(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function $e(e){return typeof e!="object"||e===null?!1:"status"in e&&e.status===404||"statusCode"in e&&e.statusCode===404||"message"in e&&typeof e.message=="string"&&/^404(?:\b|$)/.test(e.message)}var ge=50,Ht=4,Ue=e=>e.replace(/-/g,"").toLowerCase(),Q={item:null,orphaned:!1,loadFailed:!0};async function Ke(e,t){let n=0,r=async()=>{for(let o=e[n++];o!==void 0;o=e[n++])await t(o)};await Promise.all(Array.from({length:Math.min(Ht,e.length)},r))}async function qe(e,t,n){let r=new Map,o=t.getCurrentUserId(),i=[...new Set(n)];if(!o)return new Map(i.map(c=>[c,Q]));let a=i.filter(c=>(c||r.set(c,{item:null,orphaned:!0,loadFailed:!1}),!!c)),l=[],u=_(e),S=Array.from({length:Math.ceil(a.length/ge)},(c,d)=>a.slice(d*ge,(d+1)*ge));return await Ke(S,async c=>{if(!u()){for(let d of c)r.set(d,Q);return}try{let d=new Map(z(await K(t.ajax({type:"GET",url:t.getUrl("/Items",{userId:o,Ids:c.join(",")}),dataType:"json"}))).map(s=>[Ue(s.Id),s]));for(let s of c){let m=d.get(Ue(s));m?r.set(s,{item:m,orphaned:!1,loadFailed:!1}):l.push(s)}}catch(d){console.warn(`Failed to fetch ${c.length} items:`,d);for(let s of c)r.set(s,{...Q,error:d})}}),await Ke(l,async c=>{if(!u()){r.set(c,Q);return}try{r.set(c,{item:ee(await K(e.helpers?.getItemCached?e.helpers.getItemCached(c,{userId:o}):t.getItem(o,c))),orphaned:!1,loadFailed:!1})}catch(d){console.warn(`Failed to fetch item ${c}:`,d),r.set(c,$e(d)?{item:null,orphaned:!0,loadFailed:!1}:{...Q,error:d})}}),r}function Ve(e,t,n,r){let o="\u{1FABC} Jellyfin Enhanced: Bookmarks:",i=De(e,t,r),a=()=>e.userConfig?.bookmark?.bookmarks??{},l=null,u=()=>{l=null};function S(b){let p=l;return p&&p.itemId===b&&p.owner===e.userConfig&&p.epoch===(e.session?.getEpoch()??0)?p.data:null}async function c(b){let p=e.userConfig,x=e.session?e.session.getEpoch():0;(!l||l.owner!==p||l.epoch!==x||l.itemId!==b)&&(l={owner:p,epoch:x,itemId:b,data:null,pending:null});let w=l;if(w.itemId===b&&w.data)return w.data;if(w.pending&&w.itemId===b)return w.pending;let M=(async()=>{try{let g=t().getCurrentUserId?.();if(!g)return null;let E=z(await K(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:b,Fields:"ProviderIds,Type,Name,SeriesId,ParentIndexNumber,IndexNumber"}),dataType:"json"})));if(e.userConfig!==p||e.session&&!e.session.isCurrent(x))return null;let f=E[0];if(!f)return null;let y=f;if((f.Type==="Season"||f.Type==="Episode")&&f.SeriesId)try{let q=z(await K(t().ajax({type:"GET",url:t().getUrl("/Items",{userId:g,Ids:f.SeriesId,Fields:"ProviderIds,Type,Name"}),dataType:"json"})))[0];q&&(y={...f,ProviderIds:{...f.ProviderIds||{},Tmdb:q.ProviderIds?.Tmdb||f.ProviderIds?.Tmdb,Tvdb:f.ProviderIds?.Tvdb||q.ProviderIds?.Tvdb}})}catch(R){console.warn(`${o} Failed to fetch series info:`,R)}let H=y.ProviderIds?.Tmdb||null,T=y.ProviderIds?.Tvdb||null,O=f.Type==="Movie"?"movie":f.Type==="Series"||f.Type==="Episode"||f.Type==="Season"?"tv":(f.Type||"").toString().toLowerCase(),A=f.Type==="Episode"?f.ParentIndexNumber??null:null,j=f.Type==="Episode"?f.IndexNumber??null:null,P={itemId:f.Id,tmdbId:H,tvdbId:T,mediaType:O,name:f.Name||"",type:f.Type,seasonNumber:A,episodeNumber:j};return e.userConfig!==p||e.session&&!e.session.isCurrent(x)?null:(w.data=P,P)}catch(g){return console.warn(`${o} Error fetching item details:`,g),null}finally{w.pending=null}})();return w.itemId=b,w.pending=M,M}function d(){return`bm_${Date.now()}_${Math.random().toString(36).substr(2,9)}`}function s(b,p,x,w=null,M=null,g=null){let E=a(),f=[],y=[],H=M!==null;for(let[j,P]of Object.entries(E))if(!(typeof P!="object"||P===null)){if(P.itemId===b){f.push({...P,id:j,exactMatch:!0});continue}if(!(g&&P.mediaType&&be(P.mediaType)!==be(g))&&!(H&&P.episodeNumber!=null&&!(P.episodeNumber===M&&(P.seasonNumber??null)===(w??null)))){if(p&&P.tmdbId===p){y.push({...P,id:j,exactMatch:!1});continue}x&&P.tvdbId===x&&y.push({...P,id:j,exactMatch:!1})}}let T=j=>f.some(P=>(j.createdAt?P.createdAt===j.createdAt:!!P.syncedFrom&&P.syncedFrom===j.itemId&&(P.label||"")===(j.label||""))||P.timestamp===j.timestamp&&(P.label||"")===(j.label||"")),O=[...f,...y.filter(j=>!T(j))],A=f.length===0&&y.length>0;return{bookmarks:O,hasIdMismatch:A,exactMatches:f,providerMatches:y}}async function m(b,p="",x=n()?.itemId??null){if(!Number.isFinite(b)||b<0)throw new Error("Invalid bookmark timestamp");if(!x)return e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0}),null;let w=d(),M=new Date().toISOString(),g=S(x);try{return await i({reason:"add",operations:()=>[$("create",w,{itemId:g?.itemId||x,tmdbId:g?.tmdbId||"",tvdbId:g?.tvdbId||"",mediaType:g?.mediaType||"",name:g?.name||"",timestamp:b,label:p||"",createdAt:M,updatedAt:M,syncedFrom:"",seasonNumber:g?.seasonNumber??null,episodeNumber:g?.episodeNumber??null})],before:g?void 0:async()=>{if(g=await c(x),!g)throw new Error("No details of the item")},result:E=>h(E,w),nothing:()=>null,failure:()=>g?"toast_bookmark_save_failed":"toast_bookmark_fetch_failed"})}catch(E){if(!g)return null;throw console.error(`${o} Failed to save bookmark:`,E),E}}function h(b,p){let x=b[p];return x?{...x,id:p}:null}async function L(b,p){if(p.timestamp!==void 0&&(!Number.isFinite(p.timestamp)||p.timestamp<0))return!1;try{return await i({reason:"update",operations:x=>{let w=x[b];return w?[$("edit",b,p,w.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_save_failed"})}catch(x){return console.error(`${o} Failed to update bookmark:`,x),!1}}async function k(b){try{return await i({reason:"delete",operations:p=>{let x=p[b];return x?[$("delete",b,void 0,x.itemId)]:null},result:()=>!0,nothing:()=>(console.warn(`${o} Bookmark not found:`,b),null),failure:()=>"toast_bookmark_delete_failed"})}catch(p){return console.error(`${o} Failed to delete bookmark:`,p),!1}}async function I(){try{return await i({reason:"delete-all",operations:()=>[$("delete-all")],result:()=>!0,nothing:()=>!1,failure:()=>"bookmark_delete_failed"})}catch(b){throw console.error(`${o} Failed to delete all bookmarks:`,b),b}}async function C(b,p,x=0,{replaceOriginals:w=!1,complete:M,failure:g="bookmark_merge_failed"}={}){if(!Number.isFinite(x))throw new Error("Invalid bookmark offset");if(b.some(y=>!y.id))throw new Error("Stored bookmark identity required for copying");let E=b.map(({id:y,itemId:H})=>({id:y,itemId:H,copyId:d()})),f=p;try{return await i({reason:"sync",operations:y=>E.map(({id:H,itemId:T,copyId:O})=>{let A=y[H];if(!A||A.itemId!==T)throw new Error("Bookmark selection changed before sync");if(!Number.isFinite(A.timestamp)||!Number.isFinite(A.timestamp+x))throw new Error("Invalid bookmark offset");return{...$(w?"replace":"copy",O,{itemId:f.itemId,tmdbId:f.tmdbId??null,tvdbId:f.tvdbId??null,mediaType:f.mediaType??"",name:f.name??"",seasonNumber:f.seasonNumber??null,episodeNumber:f.episodeNumber??null},T),SourceId:H,Offset:x}}),before:M&&(async()=>{f=await M()}),result:y=>E.flatMap(({copyId:H})=>h(y,H)??[]),nothing:y=>{if(y)throw new Error("Bookmark owner changed before sync");return[]},failure:()=>g})}catch(y){throw console.error(`${o} Failed to sync bookmarks:`,y),y}}async function F(b,p){if(!Number.isFinite(p))throw new Error("Invalid offset");let x=b.map(({id:w,itemId:M})=>({id:w,itemId:M}));return i({reason:"offset",operations:w=>x.flatMap(({id:M,itemId:g})=>{let E=w[M];if(!E||E.itemId!==g||!Number.isFinite(E.timestamp))return[];if(!Number.isFinite(E.timestamp+p))throw new Error("Invalid bookmark offset");return[{...$("offset",M,void 0,g),Offset:p}]}),result:(w,M)=>M.length,nothing:w=>{if(w)throw new Error("Bookmark owner changed before offset adjustment");return 0},failure:()=>"bookmark_offset_failed"})}async function v(){let b=e.userConfig,p=_(e),x=b?.bookmark?.bookmarks||{},w=Object.entries(x).filter(([,g])=>g?.mediaType==="tv"&&g.itemId&&g.episodeNumber==null);if(w.length===0)return;let M=[];for(let[g,E]of w){if(!p())return;try{let f=await c(E.itemId);if(!p())return;f?.episodeNumber!=null&&M.push([g,E.itemId,f])}catch{}}if(M.length!==0)try{let g=await i({operations:E=>M.flatMap(([f,y,H])=>{let T=E[f];return T&&T.itemId===y&&T.episodeNumber==null?[$("backfill",f,{seasonNumber:H.seasonNumber,episodeNumber:H.episodeNumber,...H.tvdbId?{tvdbId:H.tvdbId}:{}},y)]:[]}),result:(E,f)=>f.length,nothing:()=>0});g&&console.log(`${o} Backfilled episode metadata for ${g} bookmark(s)`)}catch(g){console.warn(`${o} Failed to save backfilled episode metadata:`,g)}}async function B(){let b=_(e),p=new Set(Object.values(a()).flatMap(y=>y?.itemId||[]));if(!t().getCurrentUserId?.())return{cleaned:0,errors:0};let x=await qe(e,t(),p);if(!b())return{cleaned:0,errors:0};let w=[...x.values()].filter(y=>y.loadFailed).length,M=y=>!!y&&x.get(y)?.orphaned===!0,g=Object.entries(a()).flatMap(([y,H])=>M(H?.itemId)?[y]:[]),E=0,f=!1;try{E=await i({reason:"delete",operations:y=>g.flatMap(H=>{let T=y[H]?.itemId;return M(T)?[$("delete",H,void 0,T)]:[]}),result:(y,H)=>H.length,nothing:()=>0,failure:()=>"bookmark_cleanup_failed"})}catch(y){console.error(`${o} Failed to delete bookmarks of missing items:`,y),w+=g.length,f=!0}return console.log(`${o} Cleanup: ${E} orphaned bookmarks removed, ${w} errors`),{cleaned:E,errors:w,...f?{told:f}:{}}}return{addBookmark:m,updateBookmark:L,deleteBookmark:k,deleteAllBookmarks:I,syncBookmarks:C,backfillEpisodeMetadata:v,cleanupOrphanedBookmarks:B,findBookmarksForItem:s,fetchItemDetails:c,forgetItemDetails:u,knownDetails:S,formatTimestamp:Y,adjustOffsets:F}}function ze(){return Array.from(document.querySelectorAll("#videoOsdPage")).find(e=>!e.classList.contains("hide"))||null}function N(e){let t=ze();return t?t.querySelector(e):document.getElementById("videoOsdPage")?null:document.querySelector(e)}function We(e){let t=".btnVideoOsdSettings";return e.some(n=>Array.from(n.addedNodes).some(r=>r instanceof Element&&(r.matches(t)||!!r.querySelector(t))))}var Ge=()=>N(".videoOsdBottom .btnUserRating[data-id]")?.dataset.id||null,At=e=>e.replace(/\p{Nd}/gu,t=>{let n=t.codePointAt(0)??0,r=n;for(;/\p{Nd}/u.test(String.fromCodePoint(r-1));)r--;return String((n-r)%10)});function ye(e){let t=At(String(e??"")).replace(/\s+/g,""),n=/^(-)?(\d+(?::\d{1,2}){1,2})$/.exec(t);if(!n||!n[2])return null;let r=n[2].split(":").reduce((o,i)=>o*60+Number(i),0);return n[1]?-r:r}function Ye(){let e=N(".osdPositionText");if(!e||e.classList.contains("hide"))return null;let t=ye(e.textContent);return t!==null&&t>=0?t:null}function ne(){let e=N(".osdDurationText");if(!e||e.classList.contains("hide"))return null;let t=ye(e.textContent);if(t===null)return null;if(t>=0)return t>0?t:null;let n=Ye();return n===null?null:n-t}function Ft(){if(ne()===null)return null;let e=N(".btnUserRating[data-id]");return e&&e.getAttribute("data-id")||""}function Nt(e,t){return!!e&&!!t&&e.key===t.key&&Math.abs(e.duration-t.duration)<=3}function _t(){let e=N(".btnPause .material-icons");return e?e.classList.contains("play_arrow")?!0:e.classList.contains("pause")?!1:null:null}function Qe(e){let t=N(".osdPositionSlider");return!t||t.disabled||!Number.isFinite(e)||ne()===null?!1:(t.value=String(Math.min(100,Math.max(0,e))),t.dispatchEvent(new Event("change",{bubbles:!0})),!0)}function Rt(e){let t=N(".osdPositionSlider"),n=ne();return!t||t.disabled||!n||!Number.isFinite(e)?!1:Qe(Math.max(0,e)/n*100)}var X={activeOsdPage:ze,parseRunningTime:ye,positionSeconds:Ye,durationSeconds:ne,itemKey:Ft,sameItem:Nt,isPaused:_t,seekTo:Rt,seekToPercent:Qe};function oe(e){return(e||"").match(/\/[Vv]ideos\/([0-9a-fA-F-]{32,36})\b/)?.[1]??null}function Xe(e){try{let t=e.indexOf("?");if(t===-1||e.substring(0,t).toLowerCase().endsWith(".m3u8"))return 0;let n=0;for(let[r,o]of new URLSearchParams(e.substring(t+1))){let i=r.toLowerCase();if((i==="static"||i==="copytimestamps")&&String(o).toLowerCase()==="true")return 0;if(i==="starttimeticks"){let a=parseInt(o,10);Number.isFinite(a)&&a>0&&(n=a)}}return n}catch(t){return console.warn("\u{1FABC} Jellyfin Enhanced: auto-skip offset parse failed",t),0}}var Dt=1e7;function Ze({manager:e}){function t(){let n=e();return n?.syncPlayEnabled===!0?n:null}return{active:()=>t()!==null,seek(n,r){let o=t();return o?.seek(Math.round(r*Dt)+Xe(n.currentSrc||n.src||"")),o!==null},play(){let n=t();return n?.unpause(),n!==null}}}var Z=e=>e!==null&&typeof e=="object";function Je(e){let t;return(n,r)=>{try{t||window.webpackChunk?.push([[e],{},i=>{t=i}]);for(let[i,a]of Object.entries(t?.m??{})){if(!String(a).includes(n))continue;let l=Object.values(t?.(i)??{}).find(r);if(l)return l}}catch{}return null}}var $t=e=>Z(e)&&typeof e.seek=="function"&&typeof e.unpause=="function",Ut=2;function Kt(e,{duration:t,currentSrc:n,src:r}){let o=oe(n||r||"");if(o)return we(o)===we(e.Id);let i=e.RunTimeTicks;return typeof i!="number"||!i||!Number.isFinite(t)||Math.abs(i/1e7-t)<=Ut}var we=e=>String(e).replace(/-/g,"").toLowerCase();function et(e){let t=Je(e),n;function r(){return n===void 0&&(n=t("seekRelative=",$t)),n}function o(i){let a=r(),l=a?.getCurrentPlayer?.();if(!a||!Z(l)||l.isLocalPlayer!==!0)return null;let u=a.currentItem?.(l),S=a.currentMediaSource?.(l);if(!Z(u)||!Z(S)||!a.setAudioStreamIndex||!a.setSubtitleStreamIndex||i&&!Kt(u,i))return null;let c=a.playMethod?.(l)==="Transcode",d=l.canSetAudioStreamIndex;return{item:u,source:S,transcoded:c,itemId:we(u.Id),audioIsInStream:c||typeof d!="function"||!d.call(l),track(s){let m=s==="audio"?a.getAudioStreamIndex?.(l):a.getSubtitleStreamIndex?.(l);return typeof m=="number"?m:-1},choose(s,m){s==="audio"?a.setAudioStreamIndex?.(m,l):a.setSubtitleStreamIndex?.(m,l)}}}return{manager:r,playing:o}}var qt=et("je-bookmarks-group"),Vt=Ze(qt),U=()=>document.querySelector(".videoPlayerContainer video");function J(){let e=U(),t=oe(e?.currentSrc||e?.src||"");return t?t.replace(/-/g,"").toLowerCase():Ge()}function tt(e){return e?e.currentTime||0:X.positionSeconds()}function re(e){return e?e.duration:X.durationSeconds()}function ie(e,t){return e?(Vt.seek(e,t)||(e.currentTime=t),!0):X.seekTo(t)}function nt(){let e=U();if(e)return`${e.currentSrc||e.src||window.location.href}|${J()??""}`;let t=X.itemKey();return t===null?null:`${window.location.href}|${t}`}var he=3e4,ve=()=>document.querySelectorAll(".je-bookmark-marker").forEach(e=>e.remove());function ot(){let e=N(".videoOsdBottom")?.querySelector('.osdPositionSlider, .sliderBubble, .mdl-slider, input[type="range"]');return e?.closest(".osdPositionSliderContainer, .sliderContainer")||e?.parentElement||null}function rt(e){let t=re(e);return t&&Number.isFinite(t)?t:null}function it(e,t){return function(r,o){let i=t.current(),a=ot(),l=rt(r);return!a||l===null?!1:(window.getComputedStyle(a).position==="static"&&(a.style.position="relative"),a.querySelectorAll(".je-bookmark-marker").forEach(u=>u.remove()),o.forEach(u=>{if(!Number.isFinite(u.timestamp)||u.timestamp<0)return;let S=u.timestamp/l*100,c=u.exactMatch?"#00d4ff":"#ffa500",d=document.createElement("div");d.className="je-bookmark-marker",d.style.cssText=`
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
      `;let s=document.createElement("span");s.className="material-icons",s.setAttribute("aria-hidden","true"),s.textContent="location_pin",s.style.cssText=`
        font-size: 24px;
        color: ${c};
        filter: drop-shadow(0 2px 4px rgba(0,0,0,0.8));
        pointer-events: none;
      `,d.appendChild(s);let m=u.label||e.t("bookmark_no_label"),h=u.exactMatch?"":` ${e.t("bookmark_file_changed")}`;d.title=`${m} - ${Y(u.timestamp)}${h}`,d.addEventListener("click",L=>{!i()||r&&!r.isConnected||(L.stopPropagation(),ie(U()||r,u.timestamp)&&e.toast(`${e.t("toast_jumped_to_bookmark")}: ${Y(u.timestamp)}`,2e3))}),a.appendChild(d)}),!0)}}function at(e,t){let n=null,r="waiting",o=0,i=()=>{n=null,r="waiting",o=0};function a(){let l=nt();if(l!==n&&(n!==null&&ve(),i(),n=l),n===null||r!=="waiting"||performance.now()<o||!J()||!ot()||rt(U())===null)return;r="drawing";let u=n;e().catch(()=>!1).then(S=>{n!==u||r!=="drawing"||(r=S?"drawn":"waiting",!S&&(o=performance.now()+he,t()))})}return{inject:a,reset:i}}function st(e,t,n=new Map){let r=new Map;for(let a of t){let l=a.key;for(;r.has(l);)l+="+";let u=n.get(l);u&&a.touch?.(u),r.set(l,u??a.make())}let o=new Set(r.values());for(let a of[...e.childNodes])o.has(a)||a.remove();let i=e.firstChild;for(let a of o)a===i?i=i.nextSibling:e.insertBefore(a,i);return r}var xe="data-row",G=e=>document.importNode(e,!0),lt=e=>`${e.tagName}.${e.classList[0]??""}`;function zt(e,t,n){for(let{name:r,value:o}of n.attributes)if(t.getAttribute(r)!==o){if(r==="class"){for(let i of t.classList)n.classList.contains(i)||e.classList.remove(i);e.classList.add(...n.classList)}else e.setAttribute(r,o);r==="value"&&e instanceof HTMLInputElement&&e.value!==o&&(e.value=o)}for(let{name:r}of[...t.attributes])n.hasAttribute(r)||e.removeAttribute(r)}var dt=e=>e.firstElementChild?.hasAttribute(xe)??null;function Wt(e,t,n){let r=new Map,o=new Map;[...t.children].forEach((i,a)=>{let l=e.children[a],u=i.getAttribute(xe)??"";l instanceof HTMLElement&&(r.set(u,i),o.set(u,l))}),st(e,[...n.children].map(i=>{let a=i.getAttribute(xe)??"";return{key:a,make:()=>G(i),touch:l=>{let u=r.get(a);u&&Ie(l,u,i)}}}),o)}function Ie(e,t,n){if(t.isEqualNode(n))return e;if(lt(t)!==lt(n)||n.tagName==="IMG"){let u=G(n);return e.replaceWith(u),u}zt(e,t,n);let r=dt(t),o=dt(n);if(r&&o===!1)return e.replaceChildren(...[...n.childNodes].map(G)),e;if(r||r===null&&o)return Wt(e,t,n),e;let i=[...t.childNodes],a=[...n.childNodes],l=[...e.childNodes];a.forEach((u,S)=>{let c=i[S],d=l[S];!c||!d?e.insertBefore(G(u),l[i.length]??null):c instanceof Element&&u instanceof Element&&d instanceof Element?Ie(d,c,u):c.isEqualNode(u)||d.replaceWith(G(u))});for(let u of l.slice(a.length,i.length))u.remove();return e}function ct(e,t,n){let r=t.firstElementChild;if(!r)throw new Error("Nothing to draw");return{html:e,parsed:r,live:n?Ie(n.live,n.parsed,r):G(r)}}function V(e,t){let n=e.querySelector(t);if(!n)throw new Error("Missing bookmark control: "+t);return n}var Gt=400;function ut(){let e=-1/0;return()=>{let t=performance.now(),n=t-e>=Gt;return e=t,n}}var mt=`.je-bm-player-modal-overlay {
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
`;var Qt=["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"];function ft(e,t,n,r){let{escapeHtml:o}=e,i=ut(),a=null;async function l(c="add",d=null){u(c,d,null)}function u(c,d,s){let m=c==="edit"?d:null;if(a?.element.isConnected){if(a.edits===(m?.id??null)){V(a.element,"#bookmark-label").focus();return}a.close()}let h=t.current(),L=U(),k=s?.timestamp??tt(L);if(c==="add"&&k===null){e.toast(e.t("toast_player_unsupported"),3e3);return}let I=r()?.itemId;if(!I){e.toast(e.t("toast_bookmark_no_item"),3e3,{failed:!0});return}let C=m?m.timestamp:k??0,F=m?e.t("bookmark_edit_title"):e.t(c==="view"?"bookmark_existing_title":"bookmark_add_title"),v=document.createElement("div");v.className="je-bm-player-modal-overlay",v.innerHTML=`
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
                value="${o(n.formatTimestamp(C))}"
                readonly>
            </div>
            <div class="je-bookmark-input-group">
              <label for="bookmark-label">${e.t("bookmark_label_label")}</label>
              <input
                type="text"
                id="bookmark-label"
                class="je-bookmark-input"
                placeholder="${o(e.t("bookmark_label_placeholder"))}"
                value="${o(s?.label??m?.label)}"
                maxlength="100">
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-submit">${m?e.t("bookmark_save"):e.t("bookmark_add")}</button>
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${o(e.t("remove_confirm_cancel"))}</span>
          </button>
        </div>
      </div>
    `,v.setAttribute("aria-label",F);let B=document.createElement("style");B.textContent=mt,v.prepend(B);for(let T of["keydown","keyup","keypress","wheel","command"])v.addEventListener(T,O=>O.stopPropagation(),{passive:!0});v.addEventListener("keydown",T=>{let O=Qt[T.keyCode-37];if(!O||!e.core?.ui?.isTvLayout?.())return;let A=new KeyboardEvent("keydown",{key:O,code:O,cancelable:!0});window.dispatchEvent(A),A.defaultPrevented&&T.preventDefault()});let b=V(v,".je-bookmark-modal"),p=V(v,"#bookmark-label"),x=[],w;function M(){let T=n.knownDetails(I??"");V(v,".je-bookmark-hero-subtitle").textContent=T?T.name||e.t("requests_unknown"):"";let{bookmarks:O}=T?n.findBookmarksForItem(T.itemId,T.tmdbId,T.tvdbId,T.seasonNumber,T.episodeNumber,T.mediaType):n.findBookmarksForItem(I??"");x=O.sort((R,q)=>R.timestamp-q.timestamp);let A=document.createElement("template"),j=S(x),P=v.contains(document.activeElement);A.innerHTML=j,w=ct(j,A.content,w),w.live.parentElement!==b&&b.appendChild(w.live),P&&!v.contains(document.activeElement)&&p.focus()}M(),document.body.appendChild(v);let g=()=>{if(m&&!e.userConfig?.bookmark?.bookmarks[m.id]){E();return}M(),y()};document.addEventListener("je-bookmarks-updated",g);let E=t.modal(v,()=>{document.removeEventListener("je-bookmarks-updated",g),a?.element===v&&(a=null)});a={element:v,close:E,edits:m?.id??null};let f=()=>h()&&a?.element===v,y=()=>{n.knownDetails(I)||n.fetchItemDetails(I).then(T=>{T&&f()&&M()})};p.focus(),y(),V(v,".je-bookmark-modal-close").addEventListener("click",E),V(v,".je-bookmark-btn-cancel").addEventListener("click",E),V(v,".je-bookmark-btn-submit").addEventListener("click",()=>{f()&&H({itemId:I,timestamp:C,label:p.value.trim()})});async function H(T){E();let O=await(m?n.updateBookmark(m.id,{label:T.label}):n.addBookmark(T.timestamp,T.label,T.itemId).catch(()=>null));if(h()){if(O){e.toast(e.t("toast_bookmark_updated"),2e3);return}if(m&&(O===null||!e.userConfig?.bookmark?.bookmarks[m.id])){e.toast(e.t("bookmark_gone"),4e3,{failed:!0});return}!document.querySelector("[data-je-window]")&&r()?.itemId===T.itemId&&u(c,d,T)}}b.addEventListener("click",T=>{let O=T.target instanceof Element?T.target.closest(".je-bookmark-btn[data-bookmark-id]"):null,A=O&&x.find(j=>j.id===O.dataset.bookmarkId);if(!(!A||!f()))if(O.classList.contains("je-bookmark-btn-delete")){if(!i())return;n.deleteBookmark(A.id).then(j=>{j&&h()&&e.toast(e.t("toast_bookmark_deleted"),2e3)})}else ie(U()||L,A.timestamp)&&(e.toast(`${e.t("toast_jumped_to_bookmark")}: ${o(n.formatTimestamp(A.timestamp))}`,2e3),E())})}function S(c){return c.length?`<div class="je-bookmark-list">
      <div class="je-bookmark-list-header">
        <div class="je-bookmark-list-title">${e.t("bookmark_existing_title")}</div>
        <div class="je-bookmark-list-count">${Number(c.length)}</div>
      </div>
      <div>${c.map(d=>`
        <div class="je-bookmark-item" data-row="${o(d.id)}">
          <div class="je-bookmark-item-marker"></div>
          <div class="je-bookmark-item-content">
            <div class="je-bookmark-item-time">${o(n.formatTimestamp(d.timestamp))}</div>
            ${d.label?`<div class="je-bookmark-item-label">${o(d.label)}</div>`:""}
            ${d.exactMatch?"":`<div class="je-bookmark-item-warning">${e.t("bookmark_file_changed")}</div>`}
          </div>
          <div class="je-bookmark-item-actions">
            <button class="je-bookmark-btn je-bookmark-btn-jump" data-bookmark-id="${o(d.id)}" title="${o(e.t("bookmark_jump"))}">
              <span class="material-icons" aria-hidden="true">forward</span>
            </button>
            <button class="je-bookmark-btn je-bookmark-btn-delete" data-bookmark-id="${o(d.id)}" title="${o(e.t("bookmark_delete_confirm"))}">
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </div>
        </div>`).join("")}</div>
    </div>`:`<div class="je-bookmark-empty"><div>${e.t("bookmark_none")}</div></div>`}return l}function kt(e,t){let r=document.createElement.call(document,e,t);return r.getAttribute("is")!==t&&r.setAttribute("is",t),r}var{ctx:W,getApi:pt}=le();function Xt(e){let t=ke(W,"bookmarks");if(!e.pluginConfig?.BookmarksEnabled){console.log("\u{1FABC} Jellyfin Enhanced: Bookmarks feature is disabled");return}let n="\u{1FABC} Jellyfin Enhanced: Bookmarks:";function r(){let v=J();return v||console.debug(`${n} No item ID found`),v?{itemId:v}:null}let o=Ve(e,pt,r,t.keep),{addBookmark:i,updateBookmark:a,deleteBookmark:l,deleteAllBookmarks:u,syncBookmarks:S,backfillEpisodeMetadata:c,cleanupOrphanedBookmarks:d,findBookmarksForItem:s,fetchItemDetails:m,formatTimestamp:h,adjustOffsets:L}=o;t.listen(window,"je:spoiler-state-changed",o.forgetItemDetails);let k=ft(e,t,o,r),I=it(e,t);async function C(){let v=t.current(),B=U();if(!B&&re(null)===null)return!1;let b=r();if(!b)return!1;let p=await m(b.itemId);if(!v()||r()?.itemId!==b.itemId)return!1;if(!p)return console.log(`${n} Failed to fetch item details`),!1;let{bookmarks:x}=s(p.itemId,p.tmdbId,p.tvdbId,p.seasonNumber,p.episodeNumber,p.mediaType);return document.querySelector(".videoPlayerContainer video")!==B?!1:I(B,x)}t.listen(document,"je-bookmarks-updated",()=>{C()}),W.own.bookmarks={add:i,update:a,delete:l,deleteAll:u,findForItem:s,showModal:k,updateMarkers:C,formatTimestamp:h,syncBookmarks:S,itemDetails:m,cleanupOrphaned:d,backfillEpisodeMetadata:c,adjustOffsets:L};function F(){if(N("#jeBookmarkBtn"))return;let v=N(".videoOsdBottom .buttons.focuscontainer-x");if(!v)return;let B=v.querySelector(".btnVideoOsdSettings");if(!B)return;let b=kt("button","paper-icon-button-light");b.id="jeBookmarkBtn",b.classList.add("autoSize","paper-icon-button-light"),b.title=e.t("shortcut_BookmarkCurrentTime"),b.innerHTML='<span class="largePaperIconButton material-icons" aria-hidden="true">bookmark_add</span>',b.onclick=p=>{p.stopPropagation(),k("add")},B.parentElement?.insertBefore(b,B),console.log(`${n} \u2713 Added OSD bookmark button`)}W.own.initializeBookmarks=(function(){let v=!1,B=[];return He(e,{name:"bookmarks-player",config:["BookmarksEnabled"],words:!0,enabled:()=>!!e.pluginConfig?.BookmarksEnabled,start(p){return b(),p(()=>{W.own.cleanupBookmarks?.()}),x=>{let w=x.words&&N("#jeBookmarkBtn");w&&(w.title=e.t("shortcut_BookmarkCurrentTime"))}}});function b(){if(v){console.log(`${n} Already initialized, skipping...`);return}v=!0,console.log(`${n} Initializing enhanced bookmarks...`);let p=null,x=()=>{if(p===e.userConfig)return;p=e.userConfig,(e.userConfig?.bookmarkRevision!==null?Promise.resolve():ce(e,pt).then(P=>{P&&document.dispatchEvent(new CustomEvent("je-bookmarks-updated",{detail:{reason:"elsewhere"}}))})).then(c).catch(P=>console.warn(`${n} Backfill failed:`,P))};x(),document.addEventListener("je:user-data-loaded",x),B.push(()=>document.removeEventListener("je:user-data-loaded",x));let w=at(C,()=>f()),M="je-bookmarks-osd";function g(j,P){let R,q=()=>{R!==void 0&&window.clearTimeout(R),R=void 0};return B.push(q),(...bt)=>{q();let gt=t.current();R=window.setTimeout(()=>{R=void 0,v&&gt()&&j(...bt)},P)}}let E=g(()=>{!e.isVideoPage()||!N(".videoOsdBottom")||(F(),w.inject())},200),f=g(E,he),y=e.helpers.onBodyMutation("je-bookmarks-button",j=>{e.isVideoPage()&&We(j)&&F()},{priority:1,outsideCards:!0});B.push(()=>y.unsubscribe());function H(){if(!e.isVideoPage()){e.helpers.disconnectObserver(M);return}e.helpers.createObserver(M,E,document.body,{childList:!0,subtree:!0})}let T=g(j=>{j.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),O=g(j=>{j.target instanceof HTMLVideoElement&&e.isVideoPage()&&E()},300),A=()=>{e.isVideoPage()?(w.reset(),H(),E()):(w.reset(),e.helpers.disconnectObserver(M))};document.addEventListener("playing",T,!0),B.push(()=>document.removeEventListener("playing",T,!0)),document.addEventListener("loadedmetadata",O,!0),B.push(()=>document.removeEventListener("loadedmetadata",O,!0)),document.addEventListener("viewshow",A),B.push(()=>document.removeEventListener("viewshow",A)),e.isVideoPage()&&(H(),E()),W.own.cleanupBookmarks=function(){t.cancelPending(),B.forEach(j=>j()),ve(),document.querySelectorAll("#jeBookmarkBtn, .je-bm-player-modal-overlay").forEach(j=>j.remove()),B=[],e.helpers.disconnectObserver(M),v=!1,console.log(`${n} Cleaned up`)},t.keep(W.own.cleanupBookmarks),console.log(`${n} \u2713 Initialized`)}})()}Xt(W.core);})();
})();
