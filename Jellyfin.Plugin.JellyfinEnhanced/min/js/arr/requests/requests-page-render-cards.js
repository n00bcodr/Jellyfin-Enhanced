(() => {
"use strict";(()=>{function H(n){let t=window.JellyfinEnhanced?.core?.sharedModules?.[n];if(!t)throw new Error(`${n} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function O(n,t){return n[t]}var Fe=H("features/downloads/host"),ce=O(Fe,"downloadsHost");function ue(n,t){try{let o=new URL(n,t);return o.protocol==="http:"||o.protocol==="https:"?o:null}catch{return null}}function Je(n){return typeof n=="object"&&n!==null&&!Array.isArray(n)}function P(n){if(!Je(n))throw new Error("Invalid downloads response");return n}function X(n){if(n!=null){if(typeof n!="string")throw new Error("Invalid text");return n}}function pe(n){let t=P(n),o={};for(let i of["movies","series"]){if(t[i]==null)continue;let w=P(t[i]),k={};for(let[f,$]of Object.entries(w)){let _=P($);k[f]={matches:Array.isArray(_.matches)?_.matches.map(I=>{let y=P(I);return{urlMappings:X(y.urlMappings)||"",instanceUrl:X(y.instanceUrl)||"",titleSlug:X(y.titleSlug)||""}}):[]}}o[i]=k}return o}function D(n,t){return n&&ue(n,t)?.href||""}function N(n,t,o){let i=D(n,o);if(!i)return"";let w=new URL(i);return w.pathname=w.pathname.replace(/\/+$/,"")+"/"+t,w.href}var Qe=H("features/downloads/runtime"),fe=O(Qe,"runtime");function We(n){let t=String(n||"unknown").toLowerCase();return t==="all"?"status-all":t}var Ge=(n,t)=>Object.prototype.hasOwnProperty.call(n,t)?n[t]:void 0;function Ve(n,t){let o=We(t);return Ge(n,o)===void 0?"unknown":o}function Y(n,t){return n[Ve(n,t)]??""}function ge(n){let{JE:t,P:o}=n,i=o.state,{translateStatus:w,getDownloadStatuses:k}=o,f=t.escapeHtml;function $(y,h,x){return`<button is="emby-button" type="button" class="je-downloads-tab emby-button ${i.downloadsActiveTab===y?"active":""}" data-tab="${f(y)}">
            <span>${f(h)}</span>
            <span class="je-downloads-tab-count">${Number(x)}</span>
          </button>`}function _(){let y=i.downloads.length>0?k():[],h=i.downloadsActiveTab;return h!=="all"&&!y.some(([x])=>x===h)&&y.push([h,0]),y}function I(){let y=_(),h=i.downloadsSearchVisible;if(y.length===0&&!h)return"";let x=y.reduce((C,[,R])=>C+R,0),B=h?`<div class="je-downloads-search-container">
            <span class="material-icons je-downloads-search-icon" aria-hidden="true">search</span>
            <input type="text" class="je-downloads-search-input" aria-label="${f(t.t("discovery_filter_search"))}" value="${f(i.downloadsSearchQuery)}" autofocus>
          </div>`:"",K=i.downloads.length>0||h?`<button class="je-downloads-search-toggle ${h?"active":""}" data-action="search" aria-label="${f(t.t("discovery_filter_search"))}" aria-expanded="${h?"true":"false"}">
              <span class="material-icons" aria-hidden="true">search</span>
            </button>`:"";return`<div class="je-downloads-controls"><div class="je-downloads-tabs">${$("all",w("All"),x)}${y.map(([C,R])=>$(C,w(C),R)).join("")}${K}</div>${B}</div>`}return`<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${t.t?.("requests_downloads")||"Downloads"}</h2>${I()}`}function q(n){return String(n??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var we='class="je-not-updated" role="status" style="margin: 0 0 1em; opacity: 0.8;"',Z=(n,t="")=>n===null?`<p ${we} hidden></p>`:`<p ${we}>${q(n)} ${t}</p>`;var ye="je-page-chrome-css",Xe=`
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
`;function Ye(){if(document.getElementById(ye))return;let n=document.createElement("style");n.id=ye,n.textContent=Xe,document.head.appendChild(n)}function be(n,t,o=""){Ye();let i=t?`<div><button type="button" ${o}>${q(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${q(n)}${i}</div>`}var he=({P:n},t)=>n.state[t].length===0&&n.state.unread?.has(t)===!0,ee=({JE:n,P:t},o,i)=>t.state.notUpdated?.has(o)?Z(n.t(i),`<button type="button" class="emby-button raised" data-action="retry">${n.escapeHtml(n.t("discovery_retry"))}</button>`):Z(null),ve=({JE:n,P:t},o)=>n.core.ui.skeletonGrid(o!=="downloads"&&t.state.placeholders?.[o]||6).innerHTML,te=({JE:n,P:t},o)=>be(t.state.signedOut?n.t("error_signed_out"):o,n.t?.("discovery_retry")||"Try again",'data-action="retry"'),ne=n=>`
        <div class="je-empty-state">
          <div>${n}</div>
        </div>
      `;function je(n){return n?.("titles_unchecked")||"Some titles are hidden because they couldn't be checked against your parental limits."}function ke(n){let t=n?.split(/[?#]/,1)[0]??"";if(!n||!/^\/(?:avatar|avatarproxy|api\/v1\/avatar)\//i.test(t))return null;try{let o=decodeURIComponent(t);if(/\.\.|:\/\/|[\\@%\p{Cc}]/u.test(o)||o.split("/").length!==t.split("/").length)return null}catch{return null}return`/JellyfinEnhanced/proxy/avatar?path=${encodeURIComponent(n)}`}function $e(n){let t=[];if(!n)return t;for(let o of n.split(`
`)){let i=o.trim();if(!i)continue;let w=i.split("|").map($=>$.trim()),[k,f]=w;w.length===2&&k&&f&&t.push({jellyfinUrl:k,arrUrl:f})}return t}function xe(n,t,o){if(!t)return null;let i=o.replace(/\/+$/,"").toLowerCase();for(let w of n)if(i===w.jellyfinUrl.replace(/\/+$/,"").toLowerCase())return w.arrUrl.replace(/\/$/,"");return t}var Ze=n=>typeof n=="string"&&/^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(n);function z(n,t){let o=Ze(t)?t:"";return o&&`https://image.tmdb.org/t/p/${n}${o}`}var _e='<span class="je-skeleton-text je-issue-untitled" aria-hidden="true"></span>';function Ie(n){let{JE:t,P:o,host:i,ctx:w}=n,k=fe(n);if(k.installed.has("render-cards"))return;k.installed.add("render-cards");let f=o.state,$=o.getStatusColors,_=o.formatTimeRemaining,I=o.formatRelativeDate,y=o.getReleaseDateLabel,h=o.formatDownloadStats,x=e=>r(t.t?.("requests_eta",{time:_(e)??""})||`ETA: ${_(e)}`),B=o.resolveRequestStatus,K=o.getIssueMediaType,C=o.getIssueTmdbId,R=o.translateStatus,r=t.escapeHtml,L=t.cdn.selfhst("svg/sonarr.svg"),F=t.cdn.selfhst("svg/radarr-light-hybrid-light.svg"),Se=t.cdn.selfhst("svg/seerr.svg"),A=(...e)=>`data-row="${r(e.map(s=>s??"").join("|"))}"`,J=e=>e.id!=null&&e.id!==""?A(e.source,e.instanceId??e.instanceName,e.id):A(e.source,e.instanceId??e.instanceName,e.title,e.subtitle,e.date);function re(e){let s=Y($(),e.status),a=e.source==="Sonarr"?L:F,l=r(e.instanceName||e.source),u=e.posterUrl?`<img referrerpolicy="no-referrer" class="je-download-poster" src="${r(e.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`:'<div class="je-download-poster placeholder"></div>',p=`
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0,Math.min(100,e.progress||0))}%; background: ${s}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0,Math.min(100,e.progress||0))}%</span>
          ${e.timeRemaining?`<span>${x(e.timeRemaining)}</span>`:""}
          ${e.totalSize?`<bdi dir="ltr">${h(e.totalSize,e.sizeRemaining)}</bdi>`:""}
        </div>
      </div>
    `;return`
      <div class="je-download-card" ${J(e)} ${e.jellyfinMediaId?`data-media-id="${r(e.jellyfinMediaId)}"`:""}>
        <div class="je-download-card-content">
          ${u}
          <div class="je-download-info">
            <div class="je-download-title" title="${r(e.title||"")}">${r(e.title||t.t?.("requests_unknown")||"Unknown")}</div>
            ${e.subtitle?`<div class="je-download-subtitle" title="${r(e.subtitle)}">${r(e.subtitle)}</div>`:""}
            <div class="je-download-meta">
                <span class="je-download-badge je-arr-badge" title="${l}"><img src="${a}" alt="${l}" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${s}">${r(R(e.status))}</span>
            </div>
          </div>
        </div>
        ${p}
      </div>
    `}function Ce(e){let s=B(e.mediaStatus,e),a=y(e),l="";e.posterUrl?l=`<img referrerpolicy="no-referrer" class="je-request-poster" src="${r(e.posterUrl)}" alt="" loading="lazy">`:l='<div class="je-request-poster placeholder"></div>';let u="";e.requestedByAvatar&&(u=`<img class="je-request-avatar" data-avatar-src="${r(e.requestedByAvatar)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>`);let p="";if(e.jellyfinMediaId&&(e.mediaStatus==="Available"||e.mediaStatus==="Partially Available")){let v=t.t?.("jellyseerr_btn_available")||"Available";p=`<button class="je-request-watch-btn" title="${r(v)}" aria-label="${r(v)}" data-media-id="${r(e.jellyfinMediaId)}"><span class="material-icons" aria-hidden="true">play_arrow</span></button>`}let c="",d=f.requestsOlder==="live"?' aria-disabled="true" data-older':f.requestsOlder||e.unsure?" disabled data-older":"";if(f.canApproveRequests&&e.requestStatus===1&&e.id){let v=t.t?.("requests_approve")||"Approve",S=t.t?.("requests_decline")||"Decline",de=t.t?.("requests_approve_with_options")||"Approve with options";c=`
        ${t.pluginConfig?.JellyseerrEnabled!==!1&&e.type!=="collection"?`<button class="je-request-options-btn"${d} data-request-id="${r(String(e.id))}" data-request-title="${r(e.title||"")}" title="${r(de)}" aria-label="${r(de)}"><span class="material-icons" aria-hidden="true">tune</span></button>`:""}
        <button class="je-request-approve-btn"${d} data-request-id="${r(String(e.id))}" title="${r(v)}" aria-label="${r(v)}"><span class="material-icons" aria-hidden="true">check</span></button>
        <button class="je-request-decline-btn"${d} data-request-id="${r(String(e.id))}" title="${r(S)}" aria-label="${r(S)}"><span class="material-icons" aria-hidden="true">close</span></button>
      `}let g="";if(e.canRemove===!0&&e.id){let v=t.t?.("requests_remove_request")||"Remove request";g=`<button class="je-request-remove-btn"${d} data-request-id="${r(String(e.id))}" data-request-title="${r(e.title||"")}" title="${r(v)}" aria-label="${r(v)}"><span class="material-icons" aria-hidden="true">delete</span></button>`}let b="";if(a){let v=typeof a=="object"?a.label:a;b=`<span class="je-release-date-chip">${typeof a=="object"&&a.icon?`<span class="material-icons je-release-date-icon" aria-hidden="true">${r(a.icon)}</span>`:""}${typeof v=="object"?v.text||"":r(v)}</span>`}let m="",j=t.pluginConfig?.JellyseerrEnabled!==!1&&t.pluginConfig?.JellyseerrShowDetailPageLink!==!1,E=D(w.peer("jellyseerrAPI")?.resolveJellyseerrBaseUrl?.()||"",i.location.href);if(e.tmdbId&&j&&E){let v=e.type==="tv"?"tv":"movie",S=t.t?.("jellyseerr_card_view_on_jellyseerr")||"View on Seerr";m=`<a is="emby-linkbutton" class="je-request-external-link" href="${r(N(E,`${v}/${e.tmdbId}`,i.location.href))}" target="_blank" rel="noopener noreferrer" title="${r(S)}" aria-label="${r(S)}"><img src="${Se}" alt="Seerr"></a>`}let U="";e.tmdbId&&(U=`<div class="je-request-external-links" data-tmdb-id="${r(String(e.tmdbId))}" data-tvdb-id="${r(String(e.tvdbId||""))}" data-media-type="${r(e.type||"")}">${m}</div>`);let T=e.untitled&&!e.title?_e:r(e.title||t.t?.("requests_unknown")||"Unknown"),Be=p&&t.core?.ui?.isTvLayout?.()?' tabindex="-1"':"",Ke=e.jellyfinMediaId&&!(e.untitled&&!e.title)?`<a class="je-request-title je-request-title-link" href="#/details?id=${encodeURIComponent(e.jellyfinMediaId)}" data-media-id="${r(e.jellyfinMediaId)}"${Be}>${T}</a>`:`<div class="je-request-title">${T}</div>`;return`
            <div class="je-request-card${e.isOrphaned?" je-request-card-orphaned":""}" ${J(e)}${f.requestsDatabase?` data-seerr="${r(f.requestsDatabase)}"`:""}>
                <div class="je-request-poster-col">
                    ${l}
                    ${U}
                </div>
                <div class="je-request-info">
                    <div class="je-request-header">
                      <div>
                        <div class="je-request-title-row">
                          ${Ke}
                          ${e.year?`<span class="je-request-year">(${r(e.year)})</span>`:""}
                        </div>
                        <div class="je-request-chips"><span class="je-requests-status-chip ${r(s.className)}">${r(s.label)}</span>${e.is4k===!0?' <span class="je-requests-status-chip je-chip-4k">4K</span>':""}${b?` ${b}`:""}</div>
                      </div>
                    </div>
                    <div class="je-request-meta">
                      <div class="je-request-meta-left">
                        ${u}
                        <span>${r(e.requestedBy||t.t?.("requests_unknown")||"Unknown")}</span>
                        ${e.createdAt?`<span>&#8226;</span><span>${r(I(e.createdAt))}</span>`:""}
                      </div>
                    </div>
                    ${p||c||g?`<div class="je-request-actions">${p}${c}${g}</div>`:""}
                </div>
            </div>
        `}function Re(e){let s={1:t.t?.("jellyseerr_report_issue_type_video")||"Video",2:t.t?.("jellyseerr_report_issue_type_audio")||"Audio",3:t.t?.("jellyseerr_report_issue_type_subtitles")||"Subtitles",4:t.t?.("jellyseerr_report_issue_type_other")||"Other"};return s[e||4]||s[4]}function Me(e){let s=String(e||"").toLowerCase(),a=t.t?.("jellyseerr_issue_resolved")||"Resolved",l=t.t?.("jellyseerr_issue_open")||"Open";return s==="2"||s==="resolved"?{label:a,className:"je-issue-status-resolved"}:{label:l,className:"je-issue-status-open"}}function Ee(e){let s=e?.media||{};return s.title||s.name||s.originalTitle||s.originalName||t.t?.("requests_unknown")||"Unknown"}function qe(e){let s=e?.media||{},a=s.releaseDate||s.firstAirDate||"";return!a||a.length<4?"":a.substring(0,4)}function Le(e){let s=e?.media||{};return z("w300",s.mediaInfo?.posterPath||s.mediaInfo?.poster_path)||s.posterUrl||z("w300",s.posterPath)}function Ae(e){let s=e?.media||{};return s.jellyfinMediaId||s.mediaInfo?.jellyfinMediaId||s.mediaInfo?.jellyfinMediaId4k||s.mediaInfo?.jellyfinMediaId4K||null}function Ue(e){let s=e?.createdBy||{};return s.jellyfinUsername||s.displayName||s.username||s.email||t.t?.("requests_unknown")||"Unknown"}function Te(e){return ke(e?.createdBy?.avatar)??""}function He(e){return e?.message?e.message:(Array.isArray(e?.comments)?e.comments[0]:null)?.message||""}function Oe(e){let s=Le(e),a=Ee(e),l=qe(e),u=Re(e?.issueType||e?.problemType),p=Me(e?.status),c=Ue(e),d=Te(e),g=He(e),b=K(e),m=C(e),j=!!(m&&b),E=Ae(e),U=s?`<img referrerpolicy="no-referrer" class="je-request-poster" src="${r(s)}" alt="" loading="lazy" data-je-hide-broken>`:'<div class="je-request-poster placeholder"></div>',T=d?`<img class="je-request-avatar" data-avatar-src="${r(d)}" alt="" loading="lazy" style="display:none" data-je-hide-broken>`:"";return`
      <div class="je-issue-card" ${A(e?.id)} ${E?`data-media-id="${r(E)}"`:""}>
        ${U}
        <div class="je-issue-info">
          <div class="je-issue-title-row">
            <div class="je-issue-title">${e.untitled?_e:r(a)}${l?` <span class="je-request-year">(${r(l)})</span>`:""}</div>
            <span class="je-issue-status-chip ${p.className}">${r(p.label)}</span>
            <span class="je-issue-type-chip">${r(u)}</span>
          </div>
          ${g?`<div class="je-issue-message">${r(g)}</div>`:""}
          <div class="je-issue-summary">
            ${T}
            <span>${r(c)}</span>
            ${e?.createdAt?`<span>&#8226;</span><span>${r(I(e.createdAt))}</span>`:""}
            <button class="je-issue-view-btn ${j?"":"is-disabled"}" type="button" aria-label="${r(t.t?.("requests_view_issue")||"View issue")}" ${j?`data-issue-tmdb-id="${r(m)}" data-issue-media-type="${r(b)}" data-issue-title="${r(a)}" data-issue-backdrop="${r(z("w1280",e?.media?.backdropPath))}"`:"disabled"}>
              <span class="material-icons" aria-hidden="true">visibility</span>
            </button>
          </div>
        </div>
      </div>
    `}function Pe(e){let s=e.source==="Sonarr"?L:F,a=r(e.instanceName||e.source),l=e.eventType==="partial",u=e.eventType==="imported",p=l?t.t?.("downloads_history_partial")||"Partially Imported":u?t.t?.("downloads_history_imported")||"Imported":t.t?.("downloads_history_failed")||"Import Failed",c=l?"je-chip-partial":u?"je-chip-available":"je-chip-declined",d=e.episodeCount?(t.t?.("downloads_history_partial_summary")||"{imported}/{total} episodes imported").replace("{imported}",String(e.importedCount??0)).replace("{total}",String(e.episodeCount)):null,g=e.posterUrl?`<img referrerpolicy="no-referrer" class="je-request-poster" src="${r(e.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`:'<div class="je-request-poster placeholder"></div>';return`
      <div class="je-request-card" ${J(e)}>
        ${g}
        <div class="je-request-info">
          <div class="je-request-header">
            <div>
              <div class="je-request-title-row">
                <div class="je-request-title">${r(e.title||t.t?.("requests_unknown")||"Unknown")}</div>
                ${e.subtitle?`<span class="je-request-year">${r(e.subtitle)}</span>`:""}
              </div>
              <span class="je-requests-status-chip ${c}">${r(p)}</span>
              ${d?`<span class="je-download-subtitle">${r(d)}</span>`:""}
            </div>
          </div>
          <div class="je-request-meta">
            <div class="je-request-meta-left">
              <span class="je-download-badge je-arr-badge" title="${a}"><img src="${s}" alt="${a}" loading="lazy"></span>
              <span>${a}</span>
              ${e.date?`<span>&#8226;</span><span>${r(I(e.date))}</span>`:""}
            </div>
          </div>
        </div>
      </div>
    `}function se(e){let s=e.item,a=Y($(),s.status),l=s.posterUrl?`<img referrerpolicy="no-referrer" class="je-download-poster" src="${r(s.posterUrl)}" alt="" loading="lazy" data-je-hide-broken>`:'<div class="je-download-poster placeholder"></div>',u=e.episodes[0]?.totalSize||0,p=e.episodes[0]?.sizeRemaining||0,c=e.episodes.every(m=>m.totalSize===u&&m.sizeRemaining===p),d=c?u:e.episodes.reduce((m,j)=>m+(j.totalSize||0),0),g=c?p:e.episodes.reduce((m,j)=>m+(j.sizeRemaining||0),0),b=`
      <div class="je-download-progress-container">
        <div class="je-download-progress">
          <div class="je-download-progress-bar" style="width: ${Math.max(0,Math.min(100,s.progress||0))}%; background: ${a}"></div>
        </div>
        <div class="je-download-stats">
          <span>${Math.max(0,Math.min(100,s.progress||0))}%</span>
          ${s.timeRemaining?`<span>${x(s.timeRemaining)}</span>`:""}
          ${d?`<bdi dir="ltr">${h(d,g)}</bdi>`:""}
        </div>
      </div>
    `;return`
      <div class="je-download-card je-season-pack" ${A("pack",s.source,s.instanceId??s.instanceName,s.title,s.seasonNumber,s.status)} ${s.jellyfinMediaId?`data-media-id="${r(s.jellyfinMediaId)}"`:""}>
        <div class="je-download-card-content">
          ${l}
          <div class="je-download-info">
            <div class="je-download-title" title="${r(s.title||"")}">${r(s.title||t.t?.("requests_unknown")||"Unknown")}</div>
            <div class="je-download-subtitle">${r(t.t?.("requests_season")||"Season")} ${r(s.seasonNumber)} (${r(e.episodeCount)} ${r(t.t?.("requests_episodes")||"episodes")})</div>
            <div class="je-download-meta">
              <span class="je-download-badge je-arr-badge" title="Sonarr"><img src="${L}" alt="Sonarr" loading="lazy"></span>
              <span class="je-download-badge" style="background: ${a}">${r(R(s.status))}</span>
              ${e.episodeRange?`<span class="je-download-badge" style="background: rgba(128,128,128,0.4)">${r(e.episodeRange)}</span>`:""}
            </div>
          </div>
        </div>
        ${b}
      </div>
    `}let oe=100,ae=6,M={owner:"",at:0,known:new Map,asked:new Set};function Q(){let e=JSON.stringify([t.session?.getEpoch(),i.ApiClient?.getCurrentUserId(),i.ApiClient?.serverAddress?.()]);return(M.owner!==e||Date.now()-M.at>18e5)&&(M={owner:e,at:Date.now(),known:new Map,asked:new Set}),M}function De(e,s,a){let l=(a?.matches||[])[0],u=l?xe($e(l.urlMappings),l.instanceUrl,i.ApiClient?.serverAddress?.()||window.location.origin):null,p=D(u||"",i.location.href);return e==="movie"?p?`<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${r(N(p,`movie/${encodeURIComponent(s)}`,i.location.href))}" target="_blank" rel="noopener noreferrer" title="${r(t.t?.("requests_open_in_app",{app:"Radarr"})||"Open in Radarr")}" aria-label="${r(t.t?.("requests_open_in_app",{app:"Radarr"})||"Open in Radarr")}"><img src="${F}" alt="Radarr"></a>`:null:!p||!l?.titleSlug?null:`<a is="emby-linkbutton" class="je-request-external-link" data-arr href="${r(N(p,`series/${encodeURIComponent(l.titleSlug)}`,i.location.href))}" target="_blank" rel="noopener noreferrer" title="${r(t.t?.("requests_open_in_app",{app:"Sonarr"})||"Open in Sonarr")}" aria-label="${r(t.t?.("requests_open_in_app",{app:"Sonarr"})||"Open in Sonarr")}"><img src="${L}" alt="Sonarr"></a>`}let W=()=>t.pluginConfig?.ArrLinksEnabled===!0&&t.helpers.isAdmin();function ie(e){let{known:s,asked:a}=Q(),l={movie:new Set,tv:new Set};for(let u of e.querySelectorAll(".je-request-external-links[data-tmdb-id]")){if(G.has(u))continue;let p=u.getAttribute("data-tmdb-id"),c=u.getAttribute("data-media-type")==="tv"?"tv":"movie",d=(c==="movie"?p:u.getAttribute("data-tvdb-id")||"")?.trim()??"";if(!p||!/^\d+$/.test(d)||!(Number(d)>0)||Number(d)>2147483647)continue;let g=String(Number(d)),b=`${c} ${g}`,m=s.get(b);if(m===void 0){a.has(b)||l[c].add(g);continue}G.add(u);let j=m&&De(c,p,m)||"";j!==(V.get(u)??"")&&(u.querySelector("[data-arr]")?.remove(),u.insertAdjacentHTML("beforeend",j),V.set(u,j))}return{movie:[...l.movie],tv:[...l.tv]}}let G=new WeakSet,V=new WeakMap;function Ne(){if(M.owner="",G=new WeakSet,W()){for(let e of document.querySelectorAll(".je-downloads-section"))le(e);return}V=new WeakMap,document.querySelectorAll(".je-request-external-link[data-arr]").forEach(e=>{e.remove()})}async function le(e){let s=k.captureIdentity();if(!s.current()||!W())return;let a=ie(e),l=Q(),u=async(c,d)=>{d.forEach(g=>l.asked.add(`${c} ${g}`));try{let b=pe(await t.core.api.plugin(`/arr/links?${c==="movie"?"tmdbIds":"tvdbIds"}=${d.join(",")}`,{priority:"low"}))[c==="movie"?"movies":"series"];for(let m of d)l.known.set(`${c} ${m}`,b&&Object.prototype.hasOwnProperty.call(b,m)?b[m]??null:null)}catch{}finally{d.forEach(g=>l.asked.delete(`${c} ${g}`))}s.current()&&l===Q()&&W()&&ie(document.body)},p=[];for(let c of["movie","tv"]){let d=a[c];d.length&&p.push(u(c,d.slice(0,ae)))}for(let c of["movie","tv"])for(let d=ae;d<a[c].length;d+=oe)p.push(u(c,a[c].slice(d,d+oe)));await Promise.all(p)}function ze(){if(t.pluginConfig?.ShowDownloadsInRequests===!1)return"";let e=`<div class="je-downloads-section je-active-downloads-section">${ge(n)}`;if(he(n,"downloads"))e+=ve(n,"downloads");else if(f.downloadsError)e+=te(n,t.t?.("requests_downloads_load_failed")||"Unable to load downloads");else if(f.downloads.length===0&&f.downloadsUnchecked)e+=te(n,je(t.t));else if(f.downloads.length===0)e+=ee(n,"downloads","requests_downloads_load_failed")+ne(t.t?.("requests_no_active_downloads")||"No active downloads");else{e+=ee(n,"downloads","requests_downloads_load_failed");let s=o.getFilteredDownloads();if(s.length===0)e+=ne(t.t?.("requests_no_downloads_found")||"No downloads found");else{e+='<div class="je-downloads-grid">';for(let a of o.groupDownloads(s))e+=(a.type==="seasonPack"?se(a):re(a.item)).trim();e+="</div>"}}return e+"</div>"}o.renderDownloadCard=re,o.buildDownloadsSection=ze,o.renderRequestCard=Ce,o.hydrateExternalLinks=le,o.renewLinks=Ne,o.renderIssueCard=Oe,o.renderHistoryCard=Pe,o.renderSeasonPackCard=se}Ie(ce());})();
})();
