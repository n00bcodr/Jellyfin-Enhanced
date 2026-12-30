(() => {
"use strict";(()=>{function ve(){let e=window;if(!e.JellyfinEnhanced)throw new TypeError("Jellyfin Enhanced must load before the settings panel");return e.JellyfinEnhanced}function be(){return window.ApiClient}function Te(){return be()?.getCurrentUserId?.()||""}var $e=["opacity","scale"],he="data-je-kind-field",Fe=e=>e==="opacity"||e==="scale",Ue=(e,n)=>$e.every(i=>e[i]===n[i]),dt=`
    .je-kind-looks { container: je-kind-looks / inline-size; font-size: 0.9em; }
    .je-kind-looks-caption { margin: 0 0 6px; opacity: 0.8; }
    .je-kind-looks-row { display: grid; grid-template-columns: minmax(0, 1fr) 32px; gap: 6px 16px; align-items: center; padding: 8px 0; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-row[data-je-kind=""] { border-top: 0; font-weight: 600; }
    .je-kind-looks-value { grid-column: 1 / -1; display: grid; grid-template-columns: 4em minmax(0, 1fr) auto; gap: 8px; align-items: center; font-weight: normal; }
    .je-kind-looks-value input[type="range"] { width: 100%; min-width: 0; margin: 0; accent-color: var(--je-ta-accent, var(--je-mth-accent, var(--primary-accent-color, #00a4dc))); }
    .je-kind-looks-percent { display: flex; align-items: center; gap: 3px; }
    .je-kind-looks .je-kind-looks-percent input[type="number"] { width: 4.2em; min-height: 32px; padding: 2px 4px; box-sizing: border-box; font: inherit; color: inherit; background: rgba(128, 128, 128, 0.15); border: 1px solid rgba(128, 128, 128, 0.5); border-radius: 4px; }
    .je-kind-looks-reset { grid-row: 1; grid-column: 2; width: 32px; height: 32px; padding: 0; background: none; border: 0; color: inherit; cursor: pointer; opacity: 0.7; line-height: 1; }
    .je-kind-looks-reset:hover, .je-kind-looks-reset:focus-visible { opacity: 1; }
    .je-kind-looks-reset .material-icons { font-size: 18px; }
    .je-kind-looks-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid rgba(128, 128, 128, 0.25); }
    .je-kind-looks-actions :is(button, select) { font: inherit; color: inherit; cursor: pointer; padding: 4px 10px; border-radius: 6px; border: 1px solid rgba(128, 128, 128, 0.5); background: rgba(128, 128, 128, 0.12); }
    .je-kind-looks .je-kind-looks-actions select { flex: 0 1 220px; width: 220px; min-width: 0; }
    .je-kind-looks-actions option { background: Canvas; color: CanvasText; }
    @container je-kind-looks (min-width: 640px) {
        .je-kind-looks-row { grid-template-columns: minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1fr) 32px; padding: 4px 0; }
        .je-kind-looks-value { grid-column: auto; }
        .je-kind-looks-reset { grid-row: auto; grid-column: 4; }
    }
`;function pt(e,n,i,s,t,h){let{min:r,max:u,step:p}=e.KIND_LOOK_LIMITS[i],m=`min="${Number(r)}" max="${Number(u)}" step="${Number(p)}" value="${Math.round(s)}" ${he}="${i}" aria-label="${h(n.field(t,i))}"`;return`<span class="je-kind-looks-value"><span aria-hidden="true">${h(i==="opacity"?n.opacity:n.size)}</span><input type="range" ${m}><span class="je-kind-looks-percent"><input type="number" inputmode="numeric" ${m}><span aria-hidden="true">%</span></span></span>`}function Ve(e,n){let i=s=>e.filter(t=>t===s).length;return e.reduce((s,t)=>i(t)>i(s)?t:s,n)}function ct(e,n,i,s,t){let h=n.TAG_KINDS.map(_=>_.id),r=new Map(n.TAG_KINDS.map(_=>[_.id,i.name(_)])),u=new Set,p={opacity:n.KIND_LOOK_LIMITS.opacity.fallback,scale:n.KIND_LOOK_LIMITS.scale.fallback},m="",v=!1,K=()=>JSON.stringify(h.map(t.shown()).map(_=>$e.map(f=>_[f])));function A(){let _=t.shown(),f=h.map(g=>_(g));p={opacity:Ve(f.map(g=>g.opacity),n.KIND_LOOK_LIMITS.opacity.fallback),scale:Ve(f.map(g=>g.scale),n.KIND_LOOK_LIMITS.scale.fallback)},u=new Set(h.filter(g=>!Ue(_(g),p)))}function O(_,f){let g=r.get(_)??i.all,H=_?`<button type="button" class="je-kind-looks-reset" data-je-kind-act="reset" aria-label="${s(i.reset(g))}" title="${s(i.reset(g))}"><span class="material-icons" aria-hidden="true">close</span></button>`:"";return`<div class="je-kind-looks-row" role="group" aria-label="${s(g)}" data-je-kind="${s(_)}"><span>${s(g)}</span>${$e.map(Y=>pt(n,i,Y,f[Y],g,s)).join("")}${H}</div>`}function D(){let _=h.filter(g=>!u.has(g)),f=t.shown();e.innerHTML=`<div class="je-kind-looks" data-je-kind-looks><p class="je-kind-looks-caption">${s(i.caption)}</p>
            ${O("",p)}${h.filter(g=>u.has(g)).map(g=>O(g,f(g))).join("")}
            <div class="je-kind-looks-actions"><select id="jeKindLooksAdd" aria-label="${s(i.add)}"${_.length?"":" disabled"}><option value="">${s(i.add)}</option>${_.map(g=>`<option value="${s(g)}">${s(r.get(g)??g)}</option>`).join("")}</select>
            <button type="button" data-je-kind-act="reset-all">${s(i.resetAll)}</button></div></div>`,m=K()}function V(){let _=t.shown();e.querySelectorAll(`input[${he}]`).forEach(f=>{let g=f.getAttribute(he),H=f.closest("[data-je-kind]")?.getAttribute("data-je-kind");Fe(g)&&f!==document.activeElement&&(f.value=String((H?_(H):p)[g]))})}function R(_,f){v=!0;try{t.update(_,f)}finally{v=!1}m=K()}let N=_=>{let f=_.target;if(!(f instanceof HTMLInputElement))return;let g=f.getAttribute(he),H=f.closest("[data-je-kind]")?.getAttribute("data-je-kind");if(!Fe(g)||H===null||H===void 0||!Number.isFinite(f.valueAsNumber))return;let{min:Y,max:se}=n.KIND_LOOK_LIMITS[g],W=Math.min(se,Math.max(Y,Math.round(f.valueAsNumber))),le=_.type==="change";le&&String(W)!==f.value&&(f.value=String(W)),f.closest(".je-kind-looks-value")?.querySelectorAll(`input[${he}]`).forEach(a=>{a!==f&&(a.value=String(W))});let l=H?[H]:h.filter(a=>!u.has(a));H||(p={...p,[g]:W}),R(a=>({...a,...Object.fromEntries(l.map(b=>[b,{...a[b],[g]:W}]))}),le),le&&V()},C=_=>{let f=_.target;if(!(f instanceof HTMLSelectElement)||!r.has(f.value))return;let g=f.value;u.add(g),D(),e.querySelector(`[data-je-kind="${g}"] input`)?.focus()},X=_=>{let f=_.target instanceof Element?_.target.closest("button[data-je-kind-act]"):null;if(!f)return;if(f.getAttribute("data-je-kind-act")==="reset-all"){R(()=>({}),!0),A(),D(),e.querySelector('[data-je-kind-act="reset-all"]')?.focus();return}let g=f.closest("[data-je-kind]")?.getAttribute("data-je-kind");g&&(R(H=>{let Y=Object.fromEntries(Object.entries(H).filter(([se])=>se!==g));return Ue(t.inherited(g),p)?Y:{...Y,[g]:{...p}}},!0),u.delete(g),D(),e.querySelector("#jeKindLooksAdd")?.focus())};return e.addEventListener("input",N),e.addEventListener("change",N),e.addEventListener("change",C),e.addEventListener("click",X),A(),D(),{sync(){v||K()===m||(A(),D())},dispose(){e.removeEventListener("input",N),e.removeEventListener("change",N),e.removeEventListener("change",C),e.removeEventListener("click",X),e.replaceChildren()}}}function Ye(e){let n=e.core?.tagLayout;if(!n)throw new TypeError("core/tag-layout.js must load before the Media Tags hub");return n}function ht(e){let n=Ye(e),i=(t,h)=>e.t(t,h),s=t=>t.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,h=>h.toUpperCase());return{caption:i("tag_kind_looks_desc"),opacity:i("tag_kind_looks_opacity"),size:i("tag_kind_looks_size"),all:i("tag_kind_looks_all"),add:i("tag_kind_looks_add"),resetAll:i("tag_kind_looks_reset_all"),name(t){let h=t.setting?`panel_settings_ui_quality_tags_${t.setting.replace(/^show|Tag$/g,"").replace(/([a-z])([A-Z])/g,"$1_$2").toLowerCase()}`:n.VOCABULARY_KEYS.group[t.group==="ageRating"?"age_rating":t.group],r=h?i(h):"";return r&&r!==h?r:s(t.id)},field:(t,h)=>i(h==="opacity"?"tag_kind_looks_opacity_for":"tag_kind_looks_size_for",{kind:t}),reset:t=>i("tag_kind_looks_reset",{kind:t})}}function Se(e,n){let i=Ye(n),s=e.querySelector("[data-je-kind-looks-mount]");if(!s)return()=>{};let t=p=>n.escapeHtml(p);n.core?.ui?.injectCss?.("je-kind-looks",dt),s.innerHTML=`<section class="je-mth-card je-mth-kind-looks" aria-labelledby="jeMthKindLooksTitle">
        <h4 class="je-mth-card-title" id="jeMthKindLooksTitle">${t(n.t("tag_kind_looks_title"))}</h4><div></div></section>`;let h=s.querySelector("div");if(!h)return()=>{};let r={opacity:i.KIND_LOOK_LIMITS.opacity.fallback,scale:i.KIND_LOOK_LIMITS.scale.fallback},u=ct(h,i,ht(n),t,{shown(){i.invalidateSettings();let p=i.normalizeSettings().kindLooks;return m=>p[m]??r},inherited:p=>i.normalizeSettings({tagLayoutSettingsVersion:1}).kindLooks[p]??r,update(p,m){i.promoteLegacySettings(n.currentSettings),n.currentSettings.tagKindLooks=i.kindLooksToWire(p(i.readKindLooks(n.currentSettings.tagKindLooks))),n.currentSettings.tagLayoutSettingsVersion=1,i.invalidateSettings(),n.reinitializeTagLayout?.(),m&&n.saveUserSettings("settings.json",n.currentSettings)}});return document.addEventListener("je:tag-layout-changed",u.sync),()=>{document.removeEventListener("je:tag-layout-changed",u.sync),u.dispose()}}function We(e){return e.internals=e.internals||{},e.internals.enhancedUi=e.internals.enhancedUi||{}}function Le(e){return e.target instanceof Element?e.target:null}function ie(e,n){let i=Le(e)?.closest(n);return i instanceof HTMLElement?i:null}function I(e,n){let i=e.querySelector(n);return i instanceof HTMLElement?i:null}function G(e,n){return Array.from(e.querySelectorAll(n)).filter(i=>i instanceof HTMLElement)}function Ee(e){return e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement?e.value:void 0}function Ze(e,n){(e instanceof HTMLButtonElement||e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement||e instanceof HTMLFieldSetElement||e instanceof HTMLOptionElement)&&(e.disabled=n)}function Me(e){return(e instanceof HTMLButtonElement||e instanceof HTMLInputElement||e instanceof HTMLSelectElement||e instanceof HTMLTextAreaElement||e instanceof HTMLFieldSetElement||e instanceof HTMLOptionElement)&&e.disabled}function Xe(e,n){(e instanceof HTMLElement||e instanceof SVGElement)&&e.focus(n)}var ut=["data-language-key","data-rating-source","data-rating-minimum","data-rating-color","data-rating-move","data-je-scope-follow"],gt=["je-cat-up","je-cat-down"],ue="[data-cat-key], [data-source]",mt=".je-language-priority, .je-mth-shapes",je=e=>e?e.getAttribute("data-cat-key")??e.getAttribute("data-source")??"":"";function Qe(e){if(e instanceof HTMLInputElement&&e.type==="radio")return`${e.name}=${e.value}`;if(e.id&&!(e instanceof HTMLButtonElement))return`#${e.id}`;let n=ut.find(s=>e.hasAttribute(s)),i=n?`${n}=${e.getAttribute(n)}`:gt.find(s=>e.classList.contains(s));return i?`${je(e.closest(ue))} ${i}`:""}var Je=e=>Array.from(e.querySelectorAll("input, select, button")).filter(n=>!n.closest(mt)),et=e=>Array.from(e.options,n=>n.value).join();function ft(e,n){let i=new Map(G(e,ue).map(s=>[je(s),s]));for(let s of n.querySelectorAll(ue)){let t=i.get(je(s)),h=t?.parentElement;if(!t||!h)continue;let r=s.previousElementSibling?.matches(ue)?i.get(je(s.previousElementSibling)):void 0,u=r?r.nextElementSibling:h.querySelector(ue);t!==u&&h.insertBefore(t,u)}}function tt(e,n,i){let s=document.createElement("template");s.innerHTML=n,ft(e,s.content);let t=new Map(Je(e).map(r=>[Qe(r),r]));for(let r of Je(s.content)){let u=Qe(r),p=u&&t.get(u);if(p){if(p instanceof HTMLInputElement&&r instanceof HTMLInputElement)(r.type==="radio"||r.type==="checkbox")&&(p.checked=r.checked);else if(p instanceof HTMLSelectElement&&r instanceof HTMLSelectElement){let m=r.querySelector("option[selected]");if(m instanceof HTMLOptionElement)et(p)!==et(r)&&p.replaceChildren(...r.childNodes),p.value=m.value;else if(p.id==="qualityTagsAudioLanguageSelect"){if(p.querySelector("[data-je-unlisted]")?.remove(),!Array.from(p.options).some(v=>v.value===i)){let v=new Option(i,i);v.setAttribute("data-je-unlisted",""),p.add(v)}p.value=i}}else if(p instanceof HTMLButtonElement&&r instanceof HTMLButtonElement){Ze(p,r.disabled),p.style.removeProperty("cursor"),p.style.removeProperty("opacity");let m=p.lastElementChild,v=r.lastElementChild?.textContent;m&&m.textContent!==v&&(m.textContent=v??"")}}}let h=e.querySelector("[data-language-priority-status]");h&&(h.textContent=s.content.querySelector("[data-language-priority-status]")?.textContent??"")}function bt(e,n){let i=u=>(u?.textContent||"").replace(/\s+/g," ").trim(),s=e.getAttribute("aria-label");if(s)return s.trim();let t=e.querySelector?.("[data-je-label]");if(t)return i(t);let h=n.get(e);if(h)return i(h.querySelector("[data-je-label]")||h);let r=e.getAttribute("aria-labelledby");return r?r.split(/\s+/).map(u=>i(document.getElementById(u))).join(" ").trim():i(e)}function nt(e,n,i){let s=[],t=new Set,h=new Map([...e.querySelectorAll("label")].reverse().map(r=>[r.control,r]));for(let r of G(e,'[role="tabpanel"]')){let u=i(`${r.dataset.tab}`),p=G(r,'input:not([type="hidden"]), select, button, a[href], [role="group"][aria-labelledby], [role="radiogroup"][aria-labelledby]');for(let m of p){if(m.closest("datalist, [data-je-cap-control][hidden]"))continue;let v=bt(m,h);if(!v)continue;let K=m.closest(".je-tge-row"),A=K?(K.querySelector(".je-tge-name")?.textContent||"").trim():"",O=[n,u,A].filter(Boolean).join(" \u203A "),D=`${O}|${v}`;t.has(D)||(t.add(D),s.push({label:v,path:O,el:m}))}}return s}function at(e,n){let i=null;return{pane:"media-tags",begin(){i=e()},end(){i=null},search(s){let t=s.split(/\s+/).filter(Boolean);if(!t.length)return[];let h=[];for(let r of i??e()){let u=r.label.toLowerCase(),p=`${r.path} ${r.label}`.toLowerCase();if(!t.every(v=>p.includes(v)))continue;let m=u.startsWith(s)?0:u.includes(s)?1:2;h.push({score:m,entry:r})}return h.sort((r,u)=>r.score-u.score),h.map(({entry:r})=>({label:r.label,path:r.path,run:()=>n(r.el)}))}}}var q="#jellyfin-enhanced-panel .je-no-has ",jt=`
    ${q}.je-mth-tile.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px 3px 7px; background: rgba(0,164,220,0.16); background: color-mix(in srgb, var(--je-mth-accent) 16%, transparent); }
    ${q}.je-mth-pill.je-checked { background: var(--je-mth-sel); border-color: var(--je-mth-sel); color: #fff; font-weight: 600; }
    ${q}.je-mth-preset.je-checked { border: 2px solid var(--je-mth-accent); padding: 9px; }
    ${q}.je-mth-badge:not(.je-checked) .je-mth-badge-sample { opacity: 0.35; filter: grayscale(1); }
    ${q}.je-tge-row.je-open { border-color: rgba(255,255,255,0.2); background: rgba(255,255,255,0.03); }
    ${q}.je-tge-toggle-pill.je-checked { background: var(--je-tge-sel); border-color: var(--je-tge-sel); color: #fff; font-weight: 600; }
    ${q}.je-tge-cats .je-tge-toggle-pill.je-checked { flex: 1 1 auto; min-width: 0; justify-content: flex-start; gap: 10px; border: 0; border-radius: 6px; padding: 4px 8px; background: transparent; color: #fff; font-weight: 400; }
    ${q}.je-tge-cats .je-tge-toggle-pill:not(.je-checked) > span { color: rgba(255,255,255,0.68); }
    ${q}.je-mth-tile:focus-within, ${q}.je-mth-pill:focus-within, ${q}.je-mth-preset:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${q}.je-tge-toggle-pill:focus-within { outline: 2px solid #fff; outline-offset: 2px; }
    ${q}.je-tge-enable-hit:focus-within { outline: 2px solid #fff; outline-offset: -2px; }
    ${q}.je-tge-cats .je-tge-toggle-pill:focus-within { outline: none; }
`,yt=".je-mth-tile, .je-mth-pill, .je-mth-preset, .je-mth-badge, .je-tge-toggle-pill";function it(e,n){if(typeof CSS<"u"&&typeof CSS.supports=="function"&&CSS.supports("selector(:has(*))"))return()=>{};n?.("je-media-tags-no-has",jt),e.classList.add("je-no-has");let i=()=>{e.querySelectorAll(yt).forEach(t=>t.classList.toggle("je-checked",!!t.querySelector("input:checked"))),e.querySelectorAll(".je-tge-row").forEach(t=>t.classList.toggle("je-open",!!t.querySelector('.je-tge-expand[aria-expanded="true"]')))};i();let s=new MutationObserver(i);return s.observe(e,{subtree:!0,childList:!0,attributes:!0,attributeFilter:["aria-expanded"]}),e.addEventListener("change",i),document.addEventListener("je:tag-layout-changed",i),()=>{s.disconnect(),e.removeEventListener("change",i),document.removeEventListener("je:tag-layout-changed",i)}}var xt=e=>e==="quality"||e==="status"||e==="rating"||e==="genre",_t={quality:{background:"rgba(189, 5, 232, 0.95)",color:"#ffffff",border:"transparent"},status:{background:"rgba(15, 15, 15, 0.72)",color:"#ffffff",border:"rgba(255, 255, 255, 0.18)"},rating:{background:"rgba(0, 0, 0, 0.85)",color:"#ffc107",border:"transparent"},genre:{background:"rgba(10, 10, 10, 0.8)",color:"#E0E0E0",border:"rgba(255, 255, 255, 0.2)"}},ye="drama",kt={quality:[178,34,34],status:[30,60,140],rating:[20,120,130],genre:[96,40,128]},wt=1e3,F=(e,n)=>e!==null&&typeof e=="object"?Reflect.get(e,n):void 0,vt=e=>{let n={};for(let i of["background","color","border"]){let s=F(e,i);s&&(n[i]=String(s))}return n};function st(e){let n=null,i=null,s=r=>{let u=be();if(!u?.ajax||n?.config===e.pluginConfig)return n;let p=new Map,m=Promise.all(G(r,".je-mth-preset-chips").map(async K=>{let A=K.dataset.preset??"";await null;try{p.set(A,await u.ajax({type:"GET",url:u.getUrl("JellyfinEnhanced/tag-styles",A&&A!=="server"?{preset:A}:void 0),dataType:"json"}))}catch(O){n===v&&(n=null),console.warn("\u{1FABC} Jellyfin Enhanced: could not load a tag colour preset for the panel",O)}})),v={styles:p,all:m,config:e.pluginConfig};return n=v},t=(r,u)=>{let p=F(u,"genre"),m=p!==null&&typeof p=="object"?p:{},v=Object.keys(m).find(C=>C!=="*"&&Reflect.get(m,C))||ye,K=F(u,"quality"),A={quality:F(K,"4K")||F(K,"*"),status:F(F(u,"status"),"added"),rating:F(F(u,"rating"),"community"),genre:Reflect.get(m,v)||Reflect.get(m,"*")},O=r.querySelector('[data-chip="genre"]');if(O instanceof HTMLElement&&O.dataset.jeGenre!==v){O.dataset.jeGenre=v;let C=O.querySelector(".je-mth-chip-glyph");C&&(C.textContent=e.genreTags?.iconFor?.(v)||"theaters")}let D=F(u,"preset"),V=F(u,"posterGroups"),R=Array.isArray(V)?V:D==="poster"?null:[],N=!R||R.length?e.tagPosterColours:null;G(r,"[data-chip]").forEach(C=>{let X=C.dataset.chip||"quality",_=xt(X)?X:"quality",f=N&&(!R||R.includes(_))?N.normalise(kt[_]):null,H={...N&&f?{background:N.css(f.background),color:N.css(f.text),border:N.css(f.border)}:_t[_],...vt(A[_])};C.style.setProperty("background",H.background,"important"),C.style.setProperty("color",H.color,"important"),C.style.setProperty("border-color",H.border||"transparent","important")})},h=(r,u)=>{let p=s(r);if(!p)return;let m=()=>{if(u())for(let v of G(r,".je-mth-preset-chips")){let K=v.dataset.preset??"";p.styles.has(K)&&t(v,p.styles.get(K))}};i=()=>{u()&&h(r,u)},Promise.race([p.all,new Promise(v=>setTimeout(v,wt))]).then(m),p.all.then(m)};return e.session?.onUserChange?.("tag-preset-tiles",()=>{n=i=null}),e.live?.feature({name:"tag-preset-tiles",config:["TagStyle*"],apply:()=>{n=null,i?.()}}),{ask:r=>{s(r)},paint:h}}function ge(e){return e===null||typeof e=="string"||typeof e=="boolean"?!0:typeof e=="number"?Number.isFinite(e):Array.isArray(e)?e.every(ge):typeof e=="object"?Object.values(e).every(ge):!1}var Ke=["corners","bands","caption","summary","minimal"],Tt=e=>Ke.some(n=>n===e),He=["default","glass","outline","dark","light","mono","poster"],$t="Jellyfin Enhanced",St="media-tags",Lt="JE_mediaTagsTab:",lt=[{key:"statusTagsJustAdded",id:"statusTagsJustAddedToggle",fallback:!0,nameKey:"status_tag_just_added",descKey:"panel_media_tags_badge_just_added_desc",chip:["added","added","status_tag_just_added"],windowKey:"panel_media_tags_badge_window_added",windowSetting:"StatusTagsJustAddedDays",windowFallback:7},{key:"statusTagsNewRelease",id:"statusTagsNewReleaseToggle",fallback:!0,nameKey:"panel_media_tags_badge_new_release",descKey:"panel_settings_ui_status_tags_new_release",chip:["new","newMovie","status_tag_new_movie"],windowKey:"panel_media_tags_badge_window_new",windowSetting:"StatusTagsNewReleaseDays",windowFallback:30},{key:"statusTagsTrending",id:"statusTagsTrendingToggle",fallback:!0,nameKey:"recommendations_trending",descKey:"panel_media_tags_badge_trending_desc",chip:["trending","trending","status_tag_trending_today"]},{key:"statusTagsSchedule",id:"statusTagsScheduleToggle",fallback:!0,nameKey:"panel_media_tags_badge_schedule",descKey:"panel_settings_ui_status_tags_schedule",chip:["schedule","airing_today","status_tag_airing_today"]},{key:"statusTagsMilestones",id:"statusTagsMilestonesToggle",fallback:!0,nameKey:"panel_media_tags_badge_milestones",descKey:"panel_settings_ui_status_tags_milestones",chip:["milestone","season_finale","status_tag_season_finale"]},{key:"statusTagsSeriesStatus",id:"statusTagsSeriesStatusToggle",fallback:!1,nameKey:"panel_media_tags_badge_series_status",descKey:"panel_settings_ui_status_tags_series_status",chip:["status","returning","status_tag_returning"]},{key:"statusTagsScenes",id:"statusTagsScenesToggle",fallback:!1,nameKey:"panel_media_tags_badge_scenes",descKey:"panel_settings_ui_status_tags_scenes",chip:["scenes","post_credits","status_tag_post_credits"]},{key:"statusTagsLeaving",id:"statusTagsLeavingToggle",fallback:!1,nameKey:"common_leaving_soon",descKey:"panel_media_tags_badge_leaving_desc",chip:["leaving","leaving","status_tag_leaving_days",{days:5}],requires:"LeavingSoonAvailable",requiresKey:"panel_media_tags_badge_leaving_unavailable"},{key:"statusTagsDirectPlay",id:"statusTagsDirectPlayToggle",fallback:!1,nameKey:"panel_media_tags_badge_direct_play",descKey:"panel_media_tags_badge_direct_play_desc",chip:["playback","direct_play","status_tag_transcode"]}],Et=[{nameKey:"panel_media_tags_server_defaults",descKey:"panel_media_tags_server_defaults_desc",tab:"layout"},{nameKey:"panel_media_tags_server_colours",descKey:"panel_media_tags_server_colours_desc",tab:"colours"},{nameKey:"panel_media_tags_server_cache",descKey:"panel_media_tags_server_cache_desc",tab:"server"},{nameKey:"panel_media_tags_server_native",descKey:"panel_media_tags_server_native_desc",tab:"server"}],Mt="https://n00bcodr.github.io/Jellyfin-Enhanced/latest/enhanced/tags/",Ht={layout:"layouts",groups:"tag-groups-order-position-limits",badges:"badges-and-priority",rules:"rules-and-locked-items",colours:"tag-styles-and-css",server:"server-side-tag-cache"},Kt=e=>new Map(Object.entries(Ht)).get(e),At=["default","tight","flush"],Ct=["enabled","layout","density","tagScale","tagGap"];function Pt(e){let n=We(e),i=st(e),s=l=>e.escapeHtml(String(l)),t=(l,a)=>s(e.t(l??"",a)),h=(l,a)=>e.t(l??"",a),r=()=>e.helpers?.isAdmin?e.helpers.isAdmin():e.currentSettings?.isAdmin===!0,u=()=>e.pluginConfig?.TagStylesAllowUserPreset===!0,p=()=>{let l=e.core?.tagLayout;if(!l)throw new TypeError("The tag layout controller is unavailable");return l},m=()=>p().VOCABULARY_KEYS;function v(){let l=[{id:"layout",nameKey:"common_layout",icon:"view_quilt"},{id:"groups",nameKey:"common_groups",icon:"label"},{id:"badges",nameKey:"panel_media_tags_tab_badges",shortKey:"common_badges",icon:"new_releases"},{id:"rules",nameKey:"panel_media_tags_tab_rules",shortKey:"common_rules",icon:"rule"}];return(u()||r())&&l.push({id:"colours",nameKey:"common_colours",icon:"palette"}),r()&&l.push({id:"server",nameKey:"common_server",admin:!0,icon:"dns"}),l}function K(l,a){let b=e.currentSettings?.[l];if(typeof b=="boolean")return b;let c=e.pluginConfig?.[l.charAt(0).toUpperCase()+l.slice(1)];return typeof c=="boolean"?c:a}function A(l){return`${`${window.location.origin}${window.location.pathname}`}#/configurationpage?name=${encodeURIComponent($t)}&jeSection=${St}${l?`&tab=${encodeURIComponent(l)}`:""}`}function O(){let l=e.core?.tagLayout;return l?(l.invalidateSettings(),l.normalizeSettings()):{layout:"corners",density:"full",edge:"default"}}function D(l,a,b,c){return`
            <label class="je-mth-switch">
                <input type="checkbox" id="${l}" ${a?"checked":""} aria-describedby="${l}Desc">
                <span class="je-mth-switch-text">
                    <span class="je-mth-switch-name" data-je-label>${t(b)}</span>
                    <span class="je-mth-switch-desc" id="${l}Desc">${t(c)}</span>
                </span>
            </label>`}let V=new Set,R=(l,a)=>{let b=n.tagGroupEditorData;if(!b)throw new TypeError("The tag group editor is unavailable");return b.stepCap(l,a,{capAll:!0})};function N(l){let a=p(),b=a.normalizeSettings().shapes[l],c=a.resolveLayout({shape:l}),w=e.t(`tag_shapes_${l}`),$=[h(a.VOCABULARY_KEYS.layout[c.layout]),e.t(`panel_settings_ui_tag_density_${c.density}`),b?.tagScale?a.sizeLabel("scale",b.tagScale):""].filter(Boolean).join(" \xB7 "),k=(x,T)=>{let M=T==="scale"?"tagScale":"tagGap",P=T==="scale"?a.TAG_SCALES:a.TAG_GAPS,oe=x[M];return`<label>${t(`tag_${T}_label`)}<select data-shape-action="${M}" aria-label="${s(w)}: ${t(`tag_${T}_label`)}">
                        <option value="" ${oe?"":"selected"}>${t("tag_size_inherit")}</option>
                        ${Object.keys(P).map(re=>`<option value="${re}" ${oe===re?"selected":""}>${s(a.sizeLabel(T,re))}</option>`).join("")}
                    </select></label>`},B=b?`
            <details class="je-mth-shape-more" data-shape-more ${V.has(l)?"open":""}>
            <summary class="je-mth-shape-summary"><span class="je-mth-shape-summary-text">${s($)}</span><span class="je-mth-shape-summary-action">${t("tag_shapes_edit")}<span class="material-icons" aria-hidden="true">expand_more</span></span></summary>
            <div class="je-mth-shape-fields">
                <label>${t("panel_settings_ui_tag_layout")}<select data-shape-action="layout" aria-label="${t("tag_shapes_layout_for",{shape:w})}">
                    ${Ke.map(x=>`<option value="${x}" ${c.layout===x?"selected":""}>${t(a.VOCABULARY_KEYS.layout[x])}</option>`).join("")}
                </select></label>
                <label>${t("panel_settings_ui_tag_density")}<select data-shape-action="density" aria-label="${t("tag_shapes_density_for",{shape:w})}">
                    ${["full","compact"].map(x=>`<option value="${x}" ${c.density===x?"selected":""}>${t(`panel_settings_ui_tag_density_${x}`)}</option>`).join("")}
                </select></label>
                ${k(b,"scale")}${k(b,"gap")}
                <button type="button" class="je-mth-button" data-shape-action="recommended">${t("tag_shapes_recommended")}</button>
            </div>
            <div class="je-mth-shape-groups">${a.DEFAULT_ORDER.map(x=>{let T=h(a.VOCABULARY_KEYS.group[`${x==="ageRating"?"age_rating":x}`]),M=c.caps[x];return`<div class="je-mth-shape-group" data-shape-group="${x}">
                    <span class="je-mth-label">${s(T)}</span>
                    <div class="je-mth-shape-positions" role="group" aria-label="${t("tag_shapes_position_for",{group:T,shape:w})}">
                        ${a.LAYOUT_SLOTS[c.layout].filter(P=>P!=="dots"||x==="quality").map(P=>`<button type="button" data-shape-action="slot" data-value="${P}" aria-pressed="${c.slots[x]===P}">${t(P==="off"?"panel_settings_ui_tag_slot_off":a.VOCABULARY_KEYS.slot[`${c.layout}_${P}`])}</button>`).join("")}
                    </div>
                    <div class="je-mth-shape-cap" data-je-cap-control ${a.singleChipGroup(x)?"hidden":""} role="group" aria-label="${t("tag_shapes_cap_for",{group:T,shape:w})}">
                        <button type="button" data-shape-action="cap" data-value="-1" ${R(M,-1)===null?"disabled":""} aria-label="${t("tag_shapes_fewer",{group:T})}">\u2212</button>
                        <output aria-live="polite">${M===0?t("panel_settings_ui_tag_editor_summary_all"):M}</output>
                        <button type="button" data-shape-action="cap" data-value="1" ${R(M,1)===null?"disabled":""} aria-label="${t("tag_shapes_more",{group:T})}">+</button>
                    </div>
                </div>`}).join("")}</div>
            </details>`:"";return`<section class="je-mth-card je-mth-shape" data-shape="${l}" aria-labelledby="jeShape-${l}">
            <h4 class="je-mth-card-title" id="jeShape-${l}">${s(w)}</h4>
            <label class="je-mth-shape-toggle"><input type="checkbox" data-shape-action="enabled" ${b?"checked":""}>${t("tag_shapes_different")}</label>
            ${B}
        </section>`}function C(){return e.core?.tagLayout?e.core.tagLayout.SHAPES.map(N).join(""):""}function X(l,a){let b=l==="scale"?"Scale":"Gap",c=p(),w=l==="scale"?c.TAG_SCALES:c.TAG_GAPS,$=l==="scale"?a.tagScale:a.tagGap;return`<div class="je-mth-density">
            <div class="je-mth-field-text">
                <span class="je-mth-label" id="jeMth${b}Label">${t(`tag_${l}_label`)}</span>
                <span class="je-mth-hint" id="jeMth${b}Desc">${t(`tag_${l}_desc`)}</span>
            </div>
            <div class="je-mth-pills" id="jeTag${b}Choice" role="radiogroup" aria-labelledby="jeMth${b}Label" aria-describedby="jeMth${b}Desc">
                ${Object.keys(w).map(k=>`<label class="je-mth-pill"><input type="radio" name="jeTag${b}" value="${k}" ${$===k?"checked":""}><span data-je-label>${s(c.sizeLabel(l,k))}</span></label>`).join("")}
            </div>
        </div>`}function _(){let l=O(),a=Ke.map($=>`
            <label class="je-mth-tile">
                <input type="radio" name="jeTagLayout" value="${$}" ${l.layout===$?"checked":""}>
                <span class="je-mth-tile-art" data-layout="${$}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
                <span class="je-mth-tile-name" data-je-label>${t(m().layout[$])}</span>
            </label>`).join(""),b=["full","compact"].map($=>`
            <label class="je-mth-pill">
                <input type="radio" name="jeTagDensity" value="${$}" ${l.density===$?"checked":""}>
                <span data-je-label>${t(`panel_settings_ui_tag_density_${$}`)}</span>
            </label>`).join(""),c=At.map($=>`
            <label class="je-mth-pill">
                <input type="radio" name="jeTagEdge" value="${$}" ${l.edge===$?"checked":""}>
                <span data-je-label>${t(m().edge[$])}</span>
            </label>`).join(""),w=e.pluginConfig?.NativePosterTagsEnabled===!0?D("nativePosterTagsToggle",e.currentSettings.useNativePosterTags!==!1,"panel_settings_ui_native_poster_tags","panel_settings_ui_native_poster_tags_desc"):"";return`
            <section class="je-mth-card" aria-labelledby="jeMthLayoutTitle">
                <div class="je-mth-card-head"><h4 class="je-mth-card-title" id="jeMthLayoutTitle">${t("common_layout")}</h4>
                    <button type="button" class="je-mth-button je-mth-jump" data-je-jump="jeMthPresetsTitle"><span class="material-icons" aria-hidden="true">auto_awesome</span>${t("panel_media_tags_browse_presets")}</button></div>
                <p class="je-mth-hint">${t("panel_media_tags_layout_desc")}</p>
                <div class="je-mth-tiles" id="jeTagLayoutChoice" role="radiogroup" aria-labelledby="jeMthLayoutTitle" aria-describedby="jeMthLayoutDesc">${a}</div>
                <p class="je-mth-desc" id="jeMthLayoutDesc" aria-live="polite">${t(`panel_settings_ui_tag_layout_${l.layout}`)}</p>
                <div class="je-mth-density">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthDensityLabel">${t("panel_settings_ui_tag_density")}</span>
                        <span class="je-mth-hint" id="jeMthDensityDesc">${t("panel_settings_ui_tag_density_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagDensityChoice" role="radiogroup" aria-labelledby="jeMthDensityLabel" aria-describedby="jeMthDensityDesc">${b}</div>
                </div>
                ${X("scale",l)}
                ${X("gap",l)}
                <div class="je-mth-density je-mth-edge">
                    <div class="je-mth-field-text">
                        <span class="je-mth-label" id="jeMthEdgeLabel">${t("panel_settings_ui_tag_edge")}</span>
                        <span class="je-mth-hint" id="jeMthEdgeDesc">${t("panel_settings_ui_tag_edge_desc")}</span>
                    </div>
                    <div class="je-mth-pills" id="jeTagEdgeChoice" role="radiogroup" aria-labelledby="jeMthEdgeLabel" aria-describedby="jeMthEdgeDesc">${c}</div>
                </div>
            </section>
            <div data-je-kind-looks-mount></div><div class="je-mth-shapes">${C()}</div>
            <p class="je-mth-hint je-mth-shapes-note">${t("tag_shapes_limitations")}</p>
            <section class="je-mth-card" aria-labelledby="jeMthSwitchesTitle">
                <h4 class="je-mth-card-title" id="jeMthSwitchesTitle">${t("panel_media_tags_switches_title")}</h4>
                <p class="je-mth-hint">${t("panel_media_tags_switches_desc")}</p>
                <div class="je-mth-switches">
                    ${D("tagsHideOnHoverToggle",!!e.currentSettings.tagsHideOnHover,"panel_settings_ui_hide_tags_on_hover","panel_settings_ui_hide_tags_on_hover_desc")}
                    ${w}
                    ${D("peopleTagsToggle",!!e.currentSettings.peopleTagsEnabled,"panel_settings_ui_people_tags","panel_settings_ui_people_tags_desc")}
                    <p class="je-mth-hint" data-je-scope-na="people">${t("tag_scope_people_na")}</p>
                </div>
            </section>
            ${n.buildTagPortableHtml?.()||""}`}function f([l,a,b,c]){if(l==="trending"){let[w="",$=""]=e.t(b,{rank:""}).split(""),k=w.endsWith("#")?"#":"";return`<span class="status-tag status-tag--${l}" data-je-status="${a}">${s(w.slice(0,w.length-k.length))}<span class="status-tag-rank">${k}1</span>${s($)}</span>`}return`<span class="status-tag status-tag--${l}" data-je-status="${a}">${t(b,c)}</span>`}function g(){let l=r(),a=lt.map(c=>{let w=Number(c.windowSetting?e.pluginConfig?.[c.windowSetting]:void 0)||(c.windowFallback??NaN),$=c.windowKey?`<span class="je-mth-badge-window">${t(c.windowKey,{days:w})}</span>`:c.requires&&e.pluginConfig?.[c.requires]!==!0?`<span class="je-mth-badge-requires">${t(c.requiresKey)}</span>`:"";return`
                <div class="je-quality-cat-row je-mth-badge" data-cat-key="${c.key}">
                    <label class="je-mth-badge-main">
                        <input type="checkbox" id="${c.id}" ${K(c.key,c.fallback)?"checked":""} aria-describedby="${c.id}Desc">
                        <span class="je-mth-badge-text">
                            <span class="je-mth-badge-name" data-je-label>${t(c.nameKey)}</span>
                            <span class="je-mth-badge-desc" id="${c.id}Desc">${t(c.descKey)}${$?" \xB7 ":""}${$}</span>
                        </span>
                    </label>
                    <span class="je-mth-badge-sample" aria-hidden="true">${f(c.chip)}</span>
                </div>`}).join(""),b=l?`
            <a class="je-mth-link" href="${s(A("badges"))}" data-je-config-link>${t("panel_media_tags_badge_windows_admin")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>`:"";return`
            <section class="je-mth-card" aria-labelledby="jeMthBadgesTitle">
                <h4 class="je-mth-card-title" id="jeMthBadgesTitle" tabindex="-1">${t("panel_media_tags_tab_badges")}</h4>
                <p class="je-mth-hint">${t("panel_media_tags_badges_desc")}</p>
                <div class="je-mth-off je-mth-off--action" id="jeMthBadgesOff" ${e.currentSettings.statusTagsEnabled?"hidden":""}><span>${t("panel_media_tags_badges_off")}</span>
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${t("panel_media_tags_badges_turn_on")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button></div>
                <div id="statusTagsSubToggles" class="je-mth-badges">${a}</div>
                <div class="je-mth-actions">
                    <button type="button" class="je-mth-button" data-je-goto="groups:status">${t("panel_media_tags_badges_to_groups")}<span class="material-icons" aria-hidden="true">arrow_forward</span></button>
                    ${b}
                </div>
            </section>`}function H(){return`
            <section class="je-mth-card" aria-labelledby="jeTagLooksTitle">
                <h4 class="je-mth-card-title" id="jeTagLooksTitle">${t("panel_media_tags_tab_rules")}</h4>
                <p class="je-mth-hint">${t("tag_looks_hub_desc")}</p>
                <div id="jeTagLooksMount"></div>
            </section>`}function Y(){let l=r(),a;if(u()){let c=e.currentSettings.tagStylePreset,w=e.pluginConfig.TagStylePreset,$=typeof c=="string"&&He.includes(c)?c:"",k=typeof w=="string"&&He.includes(w)?w:"default",B=(x,T,M="")=>`
                <label class="je-mth-preset">
                    <input type="radio" name="jeTagPreset" value="${x}" ${$===x?"checked":""}>
                    <span class="je-mth-preset-chips" data-preset="${x||"server"}" aria-hidden="true">
                        <span class="je-mth-chip" data-chip="quality">4K</span><span class="je-mth-chip" data-chip="status">${t("status_tag_compact_added")}</span><span class="je-mth-chip" data-chip="rating">\u2605 8.1</span><span class="je-mth-chip je-mth-chip-genre" data-chip="genre" data-je-genre="${ye}"><i class="je-mth-chip-glyph">${s(e.genreTags?.iconFor?.(ye)||"theater_comedy")}</i></span>
                    </span>
                    <span class="je-mth-preset-name" data-je-label>${s(T)}</span>${M?`<span class="je-mth-preset-sub">${s(M)}</span>`:""}
                </label>`;a=`
                <div class="je-mth-presets" id="jeTagPresetChoice" role="radiogroup" aria-labelledby="jeMthColoursTitle" aria-describedby="jeMthColoursDesc">
                    ${B("",e.t("panel_settings_ui_tag_style_preset_follow"),e.t("panel_settings_ui_tag_style_preset_server",{preset:h(m().preset[k])}))}
                    ${He.map(x=>B(x,h(m().preset[x]))).join("")}
                </div>`}else a=`<p class="je-mth-off">${t("panel_media_tags_colours_presets_off")}</p>`;let b=l?`
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthColourEditorTitle">
                <div class="je-mth-pointer">
                    <div>
                        <h4 class="je-mth-card-title" id="jeMthColourEditorTitle">${t("panel_media_tags_server_colours")} <span class="je-mth-admin-chip">${t("common_admin")}</span></h4>
                        <p class="je-mth-hint">${t("panel_media_tags_server_colours_desc")}</p>
                    </div>
                    <a class="je-mth-button" href="${s(A("colours"))}" data-je-config-link aria-label="${t("panel_media_tags_open_named",{name:e.t("panel_media_tags_server_colours")})}">${t("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
                </div>
            </section>`:"";return`
            <section class="je-mth-card" aria-labelledby="jeMthColoursTitle">
                <h4 class="je-mth-card-title" id="jeMthColoursTitle">${t("panel_settings_ui_tag_style_preset")}</h4>
                <p class="je-mth-hint" id="jeMthColoursDesc">${t("panel_settings_ui_tag_style_preset_desc")}</p>
                ${a}
            </section>
            ${b}`}function se(){let l=Et.map(a=>`
            <li class="je-mth-pointer">
                <div>
                    <div class="je-mth-pointer-name" data-je-label>${t(a.nameKey)}</div>
                    <div class="je-mth-hint">${t(a.descKey)}</div>
                </div>
                <a class="je-mth-button" href="${s(A(a.tab))}" data-je-config-link aria-label="${t("panel_media_tags_open_named",{name:e.t(a.nameKey)})}">${t("common_open")}<span class="material-icons" aria-hidden="true">open_in_new</span></a>
            </li>`).join("");return`
            <section class="je-mth-card je-mth-admin" aria-labelledby="jeMthServerTitle">
                <h4 class="je-mth-card-title" id="jeMthServerTitle">${t("panel_media_tags_server_title")} <span class="je-mth-admin-chip">${t("common_admin")}</span></h4>
                <p class="je-mth-hint">${t("panel_media_tags_server_desc")}</p>
                <ul class="je-mth-pointers">${l}</ul>
            </section>`}let W=l=>{let a=v(),b={layout:_,groups:()=>n.buildTagGroupEditorHtml?.(l)||"",badges:g,rules:H,colours:Y,server:se},c=a.map((k,B)=>{let x=e.t(k.nameKey),T=k.shortKey?e.t(k.shortKey):x,M=k.admin?e.t("panel_media_tags_tab_server_name",{name:x}):x;return`<button type="button" role="tab" class="je-mth-tab${k.admin?" je-mth-tab--admin":""}" id="jeMthTab-${k.id}" data-tab="${k.id}" aria-controls="jeMthPanel-${k.id}" aria-selected="${B===0}" tabindex="${B===0?0:-1}" aria-label="${s(M)}"><span class="material-icons je-mth-tab-icon" aria-hidden="true">${k.icon}</span><span class="je-mth-tab-long">${s(x)}</span><span class="je-mth-tab-short" aria-hidden="true">${s(T)}</span>`+(k.admin?`<span class="je-mth-admin-chip" aria-hidden="true">${t("common_admin")}</span>`:"")+"</button>"}).join(""),w=k=>`<p class="je-mth-docs"><a href="${Mt}#${Kt(k.id)}" target="_blank" rel="noopener noreferrer" aria-label="${t("media_tags_docs_link_label",{name:e.t(k.nameKey)})}"><span class="material-icons" aria-hidden="true">menu_book</span>${t("media_tags_docs_link")}</a></p>`,$=a.map((k,B)=>`
            <div class="je-mth-panel" role="tabpanel" id="jeMthPanel-${k.id}" data-tab="${k.id}" aria-labelledby="jeMthTab-${k.id}" ${B===0?"":"hidden"}>${b[k.id]?.()??""}${w(k)}</div>`).join("");return`
            <section class="je-pane" data-pane="media-tags">
                <div class="je-mth" id="jeMediaTagsHub" data-tab="${a[0]?.id}">
                    <div class="je-mth-top">
                        <h3 class="je-pane-title">${e.icon(e.IconName.TAG)} ${t("common_media_tags")}</h3>
                        <div class="je-mth-tabs" role="tablist" aria-label="${t("common_media_tags")}">${c}</div>
                    </div>
                    <div class="je-mth-strip" id="jeMthStrip">
                        <button type="button" class="je-mth-strip-toggle" id="jeMthStripToggle" aria-expanded="false" aria-controls="jeMthPreview">${t("common_preview")}<span class="material-icons" aria-hidden="true">expand_more</span></button>
                        <div class="je-mth-strip-thumb" aria-hidden="true"></div>
                        <div class="je-mth-strip-info">
                            <div class="je-mth-strip-text"></div>
                            <div class="je-mth-strip-chips"></div>
                        </div>
                    </div>
                    <div class="je-mth-body">
                        <aside class="je-mth-preview" id="jeMthPreview" aria-label="${t("panel_media_tags_preview")}"></aside>
                        <div class="je-mth-panels">${$}</div>
                    </div>
                    <div class="je-mth-live" id="jeMthLive" role="status" aria-live="polite"></div>
                </div>
            </section>`};n.buildMediaTagsHubHtml=W,n.buildMediaTagsHub=l=>{let a=document.createElement("template");return a.innerHTML=W(l),I(a.content,".je-pane")};let le=`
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
        #jellyfin-enhanced-panel .je-mth-tab-short { display: none; }
        #jellyfin-enhanced-panel .je-mth-tab-icon { font-size: 18px; }

        #jellyfin-enhanced-panel .je-mth-admin-chip { display: inline-block; padding: 1px 5px; border: 1px solid #ffb74d; border-radius: 4px; color: #ffb74d; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; vertical-align: middle; }
        #jellyfin-enhanced-panel .je-mth-body { display: grid; grid-template-columns: minmax(0, 1fr) clamp(288px, 30cqi, 400px); gap: 16px; align-items: start; }
        #jellyfin-enhanced-panel .je-mth-panels { grid-column: 1; grid-row: 1; min-width: 0; container: je-mth-panels / inline-size; }
        #jellyfin-enhanced-panel .je-mth-preview { grid-column: 2; grid-row: 1; position: sticky; top: 8px; padding: 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); }
        /* (A browser before Chromium 57: a row, since old-styles.ts cannot know which of the two is which.) */
        @supports not (display: grid) {
            #jellyfin-enhanced-panel .je-mth-body > .je-mth-panels { flex: 1 1 0%; }
            #jellyfin-enhanced-panel .je-mth-body > .je-mth-preview { flex: 0 0 288px; box-sizing: border-box; }
        }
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
            #jellyfin-enhanced-panel .je-mth-tabs { order: 2; }
        }
    `;n.wireMediaTagsHub=function(l){n.mediaTagsHub?.dispose?.();let a=document.getElementById("jeMediaTagsHub");if(!a)return;e.core.ui?.injectCss?.("je-media-tags-hub",le),a.style.setProperty("--je-mth-accent",l.toggleAccentColor||"#00a4dc"),a.style.setProperty("--je-mth-box",l.presetBoxBackground||"rgba(255,255,255,0.04)");let b=()=>{try{l.resetAutoCloseTimer?.()}catch{}},c=I(a,'[role="tablist"]'),w=G(a,'[role="tab"]'),$=I(a,"#jeMthLive");if(!c||!$)throw new TypeError("The Media Tags hub markup is incomplete");let k=I(a,"#jeMthStripToggle"),B=`${Lt}${Te()}`,x=!1,T=null,M=null,P=[Se(a,e)],oe=o=>{$.textContent="",setTimeout(()=>{x||($.textContent=o)},30)},re=()=>a.dataset.tab||"layout",xe=()=>{if(!T)return;let o=re(),d=null;if(o==="badges")d="status";else if(o==="groups"){let y=a.querySelector('.je-tge-row .je-tge-expand[aria-expanded="true"]')?.closest(".je-tge-row");d=y instanceof HTMLElement&&y.dataset.group||null}T.setSpotlight(d),T.follow(o==="rules"?"episode":"movie")},te=(o,d={})=>{let j=w.find(y=>y.dataset.tab===o);if(!j)return!1;for(let y of w){let S=y===j;y.setAttribute("aria-selected",String(S)),y.tabIndex=S?0:-1;let L=document.getElementById(`jeMthPanel-${y.dataset.tab}`);L&&(L.hidden=!S)}a.dataset.tab=o;try{window.localStorage.setItem(B,o)}catch{}if(o==="rules"&&n.tagLooksPanel?.show?.(),o==="colours"&&i.paint(a,()=>!x),xe(),d.focusTab&&j.focus(),d.focus){let y=document.getElementById(`jeMthPanel-${o}`),S=y?I(y,".je-mth-card-title, .je-tge-title"):null;S&&(S.tabIndex=-1,S.focus())}return b(),!0};c.addEventListener("click",o=>{let d=ie(o,'[role="tab"]');d&&te(d.dataset.tab||"layout")});for(let o of["pointerover","pointerdown","focusin"])c.addEventListener(o,d=>{ie(d,'[data-tab="colours"]')&&i.ask(a)},{passive:!0});c.addEventListener("keydown",o=>{let d=w.findIndex(L=>L===document.activeElement);if(d<0)return;let j=-1,y=getComputedStyle(c).direction==="rtl"||c.closest("[dir]")?.getAttribute("dir")==="rtl"?-1:1;o.key==="ArrowRight"?j=(d+y+w.length)%w.length:o.key==="ArrowLeft"?j=(d-y+w.length)%w.length:o.key==="Home"?j=0:o.key==="End"&&(j=w.length-1);let S=w[j];j<0||!S||(o.preventDefault(),te(S.dataset.tab||"layout",{focusTab:!0}))});let me=a.querySelector("#jeMthLayoutDesc"),de=(o,d)=>{a.querySelectorAll(`input[name="${o}"]`).forEach(j=>{j instanceof HTMLInputElement&&(j.checked=j.value===d)})},_e=()=>{if(x)return;let o=O();de("jeTagLayout",o.layout),de("jeTagDensity",o.density),de("jeTagScale",o.tagScale),de("jeTagGap",o.tagGap),de("jeTagEdge",o.edge),me&&(me.textContent=e.t(`panel_settings_ui_tag_layout_${o.layout}`));let d=I(a,"#jeMthBadgesOff");d&&(d.hidden=!!e.currentSettings?.statusTagsEnabled)};document.addEventListener("je:tag-layout-changed",_e),P.push(()=>document.removeEventListener("je:tag-layout-changed",_e));let ne=I(a,".je-mth-shapes"),Ae=()=>{if(x||!ne)return;let o=document.activeElement,d=o?.closest(".je-mth-shape"),j=d instanceof HTMLElement&&o instanceof HTMLElement?{shape:d.dataset.shape,action:o.dataset.shapeAction,group:fe(o,"[data-shape-group]","shapeGroup"),value:o.dataset.value}:null;if(ne.innerHTML=C(),j){let y=`[data-shape="${j.shape}"] ${j.group?`[data-shape-group="${j.group}"] `:""}[data-shape-action="${j.action}"]${j.value?`[data-value="${j.value}"]`:""}`;Xe(ne.querySelector(y),{preventScroll:!0})}};function fe(o,d,j){let y=o.closest(d);return y instanceof HTMLElement?y.dataset[j]:void 0}document.addEventListener("je:tag-layout-changed",Ae),P.push(()=>document.removeEventListener("je:tag-layout-changed",Ae));let Ce=o=>{let d=ie(o,"[data-shape-action]"),j=d?.closest("[data-shape]");if(!d||Me(d)||!(j instanceof HTMLElement)||!ne?.contains(j))return;let y=d.dataset.shapeAction??"";if(o.type==="change"!==Ct.includes(y))return;let S=p(),L=j.dataset.shape;if(L!=="landscape"&&L!=="list")return;S.invalidateSettings();let Z=S.readShapeOverrides(S.normalizeSettings().shapes);S.promoteLegacySettings(e.currentSettings);let E=Z[L],Q=Ee(d)??"";if(y==="enabled"){let U=d instanceof HTMLInputElement&&d.checked;E=U?S.readShapeOverrides(S.RECOMMENDED_SHAPES)[L]:null,U&&V.add(L)}else if(y==="recommended")E=S.readShapeOverrides(S.RECOMMENDED_SHAPES)[L];else if(E){let U=fe(d,"[data-shape-group]","shapeGroup"),ee=U&&S.normalizeGroup(U);if(y==="layout"&&Tt(Q)&&(E.layout=Q,E.slots=null),y==="density"&&(E.density=Q),(y==="tagScale"||y==="tagGap")&&(Q?E[y]=Q:delete E[y]),y==="slot"&&ee&&(E.slots={...E.slots||{},[ee]:d.dataset.value??""}),y==="cap"&&ee){let pe=S.resolveLayout({shape:L}).caps[ee],ce=R(pe,Number(d.dataset.value));if(ce===null)return;E.caps={...E.caps||{},[ee]:ce}}}Z[L]=E;let J=S.shapesToWire(Z);if(J&&!ge(J))throw new TypeError("Shape overrides are not JSON");e.currentSettings.tagShapeOverrides=J&&ge(J)?J:{landscape:null,list:null},S.invalidateSettings(),e.saveUserSettings("settings.json",e.currentSettings),e.reinitializeTagLayout?.(),T?.follow(L==="landscape"?"episode":"list"),T?.refresh(),b()};ne?.addEventListener("toggle",o=>{let d=o.target;if(!(d instanceof HTMLDetailsElement)||!d.matches("[data-shape-more]"))return;let j=fe(d,"[data-shape]","shape");j&&(d.open?V.add(j):V.delete(j))},!0),ne?.addEventListener("change",Ce),ne?.addEventListener("click",Ce),a.addEventListener("change",o=>{let d=o.target;if(!(d instanceof Element))return;(d instanceof HTMLInputElement?d.name:"")==="jeTagLayout"&&me&&(me.textContent=e.t(`panel_settings_ui_tag_layout_${Ee(d)}`)),d.id==="statusTagsToggle"&&_e(),T?.refresh(),lt.some(y=>y.id===d.id)&&T?.follow(["statusTagsScheduleToggle","statusTagsSeriesStatusToggle"].includes(d.id)?"series":d.id==="statusTagsMilestonesToggle"?"episode":"movie")}),a.addEventListener("click",o=>{let d=Le(o);if(!d)return;let j=ie(o,"[data-je-jump]");if(j){let L=I(a,`#${j.dataset.jeJump}`);L&&(L.tabIndex=-1,L.scrollIntoView?.({block:"start"}),L.focus({preventScroll:!0}));return}let S=ie(o,"[data-je-goto]")?.dataset.jeGoto;if(S?.startsWith("groups:")){let L=S.slice(7);te("groups");let Z=a.querySelector(`.je-tge-row[data-group="${L}"]`),E=Z?I(Z,".je-tge-expand"):null;E?.getAttribute("aria-expanded")!=="true"&&E?.click(),E?.focus(),E?.scrollIntoView?.({block:"nearest"});return}if(d.closest("[data-je-config-link]")){l.closePanel?.();return}d.closest(".je-tge-expand, .je-tge-move")&&xe(),d.closest('button, input, [role="tab"]')&&T?.refresh()});let Pe=n.wireTagPortable?.(a,l,{announce:oe});typeof Pe=="function"&&P.push(Pe),k?.addEventListener("click",()=>{let o=k.getAttribute("aria-expanded")!=="true";k.setAttribute("aria-expanded",String(o)),a.classList.toggle("je-mth-strip-open",o),b()});let ke=I(a,"#jeMthPreview"),Ie=()=>{T||x||!ke||(T=n.createTagPreview?.(ke,{strip:I(a,"#jeMthStrip"),touch:b})||null,xe())};ke&&typeof window.IntersectionObserver=="function"?(M=new window.IntersectionObserver(o=>{o.some(d=>d.isIntersecting)&&(M?.disconnect(),M=null,Ie())}),M.observe(a)):Ie();let Oe=()=>nt(a,e.t("common_media_tags"),o=>h(m().tab[o])),ze=o=>{let d=o.closest('[role="tabpanel"]'),j=d instanceof HTMLElement?d:null,y=j?.dataset.tab||"layout",S=o.dataset.jeFocusKey||"",L=o.id,Z=fe(o,"[data-je-rule-id]","jeRuleId")||"",E=!!o.closest(".je-tag-looks-locks"),Q=o.closest(".je-tge-body"),J=Q instanceof HTMLElement?Q:null;if(j&&te(y),J?.hidden){let ae=J.closest(".je-tge-row")?.querySelector(".je-tge-expand");ae instanceof HTMLElement&&ae.click()}let U=E?I(a,".je-tag-looks-locks-toggle"):null;U&&U.getAttribute("aria-expanded")==="false"&&U.offsetParent!==null&&U.click();let ee=(ae,ot)=>G(a,`[${ae}]`).find(rt=>rt.getAttribute(ae)===ot)||null,pe=L?document.getElementById(L):null,ce=document.getElementById(`jeMthPanel-${y}`),z=o.isConnected?o:S&&ee("data-je-focus-key",S)||(pe&&a.contains(pe)?pe:null)||Z&&ee("data-je-rule-id",Z)||(ce?I(ce,".je-mth-card-title, .je-tge-title"):null)||w.find(ae=>ae.dataset.tab===y)||o,Ge=z.closest("details:not([open])");Ge instanceof HTMLDetailsElement&&(Ge.open=!0),z!==o&&!z.matches("button, input, select, a[href], [tabindex]")&&(z.tabIndex=-1),z.matches('[role="group"], [role="radiogroup"]')&&(z=I(z,"input:checked, button:not(:disabled), input:not(:disabled)")||z),Me(z)&&(z=(z.parentElement?I(z.parentElement,"button:not(:disabled), input:not(:disabled), select:not(:disabled)"):null)||z),z.scrollIntoView?.({block:"center"}),z.focus({preventScroll:!0})},De=l.registerSearch?.(at(Oe,ze));typeof De=="function"&&P.push(De);let qe="layout";try{qe=window.localStorage.getItem(B)||"layout"}catch{}te(qe)||te("layout"),P.push(it(a,e.core.ui?.injectCss),()=>e.core.ui?.removeCss?.("je-media-tags-hub"));let Ne=()=>{if(!x){x=!0,M?.disconnect(),M=null,T?.dispose(),T=null;for(let o=P.pop();o;o=P.pop())o();n.mediaTagsHub===Be&&(n.mediaTagsHub=null)}},we=!1,Re=()=>{x||(we=!a.isConnected,!we&&(p().invalidateSettings(),tt(a,W(l),String(e.currentSettings.qualityTagsPreferredAudioLanguage||"")),n.tagGroupEditor?.followLanguages(),document.dispatchEvent(new CustomEvent("je:tag-layout-changed")),T?.refresh()))};l.onShowAgain?.(()=>{we&&Re()});let Be={follow:Re,openTab:(o,d)=>te(o,d),announce:oe,refreshPreview:()=>T?.refresh(),hasPreview:()=>!!T,searchIndex:Oe,reveal:ze,dispose:Ne};n.mediaTagsHub=Be,l.onClose?.(Ne)}}Pt(ve());})();
})();
