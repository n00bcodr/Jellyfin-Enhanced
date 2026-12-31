(() => {
"use strict";(()=>{function q(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function P(e,t){return e[t]}var X=q("features/bookmarks/host");var Y=P(X,"bookmarksHost");var Z=P(X,"loadBookmarks");function E(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var je=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function A(){window.addEventListener("keydown",J,!0),window.addEventListener("keyup",z,!0)}function z(){window.removeEventListener("keydown",J,!0),window.removeEventListener("keyup",z,!0)}function J(e){if(!e.repeat){z();return}je(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var ee="je-page-chrome-css",Te=`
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
`;function te(){if(document.getElementById(ee))return;let e=document.createElement("style");e.id=ee,e.textContent=Te,document.head.appendChild(e)}function Le({title:e,icon:t,image:o,count:i}){te();let a=o?`<img class="je-page-icon" alt="" src="${E(o)}">`:t?`<span class="material-icons je-page-icon" aria-hidden="true">${E(t)}</span>`:"",d=i===void 0?"":`<span class="je-page-count">${E(i)}</span>`;return`<h1 class="je-page-title">${a}<span class="je-page-name">${E(e)}</span>${d}</h1>`}var ne=(e,t="")=>`<div class="je-page-topbar">${Le(e)}<div class="je-page-actions">${t}</div></div>`;function oe(e,t,o=""){te();let i=t?`<div><button type="button" ${o}>${E(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${E(e)}${i}</div>`}function re(e,t,o){let i=o??document.querySelectorAll(t);for(let a=i.length-1;a>=0;a--){let d=i[a];if(d instanceof HTMLElement&&e?.isActiveTabContainer?.(d))return d}return null}var We=30*6e4;function ie(e){let t="key"in e?e.key:void 0,o="keyCode"in e?e.keyCode:void 0;return o!==229&&(t==="Escape"||t==="BrowserBack"||t==="GoBack"||o===27||o===10009||o===461)}var Me='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',Ce="[data-je-window]";function ae(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Me)].filter(o=>o.tabIndex>=0&&(!t||o.getClientRects().length>0))}function Ee(e,t){let o=document.activeElement,i=e.core?.ui?.isTvLayout?.()?ae(t)[0]:void 0;o!==t&&t.contains(o)||o===t&&!i||(A(),(i??t).focus({preventScroll:!0}))}function se(e,t,o,i){let a=document.activeElement,d=e.core?.ui,k=window.location.href,s=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),s&&!t.hasAttribute("aria-label")&&(s.id||(s.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",s.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let T=u=>{if([...document.querySelectorAll(Ce)].pop()!==t)return;if(ie(u)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;u.preventDefault(),u.stopImmediatePropagation(),o(),d?.swallowTvBack?.();return}if(u.key!=="Tab")return;let f=ae(t),g=f[0]??t,p=f[f.length-1]??t,v=document.activeElement,w=!t.contains(v),_=u.shiftKey?v===g||v===t||w?p:null:v===p||w?g:null;_&&(u.preventDefault(),_.focus())},L=()=>{window.location.href!==k&&o()};document.addEventListener("keydown",T,!0),window.addEventListener("popstate",L);let l=d?.windowStep?.(t,o);return Ee(e,t),u=>{document.removeEventListener("keydown",T,!0),window.removeEventListener("popstate",L),l?.(u),t.removeAttribute("data-je-window");let f=document.activeElement;if(f&&f!==document.body&&!t.contains(f))return;let g=a instanceof HTMLElement&&a!==document.body&&a.isConnected?a:i?.();g&&(A(),g.focus({preventScroll:!0}))}}var le=`.je-question {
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
`;var _e=e=>(t,o)=>{let i=()=>{t.isConnected&&(t.remove(),a(),o())},a=se(e,t,i);return t.querySelector("button")?.focus(),i};function ce(e,{text:t,accept:o},i=_e(e)){return new Promise(a=>{let d=document.createElement("div"),k=document.createElement("div");d.className="je-question",k.className="je-question-box";let s=(p,v,w)=>Object.assign(document.createElement(p),{className:v,textContent:w}),T=s("div","je-question-answers",""),L=s("button","je-question-no",e.t("remove_confirm_cancel")),l=s("button","je-question-yes",o);L.type=l.type="button",T.append(L,l),k.append(s("h2","je-question-title",o),s("p","je-question-text",t),T),d.append(s("style","",le),k),document.body.appendChild(d);let u=!1,f=i(d,()=>{a(u)});L.addEventListener("click",f);let g=p=>p.detail<2;l.addEventListener("click",p=>{g(p)&&(u=!0,f())}),d.addEventListener("click",p=>{p.target===d&&g(p)&&f()})})}function h(e,t){let o=e.querySelector(t);if(!o)throw new Error("Missing bookmark control: "+t);return o}function V(e){return Object.fromEntries(Object.entries(e??{}).filter(t=>{let o=t[1];return typeof o=="object"&&o!==null&&"itemId"in o&&typeof o.itemId=="string"&&["name","mediaType","label","tmdbId","tvdbId","syncedFrom"].every(i=>!Object.prototype.hasOwnProperty.call(o,i)||Reflect.get(o,i)==null||typeof Reflect.get(o,i)=="string")&&"timestamp"in o&&typeof o.timestamp=="number"&&Number.isFinite(o.timestamp)&&o.timestamp>=0}))}function F(e){let t=(e||"").toLowerCase();return t==="series"||t==="episode"||t==="tvshow"||t==="tv"?"tv":t==="movie"||t==="film"?"movie":"other"}function de(e){let t=Object.create(null);for(let[o,i]of Object.entries(e)){let a=i.itemId||i.tmdbId||i.tvdbId||"unknown";(t[a]??(t[a]={details:i,bookmarks:[],type:F(i.mediaType)})).bookmarks.push({...i,id:o})}for(let o of Object.values(t))o.bookmarks.sort((i,a)=>i.timestamp-a.timestamp);return t}var Se=q("features/bookmarks/lifetime"),ue=P(Se,"createLifetime");var{ctx:H,getApi:Oe}=Y();function Pe(e){let t=ue(H,"library-render"),o=H.own.bookmarksLibrary=H.own.bookmarksLibrary||{};if(!e?.pluginConfig?.BookmarksEnabled)return;let i=(...n)=>{let r=o.renderBookmarkItems;if(!r)throw new Error("Missing bookmark module: renderBookmarkItems");return r(...n)},a=(...n)=>{let r=o.showDuplicatesSyncModal;if(!r)throw new Error("Missing bookmark module: showDuplicatesSyncModal");return r(...n)},d="\u{1FABC} Jellyfin Enhanced: Bookmarks Library:",k=null,s=null,T=0,L=6e4;t.keep(e.session?.onUserChange("bookmarks-library-render-state",()=>{k=S=null,u()}));let l=null;function u(){s=null,l=null}function f(){let n=l?.search.value??"",r=l?.container;u(),w();let m=l;n&&m&&m.container===r&&(m.search.value=n,m.update())}t.listen(document,"je:user-data-loaded",()=>{u(),w()}),t.listen(document,"je-bookmarks-updated",()=>{g(l)?l.update():(s=null,w())});let g=n=>!!n&&n.container.isConnected&&n.container.contains(n.frame),p=!1,v=n=>{for(let r of document.querySelectorAll(".sections.bookmarks"))r!==n&&r.replaceChildren()};t.listen(window,"je:spoiler-state-changed",()=>{let n=_();(!g(l)||l.container!==n)&&u(),p=n!==null,v(n)});function w(n){if(k||!e.pluginConfig?.BookmarksEnabled)return;let r=_(n);if(!r){p&&(p=!1,v(null)),Date.now()-T>=L&&(s=null);return}if(r!==s||!r.hasChildNodes()||s&&!document.contains(s)){fe(r);let x=k={};p=!1,s=r,T=Date.now();let b=!1;B(r).then(()=>{b=!0}).catch(M=>{console.error(`${d} Failed to render bookmarks:`,M)}).finally(()=>{k===x&&(k=null,(s!==r||_()!==r||b&&!r.hasChildNodes())&&w())})}}let _=n=>re(e.helpers,".sections.bookmarks",n);function pe(){u();for(let n of["library-items","library-modals","library-replacements","library-render"])H.own.bookmarkLifetimes?.[n]?.cancelPending?.();document.querySelectorAll(".sections.bookmarks").forEach(n=>{n.replaceChildren()})}function me(){t.keep(e.core.navigation.onViewPage((n,r,m,x,b)=>{b&&(k||w())}))}function fe(n){n.classList.remove("hide"),n.style.removeProperty("display"),n.style.removeProperty("visibility")}let S=null;async function be(n){let r=t.current(),m=S??(S=Z(e,Oe).finally(()=>{S===m&&(S=null)})),x=await m;if(r()){if(x)return B(n);n.innerHTML=oe(e.t("page_load_failed"),e.t("bookmark_item_retry")),n.querySelector("button")?.addEventListener("click",()=>{B(n)},{once:!0})}}async function B(n){if(e.userConfig?.bookmarkRevision===null){await be(n);return}let r=!g(l)||l.container!==n;r&&(l=ke(n)),await l?.update(!r)}function ke(n){let r=t.current(),m=()=>de(V(e.userConfig?.bookmark?.bookmarks)),x=(c,y)=>Object.values(c).some(O=>O.type===y),b=m(),M=["movie","tv","other"],C=F(n.dataset.currentTab||"movie");x(b,C)||(C=M.find(c=>x(b,c))??C);let N={movie:"bookmarks_library_tab_movies",tv:"bookmarks_library_tab_series",other:"bookmarks_library_tab_others"},R=(c,y,O)=>`
      <button class="${e.escapeHtml(c)} je-btn-footer">
        <span class="material-icons" aria-hidden="true">${e.escapeHtml(y)}</span>
        <span>${e.t(O)}</span>
      </button>`;n.innerHTML=`
      <div class="je-bookmarks-wrapper">
        ${ne({title:e.t("bookmarks_library_title"),icon:"bookmark",count:0})}
        <input type="search" class="je-bookmark-search je-input" aria-label="${e.escapeHtml(e.t("bookmark_search"))}" placeholder="${e.escapeHtml(e.t("bookmark_search"))}">
        <div class="je-bookmark-tabs">
          ${M.map(c=>`<button class="je-tab" data-tab="${e.escapeHtml(c)}">${e.t(N[c])}</button>`).join("")}
        </div>
        <div class="bookmarks-container">
          <div class="je-bookmarks-empty">
            <div class="je-bookmarks-empty-icon material-icons" aria-hidden="true">bookmark_border</div>
            <div class="je-bookmarks-empty-title">${e.t("bookmarks_library_empty_title")}</div>
            <div class="je-bookmarks-empty-hint">${e.t("bookmarks_library_empty_hint")}</div>
          </div>
          <div class="je-bookmarks-grid" id="bookmarks-items-container"></div>
          <div class="je-bookmark-actions-footer">
            ${R("btnFindDuplicates","merge","bookmarks_library_button_find_duplicates")}
            ${R("btnCleanupBookmarks","cleaning_services","bookmarks_library_button_cleanup")}
            ${R("btnDeleteAllBookmarks je-btn-footer-delete","delete","bookmarks_library_button_delete_all")}
          </div>
        </div>
      </div>
    `;let j=h(n,".je-bookmarks-wrapper"),D=h(j,".je-bookmark-search"),$=h(j,".bookmarks-container"),W=h($,".je-bookmarks-grid"),we=h(j,".je-page-count"),ye=h($,".je-bookmarks-empty"),ve=[W,h($,".je-bookmark-actions-footer")],I=b,U,K=(c=!1)=>i(W,I,C,{query:D.value,again:c});function G(c){C=n.dataset.currentTab=c;for(let y of j.querySelectorAll(".je-tab"))y.classList.toggle("active",y.dataset.tab===c)}G(C),D.addEventListener("input",()=>{r()&&K()});for(let c of j.querySelectorAll(".je-tab"))c.addEventListener("click",()=>{r()&&(G(F(c.dataset.tab)),K())});h(j,".btnFindDuplicates").addEventListener("click",()=>{r()&&a(V(e.userConfig?.bookmark?.bookmarks))});let Q=h(j,".btnCleanupBookmarks");return Q.addEventListener("click",()=>{r()&&ge(Q)}),h(j,".btnDeleteAllBookmarks").addEventListener("click",()=>{r()&&he()}),{container:n,frame:j,search:D,async update(c){I=m(),we.textContent=String(Object.values(I).reduce((O,xe)=>O+xe.bookmarks.length,0));let y=Object.keys(I).length===0;y!==U&&$.replaceChildren(...y?[ye]:ve),U=y,await K(c)}}}async function ge(n){let r=t.current(),m=h(n,"span:last-child"),x=m.textContent;n.disabled=!0,m.innerHTML='<span class="material-icons" aria-hidden="true" style="animation: spin 1s linear infinite;">refresh</span>';try{let{cleaned:b,errors:M,told:C}=await H.own.bookmarks.cleanupOrphaned();if(r()&&!C){let N=M?b?"bookmark_cleanup_partly":"bookmark_cleanup_failed":"bookmark_cleanup_complete";e.toast(e.t(N,{count:Number(b)}),4e3,{failed:M>0})}}catch(b){console.error("Cleanup failed:",b),r()&&e.toast(e.t("bookmark_cleanup_failed"),3e3,{failed:!0})}finally{n.disabled=!1,m.textContent=x}}async function he(){let n=t.current();!await ce(e,{text:e.t("bookmark_delete_all_confirm"),accept:e.t("bookmarks_library_button_delete_all")},t.modal)||!n()||await H.own.bookmarks.deleteAll().catch(()=>!1)&&n()&&e.toast(e.t("bookmark_deleted_all"),3e3)}Object.assign(o,{renderIfSectionExists:w,redraw:f,clear:pe,hookViewEvents:me,renderBookmarksLibrary:B})}Pe(H.core);})();
})();
