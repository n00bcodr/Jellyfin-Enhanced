(() => {
"use strict";(()=>{function ke(e,n,s){let o=n.core?.featureContext;if(typeof o!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return o(e,n,s)}function Ie(e,n){return ke("chrome",e,{facades:n})}function Le(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize before chrome modules");return e.JellyfinEnhanced}function Me(){return window.ApiClient}function G(e){return typeof e=="string"&&e.length>0?e:null}function pt(e){let n=null,s=null;try{n=G(e?.getCurrentUserId?.())}catch{}try{let o=e?.serverId;s=G(typeof o=="function"?o.call(e):o)||G(e?._serverInfo?.Id)}catch{}return{userId:n,serverId:s}}function Pe(e,n){let s=pt(n),o=null;try{o=typeof e?.getEpoch=="function"?e.getEpoch():null}catch{o=null}let m=x=>{try{return G(x())}catch{return null}},f=m(()=>n?.accessToken?.()),b=m(()=>n?.getUrl?.("/"));return{userId:s.userId,serverId:s.serverId,epoch:o,client:n,credentialsCurrent:()=>m(()=>n?.accessToken?.())===f&&m(()=>n?.getUrl?.("/"))===b}}function Be(e,n){return e.client===n.client&&e.credentialsCurrent()&&n.credentialsCurrent()&&e.userId===n.userId&&e.serverId===n.serverId&&e.epoch===n.epoch}var mt=e=>e.key==="Enter"||e.key===" "||e.code==="Space"||e.keyCode===13||e.keyCode===195;function F(){window.addEventListener("keydown",Ae,!0),window.addEventListener("keyup",oe,!0)}function oe(){window.removeEventListener("keydown",Ae,!0),window.removeEventListener("keyup",oe,!0)}function Ae(e){if(!e.repeat){oe();return}mt(e)&&(e.preventDefault(),e.stopImmediatePropagation())}var He=`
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
}`;var _e=He;function Re(e,n){let o=document.createElement.call(document,e,n);return o.getAttribute("is")!==n&&o.setAttribute("is",n),o}function Ne(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return e.JellyfinEnhanced}var ae=()=>Ne().core?.mediaLanguage?.dateLocale?.();var Oe=(e,n)=>document.getElementById(n)??e.headerActions?.find?.(n)??null;var ie=e=>e.getAttribute("aria-disabled")==="true";function gt(e){ie(e.currentTarget)&&(e.preventDefault(),e.stopImmediatePropagation())}function se(e,n){e.addEventListener("click",gt,!0),n?(e.setAttribute("aria-disabled","true"),F()):e.removeAttribute("aria-disabled")}function Fe(e,n,s=new Map){let o=new Map;for(let b of n){let x=b.key;for(;o.has(x);)x+="+";let E=s.get(x);E&&b.touch?.(E),o.set(x,E??b.make())}let m=new Set(o.values());for(let b of[...e.childNodes])m.has(b)||b.remove();let f=e.firstChild;for(let b of m)b===f?f=f.nextSibling:e.insertBefore(b,f);return o}function le(e,n){e&&e.textContent!==n&&(e.textContent=n)}var bt='button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';function ht(e){let n=document.body.getClientRects().length>0;return[...e.querySelectorAll(bt)].filter(s=>s.tabIndex>=0&&(!n||s.getClientRects().length>0))}function X(e,n){let s=document.activeElement,o=e.core?.ui?.isTvLayout?.()?ht(n)[0]:void 0;s!==n&&n.contains(s)||s===n&&!o||(F(),(o??n).focus({preventScroll:!0}))}function Ue(e){let n=window,s=n.Emby?.Page,o=s?.lastPath??"";o.startsWith("/details?")&&new URLSearchParams(o.slice(9)).get("id")===e&&o!==window.location.hash.slice(1)?window.location.hash=`#!${o}`:s?.showItem?.(e)}var De='.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';function de(e){if(!e)return"0:00";let n=Math.floor(e/1e7),s=Math.floor(n/3600),o=Math.floor(n%3600/60),m=n%60;return s>0?`${s}:${String(o).padStart(2,"0")}:${String(m).padStart(2,"0")}`:`${o}:${String(m).padStart(2,"0")}`}var qe=e=>{let n=Math.round(e/1e3);return n>=1e3?`${(n/1e3).toFixed(1)} Mbps`:`${n} kbps`};function $e(e,n){let s=[],o=e.TranscodingInfo,m=e.PlayState||{};if(o&&o.IsVideoDirect===!1)s.push({label:n("pi_transcoding"),cls:"je-as-badge-transcode"}),o.VideoCodec&&s.push({label:o.VideoCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.AudioCodec&&s.push({label:o.AudioCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.Bitrate&&s.push({label:qe(o.Bitrate),cls:"je-as-badge-neutral"}),o.Width&&o.Height&&s.push({label:`${o.Width}\xD7${o.Height}`,cls:"je-as-badge-neutral"}),o.Framerate&&s.push({label:`${Math.round(o.Framerate)}fps`,cls:"je-as-badge-neutral"});else{m.PlayMethod==="DirectStream"?s.push({label:n("activity_direct_stream"),cls:"je-as-badge-stream"}):s.push({label:n("activity_direct_play"),cls:"je-as-badge-direct"});let f=e.NowPlayingItem?.MediaStreams?.find(b=>b.Type==="Video");f?.Codec&&s.push({label:f.Codec.toUpperCase(),cls:"je-as-badge-neutral"}),f?.BitRate&&s.push({label:qe(f.BitRate),cls:"je-as-badge-neutral"})}if(m.PlayMethod==="Transcode"&&o?.TranscodeReasons?.length){let f=e.NowPlayingItem?.MediaStreams||[];for(let b of o.TranscodeReasons){s.push({label:b.replace(/([A-Z])/g," $1").trim(),cls:"je-as-badge-reason"});let x=b==="AudioCodecNotSupported"?[f.find(M=>M.Type==="Audio")?.Codec,o.AudioCodec]:b==="VideoCodecNotSupported"?[f.find(M=>M.Type==="Video")?.Codec,o.VideoCodec]:null,[E,L]=x??[];E&&L&&E.toLowerCase()!==L.toLowerCase()&&s.push({label:`${E.toUpperCase()} \u2192 ${L.toUpperCase()}`,cls:"je-as-badge-reason"})}}return s}function ze(e,n){let s=e.filter(f=>f.NowPlayingItem&&!f.PlayState?.IsPaused),o=e.filter(f=>f.NowPlayingItem&&f.PlayState?.IsPaused),m=s.length+o.length;return m===0?{icon:"play_circle",sup:"",active:!1,title:n("active_streams_none")}:s.length===0?{icon:"pause_circle",sup:`${m}`,active:!0,title:n("active_streams_all_paused",{count:m})}:m===1?{icon:"person",sup:"1",active:!0,title:ce(n("active_streams_count"),1)}:{icon:"group",sup:`${m}`,active:!0,title:o.length?n("active_streams_playing_paused",{playing:s.length,paused:o.length}):n("active_streams_all_playing",{count:s.length})}}function ce(e,n){let s=e.split("|"),o=s[0]||"{count} Active Stream",m=s[1]||s[0]||"{count} Active Streams";return(n===1?o:m).replace("{count}",String(n))}var yt='[role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="textbox"], [role="searchbox"]';function Ke(e=document.activeElement){return["INPUT","TEXTAREA","SELECT"].includes(e?.tagName??"")||e instanceof HTMLElement&&e.isContentEditable||!!e?.closest(yt)}var Z="\u{1FABC} Jellyfin Enhanced:",xt=5e3,vt=15e3,Ve=2e3,wt=`${De}, .MuiModal-root`,jt=e=>[...document.querySelectorAll(wt)].some(n=>{if(n===e||n.id==="pause-screen-overlay"||n.closest('.hide,[hidden],[aria-hidden="true"],.MuiModal-hidden,dialog:not([open])'))return!1;let{display:s,visibility:o}=getComputedStyle(n);return s!=="none"&&o!=="hidden"}),_=e=>typeof e=="object"&&e!==null&&!Array.isArray(e),C=e=>typeof e=="string"?e:void 0,k=e=>typeof e=="number"&&Number.isFinite(e)?e:void 0,ue=e=>typeof e=="boolean"?e:void 0;function me(e){for(let n of Object.keys(e))e[n]===void 0&&delete e[n];return e}function pe(e,n){return _(e)?me(n(e)):void 0}function Et(e){return _(e)?me({UserId:C(e.UserId),UserName:C(e.UserName),UserHasPrimaryImage:ue(e.UserHasPrimaryImage),Client:C(e.Client),DeviceName:C(e.DeviceName),RemoteEndPoint:C(e.RemoteEndPoint),NowPlayingItem:pe(e.NowPlayingItem,n=>({Id:C(n.Id),Name:C(n.Name),SeriesName:C(n.SeriesName),RunTimeTicks:k(n.RunTimeTicks),ProductionYear:k(n.ProductionYear),ParentIndexNumber:k(n.ParentIndexNumber),IndexNumber:k(n.IndexNumber),ImageTags:_(n.ImageTags)?Object.fromEntries(Object.entries(n.ImageTags).filter(s=>typeof s[1]=="string")):void 0,SeriesId:C(n.SeriesId),SeriesPrimaryImageTag:C(n.SeriesPrimaryImageTag),MediaStreams:Array.isArray(n.MediaStreams)?n.MediaStreams.filter(_).map(s=>me({Type:C(s.Type),Codec:C(s.Codec),BitRate:k(s.BitRate)})):void 0})),PlayState:pe(e.PlayState,n=>({IsPaused:ue(n.IsPaused),PositionTicks:k(n.PositionTicks),PlayMethod:C(n.PlayMethod)})),TranscodingInfo:pe(e.TranscodingInfo,n=>({IsVideoDirect:ue(n.IsVideoDirect),VideoCodec:C(n.VideoCodec),AudioCodec:C(n.AudioCodec),Bitrate:k(n.Bitrate),CompletionPercentage:k(n.CompletionPercentage),TranscodeReasons:Array.isArray(n.TranscodeReasons)?n.TranscodeReasons.filter(s=>typeof s=="string"):void 0,Width:k(n.Width),Height:k(n.Height),Framerate:k(n.Framerate)}))}):null}function We(e){return Array.isArray(e)?e.map(Et).filter(n=>n!==null):null}function Tt(e){if(!_(e))throw new Error("Invalid broadcast response");let n=k(e.sent),s=k(e.skipped);if(n===void 0||s===void 0)throw new Error("Invalid broadcast response");let o=Array.isArray(e.errors)?e.errors.map(String):[];return{sent:n,skipped:s,errors:o}}function Ye(e,n){let s=window,o=!1,m=null,f=null,b=null,x=null,E=null,L=null,M=null,Q=0,Y=null,$=new Map,R=!1,B=null,A=0,H=null,z=!1,u=(t,r)=>e.t?.(t,r)??t,ge=()=>Pe(e.session,n()),K=()=>e.helpers?.isAdmin?.()===!0,be=()=>K()||e.pluginConfig?.ActiveStreamsAllUsers===!0||e.activeStreamsAllowed===!0,U=()=>H!==null&&Be(H,ge());function Xe(){try{return e.themer?.getThemeVariables?.()?.primaryAccent||"#00a4dc"}catch{return"#00a4dc"}}let J=()=>{document.documentElement.style.setProperty("--je-as-accent",Xe())};function Ze(){if(document.getElementById("je-active-streams-styles"))return;let t=document.createElement("style");t.id="je-active-streams-styles",t.textContent=_e,document.head.appendChild(t)}async function Qe(t){if(t){let r=We(e.takePrefetched?.("ActiveStreamSessions",xt));if(r)return r}try{return We(await e.core.api.plugin("/active-streams/sessions",{givesWay:!o,skipCache:!0}))}catch{return null}}function l(t,r,a){let i=document.createElement(t);return r&&(i.className=r),a!==void 0&&(i.textContent=a),i}function D(t,r){let a=l("span","material-icons",t);return a.setAttribute("aria-hidden","true"),r&&(a.style.fontSize=r),a}function Je(t){try{s.Emby?.Page?.showItem?Ue(t):window.location.hash=`#!/details?id=${t}`}catch{window.location.hash=`#!/details?id=${t}`}}function et(t,r){let a=n(),i=r.SeriesName||r.Name||u("requests_unknown"),d=r.SeriesName?`S${String(r.ParentIndexNumber||0).padStart(2,"0")}E${String(r.IndexNumber||0).padStart(2,"0")} \xB7 ${r.Name}`:r.ProductionYear?String(r.ProductionYear):"",g=l("div","je-as-card je-as-card-with-poster"),c=()=>l("div","je-as-poster-placeholder"),v=!!(r.SeriesId&&r.SeriesPrimaryImageTag),j=v?r.SeriesId:r.Id,w=v?r.SeriesPrimaryImageTag:r.ImageTags?.Primary;if(w&&j&&a){let p=l("img","je-as-poster");p.alt="",p.loading="lazy",p.src=a.getImageUrl(j,{type:"Primary",tag:w,height:120,quality:80}),p.addEventListener("error",()=>{p.replaceWith(c())}),g.appendChild(p)}else g.appendChild(c());let y=l("div","je-as-card-main"),h=l("div","je-as-card-top"),T=l("div","je-as-card-info"),I=l("div","je-as-card-title"),O=r.Id;if(O&&a){let p=l("a","je-as-card-title-link",i);p.href="#",p.addEventListener("click",S=>{S.preventDefault(),Je(O)}),I.appendChild(p)}else I.textContent=i;if(T.appendChild(I),d&&T.appendChild(l("div","je-as-card-subtitle",d)),h.appendChild(T),h.appendChild(l("span","je-as-state")),y.appendChild(h),r.RunTimeTicks){let p=l("div","je-as-progress-row"),S=l("div","je-as-progress-bar");S.appendChild(l("div","je-as-transcode-fill")),S.appendChild(l("div","je-as-progress-fill")),p.appendChild(S),p.appendChild(l("span","je-as-progress-time")),y.appendChild(p)}y.appendChild(l("div","je-as-badges"));let P=l("div","je-as-user");if(t.UserId&&t.UserHasPrimaryImage&&a){let p=l("img","je-as-avatar");p.alt="",p.src=a.getUrl("UserImage",{userId:t.UserId});let S=D("person");S.style.display="none",p.addEventListener("error",()=>{p.style.display="none",S.style.display="inline"}),P.appendChild(p),P.appendChild(S)}else P.appendChild(D("person"));if(P.appendChild(l("span",void 0,[t.UserName,t.Client,t.DeviceName].filter(Boolean).join(" \xB7 "))),y.appendChild(P),t.RemoteEndPoint){let p=l("div","je-as-user");p.appendChild(D("router")),p.appendChild(l("span",void 0,t.RemoteEndPoint)),y.appendChild(p)}return g.appendChild(y),he(g,t),g}function he(t,r){let{IsPaused:a,PositionTicks:i=0}=r.PlayState||{},d=r.NowPlayingItem?.RunTimeTicks||0,g=t.querySelector(".je-as-state");g?.classList.toggle("je-as-state-paused",!!a),g?.classList.toggle("je-as-state-playing",!a),le(g,u(a?"downloads_status_paused":"toast_playing"));let c=(w,y)=>{let h=t.querySelector(w);h&&(h.style.width=`${Math.min(100,y).toFixed(1)}%`)};c(".je-as-transcode-fill",r.TranscodingInfo?.CompletionPercentage??0),c(".je-as-progress-fill",d?i/d*100:0),le(t.querySelector(".je-as-progress-time"),`${de(i)} / ${de(d)}`);let v=$e(r,u).map(w=>l("span",`je-as-badge ${w.cls}`,w.label)),j=t.querySelector(".je-as-badges");j&&(j.childElementCount!==v.length||v.some((w,y)=>!w.isEqualNode(j.children[y]??null)))&&j.replaceChildren(...v)}function ye(t){let r=document.getElementById("je-active-streams-panel");if(!r)return;let a=(t||[]).filter(h=>h.NowPlayingItem),i=r.querySelector(".je-as-panel-title");i&&(i.textContent=t===null?u("active_streams_unavailable"):a.length?ce(u("active_streams_count"),a.length):u("active_streams_none"));let d=r.querySelector(".je-as-panel-body");if(!d)return;let g=d.contains(document.activeElement),c=(h,T)=>({key:h+T,make:()=>l("div",h,T)}),v=t===null?[c("je-as-panel-error",u("active_streams_load_failed"))]:a.length?a.flatMap(({PlayState:h,TranscodingInfo:T,NowPlayingItem:I,...O},P)=>{let p=a[P];return!I||!p?[]:[{key:JSON.stringify([O,{...I,MediaStreams:void 0}]),make:()=>et(p,I),touch:S=>{he(S,p)}}]}):[c("je-as-panel-empty",u("active_streams_none"))],j=[...$.keys()],w=h=>{let T=j.indexOf(h.key);return T<0?j.length:T};$=Fe(d,v.sort((h,T)=>w(h)-w(T)),$),g&&!d.contains(document.activeElement)&&X(e,r);let y=r.querySelector(".je-as-panel-footer");y||(y=l("div","je-as-panel-footer"),r.appendChild(y)),t===null?y.textContent=E?u("active_streams_last_success").replace("{time}",E.toLocaleTimeString(ae())):"":E&&(y.textContent=u("active_streams_updated",{time:E.toLocaleTimeString(ae())}))}function N(t=!1){let r=M??(M=tt(t));return r.finally(()=>{M===r&&(M=null)}),r}let ee=t=>!!L?.sessions&&!!E&&Date.now()-E.getTime()<t;async function tt(t){let r=A,a=Q,i=await Qe(t);if(r!==A||a!==Q||!U())return;L={sessions:i},i!==null&&(E=new Date);let d=document.getElementById("je-active-streams");if(!d){Y=null;return}xe(d,i),o&&ye(i)}function xe(t,r){Y=t;let a=t.querySelector(".je-as-icon"),i=t.querySelector(".je-as-sup");if(t.classList.remove("je-as-active","je-as-err"),!r)a&&(a.textContent="cast"),i&&(i.textContent=""),t.classList.add("je-as-err"),t.title=u("active_streams_unavailable");else{let d=ze(r,u);a&&(a.textContent=d.icon),i&&(i.textContent=d.sup),d.active&&(J(),t.classList.add("je-as-active")),t.title=d.title}}function ve(){let t=M;Q++,L=null,M=null,t&&N()}function we(){let t=document.getElementById("je-active-streams-panel"),r=t?.querySelector(".je-as-panel-body"),a=!!r?.contains(document.activeElement);$=new Map,r?.replaceChildren(),t&&a&&X(e,t)}function te(){ve(),we(),o&&N()}function je(t){t.result.className="je-as-broadcast-result",t.result.textContent="",t.text.value="",t.header.value="",t.timeout.value="10"}function V(){B!==null&&clearTimeout(B),B=null}function nt(t){V(),R=!R,t.button.classList.toggle("je-as-broadcast-active",R),t.form.classList.toggle("je-as-broadcast-form-open",R),R&&(je(t),t.text.focus())}function Ee(t){V(),R=!1,t.form.contains(document.activeElement)&&(F(),t.button.focus()),t.button.classList.remove("je-as-broadcast-active"),t.form.classList.remove("je-as-broadcast-form-open"),je(t)}async function rt(t,r,a,i,d){let g;try{let c=Tt(await e.core.api.plugin("/active-streams/broadcast",{method:"POST",body:{header:t||null,text:r,timeoutMs:a},skipRetry:!0})),v=c.errors.length?` (${u("active_streams_broadcast_errors",{count:c.errors.length})})`:"";g={ok:!0,text:u("active_streams_broadcast_sent",{sent:c.sent,total:c.sent+c.skipped})+v}}catch(c){let v=_(c)?c.status:void 0,j=c instanceof Error?c.message:String(c);g=v?{ok:!1,text:u("active_streams_broadcast_failed",{error:(_(c)?C(c.responseText):void 0)||j})}:{ok:!1,text:u("active_streams_broadcast_failed",{error:j})}}return d!==A?!1:(i.className=`je-as-broadcast-result ${g.ok?"je-as-broadcast-ok":"je-as-broadcast-err"}`,i.textContent=g.text,g.ok)}function ot(t){if(t.querySelector(".je-as-broadcast-btn"))return;let r=t.querySelector(".je-as-panel-header");if(!r)return;let a=l("div","je-as-broadcast-form"),i=l("input","je-as-broadcast-input");i.type="text",i.placeholder=u("active_streams_broadcast_title_example"),i.maxLength=200;let d=l("textarea","je-as-broadcast-textarea");d.placeholder=u("active_streams_broadcast_message_example"),d.maxLength=1e3;let g=l("div","je-as-broadcast-timeout-row"),c=l("input","je-as-broadcast-timeout-input");c.type="number",c.value="10",c.min="1",c.max="3600",g.appendChild(l("span","je-as-broadcast-timeout-label",u("active_streams_broadcast_timeout"))),g.appendChild(c);let v=l("div","je-as-broadcast-result"),j=l("div","je-as-broadcast-actions"),w=l("button","je-as-broadcast-send",u("active_streams_broadcast_send")),y=l("button","je-as-broadcast-cancel",u("remove_confirm_cancel"));j.appendChild(y),j.appendChild(w),a.appendChild(l("div","je-as-broadcast-field-label",u("active_streams_broadcast_title"))),a.appendChild(i),a.appendChild(l("div","je-as-broadcast-field-label",u("active_streams_broadcast_message"))),a.appendChild(d),a.appendChild(l("div","je-as-broadcast-field-note",`\u26A0 ${u("active_streams_broadcast_note")}`)),a.appendChild(g),a.appendChild(v),a.appendChild(j);let h=l("button","je-as-broadcast-btn");h.setAttribute("aria-label",u("active_streams_broadcast_all")),h.title=u("active_streams_broadcast"),h.appendChild(D("campaign","18px")),r.insertBefore(h,r.querySelector(".je-as-panel-close")),t.insertBefore(a,t.querySelector(".je-as-panel-body"));let T={button:h,form:a,result:v,text:d,header:i,timeout:c};h.addEventListener("click",I=>{I.stopPropagation(),nt(T)}),y.addEventListener("click",I=>{I.stopPropagation(),Ee(T)}),a.addEventListener("input",V),w.addEventListener("click",I=>{I.stopPropagation(),!ie(w)&&(async()=>{let O=d.value.trim();if(!O){d.focus();return}if(!U()||!z||!K()){console.warn(`${Z} Active Streams: broadcast refused, the signed-in account changed.`),q();return}V();let P=A,p=parseFloat(c.value)||10;se(w,!0),v.className="je-as-broadcast-result",v.textContent="";let S=[d.value,i.value],ut=await rt(i.value.trim()||void 0,O,Math.round(p*1e3),v,P);P===A&&(se(w,!1),!(!ut||d.value!==S[0]||i.value!==S[1])&&(V(),B=setTimeout(()=>{B=null,Ee(T)},3e3)))})()})}function Te(t,r){if(!o||t.defaultPrevented||t.isComposing||t.key!=="Escape"&&!e.core.ui?.isTvBackKey?.(t))return;let a=t.target,i=document.activeElement;!(a instanceof Node&&r.contains(a))&&(!r.contains(i)&&Ke()&&!i?.matches('input[type="range"],input[type="checkbox"],input[type="radio"],input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]')||a instanceof Element&&!a.isConnected)||jt(r)||(t.preventDefault(),t.stopPropagation(),W(),e.core.ui?.swallowTvBack?.())}function Ce(){if(!U()){q();return}let t=document.getElementById("je-active-streams-panel");if(!t)return;if(o){W();return}o=!0;let r=document.getElementById("je-active-streams");J();let a=r?.closest(".osdHeader, .videoOsd-appBar")?r.getBoundingClientRect().bottom:e.helpers?.getHeaderBottom?.()??0;t.style.top=a>0?a+2+"px":"",L?ye(L.sessions):we(),t.classList.add("je-as-panel-open"),r?.setAttribute("aria-expanded","true"),X(e,t),x&&document.removeEventListener("keydown",x),document.addEventListener("keydown",x=i=>Te(i,t)),ee(Ve)||N()}function W(){o=!1,x&&(document.removeEventListener("keydown",x),x=null);let t=document.getElementById("je-active-streams-panel"),r=document.getElementById("je-active-streams"),a=t?.contains(document.activeElement);t?.classList.remove("je-as-panel-open"),r?.setAttribute("aria-expanded","false"),a&&(F(),r?.focus({preventScroll:!0}))}function at(){if(document.getElementById("je-active-streams-panel"))return;let t=l("div");t.id="je-active-streams-panel",t.setAttribute("role","dialog"),t.setAttribute("aria-label",u("activity_section_active_streams")),t.className="focuscontainer",t.tabIndex=-1,t.addEventListener("keydown",d=>Te(d,t));let r=l("div","je-as-panel-header"),a=l("button","je-as-panel-close");a.setAttribute("aria-label",u("awards_close")),a.appendChild(D("close","18px")),a.addEventListener("click",d=>{d.stopPropagation(),W()}),r.appendChild(l("span","je-as-panel-title",u("activity_section_active_streams"))),r.appendChild(a),t.appendChild(r),t.appendChild(l("div","je-as-panel-body")),document.body.appendChild(t);let i=l("button","je-as-refresh-btn");i.setAttribute("aria-label",u("common_refresh")),i.title=u("common_refresh"),i.appendChild(D("refresh","18px")),i.addEventListener("click",d=>{d.stopPropagation(),i.classList.add("je-as-refreshing"),i.addEventListener("animationend",()=>i.classList.remove("je-as-refreshing"),{once:!0}),N()}),r.insertBefore(i,a),z&&ot(t),b=d=>{let g=document.getElementById("je-active-streams"),c=d.target;o&&c instanceof Node&&!t.contains(c)&&g&&!g.contains(c)&&W()},document.addEventListener("click",b)}function it(){let t=document.querySelector(".videoOsd-appBar");if(t){let r=[...t.querySelectorAll('[aria-controls="app-sync-play-menu"], [aria-controls="app-remote-play-menu"]')];return(r.find(i=>i.offsetParent!==null)||r[0])?.parentElement||null}return document.querySelector(".skinHeader.osdHeader .headerRight")}function Se(t){let r=!!t.closest(".osdHeader, .videoOsd-appBar");t.classList.toggle("je-as-in-osd",r),t.classList.toggle("headerButton",!r),t.classList.toggle("headerButtonRight",!r)}function ne(t=0,r=A){if(r!==A||document.getElementById("je-active-streams")||t>20)return;let a=e.isVideoPage?.()?it():e.helpers?.getHeaderButtonTray?.()??null;if(!a){setTimeout(()=>ne(t+1,r),500);return}if(document.getElementById("je-active-streams"))return;let i=Re("button","paper-icon-button-light");i.classList.add("headerButton","headerButtonRight","paper-icon-button-light"),i.id="je-active-streams",i.type="button",i.title=u("active_streams_none"),i.setAttribute("aria-expanded",String(o)),i.dataset.headerLabel=e.t?.("activity_section_active_streams")??"";let d=l("i","material-icons je-as-icon","play_circle");d.setAttribute("aria-hidden","true");let g=l("span","je-as-sup");g.setAttribute("aria-hidden","true"),i.appendChild(d),i.appendChild(g),i.addEventListener("click",c=>{c.stopPropagation(),Ce()}),i.addEventListener("pointerenter",()=>{!o&&U()&&!ee(Ve)&&N()}),a.insertBefore(i,a.firstChild),Se(i),at(),N(!0)}function st(){if(m)return;let t=()=>{let r=document.getElementById("je-active-streams");r?(Se(r),L&&r!==Y&&xe(r,L.sessions)):ne(0)};if(e.helpers?.onBodyMutation)m=e.helpers.onBodyMutation("active-streams",t,{outsideCards:!0});else{let r=new MutationObserver(t);r.observe(document.body,{childList:!0,subtree:!0}),m={unsubscribe:()=>r.disconnect()}}}function re(){if(e.pluginConfig?.ActiveStreamsEnabled&&!(H&&U())){if(H&&q(),!be()){console.log(`${Z} Active Streams: skipping \u2014 not visible for this user.`);return}console.log(`${Z} Active Streams: initializing.`),H=ge(),z=K(),Ze(),st(),ne(0),f=e.core.lifecycle.register("active-streams"),window.addEventListener("je:spoiler-state-changed",te),f.track(()=>{window.removeEventListener("je:spoiler-state-changed",te)}),f.track(e.core.navigation.onNavigate(()=>{o&&J(),document.getElementById("je-active-streams")&&(o||!ee(vt))&&N()}))}}function q(){console.log(`${Z} Active Streams: destroying.`),A++,H=null,z=!1,m?.unsubscribe(),m=null,f&&(f.teardown(),f=null),b&&(document.removeEventListener("click",b),b=null),x&&(document.removeEventListener("keydown",x),x=null),B!==null&&(clearTimeout(B),B=null),o&&W(),document.getElementById("je-active-streams")?.remove(),Oe(e,"je-active-streams")?.remove(),document.getElementById("je-active-streams-panel")?.remove(),document.getElementById("je-active-streams-styles")?.remove(),o=!1,R=!1,E=null,L=null,M=null,Y=null,$=new Map}function lt({words:t}){let r=!!e.pluginConfig?.ActiveStreamsEnabled&&be();if(r&&!t&&H&&U()&&z===K()){ve();return}let a=o;H&&q(),r&&(re(),a&&Ce())}let dt=()=>K()&&!!e.pluginConfig?.ActiveStreamsEnabled&&[...document.querySelectorAll(".je-as-broadcast-textarea, .je-as-broadcast-input")].some(t=>t.value.trim());function ct(){e.live?.feature({name:"active-streams",config:["ActiveStreamsEnabled","ActiveStreamsAllUsers"],settings:["isAdmin"],answers:!0,words:!0,busy:dt,apply:lt}),e.live?.feature({name:"active-streams-titles",config:["SpoilerBlurEnabled","SpoilerReplaceTitle","SpoilerAdvancedMode"],first:!0,apply:te}),e.session?.onUserChange("active-streams",q),document.addEventListener("je:user-data-loaded",t=>{let r=t instanceof CustomEvent&&_(t.detail)?k(t.detail.epoch):void 0;r!==void 0&&typeof e.session?.isCurrent=="function"&&!e.session.isCurrent(r)||re()})}return{initialize:re,destroy:q,bindSession:ct}}var Ge=Le(),fe=Ye(Ge,()=>Me());Ie(Ge,["activeStreams"]).own.activeStreams={initialize:fe.initialize,destroy:fe.destroy};fe.bindSession();})();
})();
