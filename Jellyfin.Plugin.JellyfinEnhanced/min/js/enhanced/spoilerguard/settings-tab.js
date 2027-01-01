(() => {
"use strict";(()=>{function S(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function C(e,t){return e[t]}var W=S("features/spoiler-guard/ownership"),P=C(W,"own");var Q=S("features/spoiler-guard/host"),L=C(Q,"spoilerHost");function b(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var $=6e3;function G(e,t,n=()=>{}){let r=new Map,d=0;function i(a){try{a()}catch(l){t(l)}}let c=({press:a})=>a.state!==void 0;function f({takeBack:a},{takeBack:l}){return()=>{i(a),i(l)}}function w(){r.clear(),d=0}async function v(a,l){for(;r.get(a)===l;){let[o]=l;if(!o){r.delete(a);return}let{press:p}=o,u=p.own?n(w):void 0;try{let g=await p.send();if(r.get(a)!==l)return;l.shift(),i(()=>{p.done?.(g)}),u?.()}catch(g){if(r.get(a)!==l)return;l.shift();let h=c(o)&&l.find(c);if(h){h.takeBack=f(h,o),u?.();continue}d=Date.now()+$,i(o.takeBack),i(()=>{let x=p.failed(g);x!==""&&u?.(Object(g)),x&&e(x)}),u?.()}}}return{press(a){let l=r.get(a.key),o=l??[],p=o.filter(c).pop();if(p&&p.press.state===a.state)return;let u={press:a,takeBack(){}};o.push(u),r.set(a.key,o);try{u.takeBack=a.show()}catch(g){throw o.pop(),l||r.delete(a.key),g}if(c(u)&&p&&p!==o[0]&&p===o[o.length-2]){o.splice(-2,1),u.takeBack=f(u,p);let g=o.slice(0,-1).filter(c).pop();g&&g.press.state===a.state&&(o.pop(),g.takeBack=f(u,g))}l||v(a.key,o)},unconfirmed:a=>r.get(a)?.filter(c).pop()?.press.state,busy:()=>r.size>0||Date.now()<d,forget:w}}function M(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:r,...d}=G(i=>{e.toast?.(b(i),$,{failed:!0})},i=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",i)},i=>e.stillSaving?.(i));return e.session?.onUserChange?.("answer-first",r),t.answerFirst={...d,press(i){e.session?.checkNow?.("answer-first"),n(i)}}}var V=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function y(){window.addEventListener("keydown",A,!0),window.addEventListener("keyup",T,!0)}function T(){window.removeEventListener("keydown",A,!0),window.removeEventListener("keyup",T,!0)}function A(e){if(!e.repeat){T();return}V(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var F=e=>e.getAttribute("aria-disabled")==="true";function X(e){F(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function E(e,t){e.addEventListener("click",X,!0),t?(e.setAttribute("aria-disabled","true"),y()):e.removeAttribute("aria-disabled")}var B="je-page-chrome-css",Y=`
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
`;function Z(){if(document.getElementById(B))return;let e=document.createElement("style");e.id=B,e.textContent=Y,document.head.appendChild(e)}function q(e,t,n=""){Z();let r=t?`<div><button type="button" ${n}>${b(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${b(e)}${r}</div>`}function R(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return n!==229&&(t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461)}var J='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',ee="[data-je-window]";function D(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(J)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function te(e,t){let n=document.activeElement,r=e.core?.ui?.isTvLayout?.()?D(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!r||(y(),(r??t).focus({preventScroll:!0}))}function N(e,t,n,r){let d=document.activeElement,i=e.core?.ui,c=window.location.href,f=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),f&&!t.hasAttribute("aria-label")&&(f.id||(f.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",f.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let w=l=>{if([...document.querySelectorAll(ee)].pop()!==t)return;if(R(l)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;l.preventDefault(),l.stopImmediatePropagation(),n(),i?.swallowTvBack?.();return}if(l.key!=="Tab")return;let o=D(t),p=o[0]??t,u=o[o.length-1]??t,g=document.activeElement,h=!t.contains(g),x=l.shiftKey?g===p||g===t||h?u:null:g===u||h?p:null;x&&(l.preventDefault(),x.focus())},v=()=>{window.location.href!==c&&n()};document.addEventListener("keydown",w,!0),window.addEventListener("popstate",v);let a=i?.windowStep?.(t,n);return te(e,t),l=>{document.removeEventListener("keydown",w,!0),window.removeEventListener("popstate",v),a?.(l),t.removeAttribute("data-je-window");let o=document.activeElement;if(o&&o!==document.body&&!t.contains(o))return;let p=d instanceof HTMLElement&&d!==document.body&&d.isConnected?d:r?.();p&&(y(),p.focus({preventScroll:!0}))}}var I=`.je-question {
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
`;var k=e=>(t,n)=>{let r=()=>{t.isConnected&&(t.remove(),d(),n())},d=N(e,t,r);return t.querySelector("button")?.focus(),r};function K(e,{text:t,accept:n},r=k(e)){return new Promise(d=>{let i=document.createElement("div"),c=document.createElement("div");i.className="je-question",c.className="je-question-box";let f=(u,g,h)=>Object.assign(document.createElement(u),{className:g,textContent:h}),w=f("div","je-question-answers",""),v=f("button","je-question-no",e.t("remove_confirm_cancel")),a=f("button","je-question-yes",n);v.type=a.type="button",w.append(v,a),c.append(f("h2","je-question-title",n),f("p","je-question-text",t),w),i.append(f("style","",I),c),document.body.appendChild(i);let l=!1,o=r(i,()=>{d(l)});v.addEventListener("click",o);let p=u=>u.detail<2;a.addEventListener("click",u=>{p(u)&&(l=!0,o())}),i.addEventListener("click",u=>{u.target===i&&p(u)&&o()})})}async function re(e,t,n=k(e),r=""){if(!await K(e,{text:`${r} ${e.t("start_anew_confirm")}`.trim(),accept:e.t("start_anew")},n))return!1;let d=await t();return d||e.toast?.(e.t("start_anew_failed"),5e3,{failed:!0}),d}function U(e,t,n,r){let d=document.createElement("div");d.className="je-damaged-list",d.innerHTML=q(t,e.t("start_anew")),d.querySelector("button")?.addEventListener("click",c=>{i(c.currentTarget)});async function i(c){await re(e,()=>(E(c,!0),n()),r),E(c,!1)}return d}var{JE:s,internal:m}=L(),j=P(s,"settings-tab",!1),z="\u{1FABC} Jellyfin Enhanced [SpoilerGuard]:",_={};s.session?.onUserChange("spoilerguard-wanted-prefs",()=>{_={}});var oe=P(s,"settings-saves",!1);function O(e){return e==="AutoEnableOnFirstPlay"?s.pluginConfig?.SpoilerAutoEnableOnFirstPlay===!0:e!=="SkipDisableConfirm"}function H(e){let t=e.dataset.pref;if(!t)return;let n={...m.getUserPrefs(),..._}[t];e.checked=n??O(t)}m.paintPrefs=()=>{document.querySelectorAll('input[id^="sbPref"][data-pref]').forEach(H)};function ie(e){let t=e.dataset.pref;if(!t)return;let n=t!=="SkipDisableConfirm"&&e.checked===O(t)?null:e.checked,r=oe.lease(),d=M(s);d.press({key:"spoiler-prefs",own:!0,state:JSON.stringify(Object.entries({...m.getUserPrefs(),..._,[t]:n}).sort()),show(){let i=t in _,c=_[t];return _[t]=n,()=>{i?_[t]=c:delete _[t],d.unconfirmed("spoiler-prefs")===void 0&&(_={}),document.querySelectorAll(`input[id^="sbPref"][data-pref="${t}"]`).forEach(H)}},async send(){if(m.isStateLoaded()||await m.whenLoaded(),r.check(),!m.isLoadOk())throw new Error("Initial Spoiler Guard load failed; refusing to overwrite preferences.");await m.setUserPrefs({...m.getUserPrefs(),..._})},done(){d.unconfirmed("spoiler-prefs")===void 0&&(_={})},failed(i){return console.error(`${z} preference save failed:`,i),s.t("spoiler_blur_error_toast")}})}m.buildSettingsHtml=function(e){if(s.pluginConfig?.SpoilerBlurEnabled!==!0)return"";let t={...m.getUserPrefs(),..._},n={seriesOverview:s.pluginConfig.SpoilerStripSeriesOverview!==!1,overview:s.pluginConfig.SpoilerStripOverview!==!1,tags:s.pluginConfig.SpoilerStripTags!==!1,chapters:s.pluginConfig.SpoilerStripChapters!==!1,taglines:s.pluginConfig.SpoilerStripTaglines!==!1,ratings:s.pluginConfig.SpoilerStripRatings!==!1,premiereDate:s.pluginConfig.SpoilerStripPremiereDate!==!1,replaceTitle:s.pluginConfig.SpoilerReplaceTitle!==!1,cast:s.pluginConfig.SpoilerStripCast!==!1,reviews:s.pluginConfig.SpoilerStripReviews!==!1,trickplay:s.pluginConfig.SpoilerBlurTrickplay!==!1,seasonPosters:s.pluginConfig.SpoilerKeepSeasonPosters!==!0,advanced:s.pluginConfig.SpoilerAdvancedMode===!0},r=(d,i,c,f,w)=>w?`
            <div style="margin-bottom:8px;padding:12px;background:${e.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${d}" ${t[i]??O(i)?"checked":""} data-pref="${i}" style="width:16px;height:16px;accent-color:${e.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${b(s.t(c))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${b(s.t(f))}</div></div>
                </label>
            </div>`:"";return`
            <section class="je-pane" data-pane="spoiler-guard">
                <h3 class="je-pane-title">${s.icon(s.IconName.BLUR_ON)} ${b(s.t("panel_settings_spoiler_guard"))}</h3>
                <div style="padding:0 16px 16px 16px;">
                    ${r("sbPrefEnabled","Enabled","panel_settings_spoiler_guard_enabled","panel_settings_spoiler_guard_enabled_desc",!0)}
                    ${r("sbPrefAutoEnableOnFirstPlay","AutoEnableOnFirstPlay","panel_settings_spoiler_guard_first_play","panel_settings_spoiler_guard_first_play_desc",s.pluginConfig.SpoilerAutoEnableSeries!==!1)}
                    <div style="font-weight:500;font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:8px;padding-left:4px;">${b(s.t("panel_settings_spoiler_guard_overrides_section"))}</div>
                    ${r("sbPrefHideSeriesOverview","HideSeriesDescriptions","panel_settings_spoiler_guard_override_series_overview","panel_settings_spoiler_guard_override_series_overview_desc",n.seriesOverview)}
                    ${r("sbPrefHideOverview","HideEpisodeDescriptions","panel_settings_spoiler_guard_override_overview","panel_settings_spoiler_guard_override_overview_desc",n.overview)}
                    ${r("sbPrefReplaceTitle","ReplaceEpisodeTitles","panel_settings_spoiler_guard_override_titles","panel_settings_spoiler_guard_override_titles_desc",n.replaceTitle)}
                    ${r("sbPrefHideChapters","HideChapterNames","panel_settings_spoiler_guard_override_chapters","panel_settings_spoiler_guard_override_chapters_desc",n.chapters)}
                    ${r("sbPrefHideCast","HideCast","panel_settings_spoiler_guard_override_cast","panel_settings_spoiler_guard_override_cast_desc",n.cast)}
                    ${r("sbPrefHideRatings","HideRatings","panel_settings_spoiler_guard_override_ratings","panel_settings_spoiler_guard_override_ratings_desc",n.ratings)}
                    ${r("sbPrefHideAirDate","HideAirDate","panel_settings_spoiler_guard_override_air_date","panel_settings_spoiler_guard_override_air_date_desc",n.premiereDate)}
                    ${r("sbPrefHideTaglines","HideTaglines","panel_settings_spoiler_guard_override_taglines","panel_settings_spoiler_guard_override_taglines_desc",n.taglines)}
                    ${r("sbPrefHideEpisodeThumbnails","HideEpisodeThumbnails","panel_settings_spoiler_guard_override_episode_thumbnails","panel_settings_spoiler_guard_override_episode_thumbnails_desc",s.pluginConfig.SpoilerKeepEpisodeThumbnails!==!0)}
                    ${r("sbPrefHideTags","HideTags","panel_settings_spoiler_guard_override_tags","panel_settings_spoiler_guard_override_tags_desc",n.tags)}
                    ${r("sbPrefHideSeasonPosters","HideSeasonPosters","panel_settings_spoiler_guard_override_season_posters","panel_settings_spoiler_guard_override_season_posters_desc",n.seasonPosters)}
                    ${r("sbPrefHideReviews","HideReviews","panel_settings_spoiler_guard_override_reviews","panel_settings_spoiler_guard_override_reviews_desc",n.reviews)}
                    ${r("sbPrefHideTrickplay","HideTrickplay","panel_settings_spoiler_guard_override_trickplay","panel_settings_spoiler_guard_override_trickplay_desc",n.trickplay)}
                    ${r("sbPrefUseAdvancedCategories","UseAdvancedCategories","panel_settings_spoiler_guard_override_advanced","panel_settings_spoiler_guard_override_advanced_desc",n.advanced)}
                    <div style="margin-top:12px;padding:12px;background:${e.presetBoxBackground};border-radius:6px;border-left:3px solid ${e.toggleAccentColor};">
                        <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                            <input type="checkbox" id="sbPrefSkipDisableConfirm" ${t.SkipDisableConfirm?"checked":""} data-pref="SkipDisableConfirm" style="width:16px;height:16px;accent-color:${e.toggleAccentColor};cursor:pointer;">
                            <div><div style="font-weight:500;font-size:13px;">${b(s.t("panel_settings_spoiler_guard_skip_confirm"))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${b(s.t("panel_settings_spoiler_guard_skip_confirm_desc"))}</div></div>
                        </label>
                    </div>
                </div>
            </section>`};m.wireSettings=function(e){if(j.reset(),s.pluginConfig?.SpoilerBlurEnabled!==!0)return;let t=j.lease(),n=()=>t.current()&&e.help.isConnected,r=Array.from(e.help.querySelectorAll('input[type="checkbox"][id^="sbPref"][data-pref]'));if(r.length===0)return;let d,i=(o,p)=>(e.help.append(o),d=k(s)(o,p)),c=o=>{r.forEach(g=>{g.disabled=o});let p=e.help.querySelector('[data-pane="spoiler-guard"] .je-pane-title'),u=e.help.querySelector(".je-damaged-list");!o||!m.isDamaged()?u?.remove():u||p?.after(U(s,s.t("spoiler_guard_damaged"),m.startAnew,i))},f=null,w=()=>{f?.(),f=null},v=()=>{f||(f=j.listen(window,"je:spoiler-state-changed",()=>{if(!n()||s.pluginConfig?.SpoilerBlurEnabled!==!0){w();return}m.isLoadOk()&&(w(),r.forEach(H),c(!1))}))},a=0,l=()=>{let o=++a;w(),(async function(){try{if(await m.whenLoaded(),!n()||o!==a)return;if(!m.isLoadOk()){c(!0),v();return}r.forEach(H),c(!1)}catch(p){if(!n()||o!==a)return;console.warn(`${z} preference sync failed:`,p),c(!0),v()}})()};e.onClose?.(()=>{t.current()&&(f=null,j.reset())}),e.onHide?.(()=>{d?.(),t.current()&&(a++,w())}),e.onShowAgain?.(()=>{t.current()&&l()}),r.forEach(function(o){j.listen(o,"change",function(){y(),ie(o),e.resetAutoCloseTimer()})}),l()};})();
})();
