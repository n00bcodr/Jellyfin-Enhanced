(() => {
"use strict";(()=>{function ke(){let e=window;if(!e.JellyfinEnhanced)throw new TypeError("Jellyfin Enhanced must load before the settings panel");return e.JellyfinEnhanced}function he(){return window.ApiClient}function ve(){return he()?.getCurrentUserId?.()||""}var we=["opacity","scale"],ue="data-je-kind-field";function Ge(e,n,a,o,t,h){let{min:s,max:p,step:u}=e.KIND_LOOK_LIMITS[n];return`<span class="je-kind-looks-value"><input type="number" inputmode="numeric" min="${Number(s)}" max="${Number(p)}" step="${Number(u)}" value="${Math.round(a)}" ${h}="${n}" aria-label="${t(o)}"><span aria-hidden="true">%</span></span>`}function dt(e,n,a,o){let t=e.TAG_KINDS.map(s=>{let p=n.name(s),u=o(s.id);return`<tr data-je-kind="${a(s.id)}"><th scope="row">${a(p)}</th>${we.map(g=>`<td>${Ge(e,g,u[g],n.field(p,g),a,ue)}</td>`).join("")}
            <td><button type="button" class="je-kind-looks-reset" data-je-kind-act="reset" aria-label="${a(n.reset(p))}" title="${a(n.reset(p))}"><span class="material-icons" aria-hidden="true">restart_alt</span></button></td></tr>`}).join(""),h=we.map(s=>`<td>${Ge(e,s,e.KIND_LOOK_LIMITS[s].fallback,n.field(n.all,s),a,"data-je-kind-all")}</td>`).join("");return`<table class="je-kind-looks-table" data-je-kind-looks>
        <caption class="je-kind-looks-caption">${a(n.caption)}</caption>
        <thead><tr><th scope="col">${a(n.kind)}</th><th scope="col">${a(n.opacity)}</th><th scope="col">${a(n.size)}</th><td></td></tr></thead>
        <tbody>${t}</tbody>
        <tfoot><tr><th scope="row">${a(n.all)}</th>${h}<td></td></tr>
        <tr><td colspan="4"><span class="je-kind-looks-actions"><button type="button" data-je-kind-act="apply">${a(n.apply)}</button><button type="button" data-je-kind-act="reset-all">${a(n.resetAll)}</button></span></td></tr></tfoot>
    </table>`}var pt=`
    .je-kind-looks-table { width: 100%; border-collapse: collapse; font-size: 0.9em; }
    .je-kind-looks-caption { caption-side: top; text-align: start; padding-bottom: 6px; opacity: 0.8; }
    .je-kind-looks-table th, .je-kind-looks-table td { padding: 3px 4px; text-align: start; vertical-align: middle; font-weight: normal; }
    .je-kind-looks-table thead th { font-weight: 600; opacity: 0.85; }
    .je-kind-looks-table tbody tr + tr { border-top: 1px solid rgba(255, 255, 255, 0.06); }
    .je-kind-looks-table tfoot tr:first-child { border-top: 1px solid rgba(255, 255, 255, 0.18); }
    .je-kind-looks-table tfoot th { font-weight: 600; }
    .je-kind-looks-value { display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
    .je-kind-looks-value input { width: 4.2em; padding: 2px 4px; box-sizing: border-box; font: inherit; color: inherit; background: rgba(0, 0, 0, 0.25); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 4px; }
    .je-kind-looks-reset { background: none; border: 0; color: inherit; cursor: pointer; opacity: 0.7; padding: 2px; line-height: 1; }
    .je-kind-looks-reset:hover, .je-kind-looks-reset:focus-visible { opacity: 1; }
    .je-kind-looks-reset .material-icons { font-size: 18px; }
    .je-kind-looks-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 6px; }
    .je-kind-looks-actions button { font: inherit; color: inherit; cursor: pointer; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.06); }
`;function Fe(e,n,a){let o=n.valueAsNumber;if(!Number.isFinite(o))return;let{min:t,max:h}=e.KIND_LOOK_LIMITS[a];return Math.min(h,Math.max(t,Math.round(o)))}var Ue=e=>e==="opacity"||e==="scale";function ct(e,n,a){let o=s=>s?.closest("[data-je-kind-looks]")??null,t=s=>{let p=s.target;if(!(p instanceof HTMLInputElement)||!o(p))return;let u=p.getAttribute(ue),g=p.closest("tr")?.getAttribute("data-je-kind");if(!Ue(u)||!g)return;let f=Fe(n,p,u);if(f===void 0)return;let $=s.type==="change";$&&String(f)!==p.value&&(p.value=String(f)),a(L=>({...L,[g]:{...L[g],[u]:f}}),$)},h=s=>{let p=s.target instanceof Element?s.target.closest("button[data-je-kind-act]"):null,u=o(p);if(!p||!u)return;let g=p.getAttribute("data-je-kind-act");if(g==="reset"){let f=p.closest("tr")?.getAttribute("data-je-kind");f&&a($=>Object.fromEntries(Object.entries($).filter(([L])=>L!==f)),!0)}else if(g==="reset-all")a(()=>({}),!0);else if(g==="apply"){let f={};for(let $ of we){let L=u.querySelector(`input[data-je-kind-all="${$}"]`),A=L instanceof HTMLInputElement?Fe(n,L,$):void 0;A!==void 0&&(f[$]=A)}a(()=>Object.fromEntries(n.TAG_KINDS.map($=>[$.id,{...f}])),!0)}};return e.addEventListener("input",t),e.addEventListener("change",t),e.addEventListener("click",h),()=>{e.removeEventListener("input",t),e.removeEventListener("change",t),e.removeEventListener("click",h)}}function ht(e,n){e.querySelectorAll("[data-je-kind-looks] tr[data-je-kind]").forEach(a=>{let o=n(a.getAttribute("data-je-kind")||"");a.querySelectorAll(`input[${ue}]`).forEach(t=>{let h=t.getAttribute(ue);t instanceof HTMLInputElement&&Ue(h)&&t!==document.activeElement&&(t.value=String(o[h]))})})}function ge(e){let n=e.core?.tagLayout;if(!n)throw new TypeError("core/tag-layout.js must load before the Media Tags hub");return n}function ut(e){let n=ge(e),a=(t,h)=>e.t(t,h),o=t=>t.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,h=>h.toUpperCase());return{caption:a("tag_kind_looks_desc"),kind:a("tag_kind_looks_kind"),opacity:a("tag_kind_looks_opacity"),size:a("tag_kind_looks_size"),all:a("tag_kind_looks_all"),apply:a("tag_kind_looks_apply_all"),resetAll:a("tag_kind_looks_reset_all"),name(t){let h=t.setting?`panel_settings_ui_quality_tags_${t.setting.replace(/^show|Tag$/g,"").replace(/([a-z])([A-Z])/g,"$1_$2").toLowerCase()}`:n.VOCABULARY_KEYS.group[t.group==="ageRating"?"age_rating":t.group],s=h?a(h):"";return s&&s!==h?s:o(t.id)},field:(t,h)=>a(h==="opacity"?"tag_kind_looks_opacity_for":"tag_kind_looks_size_for",{kind:t}),reset:t=>a("tag_kind_looks_reset",{kind:t})}}function Ve(e){let n=ge(e);n.invalidateSettings();let a=n.normalizeSettings().kindLooks;return o=>a[o]??{opacity:n.KIND_LOOK_LIMITS.opacity.fallback,scale:n.KIND_LOOK_LIMITS.scale.fallback}}function gt(e){let n=ge(e),a=o=>e.escapeHtml(o);return e.core?.ui?.injectCss?.("je-kind-looks",pt),`<section class="je-mth-card je-mth-kind-looks" aria-labelledby="jeMthKindLooksTitle">
        <h4 class="je-mth-card-title" id="jeMthKindLooksTitle">${a(e.t("tag_kind_looks_title"))}</h4>
        ${dt(n,ut(e),a,Ve(e))}
    </section>`}function Te(e,n){let a=ge(n),o=e.querySelector("[data-je-kind-looks-mount]");o&&(o.innerHTML=gt(n));let t=()=>ht(e,Ve(n)),h=ct(e,a,(s,p)=>{a.promoteLegacySettings(n.currentSettings),n.currentSettings.tagKindLooks=a.kindLooksToWire(s(a.readKindLooks(n.currentSettings.tagKindLooks))),n.currentSettings.tagLayoutSettingsVersion=1,a.invalidateSettings(),n.reinitializeTagLayout?.(),p&&(n.saveUserSettings("settings.json",n.currentSettings),t())});return document.addEventListener("je:tag-layout-changed",t),()=>{h(),document.removeEventListener("je:tag-layout-changed",t)}}function Ye(e){return e.internals=e.internals||{},e.internals.enhancedUi=e.internals.enhancedUi||{}}function $e(e){return e.target instanceof Element?e.target:null}function J(e,n){let a=$e(e)?.closest(n);return a instanceof HTMLElement?a:null}function H(e,n){let a=e.querySelector(n);return a instanceof HTMLElement?a:null}function z(e,n){return Array.from(e.querySelectorAll(n)).filter(a=>a instanceof HTMLElement)}function Le(e){return e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement?e.value:void 0}function We(e,n){(e instanceof HTMLButtonElement||e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement||e instanceof HTMLFieldSetElement||e instanceof HTMLOptionElement)&&(e.disabled=n)}function Se(e){return(e instanceof HTMLButtonElement||e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement||e instanceof HTMLFieldSetElement||e instanceof HTMLOptionElement)&&e.disabled}function Ze(e,n){(e instanceof HTMLElement||e instanceof SVGElement)&&e.focus(n)}var mt=["data-language-key","data-rating-source","data-rating-minimum","data-rating-color","data-rating-move","data-je-scope-follow"],ft=["je-cat-up","je-cat-down"],oe="[data-cat-key], [data-source]",bt=".je-language-priority, .je-mth-shapes",me=e=>e?e.getAttribute("data-cat-key")??e.getAttribute("data-source")??"":"";function Xe(e){if(e instanceof HTMLInputElement&&e.type==="radio")return`${e.name}=${e.value}`;if(e.id&&!(e instanceof HTMLButtonElement))return`#${e.id}`;let n=mt.find(o=>e.hasAttribute(o)),a=n?`${n}=${e.getAttribute(n)}`:ft.find(o=>e.classList.contains(o));return a?`${me(e.closest(oe))} ${a}`:""}var Qe=e=>Array.from(e.querySelectorAll("input, select, button")).filter(n=>!n.closest(bt));function jt(e,n){let a=new Map(z(e,oe).map(o=>[me(o),o]));for(let o of n.querySelectorAll(oe)){let t=a.get(me(o)),h=t?.parentElement;if(!t||!h)continue;let s=o.previousElementSibling?.matches(oe)?a.get(me(o.previousElementSibling)):void 0,p=s?s.nextElementSibling:h.querySelector(oe);t!==p&&h.insertBefore(t,p)}}function Je(e,n,a){let o=document.createElement("template");o.innerHTML=n,jt(e,o.content);let t=new Map(Qe(e).map(s=>[Xe(s),s]));for(let s of Qe(o.content)){let p=Xe(s),u=p&&t.get(p);if(u){if(u instanceof HTMLInputElement&&s instanceof HTMLInputElement)(s.type==="radio"||s.type==="checkbox")&&(u.checked=s.checked);else if(u instanceof HTMLSelectElement&&s instanceof HTMLSelectElement){let g=s.querySelector("option[selected]");if(g instanceof HTMLOptionElement)u.value=g.value;else if(u.id==="qualityTagsAudioLanguageSelect"){if(u.querySelector("[data-je-unlisted]")?.remove(),!Array.from(u.options).some(f=>f.value===a)){let f=new Option(a,a);f.setAttribute("data-je-unlisted",""),u.add(f)}u.value=a}}else if(u instanceof HTMLButtonElement&&s instanceof HTMLButtonElement){We(u,s.disabled),u.style.removeProperty("cursor"),u.style.removeProperty("opacity");let g=u.lastElementChild,f=s.lastElementChild?.textContent;g&&g.textContent!==f&&(g.textContent=f??"")}}}let h=e.querySelector("[data-language-priority-status]");h&&(h.textContent=o.content.querySelector("[data-language-priority-status]")?.textContent??"")}function yt(e,n){let a=p=>(p?.textContent||"").replace(/\s+/g," ").trim(),o=e.getAttribute("aria-label");if(o)return o.trim();let t=e.querySelector?.("[data-je-label]");if(t)return a(t);let h=n.get(e);if(h)return a(h.querySelector("[data-je-label]")||h);let s=e.getAttribute("aria-labelledby");return s?s.split(/\s+/).map(p=>a(document.getElementById(p))).join(" ").trim():a(e)}function et(e,n,a){let o=[],t=new Set,h=new Map([...e.querySelectorAll("label")].reverse().map(s=>[s.control,s]));for(let s of z(e,'[role="tabpanel"]')){let p=a(`${s.dataset.tab}`),u=z(s,'input:not([type="hidden"]), select, button, a[href], [role="group"][aria-labelledby], [role="radiogroup"][aria-labelledby]');for(let g of u){if(g.closest("datalist, [data-je-cap-control][hidden]"))continue;let f=yt(g,h);if(!f)continue;let $=g.closest(".je-tge-row"),L=$?($.querySelector(".je-tge-name")?.textContent||"").trim():"",A=[n,p,L].filter(Boolean).join(" \u203A "),R=`${A}|${f}`;t.has(R)||(t.add(R),o.push({label:f,path:A,el:g}))}}return o}function tt(e,n){let a=null;return{pane:"media-tags",begin(){a=e()},end(){a=null},search(o){let t=o.split(/\s+/).filter(Boolean);if(!t.length)return[];let h=[];for(let s of a??e()){let p=s.label.toLowerCase(),u=`${s.path} ${s.label}`.toLowerCase();if(!t.every(f=>u.includes(f)))continue;let g=p.startsWith(o)?0:p.includes(o)?1:2;h.push({score:g,entry:s})}return h.sort((s,p)=>s.score-p.score),h.map(({entry:s})=>({label:s.label,path:s.path,run:()=>n(s.el)}))}}}var C="#jellyfin-enhanced-panel .je-no-has ",xt=`
    ${C}.je-mth-tile.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: rgba(0,164,220,0.16); background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
    ${C}.je-mth-pill.je-checked { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
    ${C}.je-mth-preset.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px; }
    ${C}.je-mth-badge:not(.je-checked) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
    ${C}.je-tge-row.je-open { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.03); }
    ${C}.je-tge-toggle-pill.je-checked { background: var(--je-tge-sel); border-color: var(--je-tge-sel); color: #fff; font-weight: 600; }
    ${C}.je-tge-cats .je-tge-toggle-pill.je-checked { flex: 1 1 auto; min-width: 0; justify-content: flex-start; gap: 10px; border: 0; border-radius: 6px; padding: 4px 8px; background: transparent; color: #fff; font-weight: 400; }
    ${C}.je-tge-cats .je-tge-toggle-pill:not(.je-checked) > span { color: rgba(255,255,255,0.68); }
    ${C}.je-mth-tile:focus-within, ${C}.je-mth-pill:focus-within, ${C}.je-mth-preset:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${C}.je-tge-toggle-pill:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${C}.je-tge-enable-hit:focus-within { outline: 2px solid #fff; outline-offset: -2px; }
    ${C}.je-tge-cats .je-tge-toggle-pill:focus-within { outline: none; }
`,_t=".je-mth-tile, .je-mth-pill, .je-mth-preset, .je-mth-badge, .je-tge-toggle-pill";function nt(e,n){if(typeof CSS<"u"&&typeof CSS.supports=="function"&&CSS.supports("selector(:has(*))"))return()=>{};n?.("je-media-tags-no-has",xt),e.classList.add("je-no-has");let a=()=>{e.querySelectorAll(_t).forEach(t=>t.classList.toggle("je-checked",!!t.querySelector("input:checked"))),e.querySelectorAll(".je-tge-row").forEach(t=>t.classList.toggle("je-open",!!t.querySelector('.je-tge-expand[aria-expanded="true"]')))};a();let o=new MutationObserver(a);return o.observe(e,{subtree:!0,childList:!0,attributes:!0,attributeFilter:["aria-expanded"]}),e.addEventListener("change",a),document.addEventListener("je:tag-layout-changed",a),()=>{o.disconnect(),e.removeEventListener("change",a),document.removeEventListener("je:tag-layout-changed",a)}}var kt=e=>e==="quality"||e==="status"||e==="rating"||e==="genre",vt={quality:{background:"rgba(189, 5, 232, 0.95)",color:"#ffffff",border:"transparent"},status:{background:"rgba(15, 15, 15, 0.72)",color:"#ffffff",border:"rgba(255, 255, 255, 0.18)"},rating:{background:"rgba(0, 0, 0, 0.85)",color:"#ffc107",border:"transparent"},genre:{background:"rgba(10, 10, 10, 0.8)",color:"#E0E0E0",border:"rgba(255, 255, 255, 0.2)"}},fe="drama",wt={quality:[178,34,34],status:[30,60,140],rating:[20,120,130],genre:[96,40,128]},Tt=1e3,D=(e,n)=>e!==null&&typeof e=="object"?Reflect.get(e,n):void 0,$t=e=>{let n={};for(let a of["background","color","border"]){let o=D(e,a);o&&(n[a]=String(o))}return n};function at(e){let n=null,a=null,o=s=>{let p=he();if(!p?.ajax||n?.config===e.pluginConfig)return n;let u=new Map,g=Promise.all(z(s,".je-mth-preset-chips").map(async $=>{let L=$.dataset.preset??"";await null;try{u.set(L,await p.ajax({type:"GET",url:p.getUrl("JellyfinEnhanced/tag-styles",L&&L!=="server"?{preset:L}:void 0),dataType:"json"}))}catch(A){n===f&&(n=null),console.warn("\u{1FABC} Jellyfin Enhanced: could not load a tag colour preset for the panel",A)}})),f={styles:u,all:g,config:e.pluginConfig};return n=f},t=(s,p)=>{let u=D(p,"genre"),g=u!==null&&typeof u=="object"?u:{},f=Object.keys(g).find(P=>P!=="*"&&Reflect.get(g,P))||fe,$=D(p,"quality"),L={quality:D($,"4K")||D($,"*"),status:D(D(p,"status"),"added"),rating:D(D(p,"rating"),"community"),genre:Reflect.get(g,f)||Reflect.get(g,"*")},A=s.querySelector('[data-chip="genre"]');if(A instanceof HTMLElement&&A.dataset.jeGenre!==f){A.dataset.jeGenre=f;let P=A.querySelector(".je-mth-chip-glyph");P&&(P.textContent=e.genreTags?.iconFor?.(f)||"theaters")}let R=D(p,"preset"),U=D(p,"posterGroups"),Z=Array.isArray(U)?U:[],B=R==="poster"||Z.length?e.tagPosterColours:null;z(s,"[data-chip]").forEach(P=>{let ee=P.dataset.chip||"quality",X=kt(ee)?ee:"quality",de=R==="poster"?null:Z,Q=B&&(!de||de.includes(X))?B.normalise(wt[X]):null,te={...B&&Q?{background:B.css(Q.background),color:B.css(Q.text),border:B.css(Q.border)}:vt[X],...$t(L[X])};P.style.setProperty("background",te.background,"important"),P.style.setProperty("color",te.color,"important"),P.style.setProperty("border-color",te.border||"transparent","important")})},h=(s,p)=>{let u=o(s);if(!u)return;let g=()=>{if(p())for(let f of z(s,".je-mth-preset-chips")){let $=f.dataset.preset??"";u.styles.has($)&&t(f,u.styles.get($))}};a=()=>{p()&&h(s,p)},Promise.race([u.all,new Promise(f=>setTimeout(f,Tt))]).then(g),u.all.then(g)};return e.session?.onUserChange?.("tag-preset-tiles",()=>{n=a=null}),e.live?.feature({name:"tag-preset-tiles",config:["TagStyle*"],apply:()=>{n=null,a?.()}}),{ask:s=>{o(s)},paint:h}}function re(e){return e===null||typeof e=="string"||typeof e=="boolean"?!0:typeof e=="number"?Number.isFinite(e):Array.isArray(e)?e.every(re):typeof e=="object"?Object.values(e).every(re):!1}var Me=["corners","bands","caption","summary","minimal"],Lt=e=>Me.some(n=>n===e),Ee=["default","glass","outline","dark","light","mono","poster"],St="Jellyfin Enhanced",Et="media-tags",Mt="JE_mediaTagsTab:",it=[{key:"statusTagsJustAdded",id:"statusTagsJustAddedToggle",fallback:!0,nameKey:"status_tag_just_added",descKey:"panel_media_tags_badge_just_added_desc",chip:["added","added","status_tag_just_added"],windowKey:"panel_media_tags_badge_window_added",windowSetting:"StatusTagsJustAddedDays",windowFallback:7},{key:"statusTagsNewRelease",id:"statusTagsNewReleaseToggle",fallback:!0,nameKey:"panel_media_tags_badge_new_release",descKey:"panel_settings_ui_status_tags_new_release",chip:["new","newMovie","status_tag_new_movie"],windowKey:"panel_media_tags_badge_window_new",windowSetting:"StatusTagsNewReleaseDays",windowFallback:30},{key:"statusTagsTrending",id:"statusTagsTrendingToggle",fallback:!0,nameKey:"recommendations_trending",descKey:"panel_media_tags_badge_trending_desc",chip:["trending","trending","status_tag_trending_today"]},{key:"statusTagsSchedule",id:"statusTagsScheduleToggle",fallback:!0,nameKey:"panel_media_tags_badge_schedule",descKey:"panel_settings_ui_status_tags_schedule",chip:["schedule","airing_today","status_tag_airing_today"]},{key:"statusTagsMilestones",id:"statusTagsMilestonesToggle",fallback:!0,nameKey:"panel_media_tags_badge_milestones",descKey:"panel_settings_ui_status_tags_milestones",chip:["milestone","season_finale","status_tag_season_finale"]},{key:"statusTagsSeriesStatus",id:"statusTagsSeriesStatusToggle",fallback:!1,nameKey:"panel_media_tags_badge_series_status",descKey:"panel_settings_ui_status_tags_series_status",chip:["status","returning","status_tag_returning"]},{key:"statusTagsScenes",id:"statusTagsScenesToggle",fallback:!1,nameKey:"panel_media_tags_badge_scenes",descKey:"panel_settings_ui_status_tags_scenes",chip:["scenes","post_credits","status_tag_post_credits"]},{key:"statusTagsLeaving",id:"statusTagsLeavingToggle",fallback:!1,nameKey:"common_leaving_soon",descKey:"panel_media_tags_badge_leaving_desc",chip:["leaving","leaving","status_tag_leaving_days",{days:5}],requires:"LeavingSoonAvailable",requiresKey:"panel_media_tags_badge_leaving_unavailable"},{key:"statusTagsDirectPlay",id:"statusTagsDirectPlayToggle",fallback:!1,nameKey:"panel_media_tags_badge_direct_play",descKey:"panel_media_tags_badge_direct_play_desc",chip:["playback","direct_play","status_tag_transcode"]}],Ht=[{nameKey:"panel_media_tags_server_defaults",descKey:"panel_media_tags_server_defaults_desc",tab:"layout"},{nameKey:"panel_media_tags_server_colours",descKey:"panel_media_tags_server_colours_desc",tab:"colours"},{nameKey:"panel_media_tags_server_cache",descKey:"panel_media_tags_server_cache_desc",tab:"server"},{nameKey:"panel_media_tags_server_native",descKey:"panel_media_tags_server_native_desc",tab:"server"}],At="https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/",Kt={layout:"layouts",groups:"tag-groups-order-position-limits",badges:"badges-and-priority",rules:"rules-and-locked-items",colours:"tag-styles-and-css",server:"server-side-tag-cache"},Ct=e=>new Map(Object.entries(Kt)).get(e),Pt=["default","tight","flush"],It=["enabled","layout","density","tagScale","tagGap"];function zt(e){let n=Ye(e),a=at(e),o=l=>e.escapeHtml(String(l)),t=(l,i)=>o(e.t(l??"",i)),h=(l,i)=>e.t(l??"",i),s=()=>e.helpers?.isAdmin?e.helpers.isAdmin():e.currentSettings?.isAdmin===!0,p=()=>e.pluginConfig?.TagStylesAllowUserPreset===!0,u=()=>{let l=e.core?.tagLayout;if(!l)throw new TypeError("The tag layout controller is unavailable");return l},g=()=>u().VOCABULARY_KEYS;function f(){let l=[{id:"layout",nameKey:"common_layout",icon:"view_quilt"},{id:"groups",nameKey:"common_groups",icon:"label"},{id:"badges",nameKey:"panel_media_tags_tab_badges",shortKey:"common_badges",icon:"new_releases"},{id:"rules",nameKey:"panel_media_tags_tab_rules",shortKey:"common_rules",icon:"rule"}];return(p()||s())&&l.push({id:"colours",nameKey:"common_colours",icon:"palette"}),s()&&l.push({id:"server",nameKey:"common_server",admin:!0,icon:"dns"}),l}function $(l,i){let y=e.currentSettings?.[l];if(typeof y=="boolean")return y;let c=e.pluginConfig?.[l.charAt(0).toUpperCase()+l.slice(1)];return typeof c=="boolean"?c:i}function L(l){return`${`${window.location.origin}${window.location.pathname}`}#/configurationpage?name=${encodeURIComponent(St)}&jeSection=${Et}${l?`&tab=${encodeURIComponent(l)}`:""}`}function A(){let l=e.core?.tagLayout;return l?(l.invalidateSettings(),l.normalizeSettings()):{layout:"corners",density:"full",edge:"default"}}function R(l,i,y,c){return`
            <label class="je-mth-switch">
                <input type="checkbox" id="${l}" ${i?"checked":""} aria-describedby="${l}Desc">
                <span class="je-mth-switch-text">
                    <span class="je-mth-switch-name" data-je-label>${t(y)}</span>
                    <span class="je-mth-switch-desc" id="${l}Desc">${t(c)}</span>
                </span>
            </label>`}let U=new Set,Z=(l,i)=>{let y=n.tagGroupEditorData;if(!y)throw new TypeError("The tag group editor is unavailable");return y.stepCap(l,i,{capAll:!0})};function B(l){let i=u(),y=i.normalizeSettings().shapes[l],c=i.resolveLayout({shape:l}),_=e.t(`tag_shapes_${l}`),v=[h(i.VOCABULARY_KEYS.layout[c.layout]),e.t(`panel_settings_ui_tag_density_${c.density}`),y?.tagScale?i.sizeLabel("scale",y.tagScale):""].filter(Boolean).join(" \xB7 "),x=(j,k)=>{let E=k==="scale"?"tagScale":"tagGap",M=k==="scale"?i.TAG_SCALES:i.TAG_GAPS,ne=j[E];return`<label>${t(`tag_${k}_label`)}<select data-shape-action="${E}" aria-label="${o(_)}: ${t(`tag_${k}_label`)}">
                        <option value="" ${ne?"":"selected"}>${t("tag_size_inherit")}</option>
                        ${Object.keys(M).map(ae=>`<option value="${ae}" ${ne===ae?"selected":""}>${o(i.sizeLabel(k,ae))}</option>`).join("")}
                    </select></label>`},I=y?`
            <details class="je-mth-shape-more" data-shape-more ${U.has(l)?"open":""}>
            <summary class="je-mth-shape-summary"><span class="je-mth-shape-summary-text">${o(v)}</span><span class="je-mth-shape-summary-action">${t("tag_shapes_edit")}<span class="material-icons" aria-hidden="true">expand_more</span></span></summary>
            <div class="je-mth-shape-fields">
                <label>${t("panel_settings_ui_tag_layout")}<select data-shape-action="layout" aria-label="${t("tag_shapes_layout_for",{shape:_})}">
                    ${Me.map(j=>`<option value="${j}" ${c.layout===j?"selected":""}>${t(i.VOCABULARY_KEYS.layout[j])}</option>`).join("")}
                </select></label>
                <label>${t("panel_settings_ui_tag_density")}<select data-shape-action="density" aria-label="${t("tag_shapes_density_for",{shape:_})}">
                    ${["full","compact"].map(j=>`<option value="${j}" ${c.density===j?"selected":""}>${t(`panel_settings_ui_tag_density_${j}`)}</option>`).join("")}
                </select></label>
                ${x(y,"scale")}${x(y,"gap")}
                <button type="button" class="je-mth-button" data-shape-action="recommended">${t("tag_shapes_recommended")}</button>
            </div>
            <div class="je-mth-shape-groups">${i.DEFAULT_ORDER.map(j=>{let k=h(i.VOCABULARY_KEYS.group[`${j==="ageRating"?"age_rating":j}`]),E=c.caps[j];return`<div class="je-mth-shape-group" data-shape-group="${j}">
                    <span class="je-mth-label">${o(k)}</span>
                    <div class="je-mth-shape-positions" role="group" aria-label="${t("tag_shapes_position_for",{group:k,shape:_})}">
                        ${i.LAYOUT_SLOTS[c.layout].filter(M=>M!=="dots"||j==="quality").map(M=>`<button type="button" data-shape-action="slot" data-value="${M}" aria-pressed="${c.slots[j]===M}">${t(M==="off"?"panel_settings_ui_tag_slot_off":i.VOCABULARY_KEYS.slot[`${c.layout}_${M}`])}</button>`).join("")}
                    </div>
                    <div class="je-mth-shape-cap" data-je-cap-control ${i.singleChipGroup(j)?"hidden":""} role="group" aria-label="${t("tag_shapes_cap_for",{group:k,shape:_})}">
                        <button type="button" data-shape-action="cap" data-value="-1" ${Z(E,-1)===null?"disabled":""} aria-label="${t("tag_shapes_fewer",{group:k})}">\u2212</button>
                        <output aria-live="polite">${E===0?t("panel_settings_ui_tag_editor_summary_all"):E}</output>
                        <button type="button" data-shape-action="cap" data-value="1" ${Z(E,1)===null?"disabled":""} aria-label="${t("tag_shapes_more",{group:k})}">+</button>
                    </div>
                </div>`}).join("")}</div>
            </details>`:"";return`<section class="je-mth-card je-mth-shape" data-shape="${l}" aria-labelledby="jeShape-${l}">
            <h4 class="je-mth-card-title" id="jeShape-${l}">${o(_)}</h4>
            <label class="je-mth-shape-toggle"><input type="checkbox" data-shape-action="enabled" ${y?"checked":""}>${t("tag_shapes_different")}</label>
            ${I}
        </section>`}function P(){return e.core?.tagLayout?e.core.tagLayout.SHAPES.map(B).join(""):""}function ee(l,i){let y=l==="scale"?"Scale":"Gap",c=u(),_=l==="scale"?c.TAG_SCALES:c.TAG_GAPS,v=l==="scale"?i.tagScale:i.tagGap;return`<div class="je-mth-density">
            <div class="je-mth-field-text">
                <span class="je-mth-label" id="jeMth${y}Label">${t(`tag_${l}_label`)}</span>
                <span class="je-mth-hint" id="jeMth${y}Desc">${t(`tag_${l}_desc`)}</span>
            </div>
            <div class="je-mth-pills" id="jeTag${y}Choice" role="radiogroup" aria-labelledby="jeMth${y}Label" aria-describedby="jeMth${y}Desc">
                ${Object.keys(_).map(x=>`<label class="je-mth-pill"><input type="radio" name="jeTag${y}" value="${x}" ${v===x?"checked":""}><span data-je-label>${o(c.sizeLabel(l,x))}</span></label>`).join("")}
            </div>
        </div>`}function X(){let l=A(),i=Me.map(v=>`
            <label class="je-mth-tile">
                <input type="radio" name="jeTagLayout" value="${v}" ${l.layout===v?"checked":""}>
                <span class="je-mth-tile-art" data-layout="${v}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
                <span class="je-mth-tile-name" data-je-label>${t(g().layout[v])}</span>
            </label>`).join(""),y=["full","compact"].map(v=>`
            <label class="je-mth-pill">
                <input type="radio" name="jeTagDensity" value="${v}" ${l.density===v?"checked":""}>
                <span data-je-label>${t(`panel_settings_ui_tag_density_${v}`)}</span>
            </label>`).join(""),c=Pt.map(v=>`
            <label class="je-mth-pill">
                <input type="radio" name="jeTagEdge" value="${v}" ${l.edge===v?"checked":""}>
                <span data-je-label>${t(g().edge[v])}</span>
            </label>`).join(""),_=e.pluginConfig?.NativePosterTagsEnabled===!0?R("nativePosterTagsToggle",e.currentSettings.useNativePosterTags!==!1,"panel_settings_ui_native_poster_tags","panel_settings_ui_native_poster_tags_desc"):"";return`
            <section class="je-mth-card" aria-labelledby="jeMthLayoutTitle">
                <div class="je-mth-card-head"><h4 class="je-mth-card-title" id="jeMthLayoutTitle">${t("common_layout")}</h4>
                    <button type="button" class="je-mth-button je-mth-jump" data-je-jump="jeMthPresetsTitle"><span class="material-icons" aria-hidden="true">auto_awesome</span>${t("panel_media_tags_browse_presets")}</button></div>
                <p class="je-mth-hint">${t("panel_media_tags_layout_desc")}</p>
                <div class="je-mth-tiles" id="jeTagLayoutChoice" role="radiogroup" aria-labelledby="jeMthLayoutTitle" aria-describedby="jeMthLayoutDesc">${i}</div>
                <p class="je-mth-desc" id="jeMthLayoutDesc" aria-live="polite">${t(`panel_settings_ui_tag_layout_${l.layout}`)}</p>
                <div class="je-mth-density">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthDensityLabel">${t("panel_settings_ui_tag_density")}</span>
                        <span class="je-mth-hint" id="jeMthDensityDesc">${t("panel_settings_ui_tag_density_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagDensityChoice" role="radiogroup" aria-labelledby="jeMthDensityLabel" aria-describedby="jeMthDensityDesc">${y}</div>
                </div>
                ${ee("scale",l)}
                ${ee("gap",l)}
                <div class="je-mth-density je-mth-edge">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthEdgeLabel">${t("panel_settings_ui_tag_edge")}</span>
                        <span class="je-mth-hint" id="jeMthEdgeDesc">${t("panel_settings_ui_tag_edge_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagEdgeChoice" role="radiogroup" aria-labelledby="jeMthEdgeLabel" aria-describedby="jeMthEdgeDesc">${c}</div>
                </div>
            </section>
            <div data-je-kind-looks-mount></div><div class="je-mth-shapes">${P()}</div>
            <p class="je-mth-hint je-mth-shapes-note">${t("tag_shapes_limitations")}</p>
            <section class="je-mth-card" aria-labelledby="jeMthSwitchesTitle">
                <h4 class="je-mth-card-title" id="jeMthSwitchesTitle">${t("panel_media_tags_switches_title")}</h4>
                <p class="je-mth-hint">${t("panel_media_tags_switches_desc")}</p>
                <div class="je-mth-switches">
                    ${R("tagsHideOnHoverToggle",!!e.currentSettings.tagsHideOnHover,"panel_settings_ui_hide_tags_on_hover","panel_settings_ui_hide_tags_on_hover_desc")}
                    ${_}
                    ${R("peopleTagsToggle",!!e.currentSettings.peopleTagsEnabled,"panel_settings_ui_people_tags","panel_settings_ui_people_tags_desc")}
                    <p class="je-mth-hint" data-je-scope-na="people">${t("tag_scope_people_na")}</p>
                </div>
            </section>
            ${n.buildTagPortableHtml?.()||""}`}function de([l,i,y,c]){if(l==="trending"){let[_="",v=""]=e.t(y,{rank:""}).split(""),x=_.endsWith("#")?"#":"";return`<span class="status-tag status-tag--${l}" data-je-status="${i}">${o(_.slice(0,_.length-x.length))}<span class="status-tag-rank">${x}1</span>${o(v)}</span>`}return`<span class="status-tag status-tag--${l}" data-je-status="${i}">${t(y,c)}</span>`}function Q(){let l=s(),i=it.map(c=>{let _=Number(c.windowSetting?e.pluginConfig?.[c.windowSetting]:void 0)||(c.windowFallback??NaN),v=c.windowKey?`<span class="je-mth-badge-window">${t(c.windowKey,{days:_})}</span>`:c.requires&&e.pluginConfig?.[c.requires]!==!0?`<span class="je-mth-badge-requires">${t(c.requiresKey)}</span>`:"";return`
                <div class="je-quality-cat-row je-mth-badge" data-cat-key="${c.key}">
                    <label class="je-mth-badge-main">
                        <input type="checkbox" id="${c.id}" ${$(c.key,c.fallback)?"checked":""} aria-describedby="${c.id}Desc">
                        <span class="je-mth-badge-text">
                            <span class="je-mth-badge-name" data-je-label>${t(c.nameKey)}</span>
                            <span class="je-mth-badge-desc" id="${c.id}Desc">${t(c.descKey)}${v?" \xB7 ":""}${v}</span>
                        </span>
                    </label>
                    <span class="je-mth-badge-sample" aria-hidden="true">${de(c.chip)}</span>
                </div>`}).join(""),y=l?`
            <a class="je-mth-link" href="${o(L("badges"))}" data-je-config-link>${t("panel_media_tags_badge_windows_admin")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>`:"";return`
            <section class="je-mth-card" aria-labelledby="jeMthBadgesTitle">
                <h4 class="je-mth-card-title" id="jeMthBadgesTitle" tabindex="-1">${t("panel_media_tags_tab_badges")}</h4>
                <p class="je-mth-hint">${t("panel_media_tags_badges_desc")}</p>
                <div class="je-mth-off je-mth-off--action" id="jeMthBadgesOff" ${e.currentSettings.statusTagsEnabled?"hidden":""}><span>${t("panel_media_tags_badges_off")}</span>
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${t("panel_media_tags_badges_turn_on")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button></div>
                <div id="statusTagsSubToggles" class="je-mth-badges">${i}</div>
                <div class="je-mth-actions">
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${t("panel_media_tags_badges_to_groups")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button>
                    ${y}
                </div>
            </section>`}function He(){return`
            <section class="je-mth-card" aria-labelledby="jeTagLooksTitle">
                <h4 class="je-mth-card-title" id="jeTagLooksTitle">${t("panel_media_tags_tab_rules")}</h4>
                <p class="je-mth-hint">${t("tag_looks_hub_desc")}</p>
                <div id="jeTagLooksMount"></div>
            </section>`}function te(){let l=s(),i;if(p()){let c=e.currentSettings.tagStylePreset,_=e.pluginConfig.TagStylePreset,v=typeof c=="string"&&Ee.includes(c)?c:"",x=typeof _=="string"&&Ee.includes(_)?_:"default",I=(j,k,E="")=>`
                <label class="je-mth-preset">
                    <input type="radio" name="jeTagPreset" value="${j}" ${v===j?"checked":""}>
                    <span class="je-mth-preset-chips" data-preset="${j||"server"}" aria-hidden="true">
                        <span class="je-mth-chip" data-chip="quality">4K</span><span class="je-mth-chip" data-chip="status">${t("status_tag_compact_added")}</span><span class="je-mth-chip" data-chip="rating">\u2605 8.1</span><span class="je-mth-chip je-mth-chip-genre" data-chip="genre" data-je-genre="${fe}"><i class="je-mth-chip-glyph">${o(e.genreTags?.iconFor?.(fe)||"theater_comedy")}</i></span>
                    </span>
                    <span class="je-mth-preset-name" data-je-label>${o(k)}</span>${E?`<span class="je-mth-preset-sub">${o(E)}</span>`:""}
                </label>`;i=`
                <div class="je-mth-presets" id="jeTagPresetChoice" role="radiogroup" aria-labelledby="jeMthColoursTitle" aria-describedby="jeMthColoursDesc">
                    ${I("",e.t("panel_settings_ui_tag_style_preset_follow"),e.t("panel_settings_ui_tag_style_preset_server",{preset:h(g().preset[x])}))}
                    ${Ee.map(j=>I(j,h(g().preset[j]))).join("")}
                </div>`}else i=`<p class="je-mth-off">${t("panel_media_tags_colours_presets_off")}</p>`;let y=l?`
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthColourEditorTitle">
                <div class="je-mth-pointer">
                    <div>
                        <h4 class="je-mth-card-title" id="jeMthColourEditorTitle">${t("panel_media_tags_server_colours")} <span class="je-mth-admin-chip">${t("common_admin")}</span></h4>
                        <p class="je-mth-hint">${t("panel_media_tags_server_colours_desc")}</p>
                    </div>
                    <a class="je-mth-button" href="${o(L("colours"))}" data-je-config-link aria-label="${t("panel_media_tags_open_named",{name:e.t("panel_media_tags_server_colours")})}">${t("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
                </div>
            </section>`:"";return`
            <section class="je-mth-card" aria-labelledby="jeMthColoursTitle">
                <h4 class="je-mth-card-title" id="jeMthColoursTitle">${t("panel_settings_ui_tag_style_preset")}</h4>
                <p class="je-mth-hint" id="jeMthColoursDesc">${t("panel_settings_ui_tag_style_preset_desc")}</p>
                ${i}
            </section>
            ${y}`}function st(){let l=Ht.map(i=>`
            <li class="je-mth-pointer">
                <div>
                    <div class="je-mth-pointer-name" data-je-label>${t(i.nameKey)}</div>
                    <div class="je-mth-hint">${t(i.descKey)}</div>
                </div>
                <a class="je-mth-button" href="${o(L(i.tab))}" data-je-config-link aria-label="${t("panel_media_tags_open_named",{name:e.t(i.nameKey)})}">${t("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
            </li>`).join("");return`
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthServerTitle">
                <h4 class="je-mth-card-title" id="jeMthServerTitle">${t("panel_media_tags_server_title")} <span class="je-mth-admin-chip">${t("common_admin")}</span></h4>
                <p class="je-mth-hint">${t("panel_media_tags_server_desc")}</p>
                <ul class="je-mth-pointers">${l}</ul>
            </section>`}let be=l=>{let i=f(),y={layout:X,groups:()=>n.buildTagGroupEditorHtml?.(l)||"",badges:Q,rules:He,colours:te,server:st},c=i.map((x,I)=>{let j=e.t(x.nameKey),k=x.shortKey?e.t(x.shortKey):j,E=x.admin?e.t("panel_media_tags_tab_server_name",{name:j}):j;return`<button type="button" role="tab" class="je-mth-tab${x.admin?" je-mth-tab--admin":""}" id="jeMthTab-${x.id}" data-tab="${x.id}" aria-controls="jeMthPanel-${x.id}" aria-selected="${I===0}" tabindex="${I===0?0:-1}" aria-label="${o(E)}"><span class="material-icons je-mth-tab-icon" aria-hidden="true">${x.icon}</span><span class="je-mth-tab-long">${o(j)}</span><span class="je-mth-tab-short" aria-hidden="true">${o(k)}</span>`+(x.admin?`<span class="je-mth-admin-chip" aria-hidden="true">${t("common_admin")}</span>`:"")+"</button>"}).join(""),_=x=>`<p class="je-mth-docs"><a href="${At}#${Ct(x.id)}" target="_blank" rel="noopener noreferrer" aria-label="${t("media_tags_docs_link_label",{name:e.t(x.nameKey)})}"><span class="material-icons" aria-hidden="true">menu_book</span>${t("media_tags_docs_link")}</a></p>`,v=i.map((x,I)=>`
            <div class="je-mth-panel" role="tabpanel" id="jeMthPanel-${x.id}" data-tab="${x.id}" aria-labelledby="jeMthTab-${x.id}" ${I===0?"":"hidden"}>${y[x.id]?.()??""}${_(x)}</div>`).join("");return`
            <section class="je-pane" data-pane="media-tags">
                <div class="je-mth" id="jeMediaTagsHub" data-tab="${i[0]?.id}">
                    <div class="je-mth-top">
                        <h3 class="je-pane-title">${e.icon(e.IconName.TAG)} ${t("common_media_tags")}</h3>
                        <div class="je-mth-tabs" role="tablist" aria-label="${t("common_media_tags")}">${c}</div>
                        <span class="je-mth-autosave"><span class="material-icons" aria-hidden="true">cloud_done</span>${t("panel_media_tags_autosave")}</span>
                    </div>
                    <div class="je-mth-strip" id="jeMthStrip">
                        <button type="button" class="je-mth-strip-toggle" id="jeMthStripToggle" aria-expanded="false" aria-controls="jeMthPreview">${t("common_preview")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                        <div class="je-mth-strip-thumb" aria-hidden="true"></div>
                        <div class="je-mth-strip-info">
                            <div class="je-mth-strip-text"></div>
                            <div class="je-mth-strip-chips"></div>
                        </div>
                        <span class="material-icons je-mth-strip-saved" role="img" aria-label="${t("panel_media_tags_autosave")}" title="${t("panel_media_tags_autosave")}">cloud_done</span>
                    </div>
                    <div class="je-mth-body">
                        <aside class="je-mth-preview" id="jeMthPreview" aria-label="${t("panel_media_tags_preview")}"></aside>
                        <div class="je-mth-panels">${v}</div>
                    </div>
                    <div class="je-mth-live" id="jeMthLive" role="status" aria-live="polite"></div>
                </div>
            </section>`};n.buildMediaTagsHubHtml=be,n.buildMediaTagsHub=l=>{let i=document.createElement("template");return i.innerHTML=be(l),H(i.content,".je-pane")};let lt=`
        #jellyfin-enhanced-panel .je-mth { container: je-mth / inline-size; padding-bottom: 8px; --je-mth-sel: color-mix(in srgb, var(--je-mth-accent) 72%, #000); }
        #jellyfin-enhanced-panel .je-mth-top { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0 20px; border-bottom: 1px solid rgba(255,255,255,0.12); margin-bottom: 12px; }
        #jellyfin-enhanced-panel .je-mth-top .je-pane-title { margin: 14px 0 10px; }
        #jellyfin-enhanced-panel .je-mth-tabs { display: flex; gap: 2px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-docs { margin: 16px 0 0; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-docs a { display: inline-flex; align-items: center; gap: 6px; color: rgba(255,255,255,0.72); }
        #jellyfin-enhanced-panel .je-mth-docs .material-icons { font-size: 16px; }
        #jellyfin-enhanced-panel .je-mth-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 10px 10px 11px; min-height: 40px; background: transparent; border: 0; color: rgba(255,255,255,0.72); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; white-space: nowrap; border-radius: 6px 6px 0 0; }
        #jellyfin-enhanced-panel .je-mth-tab:hover { color: #fff; background: rgba(255,255,255,0.05); }
        #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"] { color: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"]::after { content: ''; position: absolute; left: 6px; right: 6px; bottom: -1px; height: 3px; border-radius: 3px; background: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-tab:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
        @media (forced-colors: active) { #jellyfin-enhanced-panel .je-mth-tab[aria-selected="true"] { forced-color-adjust: none; background: Highlight; color: HighlightText; } }
        #jellyfin-enhanced-panel .je-mth-tab-short, #jellyfin-enhanced-panel .je-mth-strip-saved { display: none; }
        #jellyfin-enhanced-panel .je-mth-tab-icon { font-size: 18px; }
        #jellyfin-enhanced-panel .je-mth-autosave { display: inline-flex; align-items: center; gap: 4px; margin: 0 0 12px auto; font-size: 12px; color: rgba(255,255,255,0.62); white-space: nowrap; }
        #jellyfin-enhanced-panel .je-mth-autosave .material-icons { font-size: 16px; }

        #jellyfin-enhanced-panel .je-mth-admin-chip { display: inline-block; padding: 1px 5px; border: 1px solid #ffb74d; border-radius: 4px; color: #ffb74d; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; }
        #jellyfin-enhanced-panel .je-mth-body { display: grid; grid-template-columns: minmax(0, 1fr) clamp(288px, 30cqi, 400px); gap: 16px; align-items: start; }
        #jellyfin-enhanced-panel .je-mth-panels { grid-column: 1; grid-row: 1; min-width: 0; container: je-mth-panels / inline-size; }
        #jellyfin-enhanced-panel .je-mth-preview { grid-column: 2; grid-row: 1; position: sticky; top: 8px; padding: 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); }
        #jellyfin-enhanced-panel .je-mth[data-tab="server"] .je-mth-body { grid-template-columns: minmax(0, 1fr); }
        #jellyfin-enhanced-panel .je-mth[data-tab="server"] :is(.je-mth-preview, .je-mth-strip) { display: none !important; }
        #jellyfin-enhanced-panel .je-mth-panel[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth-card { margin: 0 0 12px; padding: 12px 14px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: var(--je-mth-box); }
        #jellyfin-enhanced-panel .je-mth-card .je-tge { margin: 0; padding: 0; background: none; border: 0; }
        #jellyfin-enhanced-panel .je-mth-card-title { margin: 0 0 4px; font-size: 16px; font-weight: 600; color: #fff; }
        #jellyfin-enhanced-panel .je-mth-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
        #jellyfin-enhanced-panel .je-mth-jump { min-height: 32px; padding: 0 10px; font-size: 13px; }
        #jellyfin-enhanced-panel #jeMthPresetsTitle { scroll-margin-top: 72px; }
        #jellyfin-enhanced-panel .je-mth-card-title:focus { outline: none; }
        #jellyfin-enhanced-panel .je-mth-card-title:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-hint { margin: 0 0 8px; font-size: 13px; line-height: 1.45; color: rgba(255,255,255,0.68); }
        #jellyfin-enhanced-panel .je-mth-desc { margin: 8px 0 4px; font-size: 13px; color: rgba(255,255,255,0.85); }
        #jellyfin-enhanced-panel .je-mth-label { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-off { margin: 4px 0 10px; padding: 8px 10px; border-radius: 6px; background: rgba(255,183,77,0.12); color: #ffd699; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-off[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth-off--action { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-off--action .je-mth-button { min-height: 40px; }
        #jellyfin-enhanced-panel .je-mth-off--action[hidden] { display: none; }
        #jellyfin-enhanced-panel .je-mth input[type="radio"] { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; pointer-events: none; }
        #jellyfin-enhanced-panel .je-mth-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 6px; }
        #jellyfin-enhanced-panel .je-mth-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 4px 8px; min-height: 40px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.46); background: rgba(0,0,0,0.2); cursor: pointer; text-align: center; }
        #jellyfin-enhanced-panel .je-mth-tile:hover { background: rgba(255,255,255,0.06); }
        #jellyfin-enhanced-panel .je-mth-tile:has(input:checked) { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
        #jellyfin-enhanced-panel :is(.je-mth-tile, .je-mth-pill, .je-mth-preset):has(input:focus-visible) { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-tile-name { font-size: 13px; font-weight: 600; line-height: 1.2; }
        #jellyfin-enhanced-panel .je-mth-tile-art { position: relative; width: 26px; height: 38px; border-radius: 3px; background: #4a5160; }
        #jellyfin-enhanced-panel .je-mth-tile-art i { position: absolute; display: none; height: 4px; border-radius: 1px; }
        #jellyfin-enhanced-panel [data-layout="corners"] i { display: block; width: 8px; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(1) { left: 2px; top: 2px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(2) { right: 2px; top: 2px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(3) { left: 2px; bottom: 2px; background: #ab47bc; }
        #jellyfin-enhanced-panel [data-layout="corners"] i:nth-child(4) { right: 2px; bottom: 2px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="bands"] { width: 30px; height: 30px; margin: 4px 0; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(-n+4) { display: block; width: 7px; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(1) { left: 2px; top: -6px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(2) { left: 10px; top: -6px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(3) { left: 2px; bottom: -6px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="bands"] i:nth-child(4) { left: 10px; bottom: -6px; background: #66bb6a; }
        #jellyfin-enhanced-panel [data-layout="caption"] { height: 32px; margin-bottom: 6px; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 8px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(2) { display: block; left: 0; bottom: -7px; width: 8px; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(3) { display: block; left: 9px; bottom: -7px; width: 8px; background: #ffca28; }
        #jellyfin-enhanced-panel [data-layout="caption"] i:nth-child(4) { display: block; left: 18px; bottom: -7px; width: 8px; background: #66bb6a; }
        #jellyfin-enhanced-panel [data-layout="summary"] i:nth-child(1) { display: block; left: 4px; right: 4px; bottom: 4px; height: 6px; border-radius: 3px; background: #111; box-shadow: inset 0 0 0 1px #ffca28; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(1) { display: block; right: 2px; top: 2px; width: 8px; background: #ef5350; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(2) { display: block; left: 3px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #42a5f5; }
        #jellyfin-enhanced-panel [data-layout="minimal"] i:nth-child(3) { display: block; left: 9px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; background: #66bb6a; }
        #jellyfin-enhanced-panel .je-mth-shape-toggle { display: flex; align-items: center; gap: 10px; min-height: 40px; font-size: 14px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-shape-toggle input { width: 18px; height: 18px; margin: 0; accent-color: var(--je-mth-accent); }
        #jellyfin-enhanced-panel .je-mth-shape-more { margin-top: 6px; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; padding: 0 10px 0 12px; list-style: none; cursor: pointer; border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary::-webkit-details-marker { display: none; }
        #jellyfin-enhanced-panel .je-mth-shape-summary:hover { background: rgba(255,255,255,0.05); }
        #jellyfin-enhanced-panel .je-mth-shape-summary:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-shape-summary-text { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-shape-summary-action { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; color: rgba(255,255,255,0.75); }
        #jellyfin-enhanced-panel .je-mth-shape-summary-action .material-icons { font-size: 20px; transition: transform 0.2s ease; }
        #jellyfin-enhanced-panel .je-mth-shape-more[open] .je-mth-shape-summary-action .material-icons { transform: rotate(180deg); }
        #jellyfin-enhanced-panel .je-mth-shape-more > :not(summary) { margin-left: 12px; margin-right: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-more[open] > summary { border-bottom: 1px solid rgba(255,255,255,0.08); border-radius: 8px 8px 0 0; }
        #jellyfin-enhanced-panel .je-mth-shapes-note { margin: -2px 2px 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-fields { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; margin: 8px 0; }
        #jellyfin-enhanced-panel .je-mth-shape-fields label { display: flex; flex-direction: column; gap: 4px; flex: 1 1 120px; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-fields select { min-height: 36px; width: 100%; border: 1px solid #666; border-radius: 5px; background: #20242b; color: #fff; font: inherit; padding: 4px; }
        #jellyfin-enhanced-panel .je-mth-shape-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 0; border-top: 1px solid rgba(255,255,255,0.1); }
        #jellyfin-enhanced-panel .je-mth-shape-group > .je-mth-label { flex: 1 0 100%; }
        #jellyfin-enhanced-panel .je-mth-shape-positions { display: flex; flex-wrap: wrap; gap: 4px; flex: 1 1 180px; }
        #jellyfin-enhanced-panel .je-mth-shape :is(button, input):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-shape-positions button, #jellyfin-enhanced-panel .je-mth-shape-cap button { min-height: 32px; padding: 3px 8px; background: rgba(255,255,255,0.06); color: #fff; border: 1px solid #666; border-radius: 16px; font: inherit; font-size: 12px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-shape-positions [aria-pressed="true"] { background: var(--je-mth-sel); border-color: var(--je-mth-sel); font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-shape-cap { display: flex; align-items: center; gap: 6px; font-size: 12px; }
        #jellyfin-enhanced-panel .je-mth-shape-cap output { min-width: 24px; text-align: center; }
        #jellyfin-enhanced-panel .je-mth-shape-cap button:disabled { opacity: 0.35; cursor: default; }
        /* A field row: label and its help on the left, the choice on the right (below on a narrow pane). */
        #jellyfin-enhanced-panel .je-mth-density { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 12px 0; border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-desc + .je-mth-density { margin-top: 8px; }
        #jellyfin-enhanced-panel .je-mth-density:last-child { padding-bottom: 2px; }
        #jellyfin-enhanced-panel .je-mth-field-text { display: flex; flex-direction: column; gap: 2px; flex: 1 1 240px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-field-text .je-mth-hint { margin: 0; }
        #jellyfin-enhanced-panel .je-mth-density > .je-mth-pills { margin-left: auto; }
        #jellyfin-enhanced-panel .je-mth-pills { display: inline-flex; flex-wrap: wrap; gap: 6px; }
        #jellyfin-enhanced-panel .je-mth-pill { position: relative; display: inline-flex; align-items: center; min-height: 36px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.46); font-size: 13px; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-pill:hover { background: rgba(255,255,255,0.06); }
        #jellyfin-enhanced-panel .je-mth-pill:has(input:checked) { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-switches { border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-switch { display: flex; align-items: flex-start; gap: 12px; padding: 8px 12px; min-height: 40px; box-sizing: border-box; cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-switch + .je-mth-switch { border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-switch input { width: 18px; height: 18px; margin: 2px 0 0; flex-shrink: 0; accent-color: var(--je-mth-accent); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-switch-text, #jellyfin-enhanced-panel .je-mth-badge-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        #jellyfin-enhanced-panel .je-mth-switch-name, #jellyfin-enhanced-panel .je-mth-badge-name { font-size: 14px; font-weight: 500; }
        #jellyfin-enhanced-panel .je-mth-switch-desc, #jellyfin-enhanced-panel .je-mth-badge-desc { font-size: 13px; color: rgba(255,255,255,0.66); line-height: 1.4; min-width: 0; }
        /* Two lines at rest; the row never changes height under the pointer. */
        #jellyfin-enhanced-panel .je-mth-switch-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-badges { display: flex; flex-direction: column; gap: 6px; }
        #jellyfin-enhanced-panel .je-mth-badge { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); background: rgba(0,0,0,0.18); }
        #jellyfin-enhanced-panel .je-mth-badge-main { display: flex; align-items: flex-start; gap: 12px; min-width: 0; cursor: pointer; flex: 1; }
        #jellyfin-enhanced-panel .je-mth-badge-main input { width: 18px; height: 18px; margin: 2px 0 0; flex-shrink: 0; accent-color: var(--je-mth-accent); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-badge-window { white-space: nowrap; }
        /* Not a .status-overlay-container: the status module removes every one of those when it re-initialises. */
        #jellyfin-enhanced-panel .je-mth-badge-sample { display: inline-flex; flex-shrink: 0; max-width: 45%; }
        #jellyfin-enhanced-panel .je-mth-badge:not(:has(input:checked)) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
        /* The samples keep a chip shape even while the Status module (and its stylesheet) is off; dimmed then. */
        #jellyfin-enhanced-panel #jeMthBadgesOff:not([hidden]) ~ .je-mth-badges .je-mth-badge-sample .status-tag { display: inline-flex; gap: 0.3em; align-items: center; padding: 3px 8px; border-radius: 6px; background: #2b2f38; color: #fff; font-size: 12px; font-weight: 700; line-height: 1.2; white-space: nowrap; }
        #jellyfin-enhanced-panel #jeMthBadgesOff:not([hidden]) ~ .je-mth-badges .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
        #jellyfin-enhanced-panel .je-mth-actions { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-top: 10px; }
        #jellyfin-enhanced-panel .je-mth-button { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.46); background: rgba(255,255,255,0.06); color: #fff; font: inherit; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer; white-space: nowrap; }
        #jellyfin-enhanced-panel .je-mth-button:hover { background: rgba(255,255,255,0.12); }
        #jellyfin-enhanced-panel :is(.je-mth-button, .je-mth-link, .je-mth-strip-toggle):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
        #jellyfin-enhanced-panel .je-mth-button .material-icons, #jellyfin-enhanced-panel .je-mth-link .material-icons { font-size: 16px; }
        #jellyfin-enhanced-panel .je-mth-link { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; color: #7fd3ff; font-size: 13px; }
        #jellyfin-enhanced-panel .je-mth-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin-top: 6px; }
        #jellyfin-enhanced-panel .je-mth-preset { position: relative; display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.46); background: rgba(0,0,0,0.25); cursor: pointer; }
        #jellyfin-enhanced-panel .je-mth-preset:has(input:checked) { border: 2px solid var(--je-mth-accent); padding: 9px; }
        #jellyfin-enhanced-panel .je-mth-preset-chips { display: flex; flex-wrap: wrap; gap: 3px; min-height: 22px; padding: 6px 5px; border-radius: 4px; background: linear-gradient(135deg, #39424f, #1b1f26); overflow: hidden; }
        #jellyfin-enhanced-panel .je-mth-chip { display: inline-flex; align-items: center; padding: 2px 4px; border-radius: 4px; border: 1px solid transparent; font-size: 10px; font-weight: 700; line-height: 1.2; white-space: nowrap; }
        /* The genre circle sits at the right, as on a poster; in a narrow tile it takes a row of its own. */
        #jellyfin-enhanced-panel .je-mth-chip-genre { justify-content: center; flex-shrink: 0; width: 18px; height: 18px; margin-left: auto; padding: 0; border-radius: 50%; box-sizing: border-box; }
        #jellyfin-enhanced-panel .je-mth-chip-glyph { font-family: 'JE Material Symbols Outlined'; font-style: normal; font-weight: normal; font-size: 12px; line-height: 1; letter-spacing: normal; text-transform: none; direction: ltr; font-feature-settings: 'liga'; -webkit-font-smoothing: antialiased; }
        #jellyfin-enhanced-panel .je-mth-preset-name { font-size: 13px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-preset-sub { margin-top: -6px; font-size: 12px; color: rgba(255,255,255,0.68); }
        #jellyfin-enhanced-panel .je-mth-admin { background: rgba(255,183,77,0.05); border-color: rgba(255,183,77,0.25); }
        #jellyfin-enhanced-panel .je-mth-pointers { list-style: none; margin: 0; padding: 0; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; }
        #jellyfin-enhanced-panel .je-mth-pointer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
        #jellyfin-enhanced-panel .je-mth-pointers .je-mth-pointer { padding: 10px 12px; }
        #jellyfin-enhanced-panel .je-mth-pointers .je-mth-pointer + .je-mth-pointer { border-top: 1px solid rgba(255,255,255,0.08); }
        #jellyfin-enhanced-panel .je-mth-pointer .je-mth-hint { margin: 2px 0 0; }
        #jellyfin-enhanced-panel .je-mth-pointer-name { font-size: 14px; font-weight: 600; }
        #jellyfin-enhanced-panel .je-mth-strip { display: none; }
        /* The strip thumbnail: one mark per group where the followed sample shows it. */
        #jellyfin-enhanced-panel .je-mth-strip-thumb i { position: absolute; width: 8px; height: 4px; border-radius: 1px; background: #ccc; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="status"] { background: #ef5350; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="quality"] { background: #42a5f5; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="rating"] { background: #ffca28; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="ageRating"] { background: #ab47bc; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="language"] { background: #66bb6a; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="genre"] { background: #26a69a; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-group="custom"] { background: #90a4ae; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="tl"], [data-slot="top"]) { left: 2px; top: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb[data-layout="bands"] i[data-slot="top"] { left: calc(2px + var(--je-mtp-n) * 9px); top: 2px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb[data-layout="minimal"] i[data-slot="top"], #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="tr"], [data-slot="poster"]) { left: auto; right: 2px; top: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="bl"] { left: 2px; bottom: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i:is([data-slot="br"], [data-slot="corner"]) { right: 2px; bottom: calc(2px + var(--je-mtp-n) * 5px); }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="bottom"] { left: calc(2px + var(--je-mtp-n) * 9px); bottom: 2px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="caption"] { left: calc(var(--je-mtp-n) * 9px); bottom: -6px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="pill"] { left: calc(50% - 7px + (var(--je-mtp-n) - 1) * 4px); bottom: 3px; width: 6px; height: 6px; border-radius: 3px; }
        #jellyfin-enhanced-panel .je-mth-strip-thumb i[data-slot="dots"] { left: 3px; bottom: 3px; width: 4px; height: 4px; border-radius: 50%; }
        /* Keyboard focus never lands under the rule form's sticky Add rule bar. */
        #jellyfin-enhanced-panel .je-panel-main:has(.je-mth[data-tab="rules"]) { scroll-padding-bottom: 72px; }
        #jellyfin-enhanced-panel .je-mth-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
        /* Narrow pane (phone, or a small window): one column, the preview
           collapses into a one-line strip under the tabs that expands on tap. */
        /* Phone: the panel's Back button sits on the Media Tags title row instead of a row of its own. */
        @media (max-width: 760px) {
            #jellyfin-enhanced-panel .je-panel-main:has(.je-pane.active[data-pane="media-tags"], .je-pane[data-pane="media-tags"].active) > .je-pane-back { position: sticky; top: 6px; z-index: 6; float: left; width: 40px; height: 40px; margin: 6px 0 -46px 0; }
            /* The section select above already names Media Tags: the title stays for screen readers; the tabs sit beside Back. */
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-top .je-pane-title { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-tabs { margin-left: 50px; min-height: 44px; }
            /* The tab row stays at the top while a long tab scrolls; the preview strip sits under it. */
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-top { position: sticky; top: 0; z-index: 5; background: rgb(24, 24, 24); }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-strip { top: 58px; }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-autosave { display: none; }
            #jellyfin-enhanced-panel .je-pane[data-pane="media-tags"] .je-mth-strip-saved { display: inline-block; flex-shrink: 0; margin-left: auto; font-size: 20px; color: rgba(255,255,255,0.6); }
        }
        @container je-mth (max-width: 679px) {
            #jellyfin-enhanced-panel .je-mth-top { gap: 0; }
            #jellyfin-enhanced-panel .je-mth-top .je-pane-title { margin: 2px 0 8px; font-size: 16px; }
            #jellyfin-enhanced-panel .je-mth-tabs { flex: 1 1 100%; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 2px; }
            #jellyfin-enhanced-panel .je-mth-tab { justify-content: center; min-height: 44px; padding: 8px 2px 9px; font-size: 13px; min-width: 0; }
            #jellyfin-enhanced-panel .je-mth-tab-long, #jellyfin-enhanced-panel .je-mth-tab .je-mth-admin-chip { display: none; }
            #jellyfin-enhanced-panel .je-mth-tab-short { display: inline; overflow: hidden; text-overflow: ellipsis; }
            /* Icon over a short label; the admin section's icon is amber (its name says admin to screen readers). */
            #jellyfin-enhanced-panel .je-mth-tab { flex-direction: column; gap: 2px; padding: 6px 1px 8px; font-size: 12px; }
            #jellyfin-enhanced-panel .je-mth-tab-icon { font-size: 20px; }
            #jellyfin-enhanced-panel .je-mth-tab--admin .je-mth-tab-icon { color: #ffb74d; }
            #jellyfin-enhanced-panel .je-mth-body { grid-template-columns: minmax(0, 1fr); gap: 10px; }
            #jellyfin-enhanced-panel .je-mth-preview { grid-column: 1; grid-row: auto; position: static; display: none; }
            #jellyfin-enhanced-panel .je-mth-panels { grid-row: auto; }
            #jellyfin-enhanced-panel .je-mth.je-mth-strip-open .je-mth-preview { display: block; }
            #jellyfin-enhanced-panel .je-mth-strip { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 10px; margin: 0 0 10px; padding: 4px 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); background: rgb(28, 28, 28); }
            #jellyfin-enhanced-panel .je-mth-strip-toggle { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; min-height: 40px; padding: 0 8px 0 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.06); color: #fff; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
            #jellyfin-enhanced-panel .je-mth-strip-toggle[aria-expanded="true"] .material-icons { transform: rotate(180deg); }
            #jellyfin-enhanced-panel .je-mth-strip-thumb { position: relative; flex-shrink: 0; width: 28px; height: 42px; border-radius: 3px; background: #4a5160; }
            #jellyfin-enhanced-panel .je-mth-strip-thumb[data-shape="thumb"] { width: 48px; height: 27px; }
            #jellyfin-enhanced-panel .je-mth-strip-info { min-width: 0; flex: 1; font-size: 12px; line-height: 1.35; }
            #jellyfin-enhanced-panel .je-mth-strip-text { color: #fff; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            #jellyfin-enhanced-panel .je-mth-strip-chips { color: rgba(255,255,255,0.75); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
            #jellyfin-enhanced-panel .je-mth-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
            #jellyfin-enhanced-panel .je-mth-tile { padding: 8px 2px 6px; }
            #jellyfin-enhanced-panel .je-mth-tile-name { font-size: 13px; }
            #jellyfin-enhanced-panel .je-mtp-view button { min-height: 44px; }
            #jellyfin-enhanced-panel .je-mth-switch-desc { -webkit-line-clamp: 3; }
            /* Phone reading size for help and descriptions (preview metadata stays small). */
            #jellyfin-enhanced-panel :is(.je-mth-hint, .je-mth-switch-desc, .je-mth-badge-desc, .je-tge-hint, .je-tge-summary) { font-size: 14px; line-height: 1.45; }
            #jellyfin-enhanced-panel .je-mth-presets { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            #jellyfin-enhanced-panel .je-mth-pill, #jellyfin-enhanced-panel .je-mth-button, #jellyfin-enhanced-panel .je-mth-strip-toggle { min-height: 44px; }
            #jellyfin-enhanced-panel .je-mtp .je-mtp-view button { min-height: 44px; font-size: 13px; }
            #jellyfin-enhanced-panel .je-mth-density > .je-mth-pills { margin-left: 0; }
            #jellyfin-enhanced-panel .je-mth-pointer { flex-wrap: wrap; }
            #jellyfin-enhanced-panel .je-mth-badge { position: relative; display: block; }
            #jellyfin-enhanced-panel .je-mth-badge-sample { position: absolute; top: 10px; right: 12px; max-width: 40%; }
            #jellyfin-enhanced-panel .je-mth-badge-name { display: block; min-height: 22px; padding-right: 40%; }
            #jellyfin-enhanced-panel .je-mth-autosave { order: 1; flex: 0 1 auto; align-self: center; margin: 0 0 4px auto; color: rgba(255,255,255,0.7); }
            #jellyfin-enhanced-panel .je-mth-tabs { order: 2; }
        }
    `;n.wireMediaTagsHub=function(l){n.mediaTagsHub?.dispose?.();let i=document.getElementById("jeMediaTagsHub");if(!i)return;e.core.ui?.injectCss?.("je-media-tags-hub",lt),i.style.setProperty("--je-mth-accent",l.toggleAccentColor||"#00a4dc"),i.style.setProperty("--je-mth-box",l.presetBoxBackground||"rgba(255,255,255,0.04)");let y=()=>{try{l.resetAutoCloseTimer?.()}catch{}},c=H(i,'[role="tablist"]'),_=z(i,'[role="tab"]'),v=H(i,"#jeMthLive");if(!c||!v)throw new TypeError("The Media Tags hub markup is incomplete");let x=H(i,"#jeMthStripToggle"),I=`${Mt}${ve()}`,j=!1,k=null,E=null,M=[Te(i,e)],ne=r=>{v.textContent="",setTimeout(()=>{j||(v.textContent=r)},30)},ae=()=>i.dataset.tab||"layout",je=()=>{if(!k)return;let r=ae(),d=null;if(r==="badges")d="status";else if(r==="groups"){let b=i.querySelector('.je-tge-row .je-tge-expand[aria-expanded="true"]')?.closest(".je-tge-row");d=b instanceof HTMLElement&&b.dataset.group||null}k.setSpotlight(d),k.follow(r==="rules"?"episode":"movie")},V=(r,d={})=>{let m=_.find(b=>b.dataset.tab===r);if(!m)return!1;for(let b of _){let w=b===m;b.setAttribute("aria-selected",String(w)),b.tabIndex=w?0:-1;let T=document.getElementById(`jeMthPanel-${b.dataset.tab}`);T&&(T.hidden=!w)}i.dataset.tab=r;try{window.localStorage.setItem(I,r)}catch{}if(r==="rules"&&n.tagLooksPanel?.show?.(),r==="colours"&&a.paint(i,()=>!j),je(),d.focusTab&&m.focus(),d.focus){let b=document.getElementById(`jeMthPanel-${r}`),w=b?H(b,".je-mth-card-title, .je-tge-title"):null;w&&(w.tabIndex=-1,w.focus())}return y(),!0};c.addEventListener("click",r=>{let d=J(r,'[role="tab"]');d&&V(d.dataset.tab||"layout")});for(let r of["pointerover","pointerdown","focusin"])c.addEventListener(r,d=>{J(d,'[data-tab="colours"]')&&a.ask(i)},{passive:!0});c.addEventListener("keydown",r=>{let d=_.findIndex(T=>T===document.activeElement);if(d<0)return;let m=-1,b=getComputedStyle(c).direction==="rtl"||c.closest("[dir]")?.getAttribute("dir")==="rtl"?-1:1;r.key==="ArrowRight"?m=(d+b+_.length)%_.length:r.key==="ArrowLeft"?m=(d-b+_.length)%_.length:r.key==="Home"?m=0:r.key==="End"&&(m=_.length-1);let w=_[m];m<0||!w||(r.preventDefault(),V(w.dataset.tab||"layout",{focusTab:!0}))});let pe=i.querySelector("#jeMthLayoutDesc"),ie=(r,d)=>{i.querySelectorAll(`input[name="${r}"]`).forEach(m=>{m instanceof HTMLInputElement&&(m.checked=m.value===d)})},ye=()=>{if(j)return;let r=A();ie("jeTagLayout",r.layout),ie("jeTagDensity",r.density),ie("jeTagScale",r.tagScale),ie("jeTagGap",r.tagGap),ie("jeTagEdge",r.edge),pe&&(pe.textContent=e.t(`panel_settings_ui_tag_layout_${r.layout}`));let d=H(i,"#jeMthBadgesOff");d&&(d.hidden=!!e.currentSettings?.statusTagsEnabled)};document.addEventListener("je:tag-layout-changed",ye),M.push(()=>document.removeEventListener("je:tag-layout-changed",ye));let Y=H(i,".je-mth-shapes"),Ae=()=>{if(j||!Y)return;let r=document.activeElement,d=r?.closest(".je-mth-shape"),m=d instanceof HTMLElement&&r instanceof HTMLElement?{shape:d.dataset.shape,action:r.dataset.shapeAction,group:ce(r,"[data-shape-group]","shapeGroup"),value:r.dataset.value}:null;if(Y.innerHTML=P(),m){let b=`[data-shape="${m.shape}"] ${m.group?`[data-shape-group="${m.group}"] `:""}[data-shape-action="${m.action}"]${m.value?`[data-value="${m.value}"]`:""}`;Ze(Y.querySelector(b),{preventScroll:!0})}};function ce(r,d,m){let b=r.closest(d);return b instanceof HTMLElement?b.dataset[m]:void 0}document.addEventListener("je:tag-layout-changed",Ae),M.push(()=>document.removeEventListener("je:tag-layout-changed",Ae));let Ke=r=>{let d=J(r,"[data-shape-action]"),m=d?.closest("[data-shape]");if(!d||Se(d)||!(m instanceof HTMLElement)||!Y?.contains(m))return;let b=d.dataset.shapeAction??"";if(r.type==="change"!==It.includes(b))return;let w=u(),T=m.dataset.shape;if(T!=="landscape"&&T!=="list")return;w.invalidateSettings();let q=w.readShapeOverrides(w.normalizeSettings().shapes);w.promoteLegacySettings(e.currentSettings);let S=q[T],N=Le(d)??"";if(b==="enabled"){let O=d instanceof HTMLInputElement&&d.checked;S=O?w.readShapeOverrides(w.RECOMMENDED_SHAPES)[T]:null,O&&U.add(T)}else if(b==="recommended")S=w.readShapeOverrides(w.RECOMMENDED_SHAPES)[T];else if(S){let O=ce(d,"[data-shape-group]","shapeGroup"),F=O&&w.normalizeGroup(O);if(b==="layout"&&Lt(N)&&(S.layout=N,S.slots=null),b==="density"&&(S.density=N),(b==="tagScale"||b==="tagGap")&&(N?S[b]=N:delete S[b]),b==="slot"&&F&&(S.slots={...S.slots||{},[F]:d.dataset.value??""}),b==="cap"&&F){let se=w.resolveLayout({shape:T}).caps[F],le=Z(se,Number(d.dataset.value));if(le===null)return;S.caps={...S.caps||{},[F]:le}}}q[T]=S;let G=w.shapesToWire(q);if(G&&!re(G))throw new TypeError("Shape overrides are not JSON");e.currentSettings.tagShapeOverrides=G&&re(G)?G:{landscape:null,list:null},w.invalidateSettings(),e.saveUserSettings("settings.json",e.currentSettings),e.reinitializeTagLayout?.(),k?.follow(T==="landscape"?"episode":"list"),k?.refresh(),y()};Y?.addEventListener("toggle",r=>{let d=r.target;if(!(d instanceof HTMLDetailsElement)||!d.matches("[data-shape-more]"))return;let m=ce(d,"[data-shape]","shape");m&&(d.open?U.add(m):U.delete(m))},!0),Y?.addEventListener("change",Ke),Y?.addEventListener("click",Ke),i.addEventListener("change",r=>{let d=r.target;if(!(d instanceof Element))return;(d instanceof HTMLInputElement?d.name:"")==="jeTagLayout"&&pe&&(pe.textContent=e.t(`panel_settings_ui_tag_layout_${Le(d)}`)),d.id==="statusTagsToggle"&&ye(),k?.refresh(),it.some(b=>b.id===d.id)&&k?.follow(["statusTagsScheduleToggle","statusTagsSeriesStatusToggle"].includes(d.id)?"series":d.id==="statusTagsMilestonesToggle"?"episode":"movie")}),i.addEventListener("click",r=>{let d=$e(r);if(!d)return;let m=J(r,"[data-je-jump]");if(m){let T=H(i,`#${m.dataset.jeJump}`);T&&(T.tabIndex=-1,T.scrollIntoView?.({block:"start"}),T.focus({preventScroll:!0}));return}let w=J(r,"[data-je-goto]")?.dataset.jeGoto;if(w?.startsWith("groups:")){let T=w.slice(7);V("groups");let q=i.querySelector(`.je-tge-row[data-group="${T}"]`),S=q?H(q,".je-tge-expand"):null;S?.getAttribute("aria-expanded")!=="true"&&S?.click(),S?.focus(),S?.scrollIntoView?.({block:"nearest"});return}if(d.closest("[data-je-config-link]")){l.closePanel?.();return}d.closest(".je-tge-expand, .je-tge-move")&&je(),d.closest('button, input, [role="tab"]')&&k?.refresh()});let Ce=n.wireTagPortable?.(i,l,{announce:ne});typeof Ce=="function"&&M.push(Ce),x?.addEventListener("click",()=>{let r=x.getAttribute("aria-expanded")!=="true";x.setAttribute("aria-expanded",String(r)),i.classList.toggle("je-mth-strip-open",r),y()});let xe=H(i,"#jeMthPreview"),Pe=()=>{k||j||!xe||(k=n.createTagPreview?.(xe,{strip:H(i,"#jeMthStrip"),touch:y})||null,je())};xe&&typeof window.IntersectionObserver=="function"?(E=new window.IntersectionObserver(r=>{r.some(d=>d.isIntersecting)&&(E?.disconnect(),E=null,Pe())}),E.observe(i)):Pe();let Ie=()=>et(i,e.t("common_media_tags"),r=>h(g().tab[r])),ze=r=>{let d=r.closest('[role="tabpanel"]'),m=d instanceof HTMLElement?d:null,b=m?.dataset.tab||"layout",w=r.dataset.jeFocusKey||"",T=r.id,q=ce(r,"[data-je-rule-id]","jeRuleId")||"",S=!!r.closest(".je-tag-looks-locks"),N=r.closest(".je-tge-body"),G=N instanceof HTMLElement?N:null;if(m&&V(b),G?.hidden){let W=G.closest(".je-tge-row")?.querySelector(".je-tge-expand");W instanceof HTMLElement&&W.click()}let O=S?H(i,".je-tag-looks-locks-toggle"):null;O&&O.getAttribute("aria-expanded")==="false"&&O.offsetParent!==null&&O.click();let F=(W,ot)=>z(i,`[${W}]`).find(rt=>rt.getAttribute(W)===ot)||null,se=T?document.getElementById(T):null,le=document.getElementById(`jeMthPanel-${b}`),K=r.isConnected?r:w&&F("data-je-focus-key",w)||(se&&i.contains(se)?se:null)||q&&F("data-je-rule-id",q)||(le?H(le,".je-mth-card-title, .je-tge-title"):null)||_.find(W=>W.dataset.tab===b)||r,Ne=K.closest("details:not([open])");Ne instanceof HTMLDetailsElement&&(Ne.open=!0),K!==r&&!K.matches("button, input, select, a[href], [tabindex]")&&(K.tabIndex=-1),K.matches('[role="group"], [role="radiogroup"]')&&(K=H(K,"input:checked, button:not(:disabled), input:not(:disabled)")||K),Se(K)&&(K=(K.parentElement?H(K.parentElement,"button:not(:disabled), input:not(:disabled), select:not(:disabled)"):null)||K),K.scrollIntoView?.({block:"center"}),K.focus({preventScroll:!0})},De=l.registerSearch?.(tt(Ie,ze));typeof De=="function"&&M.push(De);let Oe="layout";try{Oe=window.localStorage.getItem(I)||"layout"}catch{}V(Oe)||V("layout"),M.push(nt(i,e.core.ui?.injectCss),()=>e.core.ui?.removeCss?.("je-media-tags-hub"));let Re=()=>{if(!j){j=!0,E?.disconnect(),E=null,k?.dispose(),k=null;for(let r=M.pop();r;r=M.pop())r();n.mediaTagsHub===Be&&(n.mediaTagsHub=null)}},_e=!1,qe=()=>{j||(_e=!i.isConnected,!_e&&(u().invalidateSettings(),Je(i,be(l),String(e.currentSettings.qualityTagsPreferredAudioLanguage||"")),n.tagGroupEditor?.followLanguages(),document.dispatchEvent(new CustomEvent("je:tag-layout-changed")),k?.refresh()))};l.onShowAgain?.(()=>{_e&&qe()});let Be={follow:qe,openTab:(r,d)=>V(r,d),announce:ne,refreshPreview:()=>k?.refresh(),hasPreview:()=>!!k,searchIndex:Ie,reveal:ze,dispose:Re};n.mediaTagsHub=Be,l.onClose?.(Re)}}zt(ke());})();
})();
