(() => {
"use strict";(()=>{function S(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function M(e,t){return e[t]}var $=S("features/bookmarks/host");var U=M($,"bookmarksHost");var W=M($,"lease");var Q=M($,"readItem"),V=M($,"readItems");function X(e,t,o=new Map){let n=new Map;for(let r of t){let d=r.key;for(;n.has(d);)d+="+";let c=o.get(d);c&&r.touch?.(c),n.set(d,c??r.make())}let s=new Set(n.values());for(let r of[...e.childNodes])s.has(r)||r.remove();let l=e.firstChild;for(let r of s)r===l?l=l.nextSibling:e.insertBefore(r,l);return n}var H="data-row",T=e=>document.importNode(e,!0),Y=e=>`${e.tagName}.${e.classList[0]??""}`;function ge(e,t,o){for(let{name:n,value:s}of o.attributes)if(t.getAttribute(n)!==s){if(n==="class"){for(let l of t.classList)o.classList.contains(l)||e.classList.remove(l);e.classList.add(...o.classList)}else e.setAttribute(n,s);n==="value"&&e instanceof HTMLInputElement&&e.value!==s&&(e.value=s)}for(let{name:n}of[...t.attributes])o.hasAttribute(n)||e.removeAttribute(n)}var Z=e=>e.firstElementChild?.hasAttribute(H)??null;function we(e,t,o){let n=new Map,s=new Map;[...t.children].forEach((l,r)=>{let d=e.children[r],c=l.getAttribute(H)??"";d instanceof HTMLElement&&(n.set(c,l),s.set(c,d))}),X(e,[...o.children].map(l=>{let r=l.getAttribute(H)??"";return{key:r,make:()=>T(l),touch:d=>{let c=n.get(r);c&&B(d,c,l)}}}),s)}function B(e,t,o){if(t.isEqualNode(o))return e;if(Y(t)!==Y(o)||o.tagName==="IMG"){let c=T(o);return e.replaceWith(c),c}ge(e,t,o);let n=Z(t),s=Z(o);if(n&&s===!1)return e.replaceChildren(...[...o.childNodes].map(T)),e;if(n||n===null&&s)return we(e,t,o),e;let l=[...t.childNodes],r=[...o.childNodes],d=[...e.childNodes];r.forEach((c,m)=>{let a=l[m],i=d[m];!a||!i?e.insertBefore(T(c),d[l.length]??null):a instanceof Element&&c instanceof Element&&i instanceof Element?B(i,a,c):a.isEqualNode(c)||i.replaceWith(T(c))});for(let c of d.slice(r.length,l.length))c.remove();return e}function J(e,t,o){let n=t.firstElementChild;if(!n)throw new Error("Nothing to draw");return{html:e,parsed:n,live:o?B(o.live,o.parsed,n):T(n)}}var xe=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function N(){window.addEventListener("keydown",ee,!0),window.addEventListener("keyup",F,!0)}function F(){window.removeEventListener("keydown",ee,!0),window.removeEventListener("keyup",F,!0)}function ee(e){if(!e.repeat){F();return}xe(e)&&(e.preventDefault(),e.stopImmediatePropagation())}function te(e){let t="key"in e?e.key:void 0,o="keyCode"in e?e.keyCode:void 0;return t==="Escape"||t==="BrowserBack"||t==="GoBack"||o===27||o===10009||o===461}var he='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',ve="[data-je-window]";function oe(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(he)].filter(o=>o.tabIndex>=0&&(!t||o.getClientRects().length>0))}function je(e,t){let o=document.activeElement,n=e.core?.ui?.isTvLayout?.()?oe(t)[0]:void 0;o!==t&&t.contains(o)||o===t&&!n||(N(),(n??t).focus({preventScroll:!0}))}function ne(e,t,o,n){let s=document.activeElement,l=e.core?.ui,r=window.location.href,d=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),d&&!t.hasAttribute("aria-label")&&(d.id||(d.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",d.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let c=a=>{if([...document.querySelectorAll(ve)].pop()!==t)return;if(te(a)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;a.preventDefault(),a.stopImmediatePropagation(),o(),l?.swallowTvBack?.();return}if(a.key!=="Tab")return;let i=oe(t),f=i[0]??t,g=i[i.length-1]??t,p=document.activeElement,w=!t.contains(p),h=a.shiftKey?p===f||p===t||w?g:null:p===g||w?f:null;h&&(a.preventDefault(),h.focus())},m=()=>{window.location.href!==r&&o()};return document.addEventListener("keydown",c,!0),window.addEventListener("popstate",m),je(e,t),()=>{document.removeEventListener("keydown",c,!0),window.removeEventListener("popstate",m),t.removeAttribute("data-je-window");let a=document.activeElement;if(a&&a!==document.body&&!t.contains(a))return;let i=s instanceof HTMLElement&&s!==document.body&&s.isConnected?s:n?.();i&&(N(),i.focus({preventScroll:!0}))}}var re=`.je-question {
  position: fixed;
  inset: 0;
  z-index: 1000001;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, .75);
}
.je-question-box {
  box-sizing: border-box;
  width: 90%;
  max-width: 480px;
  max-height: 85vh;
  overflow-y: auto;
  padding: 24px;
  border-radius: 12px;
  background: #181818;
  color: #fff;
  box-shadow: 0 8px 32px rgba(0, 0, 0, .8);
}
.je-question-title { margin: 0 0 12px; font-size: 20px; font-weight: 600; }
.je-question-text { margin: 0; color: #ccc; line-height: 1.5; }
.je-question-answers { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; margin-top: 24px; }
.je-question-answers button {
  padding: 10px 20px;
  border: 1px solid rgba(255, 255, 255, .2);
  border-radius: 6px;
  background: rgba(255, 255, 255, .08);
  color: #fff;
  font: inherit;
  cursor: pointer;
}
.je-question-answers button:hover { background: rgba(255, 255, 255, .15); }
.je-question-answers button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.je-question-answers .je-question-yes { background: #b3261e; border-color: #b3261e; }
.je-question-answers .je-question-yes:hover { background: #c9372e; }
`;var Ie=e=>(t,o)=>{let n=()=>{t.isConnected&&(t.remove(),s(),o())},s=ne(e,t,n);return t.querySelector("button")?.focus(),n};function se(e,{text:t,accept:o},n=Ie(e)){return new Promise(s=>{let l=document.createElement("div"),r=document.createElement("div");l.className="je-question",r.className="je-question-box";let d=(p,w,h)=>Object.assign(document.createElement(p),{className:w,textContent:h}),c=d("div","je-question-answers",""),m=d("button","je-question-no",e.t("remove_confirm_cancel")),a=d("button","je-question-yes",o);m.type=a.type="button",c.append(m,a),r.append(d("h2","je-question-title",o),d("p","je-question-text",t),c),l.append(d("style","",re),r),document.body.appendChild(l);let i=!1,f=n(l,()=>{s(i)});m.addEventListener("click",f);let g=p=>p.detail<2;a.addEventListener("click",p=>{g(p)&&(i=!0,f())}),l.addEventListener("click",p=>{p.target===l&&g(p)&&f()})})}function P(e){let t=Number.isFinite(e)?Math.max(0,e):0,o=Math.floor(t/3600),n=Math.floor(t%3600/60),s=Math.floor(t%60);return o>0?`${o}:${String(n).padStart(2,"0")}:${String(s).padStart(2,"0")}`:`${n}:${String(s).padStart(2,"0")}`}function R(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function ae(e){let t=Object.entries(e).flatMap(([l,r])=>{let d=r.episodeNumber!=null?`:s${r.seasonNumber??"x"}e${r.episodeNumber}`:"",c=r.mediaType?R(r.mediaType):"";return[r.tmdbId?`tmdb:${r.tmdbId}`:"",r.tvdbId?`tvdb:${r.tvdbId}`:""].filter(Boolean).map(m=>({number:m+d,kind:c,episode:d,bookmark:{...r,id:l}}))}),o=new Map;for(let{number:l,kind:r}of t)r&&o.set(l,(o.get(l)??new Set).add(r));let n=new Map;for(let{number:l,kind:r,episode:d,bookmark:c}of t){let m=[...o.get(l)??[]],a=`${r||(m.length===1?m[0]:"")}:${l}`,i=n.get(a)??{episode:d,items:new Map};n.set(a,i),i.items.set(c.itemId,[...i.items.get(c.itemId)??[],c])}let s=new Map;for(let{episode:l,items:r}of n.values()){if(r.size<2)continue;let d=JSON.stringify([l,[...r.keys()].sort()]),c=s.get(d)??new Map;s.set(d,c);for(let[m,a]of r)c.set(m,new Map([...c.get(m)??[],...a.map(i=>[i.id,i])]))}return[...s.values()].map(l=>{let r=Object.assign(Object.create(null),Object.fromEntries([...l].map(([c,m])=>[c,[...m.values()]]))),d=Object.values(r).flat();return{itemGroups:r,totalBookmarks:d.length,name:d[0]?.name||""}})}var Te=({seasonNumber:e,episodeNumber:t})=>e==null&&t==null?"":`S${e??"?"}:E${t??"?"}`,_e=(e,t,o)=>o||R(e.mediaType)==="movie"?e.name||t||"":t||Te(e);function q({itemGroups:e,name:t},o,n){let s=Object.keys(e),l=Object.values(e)[0]?.[0];return l?_e(l,s.map(r=>o.get(r)).find(Boolean),s.every(r=>n.get(r)==="missing")):t}function A(e,t){let o=e.find(n=>t.get(n)==="present")??null;return{primaryItemId:o,itemIds:o===null?e:[o,...e.filter(n=>n!==o)]}}var ie=(e,t,o)=>e===t?"primary":o.get(e)??"unknown";function le(e,t){let o=s=>JSON.stringify([s.timestamp,s.label||""]),n=new Set((e[t]??[]).map(o));return Object.entries(e).flatMap(([s,l])=>s===t?[]:l).filter(s=>!n.has(o(s))&&!!n.add(o(s)))}function j(e,t){let o=e.querySelector(t);if(!o)throw new Error("Missing bookmark control: "+t);return o}function de(e){let t=document.createElement("template");return t.innerHTML=e,t.content}function ce(e){return typeof e!="object"||e===null?!1:"status"in e&&e.status===404||"statusCode"in e&&e.statusCode===404||"message"in e&&typeof e.message=="string"&&/^404(?:\b|$)/.test(e.message)}var D=50,Ee=4,me=e=>e.replace(/-/g,"").toLowerCase(),E={item:null,orphaned:!1,loadFailed:!0};async function ue(e,t){let o=0,n=async()=>{for(let s=e[o++];s!==void 0;s=e[o++])await t(s)};await Promise.all(Array.from({length:Math.min(Ee,e.length)},n))}async function pe(e,t,o){let n=new Map,s=t.getCurrentUserId(),l=[...new Set(o)];if(!s)return new Map(l.map(a=>[a,E]));let r=l.filter(a=>(a||n.set(a,{item:null,orphaned:!0,loadFailed:!1}),!!a)),d=[],c=W(e),m=Array.from({length:Math.ceil(r.length/D)},(a,i)=>r.slice(i*D,(i+1)*D));return await ue(m,async a=>{if(!c()){for(let i of a)n.set(i,E);return}try{let i=new Map(V(await t.ajax({type:"GET",url:t.getUrl("/Items",{userId:s,Ids:a.join(",")}),dataType:"json"})).map(f=>[me(f.Id),f]));for(let f of a){let g=i.get(me(f));g?n.set(f,{item:g,orphaned:!1,loadFailed:!1}):d.push(f)}}catch(i){console.warn(`Failed to fetch ${a.length} items:`,i);for(let f of a)n.set(f,{...E,error:i})}}),await ue(d,async a=>{if(!c()){n.set(a,E);return}try{n.set(a,{item:Q(await(e.helpers?.getItemCached?e.helpers.getItemCached(a,{userId:s}):t.getItem(s,a))),orphaned:!1,loadFailed:!1})}catch(i){console.warn(`Failed to fetch item ${a}:`,i),n.set(a,ce(i)?{item:null,orphaned:!0,loadFailed:!1}:{...E,error:i})}}),n}var Oe=S("features/bookmarks/lifetime"),fe=M(Oe,"createLifetime");var{ctx:_,getApi:Ce}=U();function Le(e){let t=fe(_,"library-modals"),o=_.own.bookmarksLibrary=_.own.bookmarksLibrary||{};if(!e?.pluginConfig?.BookmarksEnabled)return;let n=e.escapeHtml;function s(d,c="0"){let m=t.current(),a=d.bookmarks.filter(p=>p.syncedFrom);if(a.length===0){m()&&e.toast(e.t("bookmark_no_synced"),2e3);return}let i=document.createElement("div");i.className="je-bm-library-modal-overlay",i.innerHTML=`
      <div class="je-bm-library-modal-container" style="max-width: 550px;">
        <button class="je-bm-library-modal-close" aria-label="${e.escapeHtml(e.t("awards_close"))}">\xD7</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #2196f3; flex-shrink: 0;">schedule</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${e.t("bookmark_adjust_offset")}</h2>
              <p class="je-modal-subtitle">${e.t("bookmark_synced_count").replace("{count}",String(a.length))} ${e.t("bookmark_for_item").replace("{name}",()=>n(d.details.name||e.t("requests_unknown")))}</p>
            </div>
          </div>

          <div class="je-modal-info-box">
            <div class="je-modal-info-title"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">info</span> ${e.t("bookmark_synced_info_title")}</div>
            <div class="je-modal-info-text">${e.t("bookmark_synced_info_body")}</div>
          </div>

          <div style="margin-bottom: 24px;">
            <label for="offset-adjustment-input" class="je-modal-label"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">schedule</span> ${e.t("bookmark_offset_label")}</label>
            <input type="number" id="offset-adjustment-input" value="${n(c)}" step="0.1" placeholder="0" class="je-modal-input">
            <div class="je-modal-help-text">${e.t("bookmark_offset_help")}</div>
          </div>

          <div class="je-modal-list-container">
            <div class="je-modal-list-title">${e.t("bookmark_offset_affected")}</div>
            ${a.map(p=>`
              <div class="je-modal-list-item">
                <div class="je-modal-list-item-title">${n(p.label||e.t("bookmark_unlabeled"))}</div>
                <div class="je-modal-list-item-meta">${P(p.timestamp)} \u2022 ${e.t("bookmark_from").replace("{source}",()=>n(p.syncedFrom||""))}</div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${e.escapeHtml(e.t("remove_confirm_cancel"))}</span>
          </button>
          <button class="btnApplyOffset je-modal-btn-primary">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">check</span>
            <span>${e.t("bookmark_apply_offset")}</span>
          </button>
        </div>
      </div>
    `,document.body.appendChild(i);let f=t.modal(i);j(i,".je-bm-library-modal-close").addEventListener("click",f),j(i,".je-bookmark-btn-cancel").addEventListener("click",f),j(i,".btnApplyOffset").addEventListener("click",()=>{m()&&g(j(i,"#offset-adjustment-input").value)});async function g(p){let w=parseFloat(p)||0,h=window.location.href;f();try{let y=Number(await _.own.bookmarks.adjustOffsets(a,w));if(!m())return;y?e.toast(w===0?e.t("bookmark_offset_cleared").replace("{count}",String(y)):e.t("bookmark_offset_applied").replace("{count}",String(y)).replace("{offset}",`${w>0?"+":""}${w}s`),3e3):e.toast(e.t("bookmark_update_failed"),3e3,{failed:!0})}catch(y){console.error("Failed to apply offset:",y),m()&&window.location.href===h&&!document.querySelector(".je-bm-library-modal-overlay")&&s(d,p)}}}let l=d=>d.orphaned?"missing":d.loadFailed?"unknown":"present";async function r(d){let c=t.current(),m=ae(d);if(m.length===0){c()&&e.toast(e.t("bookmark_no_duplicates"),3e3);return}let a=[...new Set(m.flatMap(u=>Object.keys(u.itemGroups)))],i=new Map,f=new Map,g=(u,b)=>{b.loadFailed&&i.has(u)||(i.set(u,l(b)),f.set(u,b.item?.Name??""))};for(let u of a){let b=o.knownItem?.(u);b&&g(u,b)}let p={primary:"bookmark_primary_version",missing:"bookmark_old_version",present:"bookmark_other_version",unknown:"bookmark_item_load_failed"},w=m.map(u=>A(Object.keys(u.itemGroups),new Map)),h=()=>`<div style="margin-top: 20px;">
            ${m.map((u,b)=>{let k=Object.keys(u.itemGroups).every(v=>i.has(v)),{itemIds:x,primaryItemId:I}=w[b]=A(Object.keys(u.itemGroups),k?i:new Map);return`
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <div style="font-weight: 600; margin-bottom: 12px; color: #ff9800;">${n(q(u,f,i)||(k?e.t("requests_unknown"):"\u2026"))}</div>
                  <div style="font-size: 12px; color: #888; margin-bottom: 12px;">
                    ${e.t("bookmark_split_versions").replace("{count}",String(Number(u.totalBookmarks))).replace("{versions}",String(x.length))}
                  </div>
                  <div>${x.map(v=>{let z=u.itemGroups[v]??[],L=ie(v,I,i),K=k?L==="primary"||L==="present"?"#4caf50":"#ff9800":"#aaa";return`<div data-row="${n(v)}" data-version="${n(v)}" data-state="${k?n(L):""}" style="background: rgba(255,255,255,0.02); border-left: 3px solid ${K}; padding: 8px 12px; margin-bottom: 8px; border-radius: 4px;">
                        <div style="font-size: 11px; color: ${K}; font-weight: 600; margin-bottom: 4px;">
                          ${k?e.t(p[L]):"\u2026"}
                        </div>
                        <div style="font-size: 12px; color: #ccc; margin-bottom: 6px;">
                          ${e.t("bookmark_item_id")}: <code style="background: rgba(0,0,0,0.3); padding: 2px 6px; border-radius: 3px; font-size: 11px;">${n(v.substring(0,16))}...</code>
                        </div>
                        <div style="font-size: 12px; color: #aaa; margin-bottom: 8px;">
                          ${e.t("bookmark_bookmark_count").replace("{count}",String(z.length))} ${z.map(ye=>P(ye.timestamp)).join(", ")}
                        </div>
                        <button class="je-btn" data-sync-from="${n(v)}" data-dup-index="${Number(b)}" style="background: rgba(33, 150, 243, 0.15); border-color: #2196f3; color: #2196f3; font-size: 11px;">
                          <span class="material-icons" aria-hidden="true" style="font-size: 14px;">schedule</span>
                          <span>${e.t("bookmark_adjust_offset")}</span>
                        </button>
                      </div>`}).join("")}</div>
                  ${I===null?"":`<button class="je-btn" data-dup-index="${Number(b)}" style="margin-top: 8px; background: rgba(255, 152, 0, 0.15); border-color: #ff9800; color: #ff9800;">
                    <span class="material-icons" aria-hidden="true" style="font-size: 16px;">merge</span>
                    <span>${e.t("bookmark_merge_primary")}</span>
                  </button>`}
                </div>
              `}).join("")}
          </div>`,y=document.createElement("div");y.className="je-bm-library-modal-overlay",y.innerHTML=`
      <div class="je-bm-library-modal-container" style="max-width: 700px; background: #181818; border-radius: 12px; padding: 24px; position: relative; box-shadow: 0 8px 32px rgba(0,0,0,0.8); max-height: 85vh; overflow-y: auto;">
        <button class="je-bm-library-modal-close" aria-label="${e.escapeHtml(e.t("awards_close"))}" style="position: absolute; top: 16px; right: 16px; background: transparent; border: none; color: #fff; font-size: 32px; cursor: pointer; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; transition: background 0.2s;">\xD7</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header" style="display: flex; gap: 16px; align-items: flex-start; margin-bottom: 24px;">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #ff9800; flex-shrink: 0;">merge</span>
            <div style="flex: 1;">
              <h2 style="margin: 0 0 8px 0; font-size: 24px; font-weight: 700; color: #fff;">${e.t("bookmark_duplicate_title")}</h2>
              <p style="margin: 0; font-size: 13px; color: #aaa;">${e.t("bookmark_duplicate_subtitle").replace("{count}",String(m.length))}</p>
            </div>
          </div>
        </div>
        <div class="je-bookmark-modal-actions">
          <button class="je-bookmark-btn-cancel">
            <span class="material-icons" aria-hidden="true" style="font-size: 18px;">close</span>
            <span>${e.escapeHtml(e.t("awards_close"))}</span>
          </button>
        </div>
      </div>
    `;let O,G=()=>{let u=h();O=J(u,de(u),O)};G(),O&&j(y,".je-bm-library-modal-content").append(O.live),document.body.appendChild(y);let C=t.modal(y);j(y,".je-bm-library-modal-close").addEventListener("click",C),j(y,".je-bookmark-btn-cancel").addEventListener("click",C),y.addEventListener("click",u=>{let b=u.target instanceof Element?u.target.closest("button[data-dup-index]"):null;if(!b||!c())return;let k=Number(b.dataset.dupIndex),x=m[k];if(x){if(b.dataset.syncFrom===void 0){be(x,w[k]?.primaryItemId);return}C(),s({bookmarks:x.itemGroups[b.dataset.syncFrom]??[],details:{name:q(x,f,i)}})}});async function be(u,b){let k=b&&u.itemGroups[b]?.[0];if(!k)return;let x=le(u.itemGroups,b);if(x.length===0){e.toast(e.t("bookmark_merge_nothing"),3e3);return}if(!(!await se(e,{text:e.t("bookmark_merge_confirm").replace("{count}",String(x.length)),accept:e.t("bookmark_merge_primary")},t.modal)||!c())){C();try{let I=await _.own.bookmarks.syncBookmarks(x,{itemId:b,tmdbId:k.tmdbId,tvdbId:k.tvdbId,mediaType:k.mediaType,name:k.name,seasonNumber:k.seasonNumber??null,episodeNumber:k.episodeNumber??null},0);c()&&e.toast(e.t("bookmark_merge_success").replace("{count}",String(I.length)),3e3)}catch(I){console.error("Merge failed:",I)}}}let ke=await pe(e,Ce(),a);if(!(!c()||!y.isConnected)){for(let[u,b]of ke)g(u,b);G()}}Object.assign(o,{showOffsetAdjustmentModal:s,showDuplicatesSyncModal:r})}Le(_.core);})();
})();
