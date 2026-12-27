(() => {
"use strict";(()=>{function j(e){let t=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!t)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return t}function C(e,t){return e[t]}var K=j("features/spoiler-guard/ownership"),E=C(K,"own");var W=j("features/spoiler-guard/host"),L=C(W,"spoilerHost");function v(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var O=6e3;function Q(e,t,n=()=>{}){let i=new Map,r=0;function a(o){try{o()}catch(l){t(l)}}let p=({press:o})=>o.state!==void 0;function u({takeBack:o},{takeBack:l}){return()=>{a(o),a(l)}}function m(){i.clear(),r=0}async function b(o,l){for(;i.get(o)===l;){let[s]=l;if(!s){i.delete(o);return}let{press:f}=s,c=f.own?n(m):void 0;try{let g=await f.send();if(i.get(o)!==l)return;l.shift(),a(()=>{f.done?.(g)}),c?.()}catch(g){if(i.get(o)!==l)return;l.shift();let _=p(s)&&l.find(p);if(_){_.takeBack=u(_,s),c?.();continue}r=Date.now()+O,a(s.takeBack),a(()=>{let H=f.failed(g);H!==""&&c?.(Object(g)),H&&e(H)}),c?.()}}}return{press(o){let l=i.get(o.key),s=l??[],f=s.filter(p).pop();if(f&&f.press.state===o.state)return;let c={press:o,takeBack(){}};s.push(c),i.set(o.key,s);try{c.takeBack=o.show()}catch(g){throw s.pop(),l||i.delete(o.key),g}if(p(c)&&f&&f!==s[0]&&f===s[s.length-2]){s.splice(-2,1),c.takeBack=u(c,f);let g=s.slice(0,-1).filter(p).pop();g&&g.press.state===o.state&&(s.pop(),g.takeBack=u(c,g))}l||b(o.key,s)},unconfirmed:o=>i.get(o)?.filter(p).pop()?.press.state,busy:()=>i.size>0||Date.now()<r,forget:m}}function $(e){let t=e.core??(e.core={});if(t.answerFirst)return t.answerFirst;let{press:n,forget:i,...r}=Q(a=>{e.toast?.(v(a),O,{failed:!0})},a=>{console.error("\u{1FABC} Jellyfin Enhanced: after a press:",a)},a=>e.stillSaving?.(a));return e.session?.onUserChange?.("answer-first",i),t.answerFirst={...r,press(a){e.session?.checkNow?.("answer-first"),n(a)}}}var G=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function x(){window.addEventListener("keydown",M,!0),window.addEventListener("keyup",P,!0)}function P(){window.removeEventListener("keydown",M,!0),window.removeEventListener("keyup",P,!0)}function M(e){if(!e.repeat){P();return}G(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var A=e=>e.getAttribute("aria-disabled")==="true";function V(e){A(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function S(e,t){e.addEventListener("click",V,!0),t?(e.setAttribute("aria-disabled","true"),x()):e.removeAttribute("aria-disabled")}var B="je-page-chrome-css",X=`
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
`;function Y(){if(document.getElementById(B))return;let e=document.createElement("style");e.id=B,e.textContent=X,document.head.appendChild(e)}function F(e,t,n=""){Y();let i=t?`<div><button type="button" ${n}>${v(t)}</button></div>`:"";return`<div class="je-page-state" role="alert">${v(e)}${i}</div>`}function R(e){let t="key"in e?e.key:void 0,n="keyCode"in e?e.keyCode:void 0;return t==="Escape"||t==="BrowserBack"||t==="GoBack"||n===27||n===10009||n===461}var Z='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]',J="[data-je-window]";function q(e){let t=document.body.getClientRects().length>0;return[...e.querySelectorAll(Z)].filter(n=>n.tabIndex>=0&&(!t||n.getClientRects().length>0))}function ee(e,t){let n=document.activeElement,i=e.core?.ui?.isTvLayout?.()?q(t)[0]:void 0;n!==t&&t.contains(n)||n===t&&!i||(x(),(i??t).focus({preventScroll:!0}))}function D(e,t,n,i){let r=document.activeElement,a=e.core?.ui,p=window.location.href,u=t.querySelector("h1, h2, h3");t.setAttribute("role","dialog"),t.setAttribute("aria-modal","true"),t.setAttribute("data-je-window",""),t.setAttribute("data-je-own-keys",""),u&&!t.hasAttribute("aria-label")&&(u.id||(u.id=`je-window-title-${Math.random().toString(36).slice(2)}`),t.setAttribute("aria-labelledby",u.id)),t.classList.add("focuscontainer"),t.tabIndex=-1,t.style.outline="none";let m=o=>{if([...document.querySelectorAll(J)].pop()!==t)return;if(R(o)){if(document.activeElement?.matches('[role="combobox"][aria-expanded="true"]'))return;o.preventDefault(),o.stopImmediatePropagation(),n(),a?.swallowTvBack?.();return}if(o.key!=="Tab")return;let l=q(t),s=l[0]??t,f=l[l.length-1]??t,c=document.activeElement,g=!t.contains(c),_=o.shiftKey?c===s||c===t||g?f:null:c===f||g?s:null;_&&(o.preventDefault(),_.focus())},b=()=>{window.location.href!==p&&n()};return document.addEventListener("keydown",m,!0),window.addEventListener("popstate",b),ee(e,t),()=>{document.removeEventListener("keydown",m,!0),window.removeEventListener("popstate",b),t.removeAttribute("data-je-window");let o=document.activeElement;if(o&&o!==document.body&&!t.contains(o))return;let l=r instanceof HTMLElement&&r!==document.body&&r.isConnected?r:i?.();l&&(x(),l.focus({preventScroll:!0}))}}var N=`.je-question {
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
`;var y=e=>(t,n)=>{let i=()=>{t.isConnected&&(t.remove(),r(),n())},r=D(e,t,i);return t.querySelector("button")?.focus(),i};function I(e,{text:t,accept:n},i=y(e)){return new Promise(r=>{let a=document.createElement("div"),p=document.createElement("div");a.className="je-question",p.className="je-question-box";let u=(c,g,_)=>Object.assign(document.createElement(c),{className:g,textContent:_}),m=u("div","je-question-answers",""),b=u("button","je-question-no",e.t("remove_confirm_cancel")),o=u("button","je-question-yes",n);b.type=o.type="button",m.append(b,o),p.append(u("h2","je-question-title",n),u("p","je-question-text",t),m),a.append(u("style","",N),p),document.body.appendChild(a);let l=!1,s=i(a,()=>{r(l)});b.addEventListener("click",s);let f=c=>c.detail<2;o.addEventListener("click",c=>{f(c)&&(l=!0,s())}),a.addEventListener("click",c=>{c.target===a&&f(c)&&s()})})}async function ne(e,t,n=y(e),i=""){if(!await I(e,{text:`${i} ${e.t("start_anew_confirm")}`.trim(),accept:e.t("start_anew")},n))return!1;let r=await t();return r||e.toast?.(e.t("start_anew_failed"),5e3,{failed:!0}),r}function U(e,t,n,i){let r=document.createElement("div");r.className="je-damaged-list",r.innerHTML=F(t,e.t("start_anew")),r.querySelector("button")?.addEventListener("click",p=>{a(p.currentTarget)});async function a(p){await ne(e,()=>(S(p,!0),n()),i),S(p,!1)}return r}var{JE:d,internal:w}=L(),k=E(d,"settings-tab",!1),z="\u{1FABC} Jellyfin Enhanced [SpoilerGuard]:",h={};d.session?.onUserChange("spoilerguard-wanted-prefs",()=>{h={}});var re=E(d,"settings-saves",!1);function T(e){let t=e.dataset.pref;if(!t)return;let n={...w.getUserPrefs(),...h}[t];e.checked=t==="SkipDisableConfirm"?!!n:n!==!1}function oe(e){let t=e.dataset.pref;if(!t)return;let n=t==="SkipDisableConfirm"?e.checked:e.checked?null:!1,i=re.lease(),r=$(d);r.press({key:"spoiler-prefs",own:!0,state:JSON.stringify(Object.entries({...w.getUserPrefs(),...h,[t]:n}).sort()),show(){let a=t in h,p=h[t];return h[t]=n,()=>{a?h[t]=p:delete h[t],r.unconfirmed("spoiler-prefs")===void 0&&(h={}),document.querySelectorAll(`input[id^="sbPref"][data-pref="${t}"]`).forEach(T)}},async send(){if(w.isStateLoaded()||await w.whenLoaded(),i.check(),!w.isLoadOk())throw new Error("Initial Spoiler Guard load failed; refusing to overwrite preferences.");await w.setUserPrefs({...w.getUserPrefs(),...h})},done(){r.unconfirmed("spoiler-prefs")===void 0&&(h={})},failed(a){return console.error(`${z} preference save failed:`,a),d.t("spoiler_blur_error_toast")}})}w.buildSettingsHtml=function(e){if(d.pluginConfig?.SpoilerBlurEnabled!==!0)return"";let t={...w.getUserPrefs(),...h},n={seriesOverview:d.pluginConfig.SpoilerStripSeriesOverview!==!1,overview:d.pluginConfig.SpoilerStripOverview!==!1,tags:d.pluginConfig.SpoilerStripTags!==!1,chapters:d.pluginConfig.SpoilerStripChapters!==!1,taglines:d.pluginConfig.SpoilerStripTaglines!==!1,ratings:d.pluginConfig.SpoilerStripRatings!==!1,premiereDate:d.pluginConfig.SpoilerStripPremiereDate!==!1,replaceTitle:d.pluginConfig.SpoilerReplaceTitle!==!1,cast:d.pluginConfig.SpoilerStripCast!==!1,reviews:d.pluginConfig.SpoilerStripReviews!==!1,trickplay:d.pluginConfig.SpoilerBlurTrickplay!==!1,seasonPosters:d.pluginConfig.SpoilerKeepSeasonPosters!==!0,advanced:d.pluginConfig.SpoilerAdvancedMode===!0},i=a=>a===!1?"":"checked",r=(a,p,u,m,b)=>b?`
            <div style="margin-bottom:8px;padding:12px;background:${e.presetBoxBackground};border-radius:6px;border-left:3px solid rgba(255,255,255,0.15);">
                <label style="display:flex;align-items:center;gap:12px;cursor:pointer;">
                    <input type="checkbox" id="${a}" ${i(t[p])} data-pref="${p}" style="width:16px;height:16px;accent-color:${e.toggleAccentColor};cursor:pointer;">
                    <div><div style="font-weight:500;font-size:13px;">${v(d.t(u))}</div><div style="font-size:11px;color:rgba(255,255,255,0.5);margin-top:1px;">${v(d.t(m))}</div></div>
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
            </section>`};w.wireSettings=function(e){if(k.reset(),d.pluginConfig?.SpoilerBlurEnabled!==!0)return;let t=k.lease(),n=()=>t.current()&&e.help.isConnected,i=Array.from(e.help.querySelectorAll('input[type="checkbox"][id^="sbPref"][data-pref]'));if(i.length===0)return;let r,a=(s,f)=>(e.help.append(s),r=y(d)(s,f)),p=s=>{i.forEach(g=>{g.disabled=s});let f=e.help.querySelector('[data-pane="spoiler-guard"] .je-pane-title'),c=e.help.querySelector(".je-damaged-list");!s||!w.isDamaged()?c?.remove():c||f?.after(U(d,d.t("spoiler_guard_damaged"),w.startAnew,a))},u=null,m=()=>{u?.(),u=null},b=()=>{u||(u=k.listen(window,"je:spoiler-state-changed",()=>{if(!n()||d.pluginConfig?.SpoilerBlurEnabled!==!0){m();return}w.isLoadOk()&&(m(),i.forEach(T),p(!1))}))},o=0,l=()=>{let s=++o;m(),(async function(){try{if(await w.whenLoaded(),!n()||s!==o)return;if(!w.isLoadOk()){p(!0),b();return}i.forEach(T),p(!1)}catch(f){if(!n()||s!==o)return;console.warn(`${z} preference sync failed:`,f),p(!0),b()}})()};e.onClose?.(()=>{t.current()&&(u=null,k.reset())}),e.onHide?.(()=>{r?.(),t.current()&&(o++,m())}),e.onShowAgain?.(()=>{t.current()&&l()}),i.forEach(function(s){k.listen(s,"change",function(){x(),oe(s),e.resetAutoCloseTimer()})}),l()};})();
})();
