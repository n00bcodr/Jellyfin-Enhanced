(() => {
"use strict";(()=>{function _(d){let s=window.JellyfinEnhanced?.core?.sharedModules?.[d];if(!s)throw new Error(`${d} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return s}function P(d,s){return d[s]}var pe=_("features/downloads/host"),G=P(pe,"downloadsHost");var be=_("features/downloads/runtime"),z=P(be,"runtime");var K="je-page-chrome-css",fe=`
.je-page-topbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.je-page-title { font-size: 24px; font-weight: 700; }
.je-page-refresh { background: none; border: 0; cursor: pointer; color: inherit; opacity: 0.75; padding: 8px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
.je-page-refresh:hover:not(:disabled), .je-page-refresh:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 10%, transparent); }
.je-page-refresh:disabled { cursor: default; }
.je-page-refresh .material-icons { font-size: 22px; }
.je-page-refresh.je-page-refresh-spin .material-icons { animation: je-page-spin 0.8s linear infinite; }
@keyframes je-page-spin { to { transform: rotate(360deg); } }
.je-page-state { text-align: center; padding: 32px 16px; font-size: 15px; opacity: 0.7; }
.je-page-state button { margin-top: 12px; background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; padding: 6px 16px; cursor: pointer; font: inherit; }
.je-page-state button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (max-width: 600px) { .je-page-topbar { margin-bottom: 14px; } .je-page-title { font-size: 20px; } }
@media (prefers-reduced-motion: reduce) { .je-page-refresh.je-page-refresh-spin .material-icons { animation: none; } }
`;function Q(d){return d.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}function me(){if(document.getElementById(K))return;let d=document.createElement("style");d.id=K,d.textContent=fe,document.head.appendChild(d)}function W(d,s,r=""){me();let v=s?`<div><button type="button" ${r}>${Q(s)}</button></div>`:"";return`<div class="je-page-state" role="alert">${Q(d)}${v}</div>`}function X(d){let{JE:s,P:r,host:v,ctx:H,getApi:ge}=d,S=z(d);if(S.installed.has("render"))return;S.installed.add("render");let e=r.state,k=r.translateStatus,Y=r.getDownloadStatuses,Z=r.getFilteredDownloads,ee=r.groupDownloads,te=r.renderDownloadCard,se=r.renderRequestCard,ne=r.renderIssueCard,oe=r.renderHistoryCard,ae=r.renderSeasonPackCard,re=r.clearAvatarObjectUrlCache,A=r.hydrateAvatarImages,O=r.hydrateExternalLinks,R=r.loadAllData,D=r.handleRequestAction,ie=r.handleRemoveRequest;function le(t,n){let o={"requests-filter":()=>r.filterRequests(n||"all"),"issues-filter":()=>r.filterIssues(n||""),"requests-prev":()=>r.prevPage(),"requests-next":()=>r.nextPage(),"issues-prev":()=>r.prevIssuesPage(),"issues-next":()=>r.nextIssuesPage(),"history-prev":()=>r.prevHistoryPage(),"history-next":()=>r.nextHistoryPage(),retry:()=>R()},u=Object.prototype.hasOwnProperty.call(o,t)?o[t]:void 0;return u?(u(),!0):!1}function $(t){return W(t,s.t?.("discovery_retry")||"Try again",'data-action="retry"')}function L(){let t="";if(s.pluginConfig?.JellyseerrEnabled){t+='<div class="je-downloads-section je-requests-section">';let n=s.t&&s.t("requests_requests")||"Requests";t+=`<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">playlist_add_check</span>${n}</h2>`;let o=s.t&&s.t("jellyseerr_discover_all")||"All",u=s.t&&s.t("jellyseerr_btn_pending")||"Pending Approval",l=s.t&&s.t("jellyseerr_btn_processing")||"Processing",y=s.t&&s.t("jellyseerr_btn_available")||"Available",q=s.t&&s.t("requests_coming_soon")||"Coming Soon";if(t+=`
            <div class="je-requests-tabs">
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${e.requestsFilter==="all"?"active":""}" data-action="requests-filter" data-value="all">${o}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${e.requestsFilter==="pending"?"active":""}" data-action="requests-filter" data-value="pending">${u}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${e.requestsFilter==="processing"?"active":""}" data-action="requests-filter" data-value="processing">${l}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${e.requestsFilter==="comingsoon"?"active":""}" data-action="requests-filter" data-value="comingsoon">${q}</button>
              <button is="emby-button" type="button" class="je-requests-tab emby-button ${e.requestsFilter==="available"?"active":""}" data-action="requests-filter" data-value="available">${y}</button>
            </div>
          `,e.isLoading&&e.requests.length===0)t+=s.core.ui.skeletonGridHtml(6);else if(e.requestsError)t+=$(s.t?.("requests_requests_load_failed")||"Unable to load requests");else if(e.requests.length===0)t+=`
                    <div class="je-empty-state">
                        <div>${s.t?.("requests_no_requests_found")||"No requests found"}</div>
                    </div>
                `;else{let p=e.requests,w=H.peer("hiddenContent");w&&(p=w.filterRequestItems(p)),e.requestsFilter==="processing"&&(p=p.filter(C=>C.mediaStatus!=="Partially Available")),p.length===0?t+=`
                    <div class="je-empty-state">
                        <div>${s.t?.("requests_no_requests_found")||"No requests found"}</div>
                    </div>
                `:(t+='<div class="je-downloads-grid je-requests-grid">',p.forEach(C=>{t+=se(C)}),t+="</div>",e.requestsTotalPages>1&&(t+=`
                        <div class="je-pagination">
                            <button is="emby-button" type="button" class="emby-button" data-action="requests-prev" ${e.requestsPage<=1?"disabled":""}><span class="material-icons">chevron_left</span></button>
                            <span>${e.requestsPage} / ${e.requestsTotalPages}</span>
                            <button is="emby-button" type="button" class="emby-button" data-action="requests-next" ${e.requestsPage>=e.requestsTotalPages?"disabled":""}><span class="material-icons">chevron_right</span></button>
                        </div>
                    `))}t+="</div>"}return t}function I(){let t="";if(s.pluginConfig?.JellyseerrEnabled&&s.pluginConfig?.DownloadsPageShowIssues){t+='<div class="je-downloads-section je-issues-section">';let n=s.t&&s.t("jellyseerr_existing_issues")||"Issues";t+=`<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">warning</span>${n}</h2>`;let o=s.t&&s.t("jellyseerr_issue_open")||"Open",u=s.t&&s.t("jellyseerr_issue_resolved")||"Resolved";t+=`
        <div class="je-issues-tabs">
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${e.issuesFilter==="open"?"active":""}" data-action="issues-filter" data-value="open">${o}</button>
          <button is="emby-button" type="button" class="je-issues-tab emby-button ${e.issuesFilter==="resolved"?"active":""}" data-action="issues-filter" data-value="resolved">${u}</button>
        </div>
      `,e.isLoading&&e.issues.length===0?t+=s.core.ui.skeletonGridHtml(6):e.issuesError?t+=`
          <div class="je-empty-state">
            <div>${s.t?.("jellyseerr_load_issues_error")||"Unable to load issues"}</div>
          </div>
        `:e.issues.length===0?t+=`
          <div class="je-empty-state">
            <div>${s.t?.("jellyseerr_no_issues_yet")||"No issues found"}</div>
          </div>
        `:(t+='<div class="je-downloads-grid je-issues-grid">',e.issues.forEach(l=>{t+=ne(l)}),t+="</div>",e.issuesTotalPages>1&&(t+=`
            <div class="je-pagination">
              <button is="emby-button" type="button" class="emby-button" data-action="issues-prev" ${e.issuesPage<=1?"disabled":""}><span class="material-icons">chevron_left</span></button>
              <span>${e.issuesPage} / ${e.issuesTotalPages}</span>
              <button is="emby-button" type="button" class="emby-button" data-action="issues-next" ${e.issuesPage>=e.issuesTotalPages?"disabled":""}><span class="material-icons">chevron_right</span></button>
            </div>
          `)),t+="</div>"}return t}function M(){let t="";if(s.pluginConfig?.ShowDownloadsInRequests!==!1&&s.pluginConfig?.DownloadsShowHistory!==!1&&e.historyVisible!==!1){t+='<div class="je-downloads-section je-history-section">';let n=s.t&&s.t("requests_history")||"History";if(t+=`<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">history</span>${n}</h2>`,e.isLoading&&e.history.length===0)t+=s.core.ui.skeletonGridHtml(6);else if(e.historyError)t+=$(s.t?.("requests_history_load_failed")||"Unable to load history");else if(e.history.length===0){let o=s.t&&s.t("requests_no_history_found")||"No history found";t+=`
          <div class="je-empty-state">
            <div>${o}</div>
          </div>
        `}else t+='<div class="je-downloads-grid je-history-grid">',e.history.forEach(o=>{t+=oe(o)}),t+="</div>",e.historyTotalPages>1&&(t+=`
            <div class="je-pagination">
              <button is="emby-button" type="button" class="emby-button" data-action="history-prev" ${e.historyPage<=1?"disabled":""}><span class="material-icons">chevron_left</span></button>
              <span>${e.historyPage} / ${e.historyTotalPages}</span>
              <button is="emby-button" type="button" class="emby-button" data-action="history-next" ${e.historyPage>=e.historyTotalPages?"disabled":""}><span class="material-icons">chevron_right</span></button>
            </div>
          `);t+="</div>"}return t}let h=null,F="button, a[href], input, select",N=t=>t.tagName+"|"+t.className+"|"+[...t.attributes].filter(n=>/^(data-|aria-label$|href$|title$)/.test(n.name)).map(n=>n.name+"="+n.value).join("&");function j(t){let n;if(t)e._customTabContainer=t,n=t;else if(e._customTabContainer&&document.contains(e._customTabContainer)&&window.location.hash.indexOf("userpluginsettings")===-1)n=e._customTabContainer;else if(e._customTabContainer=null,n=document.getElementById("je-downloads-container"),!n)return;let o="";if(s.pluginConfig?.ShowDownloadsInRequests!==!1){o+='<div class="je-downloads-section je-active-downloads-section" style="margin-top: 2em;">';let a=s.t&&s.t("requests_downloads")||"Downloads";if(o+=`
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 1em;">
        <h2 style="margin: 0.5em 0 0 0;"><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${a}</h2>
        <button class="je-refresh-btn emby-button" style="background: transparent; border: 1px solid rgba(255,255,255,0.3); color: inherit; padding: 0.5em; border-radius: 10px; cursor: pointer; display: flex; align-items: center; gap: 0.5em; opacity: 0.8; transition: all 0.2s;">
          <span class="material-icons" style="font-size: 18px;">refresh</span>
        </button>
      </div>
    `,e.isLoading&&e.downloads.length===0)o+=s.core.ui.skeletonGridHtml(6);else if(e.downloadsError)o+=$(s.t?.("requests_downloads_load_failed")||"Unable to load downloads");else if(e.downloads.length===0){let i=s.t&&s.t("requests_no_active_downloads")||"No active downloads";o+=`
        <div class="je-empty-state">
          <div>${i}</div>
        </div>
      `}else{let i=Y(),b=e.downloads.length>0;if(i.length>1||b){if(o+='<div class="je-downloads-controls">',i.length>0){let f=i.reduce((c,[m,E])=>c+E,0);o+='<div class="je-downloads-tabs">',o+=`<button is="emby-button" type="button" class="je-downloads-tab emby-button ${e.downloadsActiveTab==="all"?"active":""}" data-tab="all">
            <span>${k("All")}</span>
            <span class="je-downloads-tab-count">${f}</span>
          </button>`;for(let[c,m]of i)o+=`<button is="emby-button" type="button" class="je-downloads-tab emby-button ${e.downloadsActiveTab===c?"active":""}" data-tab="${s.escapeHtml(c)}">
              <span>${s.escapeHtml(k(c))}</span>
              <span class="je-downloads-tab-count">${m}</span>
            </button>`;b&&(o+=`<button class="je-downloads-search-toggle ${e.downloadsSearchVisible?"active":""}">
              <span class="material-icons">search</span>
            </button>`),o+="</div>"}b&&e.downloadsSearchVisible&&(o+=`<div class="je-downloads-search-container">
            <span class="material-icons je-downloads-search-icon">search</span>
            <input type="text" class="je-downloads-search-input" value="${s.escapeHtml(e.downloadsSearchQuery)}" autofocus>
          </div>`),o+="</div>"}let x=Z();if(x.length===0){let f=s.t&&s.t("requests_no_downloads_found")||"No downloads found";o+=`
          <div class="je-empty-state">
            <div>${f}</div>
          </div>
        `}else{let f=ee(x);o+='<div class="je-downloads-grid">';for(let c of f)c.type==="seasonPack"?o+=ae(c):o+=te(c.item);o+="</div>"}}o+="</div>"}if(o+=L(),o+=I(),o+=M(),h&&h.container===n&&h.html===o&&h.first&&n.firstChild===h.first)return;let l=document.activeElement,y=l instanceof HTMLInputElement&&l.classList.contains("je-downloads-search-input")&&n.contains(l)?[l.selectionStart,l.selectionEnd]:null,q=!y&&l instanceof HTMLElement&&n.contains(l)&&l.matches(F)?N(l):null;re(),n.innerHTML=o,h={container:n,html:o,first:n.firstChild},A(n),O(n);let p=y?n.querySelector(".je-downloads-search-input"):null;if(p&&y&&(p.focus(),p.setSelectionRange(y[0],y[1])),q){let a=[...n.querySelectorAll(F)].find(i=>N(i)===q);a&&a.focus({preventScroll:!0})}let w=n.querySelector(".je-refresh-btn");w&&w.addEventListener("click",a=>{a.preventDefault();let i=w.querySelector(".material-icons");i&&(i.style.animation="spin 1s linear",setTimeout(()=>{i.style.animation=""},1e3)),R()}),n.querySelectorAll(".je-downloads-tab").forEach(a=>{a.addEventListener("click",i=>{i.preventDefault();let b=a.getAttribute("data-tab");e.downloadsActiveTab=b||"all",j()})});let J=n.querySelector(".je-downloads-search-toggle");J&&J.addEventListener("click",a=>{a.preventDefault(),e.downloadsSearchVisible=!e.downloadsSearchVisible,e.downloadsSearchVisible||(e.downloadsSearchQuery=""),j()});let T=n.querySelector(".je-downloads-search-input");T&&T.addEventListener("input",a=>{let i=S.capture(),b=T.value;e.downloadsSearchQuery=b,e.searchDebounceTimer&&clearTimeout(e.searchDebounceTimer),e.searchDebounceTimer=setTimeout(()=>{i.current()&&j()},300)}),n.dataset.jeRequestsActionsBound||(n.dataset.jeRequestsActionsBound="true",n.addEventListener("click",a=>{if(!(a.target instanceof Element))return;let i=a.target.closest("[data-action]");if(i&&n.contains(i)&&le(i.dataset.action||"",i.dataset.value)){a.preventDefault(),a.stopPropagation();return}let b=a.target.closest(".je-request-watch-btn");if(b){a.preventDefault(),a.stopPropagation();let g=b.getAttribute("data-media-id");g&&v.Emby?.Page?.showItem&&v.Emby.Page.showItem(g);return}let x=a.target.closest(".je-request-approve-btn");if(x){a.preventDefault(),a.stopPropagation(),D(x,"approve");return}let f=a.target.closest(".je-request-decline-btn");if(f){a.preventDefault(),a.stopPropagation(),D(f,"decline");return}let c=a.target.closest(".je-request-remove-btn");if(c){a.preventDefault(),a.stopPropagation(),ie(c);return}let m=a.target.closest(".je-issue-view-btn");if(m&&!m.classList.contains("is-disabled")){a.preventDefault(),a.stopPropagation();let g=m.getAttribute("data-issue-tmdb-id"),V=m.getAttribute("data-issue-media-type"),ue=m.getAttribute("data-issue-title")||"",U=H.peer("jellyseerrIssueReporter");g&&V&&U?.showReportModal&&U.showReportModal(g,ue,V,null,null);return}let E=a.target.closest(".je-download-card, .je-request-card, .je-issue-card");if(E){let g=E.getAttribute("data-media-id");g&&v.Emby?.Page?.showItem&&v.Emby.Page.showItem(g)}}))}function de(){let t=document.getElementById("je-downloads-page");if(!t){t=document.createElement("div"),t.id="je-downloads-page",t.className="page type-interior mainAnimatedPage hide",t.setAttribute("data-title",s.t?.("requests_requests")||"Requests"),t.setAttribute("data-backbutton","true"),t.setAttribute("data-url","#/downloads"),t.setAttribute("data-type","custom"),t.innerHTML=`
        <div data-role="content">
          <div class="content-primary je-downloads-page">
            <div id="je-downloads-container" style="padding-top: 5em;"></div>
          </div>
        </div>
      `;let n=document.querySelector(".mainAnimatedPages");n?n.appendChild(t):document.body.appendChild(t)}return t}let B={requests:{selector:".je-requests-section",build:L},issues:{selector:".je-issues-section",build:I},history:{selector:".je-history-section",build:M}};function ce(t){let o=(e._customTabContainer&&document.contains(e._customTabContainer)&&window.location.hash.indexOf("userpluginsettings")===-1?e._customTabContainer:document.getElementById("je-downloads-container"))?.querySelector(B[t].selector);if(!o){j();return}h=null;let u=document.createElement("template");u.innerHTML=B[t].build();let l=u.content.firstElementChild;if(!l){o.remove();return}o.replaceWith(l),A(l),O(l)}r.renderPage=j,r.renderSection=ce,r.createPageContainer=de}X(G());})();
})();
