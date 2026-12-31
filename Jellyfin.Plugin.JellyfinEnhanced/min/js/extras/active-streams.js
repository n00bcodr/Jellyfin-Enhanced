(() => {
"use strict";(()=>{function Ie(e,n,s){let o=n.core?.featureContext;if(typeof o!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return o(e,n,s)}function Le(e,n){return Ie("chrome",e,{facades:n})}function Me(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize before chrome modules");return e.JellyfinEnhanced}function Pe(){return window.ApiClient}function X(e){return typeof e=="string"&&e.length>0?e:null}function mt(e){let n=null,s=null;try{n=X(e?.getCurrentUserId?.())}catch{}try{let o=e?.serverId;s=X(typeof o=="function"?o.call(e):o)||X(e?._serverInfo?.Id)}catch{}return{userId:n,serverId:s}}function Be(e,n){let s=mt(n),o=null;try{o=typeof e?.getEpoch=="function"?e.getEpoch():null}catch{o=null}let g=C=>{try{return X(C())}catch{return null}},f=g(()=>n?.accessToken?.()),b=g(()=>n?.getUrl?.("/"));return{userId:s.userId,serverId:s.serverId,epoch:o,client:n,credentialsCurrent:()=>g(()=>n?.accessToken?.())===f&&g(()=>n?.getUrl?.("/"))===b}}function Ae(e,n){return e.client===n.client&&e.credentialsCurrent()&&n.credentialsCurrent()&&e.userId===n.userId&&e.serverId===n.serverId&&e.epoch===n.epoch}var ft=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function D(){window.addEventListener("keydown",He,!0),window.addEventListener("keyup",ae,!0)}function ae(){window.removeEventListener("keydown",He,!0),window.removeEventListener("keyup",ae,!0)}function He(e){if(!e.repeat){ae();return}ft(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var _e=`
#je-active-streams {
  position: relative;
  overflow: visible;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
}
#je-active-streams.je-as-in-osd {
  width: 48px;
  height: 48px;
  color: inherit;
  background: none;
  border: 0;
  cursor: pointer;
}
#je-active-streams .je-as-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
  transition: color 0.3s;
}
#je-active-streams .je-as-sup {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 12px;
  padding: 0;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.15px;
  pointer-events: none;
  text-align: center;
  white-space: nowrap;
  transition: color 0.3s;
}
#je-active-streams .je-as-sup:empty { display: none; }
#je-active-streams.je-as-active .je-as-icon,
#je-active-streams.je-as-active .je-as-sup { color: var(--je-as-accent, #00a4dc); }
#je-active-streams.je-as-err .je-as-icon   { color: #b91c1c; }
#je-active-streams.je-as-err .je-as-sup    { color: #991b1b; }


#je-active-streams-panel {
  position: fixed;
  right: 12px;
  width: 360px;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 72px);
  overflow-y: auto;
  background: rgba(18,18,18,0.97);
  border: 1px solid rgba(255,255,255,0.12);
  border-radius: 10px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.7);
  z-index: 9999;
  padding: 12px;
  display: none;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
}
#je-active-streams-panel.je-as-panel-open { display: flex; }
#je-active-streams-panel:focus { outline: none; }
[dir="rtl"] #je-active-streams-panel { right: auto; left: 12px; }

.je-as-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
}
.je-as-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: rgba(255,255,255,0.85);
  letter-spacing: 0.3px;
}
.je-as-panel-close {
  background: none;
  border: none;
  color: rgba(255,255,255,0.4);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 0;
  display: flex;
  align-items: center;
}
.je-as-panel-close:hover { color: rgba(255,255,255,0.8); }
.je-as-panel-empty {
  font-size: 13px;
  color: rgba(255,255,255,0.35);
  text-align: center;
  padding: 20px 0;
}


.je-as-card {
  background: rgba(255,255,255,0.07);
  border: 1px solid rgba(255,255,255,0.1);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.je-as-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.je-as-card-info { flex: 1; min-width: 0; }
.je-as-card-title {
  font-size: 13px;
  font-weight: 600;
  color: rgba(255,255,255,0.9);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.je-as-card-subtitle {
  font-size: 11px;
  color: rgba(255,255,255,0.45);
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.je-as-state {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 4px;
  flex-shrink: 0;
  letter-spacing: 0.4px;
  text-transform: uppercase;
}
.je-as-state-playing { background: rgba(29,78,216,0.25); color: #93c5fd; }
.je-as-state-paused  { background: rgba(255,255,255,0.08); color: rgba(255,255,255,0.4); }


.je-as-progress-row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.je-as-progress-bar {
  flex: 1;
  height: 6px;
  background: rgba(255,255,255,0.1);
  border-radius: 3px;
  overflow: hidden;
}
.je-as-progress-fill {
  position: relative;
  z-index: 1;
  height: 100%;
  background: var(--je-as-accent, #00a4dc);
  forced-color-adjust: none;
  border-radius: 3px;
  transition: width 0.4s;
}
.je-as-progress-time {
  font-size: 10px;
  color: rgba(255,255,255,0.35);
  white-space: nowrap;
}


.je-as-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
}
.je-as-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
  letter-spacing: 0.3px;
}
.je-as-badge-direct    { background: rgba(16,185,129,0.15); color: #6ee7b7; }
.je-as-badge-stream    { background: rgba(56,189,248,0.15); color: #7dd3fc; }
.je-as-badge-transcode { background: rgba(245,158,11,0.15); color: #fcd34d; }
.je-as-badge-neutral   { background: rgba(255,255,255,0.07); color: rgba(255,255,255,0.45); }
.je-as-badge-reason    { background: rgba(239,68,68,0.12); color: #fca5a5; font-style: italic; }


.je-as-user {
  font-size: 11px;
  color: rgba(255,255,255,0.35);
  display: flex;
  align-items: center;
  gap: 4px;
}
.je-as-user .material-icons { font-size: 13px; opacity: 0.5; }
.je-as-avatar {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
}


@keyframes je-as-fadein {
  from { opacity: 0; transform: translateY(-6px); }
  to   { opacity: 1; transform: translateY(0); }
}
#je-active-streams-panel.je-as-panel-open {
  animation: je-as-fadein 150ms ease forwards;
}

@media (max-width: 400px) {
  #je-active-streams-panel {
    right: 8px;
    left: 8px;
    width: auto;
  }
}


.je-as-card-with-poster {
  flex-direction: row !important;
  align-items: flex-start;
  gap: 10px !important;
}
.je-as-poster {
  width: 40px;
  height: 60px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
  background: rgba(255,255,255,0.06);
}
.je-as-poster-placeholder {
  width: 40px;
  height: 60px;
  border-radius: 4px;
  background: rgba(255,255,255,0.06);
  flex-shrink: 0;
}
.je-as-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }


.je-as-card-title-link {
  cursor: pointer;
  text-decoration: none;
  color: inherit;
}
.je-as-card-title-link:hover { text-decoration: underline; }


.je-as-progress-bar { position: relative; }
.je-as-transcode-fill {
  position: absolute;
  top: 0; left: 0;
  z-index: 0;
  height: 100%;
  background: rgba(245,158,11,0.8);
  border-radius: 3px;
  transition: width 0.4s;
}


.je-as-panel-footer {
  font-size: 10px;
  color: rgba(255,255,255,0.45);
  text-align: right;
  padding-top: 6px;
  border-top: 1px solid rgba(255,255,255,0.08);
  margin-top: 2px;
}


.je-as-refresh-btn {
  background: none;
  border: none;
  color: rgba(255,255,255,0.4);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 0;
  display: flex;
  align-items: center;
  margin-right: 4px;
  transition: color 0.2s;
}
.je-as-refresh-btn:hover { color: rgba(255,255,255,0.8); }
.je-as-refresh-btn.je-as-refreshing { animation: je-as-spin 0.6s linear; }
@keyframes je-as-spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}


.je-as-broadcast-btn {
  background: none;
  border: none;
  color: rgba(255,255,255,0.4);
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 0;
  display: flex;
  align-items: center;
  margin-right: 4px;
  transition: color 0.2s;
}
.je-as-broadcast-btn:hover { color: var(--je-as-accent, #00a4dc); }
.je-as-broadcast-btn.je-as-broadcast-active { color: var(--je-as-accent, #00a4dc); }


.je-as-broadcast-form {
  display: none;
  flex-direction: column;
  gap: 6px;
  padding: 10px 0 4px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
  animation: je-as-fadein 150ms ease forwards;
}
.je-as-broadcast-form.je-as-broadcast-form-open {
  display: flex;
}
.je-as-broadcast-input,
.je-as-broadcast-textarea {
  background: rgba(255,255,255,0.07);
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 6px;
  color: #fff;
  padding: 8px 10px;
  font-size: 12px;
  font-family: inherit;
  outline: none;
  width: 100%;
  box-sizing: border-box;
  transition: border-color 0.2s;
}
.je-as-broadcast-input:focus,
.je-as-broadcast-textarea:focus {
  border-color: var(--je-as-accent, #00a4dc);
}
.je-as-broadcast-input::placeholder,
.je-as-broadcast-textarea::placeholder {
  color: rgba(255,255,255,0.3);
  font-style: italic;
}
.je-as-broadcast-textarea {
  resize: vertical;
  min-height: 72px;
}
.je-as-broadcast-field-label {
  font-size: 11px;
  font-weight: 600;
  color: rgba(255,255,255,0.65);
  letter-spacing: 0.3px;
  text-transform: uppercase;
  margin-bottom: 2px;
}

.je-as-broadcast-timeout-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.je-as-broadcast-timeout-label {
  font-size: 11px;
  color: rgba(255,255,255,0.45);
  white-space: nowrap;
}
.je-as-broadcast-timeout-input {
  background: rgba(255,255,255,0.07);
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 6px;
  color: #fff;
  padding: 6px 8px;
  font-size: 12px;
  font-family: inherit;
  outline: none;
  width: 72px;
  box-sizing: border-box;
  transition: border-color 0.2s;
}
.je-as-broadcast-timeout-input:focus {
  border-color: var(--je-as-accent, #00a4dc);
}
.je-as-broadcast-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.je-as-broadcast-send {
  background: var(--je-as-accent, #00a4dc);
  border: none;
  border-radius: 6px;
  color: #fff;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  padding: 6px 14px;
  transition: opacity 0.2s;
}
.je-as-broadcast-send:hover { opacity: 0.85; }
.je-as-broadcast-send[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }
.je-as-broadcast-cancel {
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.15);
  border-radius: 6px;
  color: rgba(255,255,255,0.7);
  cursor: pointer;
  font-size: 12px;
  padding: 6px 12px;
  transition: background 0.2s;
}
.je-as-broadcast-cancel:hover { background: rgba(255,255,255,0.14); }
.je-as-broadcast-result {
  font-size: 11px;
  padding: 5px 8px;
  border-radius: 5px;
  display: none;
}
.je-as-broadcast-result.je-as-broadcast-ok {
  display: block;
  background: rgba(16,185,129,0.15);
  color: #6ee7b7;
}
.je-as-broadcast-result.je-as-broadcast-err {
  display: block;
  background: rgba(239,68,68,0.12);
  color: #fca5a5;
}
.je-as-broadcast-field-note {
  font-size: 10px;
  color: rgba(255,193,7,0.8);
  line-height: 1.4;
  padding: 3px 0 1px;
}`;var Re=_e;function Ne(e,n){let o=document.createElement.call(document,e,n);return o.getAttribute("is")!==n&&o.setAttribute("is",n),o}function Oe(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return e.JellyfinEnhanced}var ie=()=>Oe().core?.mediaLanguage?.dateLocale?.();var Fe=(e,n)=>document.getElementById(n)??e.headerActions?.find?.(n)??null;var se=e=>e.getAttribute("aria-disabled")==="true";function bt(e){se(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function le(e,n){e.addEventListener("click",bt,!0),n?(e.setAttribute("aria-disabled","true"),D()):e.removeAttribute("aria-disabled")}function Ue(e,n,s=new Map){let o=new Map;for(let b of n){let C=b.key;for(;o.has(C);)C+="+";let w=s.get(C);w&&b.touch?.(w),o.set(C,w??b.make())}let g=new Set(o.values());for(let b of[...e.childNodes])g.has(b)||b.remove();let f=e.firstChild;for(let b of g)b===f?f=f.nextSibling:e.insertBefore(b,f);return o}function de(e,n){e&&e.textContent!==n&&(e.textContent=n)}var ht='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';function yt(e){let n=document.body.getClientRects().length>0;return[...e.querySelectorAll(ht)].filter(s=>s.tabIndex>=0&&(!n||s.getClientRects().length>0))}function Z(e,n){let s=document.activeElement,o=e.core?.ui?.isTvLayout?.()?yt(n)[0]:void 0;s!==n&&n.contains(s)||s===n&&!o||(D(),(o??n).focus({preventScroll:!0}))}function De(e){let n=window,s=n.Emby?.Page,o=s?.lastPath??"";o.startsWith("/details?")&&new URLSearchParams(o.slice(9)).get("id")===e&&o!==window.location.hash.slice(1)?window.location.hash=`#!${o}`:s?.showItem?.(e)}var qe='.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';function ce(e){if(!e)return"0:00";let n=Math.floor(e/1e7),s=Math.floor(n/3600),o=Math.floor(n%3600/60),g=n%60;return s>0?`${s}:${String(o).padStart(2,"0")}:${String(g).padStart(2,"0")}`:`${o}:${String(g).padStart(2,"0")}`}var $e=e=>{let n=Math.round(e/1e3);return n>=1e3?`${(n/1e3).toFixed(1)} Mbps`:`${n} kbps`};function ze(e,n){let s=[],o=e.TranscodingInfo,g=e.PlayState||{};if(o&&o.IsVideoDirect===!1)s.push({label:n("pi_transcoding"),cls:"je-as-badge-transcode"}),o.VideoCodec&&s.push({label:o.VideoCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.AudioCodec&&s.push({label:o.AudioCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.Bitrate&&s.push({label:$e(o.Bitrate),cls:"je-as-badge-neutral"}),o.Width&&o.Height&&s.push({label:`${o.Width}\xD7${o.Height}`,cls:"je-as-badge-neutral"}),o.Framerate&&s.push({label:`${Math.round(o.Framerate)}fps`,cls:"je-as-badge-neutral"});else{g.PlayMethod==="DirectStream"?s.push({label:n("activity_direct_stream"),cls:"je-as-badge-stream"}):s.push({label:n("activity_direct_play"),cls:"je-as-badge-direct"});let f=e.NowPlayingItem?.MediaStreams?.find(b=>b.Type==="Video");f?.Codec&&s.push({label:f.Codec.toUpperCase(),cls:"je-as-badge-neutral"}),f?.BitRate&&s.push({label:$e(f.BitRate),cls:"je-as-badge-neutral"})}if(g.PlayMethod==="Transcode"&&o?.TranscodeReasons?.length){let f=e.NowPlayingItem?.MediaStreams||[];for(let b of o.TranscodeReasons){s.push({label:b.replace(/([A-Z])/g," $1").trim(),cls:"je-as-badge-reason"});let C=b==="AudioCodecNotSupported"?[f.find(M=>M.Type==="Audio")?.Codec,o.AudioCodec]:b==="VideoCodecNotSupported"?[f.find(M=>M.Type==="Video")?.Codec,o.VideoCodec]:null,[w,L]=C??[];w&&L&&w.toLowerCase()!==L.toLowerCase()&&s.push({label:`${w.toUpperCase()} \u2192 ${L.toUpperCase()}`,cls:"je-as-badge-reason"})}}return s}function Ke(e,n){let s=e.filter(f=>f.NowPlayingItem&&!f.PlayState?.IsPaused),o=e.filter(f=>f.NowPlayingItem&&f.PlayState?.IsPaused),g=s.length+o.length;return g===0?{icon:"play_circle",sup:"",active:!1,title:n("active_streams_none")}:s.length===0?{icon:"pause_circle",sup:`${g}`,active:!0,title:n("active_streams_all_paused",{count:g})}:g===1?{icon:"person",sup:"1",active:!0,title:ue(n("active_streams_count"),1)}:{icon:"group",sup:`${g}`,active:!0,title:o.length?n("active_streams_playing_paused",{playing:s.length,paused:o.length}):n("active_streams_all_playing",{count:s.length})}}function ue(e,n){let s=e.split("|"),o=s[0]||"{count} Active Stream",g=s[1]||s[0]||"{count} Active Streams";return(n===1?o:g).replace("{count}",String(n))}var xt='[role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="textbox"], [role="searchbox"]';function We(e=document.activeElement){return["INPUT","TEXTAREA","SELECT"].includes(e?.tagName??"")||e instanceof HTMLElement&&e.isContentEditable||!!e?.closest(xt)}var Q="\u{1FABC} Jellyfin Enhanced:",vt=5e3,wt=15e3,Ve=2e3,jt=`${qe}, .MuiModal-root`,Et=e=>[...document.querySelectorAll(jt)].some(n=>{if(n===e||n.id==="pause-screen-overlay"||n.closest('.hide,[hidden],[aria-hidden="true"],.MuiModal-hidden,dialog:not([open])'))return!1;let{display:s,visibility:o}=getComputedStyle(n);return s!=="none"&&o!=="hidden"}),_=e=>typeof e=="object"&&e!==null&&!Array.isArray(e),T=e=>typeof e=="string"?e:void 0,k=e=>typeof e=="number"&&Number.isFinite(e)?e:void 0,pe=e=>typeof e=="boolean"?e:void 0;function fe(e){for(let n of Object.keys(e))e[n]===void 0&&delete e[n];return e}function me(e,n){return _(e)?fe(n(e)):void 0}function Tt(e){return _(e)?fe({UserId:T(e.UserId),UserName:T(e.UserName),UserHasPrimaryImage:pe(e.UserHasPrimaryImage),Client:T(e.Client),DeviceName:T(e.DeviceName),RemoteEndPoint:T(e.RemoteEndPoint),NowPlayingItem:me(e.NowPlayingItem,n=>({Id:T(n.Id),Name:T(n.Name),SeriesName:T(n.SeriesName),RunTimeTicks:k(n.RunTimeTicks),ProductionYear:k(n.ProductionYear),ParentIndexNumber:k(n.ParentIndexNumber),IndexNumber:k(n.IndexNumber),ImageTags:_(n.ImageTags)?Object.fromEntries(Object.entries(n.ImageTags).filter(s=>typeof s[1]=="string")):void 0,SeriesId:T(n.SeriesId),SeriesPrimaryImageTag:T(n.SeriesPrimaryImageTag),MediaStreams:Array.isArray(n.MediaStreams)?n.MediaStreams.filter(_).map(s=>fe({Type:T(s.Type),Codec:T(s.Codec),BitRate:k(s.BitRate)})):void 0})),PlayState:me(e.PlayState,n=>({IsPaused:pe(n.IsPaused),PositionTicks:k(n.PositionTicks),PlayMethod:T(n.PlayMethod)})),TranscodingInfo:me(e.TranscodingInfo,n=>({IsVideoDirect:pe(n.IsVideoDirect),VideoCodec:T(n.VideoCodec),AudioCodec:T(n.AudioCodec),Bitrate:k(n.Bitrate),CompletionPercentage:k(n.CompletionPercentage),TranscodeReasons:Array.isArray(n.TranscodeReasons)?n.TranscodeReasons.filter(s=>typeof s=="string"):void 0,Width:k(n.Width),Height:k(n.Height),Framerate:k(n.Framerate)}))}):null}function Ye(e){return Array.isArray(e)?e.map(Tt).filter(n=>n!==null):null}function Ct(e){if(!_(e))throw new Error("Invalid broadcast response");let n=k(e.sent),s=k(e.skipped);if(n===void 0||s===void 0)throw new Error("Invalid broadcast response");let o=Array.isArray(e.errors)?e.errors.map(String):[];return{sent:n,skipped:s,errors:o}}function Ge(e,n){let s=window,o=!1,g,f=null,b=null,C=null,w=null,L=null,M=null,R=null,J=0,G=null,K=new Map,N=!1,B=null,A=0,H=null,W=!1,u=(t,r)=>e.t?.(t,r)??t,be=()=>Be(e.session,n()),V=()=>e.helpers?.isAdmin?.()===!0,he=()=>V()||e.pluginConfig?.ActiveStreamsAllUsers===!0||e.activeStreamsAllowed===!0,q=()=>H!==null&&Ae(H,be());function Ze(){try{return e.themer?.getThemeVariables?.()?.primaryAccent||"#00a4dc"}catch{return"#00a4dc"}}let ee=()=>{document.documentElement.style.setProperty("--je-as-accent",Ze())};function Qe(){if(document.getElementById("je-active-streams-styles"))return;let t=document.createElement("style");t.id="je-active-streams-styles",t.textContent=Re,document.head.appendChild(t)}async function Je(t){if(t){let r=Ye(e.takePrefetched?.("ActiveStreamSessions",vt));if(r)return r}try{return Ye(await e.core.api.plugin("/active-streams/sessions",{givesWay:!o,skipCache:!0}))}catch{return null}}function l(t,r,a){let i=document.createElement(t);return r&&(i.className=r),a!==void 0&&(i.textContent=a),i}function $(t,r){let a=l("span","material-icons",t);return a.setAttribute("aria-hidden","true"),r&&(a.style.fontSize=r),a}function et(t){try{s.Emby?.Page?.showItem?De(t):window.location.hash=`#!/details?id=${t}`}catch{window.location.hash=`#!/details?id=${t}`}}function tt(t,r){let a=n(),i=r.SeriesName||r.Name||u("requests_unknown"),d=r.SeriesName?`S${String(r.ParentIndexNumber||0).padStart(2,"0")}E${String(r.IndexNumber||0).padStart(2,"0")} \xB7 ${r.Name}`:r.ProductionYear?String(r.ProductionYear):"",m=l("div","je-as-card je-as-card-with-poster"),c=()=>l("div","je-as-poster-placeholder"),x=!!(r.SeriesId&&r.SeriesPrimaryImageTag),j=x?r.SeriesId:r.Id,v=x?r.SeriesPrimaryImageTag:r.ImageTags?.Primary;if(v&&j&&a){let p=l("img","je-as-poster");p.alt="",p.loading="lazy",p.src=a.getImageUrl(j,{type:"Primary",tag:v,height:120,quality:80}),p.addEventListener("error",()=>{p.replaceWith(c())}),m.appendChild(p)}else m.appendChild(c());let y=l("div","je-as-card-main"),h=l("div","je-as-card-top"),E=l("div","je-as-card-info"),I=l("div","je-as-card-title"),U=r.Id;if(U&&a){let p=l("a","je-as-card-title-link",i);p.href="#",p.addEventListener("click",S=>{S.preventDefault(),F(!0),et(U)}),I.appendChild(p)}else I.textContent=i;if(E.appendChild(I),d&&E.appendChild(l("div","je-as-card-subtitle",d)),h.appendChild(E),h.appendChild(l("span","je-as-state")),y.appendChild(h),r.RunTimeTicks){let p=l("div","je-as-progress-row"),S=l("div","je-as-progress-bar");S.appendChild(l("div","je-as-transcode-fill")),S.appendChild(l("div","je-as-progress-fill")),p.appendChild(S),p.appendChild(l("span","je-as-progress-time")),y.appendChild(p)}y.appendChild(l("div","je-as-badges"));let P=l("div","je-as-user");if(t.UserId&&t.UserHasPrimaryImage&&a){let p=l("img","je-as-avatar");p.alt="",p.src=a.getUrl("UserImage",{userId:t.UserId});let S=$("person");S.style.display="none",p.addEventListener("error",()=>{p.style.display="none",S.style.display="inline"}),P.appendChild(p),P.appendChild(S)}else P.appendChild($("person"));if(P.appendChild(l("span",void 0,[t.UserName,t.Client,t.DeviceName].filter(Boolean).join(" \xB7 "))),y.appendChild(P),t.RemoteEndPoint){let p=l("div","je-as-user");p.appendChild($("router")),p.appendChild(l("span",void 0,t.RemoteEndPoint)),y.appendChild(p)}return m.appendChild(y),ye(m,t),m}function ye(t,r){let{IsPaused:a,PositionTicks:i=0}=r.PlayState||{},d=r.NowPlayingItem?.RunTimeTicks||0,m=t.querySelector(".je-as-state");m?.classList.toggle("je-as-state-paused",!!a),m?.classList.toggle("je-as-state-playing",!a),de(m,u(a?"downloads_status_paused":"toast_playing"));let c=(v,y)=>{let h=t.querySelector(v);h&&(h.style.width=`${Math.min(100,y).toFixed(1)}%`)};c(".je-as-transcode-fill",r.TranscodingInfo?.CompletionPercentage??0),c(".je-as-progress-fill",d?i/d*100:0),de(t.querySelector(".je-as-progress-time"),`${ce(i)} / ${ce(d)}`);let x=ze(r,u).map(v=>l("span",`je-as-badge ${v.cls}`,v.label)),j=t.querySelector(".je-as-badges");j&&(j.childElementCount!==x.length||x.some((v,y)=>!v.isEqualNode(j.children[y]??null)))&&j.replaceChildren(...x)}function xe(t){let r=document.getElementById("je-active-streams-panel");if(!r)return;let a=(t||[]).filter(h=>h.NowPlayingItem),i=r.querySelector(".je-as-panel-title");i&&(i.textContent=t===null?u("active_streams_unavailable"):a.length?ue(u("active_streams_count"),a.length):u("active_streams_none"));let d=r.querySelector(".je-as-panel-body");if(!d)return;let m=d.contains(document.activeElement),c=(h,E)=>({key:h+E,make:()=>l("div",h,E)}),x=t===null?[c("je-as-panel-error",u("active_streams_load_failed"))]:a.length?a.flatMap(({PlayState:h,TranscodingInfo:E,NowPlayingItem:I,...U},P)=>{let p=a[P];return!I||!p?[]:[{key:JSON.stringify([U,{...I,MediaStreams:void 0}]),make:()=>tt(p,I),touch:S=>{ye(S,p)}}]}):[c("je-as-panel-empty",u("active_streams_none"))],j=[...K.keys()],v=h=>{let E=j.indexOf(h.key);return E<0?j.length:E};K=Ue(d,x.sort((h,E)=>v(h)-v(E)),K),m&&!d.contains(document.activeElement)&&Z(e,r);let y=r.querySelector(".je-as-panel-footer");y||(y=l("div","je-as-panel-footer"),r.appendChild(y)),t===null?y.textContent=L?u("active_streams_last_success").replace("{time}",L.toLocaleTimeString(ie())):"":L&&(y.textContent=u("active_streams_updated",{time:L.toLocaleTimeString(ie())}))}function O(t=!1){let r=R??(R=nt(t));return r.finally(()=>{R===r&&(R=null)}),r}let te=t=>!!M?.sessions&&!!L&&Date.now()-L.getTime()<t;async function nt(t){let r=A,a=J,i=await Je(t);if(r!==A||a!==J||!q())return;M={sessions:i},i!==null&&(L=new Date);let d=document.getElementById("je-active-streams");if(!d){G=null;return}ve(d,i),o&&xe(i)}function ve(t,r){G=t;let a=t.querySelector(".je-as-icon"),i=t.querySelector(".je-as-sup");if(t.classList.remove("je-as-active","je-as-err"),!r)a&&(a.textContent="cast"),i&&(i.textContent=""),t.classList.add("je-as-err"),t.title=u("active_streams_unavailable");else{let d=Ke(r,u);a&&(a.textContent=d.icon),i&&(i.textContent=d.sup),d.active&&(ee(),t.classList.add("je-as-active")),t.title=d.title}}function we(){let t=R;J++,M=null,R=null,t&&O()}function je(){let t=document.getElementById("je-active-streams-panel"),r=t?.querySelector(".je-as-panel-body"),a=!!r?.contains(document.activeElement);K=new Map,r?.replaceChildren(),t&&a&&Z(e,t)}function ne(){we(),je(),o&&O()}function Ee(t){t.result.className="je-as-broadcast-result",t.result.textContent="",t.text.value="",t.header.value="",t.timeout.value="10"}function Y(){B!==null&&clearTimeout(B),B=null}function rt(t){Y(),N=!N,t.button.classList.toggle("je-as-broadcast-active",N),t.form.classList.toggle("je-as-broadcast-form-open",N),N&&(Ee(t),t.text.focus())}function Te(t){Y(),N=!1,t.form.contains(document.activeElement)&&(D(),t.button.focus()),t.button.classList.remove("je-as-broadcast-active"),t.form.classList.remove("je-as-broadcast-form-open"),Ee(t)}async function ot(t,r,a,i,d){let m;try{let c=Ct(await e.core.api.plugin("/active-streams/broadcast",{method:"POST",body:{header:t||null,text:r,timeoutMs:a},skipRetry:!0})),x=c.errors.length?` (${u("active_streams_broadcast_errors",{count:c.errors.length})})`:"";m={ok:!0,text:u("active_streams_broadcast_sent",{sent:c.sent,total:c.sent+c.skipped})+x}}catch(c){let x=_(c)?c.status:void 0,j=c instanceof Error?c.message:String(c);m=x?{ok:!1,text:u("active_streams_broadcast_failed",{error:(_(c)?T(c.responseText):void 0)||j})}:{ok:!1,text:u("active_streams_broadcast_failed",{error:j})}}return d!==A?!1:(i.className=`je-as-broadcast-result ${m.ok?"je-as-broadcast-ok":"je-as-broadcast-err"}`,i.textContent=m.text,m.ok)}function at(t){if(t.querySelector(".je-as-broadcast-btn"))return;let r=t.querySelector(".je-as-panel-header");if(!r)return;let a=l("div","je-as-broadcast-form"),i=l("input","je-as-broadcast-input");i.type="text",i.placeholder=u("active_streams_broadcast_title_example"),i.maxLength=200;let d=l("textarea","je-as-broadcast-textarea");d.placeholder=u("active_streams_broadcast_message_example"),d.maxLength=1e3;let m=l("div","je-as-broadcast-timeout-row"),c=l("input","je-as-broadcast-timeout-input");c.type="number",c.value="10",c.min="1",c.max="3600",m.appendChild(l("span","je-as-broadcast-timeout-label",u("active_streams_broadcast_timeout"))),m.appendChild(c);let x=l("div","je-as-broadcast-result"),j=l("div","je-as-broadcast-actions"),v=l("button","je-as-broadcast-send",u("active_streams_broadcast_send")),y=l("button","je-as-broadcast-cancel",u("remove_confirm_cancel"));j.appendChild(y),j.appendChild(v),a.appendChild(l("div","je-as-broadcast-field-label",u("active_streams_broadcast_title"))),a.appendChild(i),a.appendChild(l("div","je-as-broadcast-field-label",u("active_streams_broadcast_message"))),a.appendChild(d),a.appendChild(l("div","je-as-broadcast-field-note",`\u26A0 ${u("active_streams_broadcast_note")}`)),a.appendChild(m),a.appendChild(x),a.appendChild(j);let h=l("button","je-as-broadcast-btn");h.setAttribute("aria-label",u("active_streams_broadcast_all")),h.title=u("active_streams_broadcast"),h.appendChild($("campaign","18px")),r.insertBefore(h,r.querySelector(".je-as-panel-close")),t.insertBefore(a,t.querySelector(".je-as-panel-body"));let E={button:h,form:a,result:x,text:d,header:i,timeout:c};h.addEventListener("click",I=>{I.stopPropagation(),rt(E)}),y.addEventListener("click",I=>{I.stopPropagation(),Te(E)}),a.addEventListener("input",Y),v.addEventListener("click",I=>{I.stopPropagation(),!se(v)&&(async()=>{let U=d.value.trim();if(!U){d.focus();return}if(!q()||!W||!V()){console.warn(`${Q} Active Streams: broadcast refused, the signed-in account changed.`),z();return}Y();let P=A,p=parseFloat(c.value)||10;le(v,!0),x.className="je-as-broadcast-result",x.textContent="";let S=[d.value,i.value],pt=await ot(i.value.trim()||void 0,U,Math.round(p*1e3),x,P);P===A&&(le(v,!1),!(!pt||d.value!==S[0]||i.value!==S[1])&&(Y(),B=setTimeout(()=>{B=null,Te(E)},3e3)))})()})}function Ce(t,r){if(!o||t.defaultPrevented||t.isComposing||t.key!=="Escape"&&!e.core.ui?.isTvBackKey?.(t))return;let a=t.target,i=document.activeElement;!(a instanceof Node&&r.contains(a))&&(!r.contains(i)&&We()&&!i?.matches('input[type="range"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]')||a instanceof Element&&!a.isConnected)||Et(r)||(t.preventDefault(),t.stopPropagation(),F(),e.core.ui?.swallowTvBack?.())}function Se(){if(!q()){z();return}let t=document.getElementById("je-active-streams-panel");if(!t)return;if(o){F();return}o=!0;let r=document.getElementById("je-active-streams");ee();let a=r?.closest(".osdHeader, .videoOsd-appBar")?r.getBoundingClientRect().bottom:e.helpers?.getHeaderBottom?.()??0;t.style.top=a>0?a+2+"px":"",M?xe(M.sessions):je(),t.classList.add("je-as-panel-open"),r?.setAttribute("aria-expanded","true"),g=e.core.ui?.windowStep?.(t,F),Z(e,t),w&&document.removeEventListener("keydown",w),document.addEventListener("keydown",w=i=>Ce(i,t)),te(Ve)||O()}function F(t){o=!1,g?.(t),w&&(document.removeEventListener("keydown",w),w=null);let r=document.getElementById("je-active-streams-panel"),a=document.getElementById("je-active-streams"),i=r?.contains(document.activeElement);r?.classList.remove("je-as-panel-open"),a?.setAttribute("aria-expanded","false"),i&&(D(),a?.focus({preventScroll:!0}))}function it(){if(document.getElementById("je-active-streams-panel"))return;let t=l("div");t.id="je-active-streams-panel",t.setAttribute("role","dialog"),t.setAttribute("aria-label",u("activity_section_active_streams")),t.className="focuscontainer",t.tabIndex=-1,t.addEventListener("keydown",d=>Ce(d,t));let r=l("div","je-as-panel-header"),a=l("button","je-as-panel-close");a.setAttribute("aria-label",u("awards_close")),a.appendChild($("close","18px")),a.addEventListener("click",d=>{d.stopPropagation(),F()}),r.appendChild(l("span","je-as-panel-title",u("activity_section_active_streams"))),r.appendChild(a),t.appendChild(r),t.appendChild(l("div","je-as-panel-body")),document.body.appendChild(t);let i=l("button","je-as-refresh-btn");i.setAttribute("aria-label",u("common_refresh")),i.title=u("common_refresh"),i.appendChild($("refresh","18px")),i.addEventListener("click",d=>{d.stopPropagation(),i.classList.add("je-as-refreshing"),i.addEventListener("animationend",()=>i.classList.remove("je-as-refreshing"),{once:!0}),O()}),r.insertBefore(i,a),W&&at(t),C=d=>{let m=document.getElementById("je-active-streams"),c=d.target;o&&c instanceof Node&&!t.contains(c)&&m&&!m.contains(c)&&F(c instanceof Element&&!!c.closest('a, button, [role="button"], [data-action], .card'))},document.addEventListener("click",C)}function st(){let t=document.querySelector(".videoOsd-appBar");if(t){let r=[...t.querySelectorAll('[aria-controls="app-sync-play-menu"], [aria-controls="app-remote-play-menu"]')];return(r.find(i=>i.offsetParent!==null)||r[0])?.parentElement||null}return document.querySelector(".skinHeader.osdHeader .headerRight")}function ke(t){let r=!!t.closest(".osdHeader, .videoOsd-appBar");t.classList.toggle("je-as-in-osd",r),t.classList.toggle("headerButton",!r),t.classList.toggle("headerButtonRight",!r)}function re(t=0,r=A){if(r!==A||document.getElementById("je-active-streams")||t>20)return;let a=e.isVideoPage?.()?st():e.helpers?.getHeaderButtonTray?.()??null;if(!a){setTimeout(()=>re(t+1,r),500);return}if(document.getElementById("je-active-streams"))return;let i=Ne("button","paper-icon-button-light");i.classList.add("headerButton","headerButtonRight","paper-icon-button-light"),i.id="je-active-streams",i.type="button",i.title=u("active_streams_none"),i.setAttribute("aria-expanded",String(o)),i.dataset.headerLabel=e.t?.("activity_section_active_streams")??"";let d=l("i","material-icons je-as-icon","play_circle");d.setAttribute("aria-hidden","true");let m=l("span","je-as-sup");m.setAttribute("aria-hidden","true"),i.appendChild(d),i.appendChild(m),i.addEventListener("click",c=>{c.stopPropagation(),Se()}),i.addEventListener("pointerenter",()=>{!o&&q()&&!te(Ve)&&O()}),a.insertBefore(i,a.firstChild),ke(i),it(),O(!0)}function lt(){if(f)return;let t=()=>{let r=document.getElementById("je-active-streams");r?(ke(r),M&&r!==G&&ve(r,M.sessions)):re(0)};if(e.helpers?.onBodyMutation)f=e.helpers.onBodyMutation("active-streams",t,{outsideCards:!0});else{let r=new MutationObserver(t);r.observe(document.body,{childList:!0,subtree:!0}),f={unsubscribe:()=>r.disconnect()}}}function oe(){if(e.pluginConfig?.ActiveStreamsEnabled&&!(H&&q())){if(H&&z(),!he()){console.log(`${Q} Active Streams: skipping \u2014 not visible for this user.`);return}console.log(`${Q} Active Streams: initializing.`),H=be(),W=V(),Qe(),lt(),re(0),b=e.core.lifecycle.register("active-streams"),window.addEventListener("je:spoiler-state-changed",ne),b.track(()=>{window.removeEventListener("je:spoiler-state-changed",ne)}),b.track(e.core.navigation.onNavigate(()=>{o&&ee(),document.getElementById("je-active-streams")&&(o||!te(wt))&&O()}))}}function z(){console.log(`${Q} Active Streams: destroying.`),A++,H=null,W=!1,f?.unsubscribe(),f=null,b&&(b.teardown(),b=null),C&&(document.removeEventListener("click",C),C=null),w&&(document.removeEventListener("keydown",w),w=null),B!==null&&(clearTimeout(B),B=null),o&&F(),document.getElementById("je-active-streams")?.remove(),Fe(e,"je-active-streams")?.remove(),document.getElementById("je-active-streams-panel")?.remove(),document.getElementById("je-active-streams-styles")?.remove(),o=!1,N=!1,L=null,M=null,R=null,G=null,K=new Map}function dt({words:t}){let r=!!e.pluginConfig?.ActiveStreamsEnabled&&he();if(r&&!t&&H&&q()&&W===V()){we();return}let a=o;H&&z(),r&&(oe(),a&&Se())}let ct=()=>V()&&!!e.pluginConfig?.ActiveStreamsEnabled&&[...document.querySelectorAll(".je-as-broadcast-textarea, .je-as-broadcast-input")].some(t=>t.value.trim());function ut(){e.live?.feature({name:"active-streams",config:["ActiveStreamsEnabled","ActiveStreamsAllUsers"],settings:["isAdmin"],answers:!0,words:!0,busy:ct,apply:dt}),e.live?.feature({name:"active-streams-titles",config:["SpoilerBlurEnabled","SpoilerReplaceTitle","SpoilerAdvancedMode"],first:!0,apply:ne}),e.session?.onUserChange("active-streams",z),document.addEventListener("je:user-data-loaded",t=>{let r=t instanceof CustomEvent&&_(t.detail)?k(t.detail.epoch):void 0;r!==void 0&&typeof e.session?.isCurrent=="function"&&!e.session.isCurrent(r)||oe()})}return{initialize:oe,destroy:z,bindSession:ut}}var Xe=Me(),ge=Ge(Xe,()=>Pe());Le(Xe,["activeStreams"]).own.activeStreams={initialize:ge.initialize,destroy:ge.destroy};ge.bindSession();})();
})();
