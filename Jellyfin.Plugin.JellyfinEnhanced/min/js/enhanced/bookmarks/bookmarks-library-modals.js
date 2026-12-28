(() => {
"use strict";(()=>{function $(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function j(e,t){return e[t]}var E=$("features/bookmarks/host");var U=j(E,"bookmarksHost");var H=j(E,"inTime"),Q=j(E,"lease");var V=j(E,"readItem"),X=j(E,"readItems");function Y(e,t,o=new Map){let n=new Map;for(let r of t){let l=r.key;for(;n.has(l);)l+="+";let d=o.get(l);d&&r.touch?.(d),n.set(l,d??r.make())}let a=new Set(n.values());for(let r of[...e.childNodes])a.has(r)||r.remove();let i=e.firstChild;for(let r of a)r===i?i=i.nextSibling:e.insertBefore(r,i);return n}var B="data-row",T=e=>document.importNode(e,!0),Z=e=>`${e.tagName}.${e.classList[0]??""}`;function we(e,t,o){for(let{name:n,value:a}of o.attributes)if(t.getAttribute(n)!==a){if(n==="class"){for(let i of t.classList)o.classList.contains(i)||e.classList.remove(i);e.classList.add(...o.classList)}else e.setAttribute(n,a);n==="value"&&e instanceof HTMLInputElement&&e.value!==a&&(e.value=a)}for(let{name:n}of[...t.attributes])o.hasAttribute(n)||e.removeAttribute(n)}var J=e=>e.firstElementChild?.hasAttribute(B)??null;function xe(e,t,o){let n=new Map,a=new Map;[...t.children].forEach((i,r)=>{let l=e.children[r],d=i.getAttribute(B)??"";l instanceof HTMLElement&&(n.set(d,i),a.set(d,l))}),Y(e,[...o.children].map(i=>{let r=i.getAttribute(B)??"";return{key:r,make:()=>T(i),touch:l=>{let d=n.get(r);d&&N(l,d,i)}}}),a)}function N(e,t,o){if(t.isEqualNode(o))return e;if(Z(t)!==Z(o)||o.tagName==="IMG"){let d=T(o);return e.replaceWith(d),d}we(e,t,o);let n=J(t),a=J(o);if(n&&a===!1)return e.replaceChildren(...[...o.childNodes].map(T)),e;if(n||n===null&&a)return xe(e,t,o),e;let i=[...t.childNodes],r=[...o.childNodes],l=[...e.childNodes];r.forEach((d,m)=>{let c=i[m],s=l[m];!c||!s?e.insertBefore(T(d),l[i.length]??null):c instanceof Element&&d instanceof Element&&s instanceof Element?N(s,c,d):c.isEqualNode(d)||s.replaceWith(T(d))});for(let d of l.slice(r.length,i.length))d.remove();return e}function ee(e,t,o){let n=t.firstElementChild;if(!n)throw new Error("Nothing to draw");return{html:e,parsed:n,live:o?N(o.live,o.parsed,n):T(n)}}var he=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function F(){window.addEventListener("keydown",te,!0),window.addEventListener("keyup",P,!0)}function P(){window.removeEventListener("keydown",te,!0),window.removeEventListener("keyup",P,!0)}function te(e){if(!e.repeat){P();return}he(e)&&(e.preventDefault(),e.stopImmediatePropagation())}function oe(e){let t="key"in e?e.key:void 0,o="keyCode"in e?e.keyCode:void 0;return o!==229&&(t==="Escape"||t==="BrowserBack"||t==="GoBack"||o===27||o===10009||o===461)}var ve='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',je="[data-je-window]";function ne(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(ve)].filter(o=>o.tabIndex>=0&&(!t||o.getClientRects().length>0))}function Me(e,t){let o=document.activeElement,n=e.core?.ui?.isTvLayout?.()?ne(t)[0]:void 0;o!==t&&t.contains(o)||o===t&&!n||(F(),(n??t).focus({preventScroll:!0}))}function re(e,t,o,n){let a=document.activeElement,i=e.core?.ui,r=window.location.href,l=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),l&&!t.hasAttribute("aria-label")&&(l.id||(l.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",l.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let d=s=>{if([...document.querySelectorAll(je)].pop()!==t)return;if(oe(s)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;s.preventDefault(),s.stopImmediatePropagation(),o(),i?.swallowTvBack?.();return}if(s.key!=="Tab")return;let u=ne(t),y=u[0]??t,f=u[u.length-1]??t,w=document.activeElement,h=!t.contains(w),k=s.shiftKey?w===y||w===t||h?f:null:w===f||h?y:null;k&&(s.preventDefault(),k.focus())},m=()=>{window.location.href!==r&&o()};document.addEventListener("keydown",d,!0),window.addEventListener("popstate",m);let c=i?.windowStep?.(t,o);return Me(e,t),s=>{document.removeEventListener("keydown",d,!0),window.removeEventListener("popstate",m),c?.(s),t.removeAttribute("data-je-window");let u=document.activeElement;if(u&&u!==document.body&&!t.contains(u))return;let y=a instanceof HTMLElement&&a!==document.body&&a.isConnected?a:n?.();y&&(F(),y.focus({preventScroll:!0}))}}var se=`.je-question {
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
`;var Te=e=>(t,o)=>{let n=()=>{t.isConnected&&(t.remove(),a(),o())},a=re(e,t,n);return t.querySelector("button")?.focus(),n};function ae(e,{text:t,accept:o},n=Te(e)){return new Promise(a=>{let i=document.createElement("div"),r=document.createElement("div");i.className="je-question",r.className="je-question-box";let l=(f,w,h)=>Object.assign(document.createElement(f),{className:w,textContent:h}),d=l("div","je-question-answers",""),m=l("button","je-question-no",e.t("remove_confirm_cancel")),c=l("button","je-question-yes",o);m.type=c.type="button",d.append(m,c),r.append(l("h2","je-question-title",o),l("p","je-question-text",t),d),i.append(l("style","",se),r),document.body.appendChild(i);let s=!1,u=n(i,()=>{a(s)});m.addEventListener("click",u);let y=f=>f.detail<2;c.addEventListener("click",f=>{y(f)&&(s=!0,u())}),i.addEventListener("click",f=>{f.target===i&&y(f)&&u()})})}function R(e){let t=Number.isFinite(e)?Math.max(0,e):0,o=Math.floor(t/3600),n=Math.floor(t%3600/60),a=Math.floor(t%60);return o>0?`${o}:${String(n).padStart(2,"0")}:${String(a).padStart(2,"0")}`:`${n}:${String(a).padStart(2,"0")}`}function q(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function ie(e){let t=Object.entries(e).flatMap(([i,r])=>{let l=r.episodeNumber!=null?`:s${r.seasonNumber??"x"}e${r.episodeNumber}`:"",d=r.mediaType?q(r.mediaType):"";return[r.tmdbId?`tmdb:${r.tmdbId}`:"",r.tvdbId?`tvdb:${r.tvdbId}`:""].filter(Boolean).map(m=>({number:m+l,kind:d,episode:l,bookmark:{...r,id:i}}))}),o=new Map;for(let{number:i,kind:r}of t)r&&o.set(i,(o.get(i)??new Set).add(r));let n=new Map;for(let{number:i,kind:r,episode:l,bookmark:d}of t){let m=[...o.get(i)??[]],c=`${r||(m.length===1?m[0]:"")}:${i}`,s=n.get(c)??{episode:l,items:new Map};n.set(c,s),s.items.set(d.itemId,[...s.items.get(d.itemId)??[],d])}let a=new Map;for(let{episode:i,items:r}of n.values()){if(r.size<2)continue;let l=JSON.stringify([i,[...r.keys()].sort()]),d=a.get(l)??new Map;a.set(l,d);for(let[m,c]of r)d.set(m,new Map([...d.get(m)??[],...c.map(s=>[s.id,s])]))}return[...a.values()].map(i=>{let r=Object.assign(Object.create(null),Object.fromEntries([...i].map(([d,m])=>[d,[...m.values()]]))),l=Object.values(r).flat();return{itemGroups:r,totalBookmarks:l.length,name:l[0]?.name||""}})}var _e=({seasonNumber:e,episodeNumber:t})=>e==null&&t==null?"":`S${e??"?"}:E${t??"?"}`,Ee=(e,t,o)=>o||q(e.mediaType)==="movie"?e.name||t||"":t||_e(e);function A({itemGroups:e,name:t},o,n){let a=Object.keys(e),i=Object.values(e)[0]?.[0];return i?Ee(i,a.map(r=>o.get(r)).find(Boolean),a.every(r=>n.get(r)==="missing")):t}function D(e,t){let o=e.find(n=>t.get(n)==="present")??null;return{primaryItemId:o,itemIds:o===null?e:[o,...e.filter(n=>n!==o)]}}var le=(e,t,o)=>e===t?"primary":o.get(e)??"unknown";function de(e,t){let o=a=>JSON.stringify([a.timestamp,a.label||""]),n=new Set((e[t]??[]).map(o));return Object.entries(e).flatMap(([a,i])=>a===t?[]:i).filter(a=>!n.has(o(a))&&!!n.add(o(a)))}function M(e,t){let o=e.querySelector(t);if(!o)throw new Error("Missing bookmark control: "+t);return o}function ce(e){let t=document.createElement("template");return t.innerHTML=e,t.content}function me(e){return typeof e!="object"||e===null?!1:"status"in e&&e.status===404||"statusCode"in e&&e.statusCode===404||"message"in e&&typeof e.message=="string"&&/^404(?:\b|$)/.test(e.message)}var G=50,Oe=4,ue=e=>e.replace(/-/g,"").toLowerCase(),O={item:null,orphaned:!1,loadFailed:!0};async function pe(e,t){let o=0,n=async()=>{for(let a=e[o++];a!==void 0;a=e[o++])await t(a)};await Promise.all(Array.from({length:Math.min(Oe,e.length)},n))}async function fe(e,t,o){let n=new Map,a=t.getCurrentUserId(),i=[...new Set(o)];if(!a)return new Map(i.map(c=>[c,O]));let r=i.filter(c=>(c||n.set(c,{item:null,orphaned:!0,loadFailed:!1}),!!c)),l=[],d=Q(e),m=Array.from({length:Math.ceil(r.length/G)},(c,s)=>r.slice(s*G,(s+1)*G));return await pe(m,async c=>{if(!d()){for(let s of c)n.set(s,O);return}try{let s=new Map(X(await H(t.ajax({type:"GET",url:t.getUrl("/Items",{userId:a,Ids:c.join(",")}),dataType:"json"}))).map(u=>[ue(u.Id),u]));for(let u of c){let y=s.get(ue(u));y?n.set(u,{item:y,orphaned:!1,loadFailed:!1}):l.push(u)}}catch(s){console.warn(`Failed to fetch ${c.length} items:`,s);for(let u of c)n.set(u,{...O,error:s})}}),await pe(l,async c=>{if(!d()){n.set(c,O);return}try{n.set(c,{item:V(await H(e.helpers?.getItemCached?e.helpers.getItemCached(c,{userId:a}):t.getItem(a,c))),orphaned:!1,loadFailed:!1})}catch(s){console.warn(`Failed to fetch item ${c}:`,s),n.set(c,me(s)?{item:null,orphaned:!0,loadFailed:!1}:{...O,error:s})}}),n}var Se=$("features/bookmarks/lifetime"),be=j(Se,"createLifetime");var{ctx:_,getApi:Ce}=U();function Le(e){let t=be(_,"library-modals"),o=_.own.bookmarksLibrary=_.own.bookmarksLibrary||{};if(!e?.pluginConfig?.BookmarksEnabled)return;let n=e.escapeHtml;function a(l,d="0"){let m=t.current(),c=l.bookmarks.filter(f=>f.syncedFrom);if(c.length===0){m()&&e.toast(e.t("bookmark_no_synced"),2e3);return}let s=document.createElement("div");s.className="je-bm-library-modal-overlay",s.innerHTML=`
      <div class="je-bm-library-modal-container" style="max-width: 550px;">
        <button class="je-bm-library-modal-close" aria-label="${e.escapeHtml(e.t("awards_close"))}">\xD7</button>
        <div class="je-bm-library-modal-content">
          <div class="je-bookmarks-modal-header">
            <span class="material-icons" aria-hidden="true" style="font-size: 48px; color: #2196f3; flex-shrink: 0;">schedule</span>
            <div style="flex: 1;">
              <h2 class="je-modal-title">${e.t("bookmark_adjust_offset")}</h2>
              <p class="je-modal-subtitle">${e.t("bookmark_synced_count").replace("{count}",String(c.length))} ${e.t("bookmark_for_item").replace("{name}",()=>n(l.details.name||e.t("requests_unknown")))}</p>
            </div>
          </div>

          <div class="je-modal-info-box">
            <div class="je-modal-info-title"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">info</span> ${e.t("bookmark_synced_info_title")}</div>
            <div class="je-modal-info-text">${e.t("bookmark_synced_info_body")}</div>
          </div>

          <div style="margin-bottom: 24px;">
            <label for="offset-adjustment-input" class="je-modal-label"><span class="material-icons" aria-hidden="true" style="font-size: 14px; vertical-align: middle;">schedule</span> ${e.t("bookmark_offset_label")}</label>
            <input type="number" id="offset-adjustment-input" value="${n(d)}" step="0.1" placeholder="0" class="je-modal-input">
            <div class="je-modal-help-text">${e.t("bookmark_offset_help")}</div>
          </div>

          <div class="je-modal-list-container">
            <div class="je-modal-list-title">${e.t("bookmark_offset_affected")}</div>
            ${c.map(f=>`
              <div class="je-modal-list-item">
                <div class="je-modal-list-item-title">${n(f.label||e.t("bookmark_unlabeled"))}</div>
                <div class="je-modal-list-item-meta">${R(f.timestamp)} \u2022 ${e.t("bookmark_from").replace("{source}",()=>n(f.syncedFrom||""))}</div>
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
    `,document.body.appendChild(s);let u=t.modal(s);M(s,".je-bm-library-modal-close").addEventListener("click",u),M(s,".je-bookmark-btn-cancel").addEventListener("click",u),M(s,".btnApplyOffset").addEventListener("click",()=>{m()&&y(M(s,"#offset-adjustment-input").value)});async function y(f){let w=parseFloat(f)||0,h=window.location.href;u();try{let k=Number(await _.own.bookmarks.adjustOffsets(c,w));if(!m())return;k?e.toast(w===0?e.t("bookmark_offset_cleared").replace("{count}",String(k)):e.t("bookmark_offset_applied").replace("{count}",String(k)).replace("{offset}",`${w>0?"+":""}${w}s`),3e3):e.toast(e.t("bookmark_update_failed"),3e3,{failed:!0})}catch(k){console.error("Failed to apply offset:",k),m()&&window.location.href===h&&!document.querySelector(".je-bm-library-modal-overlay")&&a(l,f)}}}let i=l=>l.orphaned?"missing":l.loadFailed?"unknown":"present";async function r(l){let d=t.current(),m=ie(l);if(m.length===0){d()&&e.toast(e.t("bookmark_no_duplicates"),3e3);return}let c=[...new Set(m.flatMap(p=>Object.keys(p.itemGroups)))],s=new Map,u=new Map,y=(p,b)=>{b.loadFailed&&s.has(p)||(s.set(p,i(b)),u.set(p,b.item?.Name??""))};for(let p of c){let b=o.knownItem?.(p);b&&y(p,b)}let f={primary:"bookmark_primary_version",missing:"bookmark_old_version",present:"bookmark_other_version",unknown:"bookmark_item_load_failed"},w=m.map(p=>D(Object.keys(p.itemGroups),new Map)),h=()=>`<div style="margin-top: 20px;">
            ${m.map((p,b)=>{let g=Object.keys(p.itemGroups).every(v=>s.has(v)),{itemIds:x,primaryItemId:I}=w[b]=D(Object.keys(p.itemGroups),g?s:new Map);return`
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <div style="font-weight: 600; margin-bottom: 12px; color: #ff9800;">${n(A(p,u,s)||(g?e.t("requests_unknown"):"\u2026"))}</div>
                  <div style="font-size: 12px; color: #888; margin-bottom: 12px;">
                    ${e.t("bookmark_split_versions").replace("{count}",String(Number(p.totalBookmarks))).replace("{versions}",String(x.length))}
                  </div>
                  <div>${x.map(v=>{let K=p.itemGroups[v]??[],L=le(v,I,s),W=g?L==="primary"||L==="present"?"#4caf50":"#ff9800":"#aaa";return`<div data-row="${n(v)}" data-version="${n(v)}" data-state="${g?n(L):""}" style="background: rgba(255,255,255,0.02); border-left: 3px solid ${W}; padding: 8px 12px; margin-bottom: 8px; border-radius: 4px;">
                        <div style="font-size: 11px; color: ${W}; font-weight: 600; margin-bottom: 4px;">
                          ${g?e.t(f[L]):"\u2026"}
                        </div>
                        <div style="font-size: 12px; color: #ccc; margin-bottom: 6px;">
                          ${e.t("bookmark_item_id")}: <code style="background: rgba(0,0,0,0.3); padding: 2px 6px; border-radius: 3px; font-size: 11px;">${n(v.substring(0,16))}...</code>
                        </div>
                        <div style="font-size: 12px; color: #aaa; margin-bottom: 8px;">
                          ${e.t("bookmark_bookmark_count").replace("{count}",String(K.length))} ${K.map(ge=>R(ge.timestamp)).join(", ")}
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
          </div>`,k=document.createElement("div");k.className="je-bm-library-modal-overlay",k.innerHTML=`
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
    `;let S,z=()=>{let p=h();S=ee(p,ce(p),S)};z(),S&&M(k,".je-bm-library-modal-content").append(S.live),document.body.appendChild(k);let C=t.modal(k);M(k,".je-bm-library-modal-close").addEventListener("click",C),M(k,".je-bookmark-btn-cancel").addEventListener("click",C),k.addEventListener("click",p=>{let b=p.target instanceof Element?p.target.closest("button[data-dup-index]"):null;if(!b||!d())return;let g=Number(b.dataset.dupIndex),x=m[g];if(x){if(b.dataset.syncFrom===void 0){ke(x,w[g]?.primaryItemId);return}C(),a({bookmarks:x.itemGroups[b.dataset.syncFrom]??[],details:{name:A(x,u,s)}})}});async function ke(p,b){let g=b&&p.itemGroups[b]?.[0];if(!g)return;let x=de(p.itemGroups,b);if(x.length===0){e.toast(e.t("bookmark_merge_nothing"),3e3);return}if(!(!await ae(e,{text:e.t("bookmark_merge_confirm").replace("{count}",String(x.length)),accept:e.t("bookmark_merge_primary")},t.modal)||!d())){C();try{let I=await _.own.bookmarks.syncBookmarks(x,{itemId:b,tmdbId:g.tmdbId,tvdbId:g.tvdbId,mediaType:g.mediaType,name:g.name,seasonNumber:g.seasonNumber??null,episodeNumber:g.episodeNumber??null},0);d()&&e.toast(e.t("bookmark_merge_success").replace("{count}",String(I.length)),3e3)}catch(I){console.error("Merge failed:",I)}}}let ye=await fe(e,Ce(),c);if(!(!d()||!k.isConnected)){for(let[p,b]of ye)y(p,b);z()}}Object.assign(o,{showOffsetAdjustmentModal:a,showDuplicatesSyncModal:r})}Le(_.core);})();
})();
