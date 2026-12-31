(() => {
"use strict";(()=>{function S(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function C(e,t){return e[t]}var K=S("features/spoiler-guard/ownership"),P=C(K,"own");var W=S("features/spoiler-guard/host"),L=C(W,"spoilerHost");function v(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var O=6e3;function Q(e,t,n=()=>{}){let i=new Map,r=0;function s(a){try{a()}catch(l){t(l)}}let c=({press:a})=>a.state!==void 0;function f({takeBack:a},{takeBack:l}){return()=>{s(a),s(l)}}function w(){i.clear(),r=0}async function b(a,l){for(;i.get(a)===l;){let[o]=l;if(!o){i.delete(a);return}let{press:p}=o,u=p.own?n(w):void 0;try{let g=await p.send();if(i.get(a)!==l)return;l.shift(),s(()=>{p.done?.(g)}),u?.()}catch(g){if(i.get(a)!==l)return;l.shift();let y=c(o)&&l.find(c);if(y){y.takeBack=f(y,o),u?.();continue}r=Date.now()+O,s(o.takeBack),s(()=>{let x=p.failed(g);x!==""&&u?.(Object(g)),x&&e(x)}),u?.()}}}return{press(a){let l=i.get(a.key),o=l??[],p=o.filter(c).pop();if(p&&p.press.state===a.state)return;let u={press:a,takeBack(){}};o.push(u),i.set(a.key,o);try{u.takeBack=a.show()}catch(g){throw o.pop(),l||i.delete(a.key),g}if(c(u)&&p&&p!==o[0]&&p===o[o.length-2]){o.splice(-2,1),u.takeBack=f(u,p);let g=o.slice(0,-1).filter(c).pop();g&&g.press.state===a.state&&(o.pop(),g.takeBack=f(u,g))}l||b(a.key,o)},unconfirmed:a=>i.get(a)?.filter(c).pop()?.press.state,busy:()=>i.size>0||Date.now()<r,forget:w}}function $(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:i,...r}=Q(s=>{e.toast?.(v(s),O,{failed:!0})},s=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",s)},s=>e.stillSaving?.(s));return e.session?.onUserChange?.("answer-first",i),t.answerFirst={...r,press(s){e.session?.checkNow?.("answer-first"),n(s)}}}var G=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function _(){window.addEventListener("keydown",M,!0),window.addEventListener("keyup",T,!0)}function T(){window.removeEventListener("keydown",M,!0),window.removeEventListener("keyup",T,!0)}function M(e){if(!e.repeat){T();return}G(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var A=e=>e.getAttribute("aria-disabled")==="true";function V(e){A(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function H(e,t){e.addEventListener("click",V,!0),t?(e.setAttribute("aria-disabled","true"),_()):e.removeAttribute("aria-disabled")}var B="je-page-chrome-css",X=`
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
`;function Y(){if(document.getElementById(B))return;let e=document.createElement("style");e.id=B,e.textContent=X,document.head.appendChild(e)}function F(e,t,n=""){Y();let i=t?`<div><button type="button" ${n}>${v(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${v(e)}${i}</div>`}function q(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return n!==229&&(t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461)}var Z='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',J="[data-je-window]";function R(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Z)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function ee(e,t){let n=document.activeElement,i=e.core?.ui?.isTvLayout?.()?R(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!i||(_(),(i??t).focus({preventScroll:!0}))}function D(e,t,n,i){let r=document.activeElement,s=e.core?.ui,c=window.location.href,f=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),f&&!t.hasAttribute("aria-label")&&(f.id||(f.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",f.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let w=l=>{if([...document.querySelectorAll(J)].pop()!==t)return;if(q(l)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;l.preventDefault(),l.stopImmediatePropagation(),n(),s?.swallowTvBack?.();return}if(l.key!=="Tab")return;let o=R(t),p=o[0]??t,u=o[o.length-1]??t,g=document.activeElement,y=!t.contains(g),x=l.shiftKey?g===p||g===t||y?u:null:g===u||y?p:null;x&&(l.preventDefault(),x.focus())},b=()=>{window.location.href!==c&&n()};document.addEventListener("keydown",w,!0),window.addEventListener("popstate",b);let a=s?.windowStep?.(t,n);return ee(e,t),l=>{document.removeEventListener("keydown",w,!0),window.removeEventListener("popstate",b),a?.(l),t.removeAttribute("data-je-window");let o=document.activeElement;if(o&&o!==document.body&&!t.contains(o))return;let p=r instanceof HTMLElement&&r!==document.body&&r.isConnected?r:i?.();p&&(_(),p.focus({preventScroll:!0}))}}var N=`.je-question {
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
`;var k=e=>(t,n)=>{let i=()=>{t.isConnected&&(t.remove(),r(),n())},r=D(e,t,i);return t.querySelector("button")?.focus(),i};function I(e,{text:t,accept:n},i=k(e)){return new Promise(r=>{let s=document.createElement("div"),c=document.createElement("div");s.className="je-question",c.className="je-question-box";let f=(u,g,y)=>Object.assign(document.createElement(u),{className:g,textContent:y}),w=f("div","je-question-answers",""),b=f("button","je-question-no",e.t("remove_confirm_cancel")),a=f("button","je-question-yes",n);b.type=a.type="button",w.append(b,a),c.append(f("h2","je-question-title",n),f("p","je-question-text",t),w),s.append(f("style","",N),c),document.body.appendChild(s);let l=!1,o=i(s,()=>{r(l)});b.addEventListener("click",o);let p=u=>u.detail<2;a.addEventListener("click",u=>{p(u)&&(l=!0,o())}),s.addEventListener("click",u=>{u.target===s&&p(u)&&o()})})}async function ne(e,t,n=k(e),i=""){if(!await I(e,{text:`${i} ${e.t("start_anew_confirm")}`.trim(),accept:e.t("start_anew")},n))return!1;let r=await t();return r||e.toast?.(e.t("start_anew_failed"),5e3,{failed:!0}),r}function U(e,t,n,i){let r=document.createElement("div");r.className="je-damaged-list",r.innerHTML=F(t,e.t("start_anew")),r.querySelector("button")?.addEventListener("click",c=>{s(c.currentTarget)});async function s(c){await ne(e,()=>(H(c,!0),n()),i),H(c,!1)}return r}var{JE:d,internal:m}=L(),j=P(d,"settings-tab",!1),z="\u{1FABC} Jellyfin Enhanced [SpoilerGuard]:",h={};d.session?.onUserChange("spoilerguard-wanted-prefs",()=>{h={}});var re=P(d,"settings-saves",!1);function E(e){let t=e.dataset.pref;if(!t)return;let n={...m.getUserPrefs(),...h}[t];e.checked=t==="SkipDisableConfirm"?!!n:n!==!1}m.paintPrefs=()=>{document.querySelectorAll('input[id^="sbPref"][data-pref]').forEach(E)};function oe(e){let t=e.dataset.pref;if(!t)return;let n=t==="SkipDisableConfirm"?e.checked:e.checked?null:!1,i=re.lease(),r=$(d);r.press({key:"spoiler-prefs",own:!0,state:JSON.stringify(Object.entries({...m.getUserPrefs(),...h,[t]:n}).sort()),show(){let s=t in h,c=h[t];return h[t]=n,()=>{s?h[t]=c:delete h[t],r.unconfirmed("spoiler-prefs")===void 0&&(h={}),document.querySelectorAll(`input[id^="sbPref"][data-pref="${t}"]`).forEach(E)}},async send(){if(m.isStateLoaded()||await m.whenLoaded(),i.check(),!m.isLoadOk())throw new Error("Initial Spoiler Guard load failed; refusing to overwrite preferences.");await m.setUserPrefs({...m.getUserPrefs(),...h})},done(){r.unconfirmed("spoiler-prefs")===void 0&&(h={})},failed(s){return console.error(`${z} preference save failed:`,s),d.t("spoiler_blur_error_toast")}})}m.buildSettingsHtml=function(e){if(d.pluginConfig?.SpoilerBlurEnabled!==!0)return"";let t={...m.getUserPrefs(),...h},n={seriesOverview:d.pluginConfig.SpoilerStripSeriesOverview!==!1,overview:d.pluginConfig.SpoilerStripOverview!==!1,tags:d.pluginConfig.SpoilerStripTags!==!1,chapters:d.pluginConfig.SpoilerStripChapters!==!1,taglines:d.pluginConfig.SpoilerStripTaglines!==!1,ratings:d.pluginConfig.SpoilerStripRatings!==!1,premiereDate:d.pluginConfig.SpoilerStripPremiereDate!==!1,replaceTitle:d.pluginConfig.SpoilerReplaceTitle!==!1,cast:d.pluginConfig.SpoilerStripCast!==!1,reviews:d.pluginConfig.SpoilerStripReviews!==!1,trickplay:d.pluginConfig.SpoilerBlurTrickplay!==!1,seasonPosters:d.pluginConfig.SpoilerKeepSeasonPosters!==!0,advanced:d.pluginConfig.SpoilerAdvancedMode===!0},i=s=>s===!1?"":"checked",r=(s,c,f,w,b)=>b?`
            <div style="margin-bottom:8px;padding:12px;background:${e.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${s}" ${i(t[c])} data-pref="${c}" style="width:16px;height:16px;accent-color:${e.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${v(d.t(f))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${v(d.t(w))}</div></div>
                </label>
            </div>`:"";return`
            <section class="je-pane" data-pane="spoiler-guard">
                <h3 class="je-pane-title">${d.icon(d.IconName.BLUR_ON)} ${v(d.t("panel_settings_spoiler_guard"))}</h3>
                <div style="padding:0 16px 16px 16px;">
                    <div style="font-weight:500;font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:8px;padding-left:4px;">${v(d.t("panel_settings_spoiler_guard_overrides_section"))}</div>
                    ${r("sbPrefHideSeriesOverview","HideSeriesDescriptions","panel_settings_spoiler_guard_override_series_overview","panel_settings_spoiler_guard_override_series_overview_desc",n.seriesOverview)}
                    ${r("sbPrefHideOverview","HideEpisodeDescriptions","panel_settings_spoiler_guard_override_overview","panel_settings_spoiler_guard_override_overview_desc",n.overview)}
                    ${r("sbPrefReplaceTitle","ReplaceEpisodeTitles","panel_settings_spoiler_guard_override_titles","panel_settings_spoiler_guard_override_titles_desc",n.replaceTitle)}
                    ${r("sbPrefHideChapters","HideChapterNames","panel_settings_spoiler_guard_override_chapters","panel_settings_spoiler_guard_override_chapters_desc",n.chapters)}
                    ${r("sbPrefHideCast","HideCast","panel_settings_spoiler_guard_override_cast","panel_settings_spoiler_guard_override_cast_desc",n.cast)}
                    ${r("sbPrefHideRatings","HideRatings","panel_settings_spoiler_guard_override_ratings","panel_settings_spoiler_guard_override_ratings_desc",n.ratings)}
                    ${r("sbPrefHideAirDate","HideAirDate","panel_settings_spoiler_guard_override_air_date","panel_settings_spoiler_guard_override_air_date_desc",n.premiereDate)}
                    ${r("sbPrefHideTaglines","HideTaglines","panel_settings_spoiler_guard_override_taglines","panel_settings_spoiler_guard_override_taglines_desc",n.taglines)}
                    ${r("sbPrefHideTags","HideTags","panel_settings_spoiler_guard_override_tags","panel_settings_spoiler_guard_override_tags_desc",n.tags)}
                    ${r("sbPrefHideSeasonPosters","HideSeasonPosters","panel_settings_spoiler_guard_override_season_posters","panel_settings_spoiler_guard_override_season_posters_desc",n.seasonPosters)}
                    ${r("sbPrefHideReviews","HideReviews","panel_settings_spoiler_guard_override_reviews","panel_settings_spoiler_guard_override_reviews_desc",n.reviews)}
                    ${r("sbPrefHideTrickplay","HideTrickplay","panel_settings_spoiler_guard_override_trickplay","panel_settings_spoiler_guard_override_trickplay_desc",n.trickplay)}
                    ${r("sbPrefUseAdvancedCategories","UseAdvancedCategories","panel_settings_spoiler_guard_override_advanced","panel_settings_spoiler_guard_override_advanced_desc",n.advanced)}
                    <div style="margin-top:12px;padding:12px;background:${e.presetBoxBackground};border-radius:6px;border-left:3px solid ${e.toggleAccentColor};">
                        <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                            <input type="checkbox" id="sbPrefSkipDisableConfirm" ${t.SkipDisableConfirm?"checked":""} data-pref="SkipDisableConfirm" style="width:16px;height:16px;accent-color:${e.toggleAccentColor};cursor:pointer;">
                            <div><div style="font-weight:500;font-size:13px;">${v(d.t("panel_settings_spoiler_guard_skip_confirm"))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${v(d.t("panel_settings_spoiler_guard_skip_confirm_desc"))}</div></div>
                        </label>
                    </div>
                </div>
            </section>`};m.wireSettings=function(e){if(j.reset(),d.pluginConfig?.SpoilerBlurEnabled!==!0)return;let t=j.lease(),n=()=>t.current()&&e.help.isConnected,i=Array.from(e.help.querySelectorAll('input[type="checkbox"][id^="sbPref"][data-pref]'));if(i.length===0)return;let r,s=(o,p)=>(e.help.append(o),r=k(d)(o,p)),c=o=>{i.forEach(g=>{g.disabled=o});let p=e.help.querySelector('[data-pane="spoiler-guard"] .je-pane-title'),u=e.help.querySelector(".je-damaged-list");!o||!m.isDamaged()?u?.remove():u||p?.after(U(d,d.t("spoiler_guard_damaged"),m.startAnew,s))},f=null,w=()=>{f?.(),f=null},b=()=>{f||(f=j.listen(window,"je:spoiler-state-changed",()=>{if(!n()||d.pluginConfig?.SpoilerBlurEnabled!==!0){w();return}m.isLoadOk()&&(w(),i.forEach(E),c(!1))}))},a=0,l=()=>{let o=++a;w(),(async function(){try{if(await m.whenLoaded(),!n()||o!==a)return;if(!m.isLoadOk()){c(!0),b();return}i.forEach(E),c(!1)}catch(p){if(!n()||o!==a)return;console.warn(`${z} preference sync failed:`,p),c(!0),b()}})()};e.onClose?.(()=>{t.current()&&(f=null,j.reset())}),e.onHide?.(()=>{r?.(),t.current()&&(a++,w())}),e.onShowAgain?.(()=>{t.current()&&l()}),i.forEach(function(o){j.listen(o,"change",function(){_(),oe(o),e.resetAutoCloseTimer()})}),l()};})();
})();
