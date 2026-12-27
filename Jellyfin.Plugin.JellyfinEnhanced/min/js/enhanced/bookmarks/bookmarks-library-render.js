(() => {
"use strict";(()=>{function I(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function O(e,t){return e[t]}var X=I("features/bookmarks/host");var Y=O(X,"bookmarksHost");var Z=O(X,"loadBookmarks");function C(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var je=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function q(){window.addEventListener("keydown",J,!0),window.addEventListener("keyup",z,!0)}function z(){window.removeEventListener("keydown",J,!0),window.removeEventListener("keyup",z,!0)}function J(e){if(!e.repeat){z();return}je(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var ee="je-page-chrome-css",Te=`
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 0 0 20px; }
.je-page-title { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 48px; margin: 0; font-size: 32px; font-weight: 700; line-height: 1.25; letter-spacing: normal; }
.je-page-title .material-icons.je-page-icon { font-size: 36px; opacity: 0.85; flex: none; }
.je-page-title img.je-page-icon { height: 40px; width: auto; flex: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.4)); }
.je-page-name { min-width: 0; overflow-wrap: anywhere; }
.je-page-count { font-size: 17px; font-weight: 400; opacity: 0.6; }
.je-page-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; margin-inline-start: auto; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not([aria-disabled="true"]), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh[aria-disabled="true"] { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 26px; min-height: 40px; } .je-page-title .material-icons.je-page-icon { font-size: 30px; } .je-page-title img.je-page-icon { height: 32px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;function te(){if(document.getElementById(ee))return;let e=document.createElement("style");e.id=ee,e.textContent=Te,document.head.appendChild(e)}function Le({title:e,icon:t,image:o,count:a}){te();let s=o?`<img class="je-page-icon" alt="" src="${C(o)}">`:t?`<span class="material-icons je-page-icon" aria-hidden="true">${C(t)}</span>`:"",u=a===void 0?"":`<span class="je-page-count">${C(a)}</span>`;return`<h1 class="je-page-title">${s}<span class="je-page-name">${C(e)}</span>${u}</h1>`}var ne=(e,t="")=>`<div class="je-page-topbar">${Le(e)}<div class="je-page-actions">${t}</div></div>`;function oe(e,t,o=""){te();let a=t?`<div><button type="button" ${o}>${C(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${C(e)}${a}</div>`}function re(e,t,o){let a=o??document.querySelectorAll(t);for(let s=a.length-1;s>=0;s--){let u=a[s];if(u instanceof HTMLElement&&e?.isActiveTabContainer?.(u))return u}return null}var Ue=30*6e4;function ae(e){let t="key"in e?e.key:void 0,o="keyCode"in e?e.keyCode:void 0;return t==="Escape"||t==="BrowserBack"||t==="GoBack"||o===27||o===10009||o===461}var Me='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',Ce="[data-je-window]";function ie(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Me)].filter(o=>o.tabIndex>=0&&(!t||o.getClientRects().length>0))}function Ee(e,t){let o=document.activeElement,a=e.core?.ui?.isTvLayout?.()?ie(t)[0]:void 0;o!==t&&t.contains(o)||o===t&&!a||(q(),(a??t).focus({preventScroll:!0}))}function se(e,t,o,a){let s=document.activeElement,u=e.core?.ui,g=window.location.href,l=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),l&&!t.hasAttribute("aria-label")&&(l.id||(l.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",l.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let w=i=>{if([...document.querySelectorAll(Ce)].pop()!==t)return;if(ae(i)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;i.preventDefault(),i.stopImmediatePropagation(),o(),u?.swallowTvBack?.();return}if(i.key!=="Tab")return;let p=ie(t),x=p[0]??t,j=p[p.length-1]??t,c=document.activeElement,M=!t.contains(c),k=i.shiftKey?c===x||c===t||M?j:null:c===j||M?x:null;k&&(i.preventDefault(),k.focus())},v=()=>{window.location.href!==g&&o()};return document.addEventListener("keydown",w,!0),window.addEventListener("popstate",v),Ee(e,t),()=>{document.removeEventListener("keydown",w,!0),window.removeEventListener("popstate",v),t.removeAttribute("data-je-window");let i=document.activeElement;if(i&&i!==document.body&&!t.contains(i))return;let p=s instanceof HTMLElement&&s!==document.body&&s.isConnected?s:a?.();p&&(q(),p.focus({preventScroll:!0}))}}var le=`.je-question {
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
`;var _e=e=>(t,o)=>{let a=()=>{t.isConnected&&(t.remove(),s(),o())},s=se(e,t,a);return t.querySelector("button")?.focus(),a};function ce(e,{text:t,accept:o},a=_e(e)){return new Promise(s=>{let u=document.createElement("div"),g=document.createElement("div");u.className="je-question",g.className="je-question-box";let l=(c,M,k)=>Object.assign(document.createElement(c),{className:M,textContent:k}),w=l("div","je-question-answers",""),v=l("button","je-question-no",e.t("remove_confirm_cancel")),i=l("button","je-question-yes",o);v.type=i.type="button",w.append(v,i),g.append(l("h2","je-question-title",o),l("p","je-question-text",t),w),u.append(l("style","",le),g),document.body.appendChild(u);let p=!1,x=a(u,()=>{s(p)});v.addEventListener("click",x);let j=c=>c.detail<2;i.addEventListener("click",c=>{j(c)&&(p=!0,x())}),u.addEventListener("click",c=>{c.target===u&&j(c)&&x()})})}function b(e,t){let o=e.querySelector(t);if(!o)throw new Error("Missing bookmark control: "+t);return o}function V(e){return Object.fromEntries(Object.entries(e??{}).filter(t=>{let o=t[1];return typeof o=="object"&&o!==null&&"itemId"in o&&typeof o.itemId=="string"&&["name","mediaType","label","tmdbId","tvdbId","syncedFrom"].every(a=>!Object.prototype.hasOwnProperty.call(o,a)||Reflect.get(o,a)==null||typeof Reflect.get(o,a)=="string")&&"timestamp"in o&&typeof o.timestamp=="number"&&Number.isFinite(o.timestamp)&&o.timestamp>=0}))}function A(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function de(e){let t=Object.create(null);for(let[o,a]of Object.entries(e)){let s=a.itemId||a.tmdbId||a.tvdbId||"unknown";(t[s]??(t[s]={details:a,bookmarks:[],type:A(a.mediaType)})).bookmarks.push({...a,id:o})}for(let o of Object.values(t))o.bookmarks.sort((a,s)=>a.timestamp-s.timestamp);return t}var Oe=I("features/bookmarks/lifetime"),ue=O(Oe,"createLifetime");var{ctx:E,getApi:Se}=Y();function Pe(e){let t=ue(E,"library-render"),o=E.own.bookmarksLibrary=E.own.bookmarksLibrary||{};if(!e?.pluginConfig?.BookmarksEnabled)return;let a=(...n)=>{let r=o.renderBookmarkItems;if(!r)throw new Error("Missing bookmark module: renderBookmarkItems");return r(...n)},s=(...n)=>{let r=o.showDuplicatesSyncModal;if(!r)throw new Error("Missing bookmark module: showDuplicatesSyncModal");return r(...n)},u="\u{1FABC} Jellyfin Enhanced: Bookmarks Library:",g=!1,l=null,w=0,v=6e4;t.keep(e.session?.onUserChange("bookmarks-library-render-state",p));let i=null;function p(){l=null,i=null}function x(){let n=i?.search.value??"",r=i?.container;p(),k();let m=i;n&&m&&m.container===r&&(m.search.value=n,m.update())}t.listen(document,"je:user-data-loaded",()=>{p(),k()}),t.listen(document,"je-bookmarks-updated",()=>{j(i)?i.update():(l=null,k())});let j=n=>!!n&&n.container.isConnected&&n.container.contains(n.frame),c=!1,M=n=>{for(let r of document.querySelectorAll(".sections.bookmarks"))r!==n&&r.replaceChildren()};t.listen(window,"je:spoiler-state-changed",()=>{let n=F();p(),c=n!==null,M(n)});function k(n){if(g||!e.pluginConfig?.BookmarksEnabled)return;let r=F(n);if(!r){c&&(c=!1,M(null)),Date.now()-w>=v&&(l=null);return}if(r!==l||!r.hasChildNodes()||l&&!document.contains(l)){fe(r),g=!0,c=!1,l=r,w=Date.now();let T=!1;P(r).then(()=>{T=!0}).catch(f=>{console.error(`${u} Failed to render bookmarks:`,f)}).finally(()=>{g=!1,(l!==r||F()!==r||T&&!r.hasChildNodes())&&k()})}}let F=n=>re(e.helpers,".sections.bookmarks",n);function pe(){p();for(let n of["library-items","library-modals","library-replacements","library-render"])E.own.bookmarkLifetimes?.[n]?.cancelPending?.();document.querySelectorAll(".sections.bookmarks").forEach(n=>{n.replaceChildren()})}function me(){t.keep(e.core.navigation.onViewPage((n,r,m,T,f)=>{f&&(g||k())}))}function fe(n){n.classList.remove("hide"),n.style.removeProperty("display"),n.style.removeProperty("visibility")}let S=null;async function be(n){let r=t.current();S??(S=Z(e,Se).finally(()=>{S=null}));let m=await S;if(r()){if(m)return P(n);n.innerHTML=oe(e.t("page_load_failed"),e.t("bookmark_item_retry")),n.querySelector("button")?.addEventListener("click",()=>{P(n)},{once:!0})}}async function P(n){if(e.userConfig?.bookmarkRevision===null){await be(n);return}let r=!j(i)||i.container!==n;r&&(i=ke(n)),await i?.update(!r)}function ke(n){let r=t.current(),m=()=>de(V(e.userConfig?.bookmark?.bookmarks)),T=(d,h)=>Object.values(d).some(_=>_.type===h),f=m(),H=["movie","tv","other"],L=A(n.dataset.currentTab||"movie");T(f,L)||(L=H.find(d=>T(f,d))??L);let R={movie:"bookmarks_library_tab_movies",tv:"bookmarks_library_tab_series",other:"bookmarks_library_tab_others"},N=(d,h,_)=>`
      <button class="${e.escapeHtml(d)} je-btn-footer">
        <span class="material-icons" aria-hidden="true">${e.escapeHtml(h)}</span>
        <span>${e.t(_)}</span>
      </button>`;n.innerHTML=`
      <div class="je-bookmarks-wrapper">
        ${ne({title:e.t("bookmarks_library_title"),icon:"bookmark",count:0})}
        <input type="search" class="je-bookmark-search je-input" aria-label="${e.escapeHtml(e.t("bookmark_search"))}" placeholder="${e.escapeHtml(e.t("bookmark_search"))}">
        <div class="je-bookmark-tabs">
          ${H.map(d=>`<button class="je-tab" data-tab="${e.escapeHtml(d)}">${e.t(R[d])}</button>`).join("")}
        </div>
        <div class="bookmarks-container">
          <div class="je-bookmarks-empty">
            <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
            <div class="je-bookmarks-empty-title">${e.t("bookmarks_library_empty_title")}</div>
            <div class="je-bookmarks-empty-hint">${e.t("bookmarks_library_empty_hint")}</div>
          </div>
          <div class="je-bookmarks-grid" id="bookmarks-items-container"></div>
          <div class="je-bookmark-actions-footer">
            ${N("btnFindDuplicates","merge","bookmarks_library_button_find_duplicates")}
            ${N("btnCleanupBookmarks","cleaning_services","bookmarks_library_button_cleanup")}
            ${N("btnDeleteAllBookmarks je-btn-footer-delete","delete","bookmarks_library_button_delete_all")}
          </div>
        </div>
      </div>
    `;let y=b(n,".je-bookmarks-wrapper"),D=b(y,".je-bookmark-search"),B=b(y,".bookmarks-container"),U=b(B,".je-bookmarks-grid"),ye=b(y,".je-page-count"),we=b(B,".je-bookmarks-empty"),ve=[U,b(B,".je-bookmark-actions-footer")],$=f,G,K=(d=!1)=>a(U,$,L,{query:D.value,again:d});function W(d){L=n.dataset.currentTab=d;for(let h of y.querySelectorAll(".je-tab"))h.classList.toggle("active",h.dataset.tab===d)}W(L),D.addEventListener("input",()=>{r()&&K()});for(let d of y.querySelectorAll(".je-tab"))d.addEventListener("click",()=>{r()&&(W(A(d.dataset.tab)),K())});b(y,".btnFindDuplicates").addEventListener("click",()=>{r()&&s(V(e.userConfig?.bookmark?.bookmarks))});let Q=b(y,".btnCleanupBookmarks");return Q.addEventListener("click",()=>{r()&&ge(Q)}),b(y,".btnDeleteAllBookmarks").addEventListener("click",()=>{r()&&he()}),{container:n,frame:y,search:D,async update(d){$=m(),ye.textContent=String(Object.values($).reduce((_,xe)=>_+xe.bookmarks.length,0));let h=Object.keys($).length===0;h!==G&&B.replaceChildren(...h?[we]:ve),G=h,await K(d)}}}async function ge(n){let r=t.current(),m=b(n,"span:last-child"),T=m.textContent;n.disabled=!0,m.innerHTML='<span class="material-icons" aria-hidden="true" style="animation: spin 1s linear infinite;">refresh</span>';try{let{cleaned:f,errors:H,told:L}=await E.own.bookmarks.cleanupOrphaned();if(r()&&!L){let R=H?f?"bookmark_cleanup_partly":"bookmark_cleanup_failed":"bookmark_cleanup_complete";e.toast(e.t(R,{count:Number(f)}),4e3,{failed:H>0})}}catch(f){console.error("Cleanup failed:",f),r()&&e.toast(e.t("bookmark_cleanup_failed"),3e3,{failed:!0})}finally{n.disabled=!1,m.textContent=T}}async function he(){let n=t.current();!await ce(e,{text:e.t("bookmark_delete_all_confirm"),accept:e.t("bookmarks_library_button_delete_all")},t.modal)||!n()||await E.own.bookmarks.deleteAll().catch(()=>!1)&&n()&&e.toast(e.t("bookmark_deleted_all"),3e3)}Object.assign(o,{renderIfSectionExists:k,redraw:x,clear:pe,hookViewEvents:me,renderBookmarksLibrary:P})}Pe(E.core);})();
})();
