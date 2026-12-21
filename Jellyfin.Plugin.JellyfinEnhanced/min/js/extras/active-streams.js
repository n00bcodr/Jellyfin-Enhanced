(() => {
"use strict";(()=>{function le(e,n,a){let o=n.core?.featureContext;if(typeof o!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return o(e,n,a)}function ce(e,n){return le("chrome",e,{facades:n})}function ue(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize before chrome modules");return e.JellyfinEnhanced}function pe(){return window.ApiClient}function q(e){return typeof e=="string"&&e.length>0?e:null}function $e(e){let n=null,a=null;try{n=q(e?.getCurrentUserId?.())}catch{}try{let o=e?.serverId;a=q(typeof o=="function"?o.call(e):o)||q(e?._serverInfo?.Id)}catch{}return{userId:n,serverId:a}}function fe(e,n){let a=$e(n),o=null;try{o=typeof e?.getEpoch=="function"?e.getEpoch():null}catch{o=null}let m=v=>{try{return q(v())}catch{return null}},f=m(()=>n?.accessToken?.()),x=m(()=>n?.getUrl?.("/"));return{userId:a.userId,serverId:a.serverId,epoch:o,client:n,credentialsCurrent:()=>m(()=>n?.accessToken?.())===f&&m(()=>n?.getUrl?.("/"))===x}}function me(e,n){return e.client===n.client&&e.credentialsCurrent()&&n.credentialsCurrent()&&e.userId===n.userId&&e.serverId===n.serverId&&e.epoch===n.epoch}var ge=`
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

/* Panel */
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

/* Session card */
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

/* Progress */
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
  border-radius: 3px;
  transition: width 0.4s;
}
.je-as-progress-time {
  font-size: 10px;
  color: rgba(255,255,255,0.35);
  white-space: nowrap;
}

/* Badges */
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

/* User row */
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

/* Panel open animation */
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

/* Poster thumbnail */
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

/* Clickable title */
.je-as-card-title-link {
  cursor: pointer;
  text-decoration: none;
  color: inherit;
}
.je-as-card-title-link:hover { text-decoration: underline; }

/* Transcode buffer behind the progress bar */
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

/* Last updated footer */
.je-as-panel-footer {
  font-size: 10px;
  color: rgba(255,255,255,0.45);
  text-align: right;
  padding-top: 6px;
  border-top: 1px solid rgba(255,255,255,0.08);
  margin-top: 2px;
}

/* Refresh button */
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

/* ── Broadcast button ──────────────────────────────────────────────────── */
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

/* ── Broadcast compose form ────────────────────────────────────────────── */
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
.je-as-broadcast-send:disabled { opacity: 0.5; cursor: not-allowed; }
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
}`;var be=ge;function he(e,n){let o=document.createElement.call(document,e,n);return o.getAttribute("is")!==n&&o.setAttribute("is",n),o}var V="🪼 Jellyfin Enhanced:",ze=5e3,B=e=>typeof e=="object"&&e!==null&&!Array.isArray(e),b=e=>typeof e=="string"?e:void 0,h=e=>typeof e=="number"&&Number.isFinite(e)?e:void 0,G=e=>typeof e=="boolean"?e:void 0;function Z(e){for(let n of Object.keys(e))e[n]===void 0&&delete e[n];return e}function X(e,n){return B(e)?Z(n(e)):void 0}function _e(e){return B(e)?Z({UserId:b(e.UserId),UserName:b(e.UserName),UserHasPrimaryImage:G(e.UserHasPrimaryImage),Client:b(e.Client),DeviceName:b(e.DeviceName),RemoteEndPoint:b(e.RemoteEndPoint),NowPlayingItem:X(e.NowPlayingItem,n=>({Id:b(n.Id),Name:b(n.Name),SeriesName:b(n.SeriesName),RunTimeTicks:h(n.RunTimeTicks),ProductionYear:h(n.ProductionYear),ParentIndexNumber:h(n.ParentIndexNumber),IndexNumber:h(n.IndexNumber),ImageTags:B(n.ImageTags)?Object.fromEntries(Object.entries(n.ImageTags).filter(a=>typeof a[1]=="string")):void 0,SeriesId:b(n.SeriesId),SeriesPrimaryImageTag:b(n.SeriesPrimaryImageTag),MediaStreams:Array.isArray(n.MediaStreams)?n.MediaStreams.filter(B).map(a=>Z({Type:b(a.Type),Codec:b(a.Codec),BitRate:h(a.BitRate)})):void 0})),PlayState:X(e.PlayState,n=>({IsPaused:G(n.IsPaused),PositionTicks:h(n.PositionTicks),PlayMethod:b(n.PlayMethod)})),TranscodingInfo:X(e.TranscodingInfo,n=>({IsVideoDirect:G(n.IsVideoDirect),VideoCodec:b(n.VideoCodec),AudioCodec:b(n.AudioCodec),Bitrate:h(n.Bitrate),CompletionPercentage:h(n.CompletionPercentage),TranscodeReasons:Array.isArray(n.TranscodeReasons)?n.TranscodeReasons.filter(a=>typeof a=="string"):void 0,Width:h(n.Width),Height:h(n.Height),Framerate:h(n.Framerate)}))}):null}function xe(e){return Array.isArray(e)?e.map(_e).filter(n=>n!==null):null}function qe(e){if(!B(e))throw new Error("Invalid broadcast response");let n=h(e.sent),a=h(e.skipped);if(n===void 0||a===void 0)throw new Error("Invalid broadcast response");let o=Array.isArray(e.errors)?e.errors.map(String):[];return{sent:n,skipped:a,errors:o}}function ye(e){if(!e)return"0:00";let n=Math.floor(e/1e7),a=Math.floor(n/3600),o=Math.floor(n%3600/60),m=n%60;return a>0?`${a}:${String(o).padStart(2,"0")}:${String(m).padStart(2,"0")}`:`${o}:${String(m).padStart(2,"0")}`}var je=e=>{let n=Math.round(e/1e3);return n>=1e3?`${(n/1e3).toFixed(1)} Mbps`:`${n} kbps`};function Ve(e,n=(a,o)=>o){let a=[],o=e.TranscodingInfo,m=e.PlayState||{};if(o&&o.IsVideoDirect===!1)a.push({label:"Transcoding",cls:"je-as-badge-transcode"}),o.VideoCodec&&a.push({label:o.VideoCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.AudioCodec&&a.push({label:o.AudioCodec.toUpperCase(),cls:"je-as-badge-neutral"}),o.Bitrate&&a.push({label:je(o.Bitrate),cls:"je-as-badge-neutral"}),o.Width&&o.Height&&a.push({label:`${o.Width}×${o.Height}`,cls:"je-as-badge-neutral"}),o.Framerate&&a.push({label:`${Math.round(o.Framerate)}fps`,cls:"je-as-badge-neutral"});else{m.PlayMethod==="DirectStream"?a.push({label:n("activity_direct_stream","Direct Stream"),cls:"je-as-badge-stream"}):a.push({label:"Direct Play",cls:"je-as-badge-direct"});let f=e.NowPlayingItem?.MediaStreams?.find(x=>x.Type==="Video");f?.Codec&&a.push({label:f.Codec.toUpperCase(),cls:"je-as-badge-neutral"}),f?.BitRate&&a.push({label:je(f.BitRate),cls:"je-as-badge-neutral"})}if(m.PlayMethod==="Transcode"&&o?.TranscodeReasons?.length){let f=e.NowPlayingItem?.MediaStreams||[];for(let x of o.TranscodeReasons){a.push({label:x.replace(/([A-Z])/g," $1").trim(),cls:"je-as-badge-reason"});let v=x==="AudioCodecNotSupported"?[f.find(j=>j.Type==="Audio")?.Codec,o.AudioCodec]:x==="VideoCodecNotSupported"?[f.find(j=>j.Type==="Video")?.Codec,o.VideoCodec]:null,[M,y]=v??[];M&&y&&M.toLowerCase()!==y.toLowerCase()&&a.push({label:`${M.toUpperCase()} → ${y.toUpperCase()}`,cls:"je-as-badge-reason"})}}return a}function De(e){let n=e.filter(f=>f.NowPlayingItem&&!f.PlayState?.IsPaused),a=e.filter(f=>f.NowPlayingItem&&f.PlayState?.IsPaused),o=n.length+a.length;if(o===0)return{icon:"play_circle",sup:"",active:!1,title:"No active streams"};if(n.length===0)return{icon:"pause_circle",sup:`${o}`,active:!0,title:`${o} stream${o>1?"s":""} paused`};if(o===1)return{icon:"person",sup:"1",active:!0,title:"1 active stream"};let m=a.length?`, ${a.length} paused`:"";return{icon:"group",sup:`${o}`,active:!0,title:`${n.length} playing${m}`}}function We(e,n){let a=e.split("|"),o=a[0]||"{count} Active Stream",m=a[1]||a[0]||"{count} Active Streams";return(n===1?o:m).replace("{count}",String(n))}function ve(e,n){let a=window,o=!1,m=null,f=null,x=null,v=null,M="",y=!1,j=null,I=0,L=null,U=!1,C=(t,r)=>e.t?.(t)||r,J=()=>fe(e.session,n()),D=()=>e.helpers?.isAdmin?.()===!0,Se=()=>D()||e.pluginConfig?.ActiveStreamsAllUsers===!0,z=()=>L!==null&&me(L,J());function we(){try{return e.themer?.getThemeVariables?.()?.primaryAccent||"#00a4dc"}catch{return"#00a4dc"}}let ee=()=>{document.documentElement.style.setProperty("--je-as-accent",we())};function Te(){if(document.getElementById("je-active-streams-styles"))return;let t=document.createElement("style");t.id="je-active-streams-styles",t.textContent=be,document.head.appendChild(t)}async function ke(t){if(t){let r=xe(e.takePrefetched?.("ActiveStreamSessions",ze));if(r)return r}try{return xe(await e.core.api.plugin("/active-streams/sessions"))}catch{return null}}function s(t,r,i){let d=document.createElement(t);return r&&(d.className=r),i!==void 0&&(d.textContent=i),d}function A(t,r){let i=s("span","material-icons",t);return r&&(i.style.fontSize=r),i}function Ie(t){try{a.Emby?.Page?.showItem?a.Emby.Page.showItem(t):window.location.hash=`#!/details?id=${t}`}catch{window.location.hash=`#!/details?id=${t}`}}function Ee(t,r){let i=n(),d=t.PlayState||{},c=r.SeriesName||r.Name||"Unknown",u=r.SeriesName?`S${String(r.ParentIndexNumber||0).padStart(2,"0")}E${String(r.IndexNumber||0).padStart(2,"0")} · ${r.Name}`:r.ProductionYear?String(r.ProductionYear):"",l=d.PositionTicks||0,g=r.RunTimeTicks||0,E=g?Math.min(100,l/g*100).toFixed(1):0,S=s("div","je-as-card je-as-card-with-poster"),O=()=>s("div","je-as-poster-placeholder"),w=!!(r.SeriesId&&r.SeriesPrimaryImageTag),H=w?r.SeriesId:r.Id,P=w?r.SeriesPrimaryImageTag:r.ImageTags?.Primary;if(P&&H&&i){let p=s("img","je-as-poster");p.alt="",p.loading="lazy",p.src=i.getImageUrl(H,{type:"Primary",tag:P,height:120,quality:80}),p.addEventListener("error",()=>{p.replaceWith(O())}),S.appendChild(p)}else S.appendChild(O());let T=s("div","je-as-card-main"),N=s("div","je-as-card-top"),F=s("div","je-as-card-info"),K=s("div","je-as-card-title"),ae=r.Id;if(ae&&i){let p=s("a","je-as-card-title-link",c);p.href="#",p.addEventListener("click",k=>{k.preventDefault(),Ie(ae)}),K.appendChild(p)}else K.textContent=c;F.appendChild(K),u&&F.appendChild(s("div","je-as-card-subtitle",u));let Fe=s("span",`je-as-state ${d.IsPaused?"je-as-state-paused":"je-as-state-playing"}`,d.IsPaused?C("downloads_status_paused","Paused"):C("toast_playing","Playing"));N.appendChild(F),N.appendChild(Fe),T.appendChild(N);let Y=t.TranscodingInfo;if(g){let p=s("div","je-as-progress-row"),k=s("div","je-as-progress-bar");if(Y&&Y.CompletionPercentage!=null){let de=s("div","je-as-transcode-fill");de.style.width=`${Math.min(100,Y.CompletionPercentage).toFixed(1)}%`,k.appendChild(de)}let ie=s("div","je-as-progress-fill");ie.style.width=`${E}%`,k.appendChild(ie),p.appendChild(k),p.appendChild(s("span","je-as-progress-time",`${ye(l)} / ${ye(g)}`)),T.appendChild(p)}let se=s("div","je-as-badges");for(let p of Ve(t,C))se.appendChild(s("span",`je-as-badge ${p.cls}`,p.label));T.appendChild(se);let $=s("div","je-as-user");if(t.UserId&&t.UserHasPrimaryImage&&i){let p=s("img","je-as-avatar");p.alt="",p.src=i.getUrl(`Users/${t.UserId}/Images/Primary`)+"?height=20&quality=80";let k=A("person");k.style.display="none",p.addEventListener("error",()=>{p.style.display="none",k.style.display="inline"}),$.appendChild(p),$.appendChild(k)}else $.appendChild(A("person"));if($.appendChild(s("span",void 0,[t.UserName,t.Client,t.DeviceName].filter(Boolean).join(" · "))),T.appendChild($),t.RemoteEndPoint){let p=s("div","je-as-user");p.appendChild(A("router")),p.appendChild(s("span",void 0,t.RemoteEndPoint)),T.appendChild(p)}return S.appendChild(T),S}function Pe(t){let r=document.getElementById("je-active-streams-panel");if(!r)return;let i=(t||[]).filter(l=>l.NowPlayingItem),d=r.querySelector(".je-as-panel-title");d&&(d.textContent=t===null?C("active_streams_unavailable","Sessions unavailable"):i.length?We(C("active_streams_count","{count} Active Stream|{count} Active Streams"),i.length):C("active_streams_none","No Active Streams"));let c=r.querySelector(".je-as-panel-body");if(!c)return;if(c.replaceChildren(),t===null)c.appendChild(s("div","je-as-panel-error",C("active_streams_load_failed","Could not load active streams. Try refreshing.")));else if(!i.length)c.appendChild(s("div","je-as-panel-empty",C("active_streams_none","No active streams")));else for(let l of i)l.NowPlayingItem&&c.appendChild(Ee(l,l.NowPlayingItem));let u=r.querySelector(".je-as-panel-footer");u||(u=s("div","je-as-panel-footer"),r.appendChild(u)),t===null?u.textContent=v?C("active_streams_last_success","Last successful update: {time}").replace("{time}",v.toLocaleTimeString()):"":v&&(u.textContent=`Updated ${v.toLocaleTimeString()}`)}async function _(t=!1){let r=I,i=await ke(t);if(r!==I||!z())return;i!==null&&(v=new Date);let d=document.getElementById("je-active-streams");if(!d)return;let c=d.querySelector(".je-as-icon"),u=d.querySelector(".je-as-sup");if(d.classList.remove("je-as-active","je-as-err"),!i)c&&(c.textContent="cast"),u&&(u.textContent=""),d.classList.add("je-as-err"),d.title="Failed to fetch sessions";else{let l=De(i);c&&(c.textContent=l.icon),u&&(u.textContent=l.sup),l.active&&d.classList.add("je-as-active"),d.title=l.title}o&&Pe(i)}function te(t){t.result.className="je-as-broadcast-result",t.result.textContent="",t.text.value="",t.header.value="",t.timeout.value="10"}function Be(t){y=!y,t.button.classList.toggle("je-as-broadcast-active",y),t.form.classList.toggle("je-as-broadcast-form-open",y),y&&(te(t),t.text.focus())}function ne(t){y=!1,t.button.classList.remove("je-as-broadcast-active"),t.form.classList.remove("je-as-broadcast-form-open"),te(t)}async function Me(t,r,i,d,c){let u;try{let l=qe(await e.core.api.plugin("/active-streams/broadcast",{method:"POST",body:{header:t||null,text:r,timeoutMs:i},skipRetry:!0})),g=l.errors.length?` (${l.errors.length} error${l.errors.length>1?"s":""})`:"";u={ok:!0,text:`Sent to ${l.sent} of ${l.sent+l.skipped} sessions${g}`}}catch(l){let g=B(l)?l.status:void 0,E=l instanceof Error?l.message:String(l);u=g?{ok:!1,text:`Error: ${(B(l)?b(l.responseText):void 0)||E}`}:{ok:!1,text:`Failed: ${E}`}}c===I&&(d.className=`je-as-broadcast-result ${u.ok?"je-as-broadcast-ok":"je-as-broadcast-err"}`,d.textContent=u.text)}function Le(t){if(t.querySelector(".je-as-broadcast-btn"))return;let r=t.querySelector(".je-as-panel-header");if(!r)return;let i=s("div","je-as-broadcast-form"),d=s("input","je-as-broadcast-input");d.type="text",d.placeholder="e.g. Server Message",d.maxLength=200;let c=s("textarea","je-as-broadcast-textarea");c.placeholder="e.g. Server shutting down in 10 minutes",c.maxLength=1e3;let u=s("div","je-as-broadcast-timeout-row"),l=s("input","je-as-broadcast-timeout-input");l.type="number",l.value="10",l.min="1",l.max="3600",u.appendChild(s("span","je-as-broadcast-timeout-label","Timeout (s):")),u.appendChild(l);let g=s("div","je-as-broadcast-result"),E=s("div","je-as-broadcast-actions"),S=s("button","je-as-broadcast-send","Send"),O=s("button","je-as-broadcast-cancel","Cancel");E.appendChild(O),E.appendChild(S),i.appendChild(s("div","je-as-broadcast-field-label","Title (optional)")),i.appendChild(d),i.appendChild(s("div","je-as-broadcast-field-label","Message (required)")),i.appendChild(c),i.appendChild(s("div","je-as-broadcast-field-note","⚠ Title may not show on all clients (web UI). Message is always visible.")),i.appendChild(u),i.appendChild(g),i.appendChild(E);let w=s("button","je-as-broadcast-btn");w.setAttribute("aria-label","Broadcast message to all sessions"),w.title="Broadcast message",w.appendChild(A("campaign","18px")),r.insertBefore(w,r.querySelector(".je-as-panel-close")),t.insertBefore(i,t.querySelector(".je-as-panel-body"));let H={button:w,form:i,result:g,text:c,header:d,timeout:l};w.addEventListener("click",P=>{P.stopPropagation(),Be(H)}),O.addEventListener("click",P=>{P.stopPropagation(),ne(H)}),S.addEventListener("click",P=>{P.stopPropagation(),(async()=>{let T=c.value.trim();if(!T){c.focus();return}if(!z()||!U||!D()){console.warn(`${V} Active Streams: broadcast refused, the signed-in account changed.`),R();return}let N=I,F=parseFloat(l.value)||10;S.disabled=!0,g.className="je-as-broadcast-result",g.textContent="",await Me(d.value.trim()||void 0,T,Math.round(F*1e3),g,N),N===I&&(S.disabled=!1,j!==null&&clearTimeout(j),j=setTimeout(()=>{j=null,ne(H)},3e3))})()})}function Ae(){if(!z()){R();return}let t=document.getElementById("je-active-streams-panel");if(t){if(o=!o,o){let r=document.getElementById("je-active-streams");t.style.top=r?.closest(".osdHeader, .videoOsd-appBar")?r.getBoundingClientRect().bottom+2+"px":M}t.classList.toggle("je-as-panel-open",o),o&&_()}}function He(){if(document.getElementById("je-active-streams-panel"))return;let t=s("div");t.id="je-active-streams-panel";let r=s("div","je-as-panel-header"),i=s("button","je-as-panel-close");i.setAttribute("aria-label","Close sessions panel"),i.appendChild(A("close","18px")),i.addEventListener("click",u=>{u.stopPropagation(),o=!1,t.classList.remove("je-as-panel-open")}),r.appendChild(s("span","je-as-panel-title","Sessions")),r.appendChild(i),t.appendChild(r),t.appendChild(s("div","je-as-panel-body")),document.body.appendChild(t);let d=e.helpers?.getHeaderBottom?.()??0;d>0&&(t.style.top=d+2+"px",M=t.style.top);let c=s("button","je-as-refresh-btn");c.setAttribute("aria-label","Refresh sessions"),c.title="Refresh",c.appendChild(A("refresh","18px")),c.addEventListener("click",u=>{u.stopPropagation(),c.classList.add("je-as-refreshing"),c.addEventListener("animationend",()=>c.classList.remove("je-as-refreshing"),{once:!0}),_()}),r.insertBefore(c,i),U&&Le(t),x=u=>{let l=document.getElementById("je-active-streams"),g=u.target;o&&g instanceof Node&&!t.contains(g)&&l&&!l.contains(g)&&(o=!1,t.classList.remove("je-as-panel-open"))},document.addEventListener("click",x)}function Ne(){let t=document.querySelector(".videoOsd-appBar");if(t){let r=[...t.querySelectorAll('[aria-controls="app-sync-play-menu"], [aria-controls="app-remote-play-menu"]')];return(r.find(d=>d.offsetParent!==null)||r[0])?.parentElement||null}return document.querySelector(".skinHeader.osdHeader .headerRight")}function re(t){let r=!!t.closest(".osdHeader, .videoOsd-appBar");t.classList.toggle("je-as-in-osd",r),t.classList.toggle("headerButton",!r),t.classList.toggle("headerButtonRight",!r)}function W(t=0,r=I){if(r!==I||document.getElementById("je-active-streams")||t>20)return;let i=e.isVideoPage?.()?Ne():e.helpers?.getHeaderButtonTray?.()??null;if(!i){setTimeout(()=>W(t+1,r),500);return}if(document.getElementById("je-active-streams"))return;let d=he("button","paper-icon-button-light");d.classList.add("headerButton","headerButtonRight","paper-icon-button-light"),d.id="je-active-streams",d.type="button",d.title="No active streams",d.dataset.headerLabel=e.t?.("activity_section_active_streams")??"";let c=s("i","material-icons je-as-icon","play_circle");c.setAttribute("aria-hidden","true");let u=s("span","je-as-sup");u.setAttribute("aria-hidden","true"),d.appendChild(c),d.appendChild(u),d.addEventListener("click",l=>{l.stopPropagation(),Ae()}),i.insertBefore(d,i.firstChild),re(d),He(),ee(),_(!0)}function Re(){if(m)return;let t=()=>{let r=document.getElementById("je-active-streams");r?re(r):W(0)};if(e.helpers?.onBodyMutation)m=e.helpers.onBodyMutation("active-streams",t);else{let r=new MutationObserver(t);r.observe(document.body,{childList:!0,subtree:!0}),m={unsubscribe:()=>r.disconnect()}}}function oe(){if(e.pluginConfig?.ActiveStreamsEnabled&&!(L&&z())){if(L&&R(),!Se()){console.log(`${V} Active Streams: skipping — not visible for this user.`);return}console.log(`${V} Active Streams: initializing.`),L=J(),U=D(),Te(),Re(),W(0),f=e.core.lifecycle.register("active-streams"),f.track(e.core.navigation.onNavigate(()=>{ee(),document.getElementById("je-active-streams")&&_()}))}}function R(){console.log(`${V} Active Streams: destroying.`),I++,L=null,U=!1,m?.unsubscribe(),m=null,f&&(f.teardown(),f=null),x&&(document.removeEventListener("click",x),x=null),j!==null&&(clearTimeout(j),j=null),document.getElementById("je-active-streams")?.remove(),document.getElementById("je-active-streams-panel")?.remove(),document.getElementById("je-active-streams-styles")?.remove(),o=!1,y=!1,v=null}function Oe(){e.session?.onUserChange("active-streams",R),document.addEventListener("je:user-data-loaded",t=>{let r=t instanceof CustomEvent&&B(t.detail)?h(t.detail.epoch):void 0;r!==void 0&&typeof e.session?.isCurrent=="function"&&!e.session.isCurrent(r)||oe()})}return{initialize:oe,destroy:R,bindSession:Oe}}var Ce=ue(),Q=ve(Ce,()=>pe());ce(Ce,["activeStreams"]).own.activeStreams={initialize:Q.initialize,destroy:Q.destroy};Q.bindSession();})();
})();
