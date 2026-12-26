(() => {
"use strict";(()=>{function I(n){let a="key"in n?n.key:void 0,u="keyCode"in n?n.keyCode:void 0;return a==="Escape"||a==="BrowserBack"||a==="GoBack"||u===27||u===10009||u===461}function S(){let n=window;if(!n.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return n.JellyfinEnhanced}var x=()=>S().core?.mediaLanguage?.dateLocale?.();function E(n,a,u,d,e){let t=n.firstElementChild,s=d>0?Math.max(0,Math.min(100,u/d*100)):0;t instanceof HTMLElement&&(t.style.width=`${s}%`);let r=a.querySelector(".progress-time"),i=a.querySelector(".progress-ends-at"),o=a.querySelector(".progress-percentage");if(r&&(r.textContent=`${C(u)} / ${C(d)}`),o&&(o.textContent=e("pausescreen_watched_percent",{percent:Math.round(s)})),i)if(d>0&&u<d){let c=d-u,h=new Date(Date.now()+c*1e3).toLocaleTimeString(x(),{hour:"numeric",minute:"2-digit"});i.textContent=e("pausescreen_ends_at",{time:h})}else i.textContent=""}function k(n){if(!n)return"";let a=Math.floor(n/6e8),u=Math.floor(a/60),d=a%60;return u>0?`${u}h ${d}m`:`${d}m`}var y=n=>n>=500||n===408||n===429;function C(n){if(!isFinite(n)||n<=0)return"0:00";let a=Math.floor(n%60).toString().padStart(2,"0"),u=Math.floor(n/60%60).toString().padStart(2,"0"),d=Math.floor(n/3600);return d>0?`${d}:${u}:${a}`:`${Number(u)}:${a}`}function T(n,a){return!!a?.isConnected&&!!n.isVideoPage?.()}var L='[data-je-own-keys], #jellyfin-enhanced-panel, .je-bm-player-modal-overlay, .dialogContainer .dialog, .dialog.opened, .actionSheet, .MuiModal-root, [role="dialog"]:not(#pause-screen-overlay)',P=n=>n instanceof Element&&!!n.closest(L),M=()=>[...document.querySelectorAll(L)].some(n=>{let{display:a,visibility:u}=getComputedStyle(n);return a!=="none"&&u!=="hidden"&&!n.closest('.hide, [hidden], [aria-hidden="true"]')});function R(n,a,u,d){let e=(i,o)=>i?[`${u}/Items/${encodeURIComponent(i)}/Images/${n}${o?`?tag=${encodeURIComponent(o)}`:""}`]:[],t=n==="Backdrop"?a.BackdropImageTags?.[0]:a.ImageTags?.[n];if(t)return e(d,t);if(n==="Disc")return[...e(a.ParentId),...e(a.SeriesId)];let[s,r]=n==="Logo"?[a.ParentLogoItemId,a.ParentLogoImageTag]:[a.ParentBackdropItemId,a.ParentBackdropImageTags?.[0]];return r?e(s,r):[]}function m(n){let a=window.JellyfinEnhanced?.core?.sharedModules?.[n];if(!a)throw new Error(`${n} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return a}function f(n,a){return n[a]}var H=m("features/player/lifetime"),A=f(H,"createPlayerLifetime");var D=`
            :root {
              --pause-screen-overlay-bg: rgba(0,0,0,.78);
              --pause-screen-blur: 50px;
              --pause-screen-logo-max-w: 45vw;
              --pause-screen-logo-max-h: 20vh;
              --pause-screen-logo-top: 20vh;
              --pause-screen-logo-left: 8vw;

              --pause-screen-details-top: 45vh;
              --pause-screen-details-left: 8vw;
              --pause-screen-details-gap: 2rem;
              --pause-screen-text-size: 1.2rem;

              --pause-screen-plot-top: 55vh;
              --pause-screen-plot-left: 8vw;
              --pause-screen-plot-max-w: 50vw;
              --pause-screen-plot-font: 1.25rem;

              --pause-screen-progress-top: 85vh;
              --pause-screen-progress-width: 48vw;
              --pause-screen-progress-height: 6px;
              --pause-screen-progress-radius: 999px;

              --pause-screen-disc-w: 26vw;
              --pause-screen-disc-right: 5vw;
              --pause-screen-disc-rot-sec: 60s;
            }

            #pause-screen-overlay {
              position: fixed; inset: 0;
              display: none;
              z-index: 99;
              color: #fff;
              font-family: inherit;
              background: var(--pause-screen-overlay-bg);
            }
            #pause-screen-overlay[aria-hidden="false"] { display: flex; }

            .pause-screen-active .videoOsdBottom { opacity: 0 !important; pointer-events: none !important; }


            .pause-screen-active .skinHeader.osdHeader {
                z-index: 100 !important;
                opacity: 0.9 !important;
                visibility: visible !important;
                background: transparent !important;
                width: 10vw !important;

            }
            .pause-screen-active .skinHeader.osdHeader .headerRight {
                display: none !important;
            }

            .pause-screen-active .skinHeader.osdHeader {
                visibility: hidden !important;
            }

            .pause-screen-active .headerBackButton,
            .pause-screen-active .skinHeader.osdHeader .videoOsd-appBar > button:first-child {
                visibility: visible !important;
            }

            #pause-screen-content {
              position: relative;
              width: 100%; height: 100%;
              backdrop-filter: blur(var(--pause-screen-blur)) brightness(0.5);
              outline: none;
            }


            #pause-screen-backdrop {
              position: absolute; inset: 0;
              background-position: center;
              background-size: cover;
              opacity: .28;
              pointer-events: none;
            }

            #pause-screen-logo {
              position: absolute;
              max-width: var(--pause-screen-logo-max-w);
              max-height: var(--pause-screen-logo-max-h);
              width: auto; height: auto;
              top: var(--pause-screen-logo-top);
              left: var(--pause-screen-logo-left);
              display: block;
              object-fit: contain;
            }

            #pause-screen-details {
              position: absolute;
              top: var(--pause-screen-details-top);
              left: var(--pause-screen-details-left);
              display: flex; gap: var(--pause-screen-details-gap); align-items: center;
              font-size: var(--pause-screen-text-size);
            }

            #pause-screen-plot {
              position: absolute;
              top: var(--pause-screen-plot-top);
              left: var(--pause-screen-plot-left);
              max-width: var(--pause-screen-plot-max-w);
              height: 25vh;
              display: block;
              font-size: var(--pause-screen-plot-font);
              line-height: 1.6;
              overflow-y: auto;
              text-align: left;
            }

            #pause-screen-disc {
              position: absolute;
              top: calc(50vh - (var(--pause-screen-disc-w) / 2));
              right: var(--pause-screen-disc-right);
              width: var(--pause-screen-disc-w);
              height: auto;
              display: block;
              animation: pause-screen-spin var(--pause-screen-disc-rot-sec) linear infinite;
              z-index: 1;
              filter: brightness(80%);
            }

            @keyframes pause-screen-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }


            #pause-screen-progress-wrap {
              position: absolute;
              top: var(--pause-screen-progress-top);
              left: var(--pause-screen-details-left);
              width: var(--pause-screen-progress-width);
              user-select: none;
            }
            #pause-screen-progress-bar {
              width: 100%;
              height: var(--pause-screen-progress-height);
              border-radius: var(--pause-screen-progress-radius);
              background: rgba(255,255,255,.18);
              overflow: hidden;
              position: relative;
            }
            #pause-screen-progress-bar > span {
              display: block;
              height: 100%;
              width: 0%;
              background: rgba(255,255,255,.9);
              forced-color-adjust: none;
            }
            #pause-screen-progress-meta {
              margin-top: .5rem;
              font-size: 0.9rem;
              opacity: .9;
              display: flex;
            }
            #pause-screen-progress-meta span::before {
              content: '\u2022';
              margin: 1em;
            }
            #pause-screen-progress-meta .progress-ends-at::after {
              content: '\u2022';
              margin: 1em;
            }
            #pause-screen-close-btn {
              position: absolute;
              top: 20px;
              right: 20px;
              background: rgba(0,0,0,0.1);
              border: 1px solid rgba(255,255,255,0.2);
              color: white;
              width: 1.5em;
              height: 1.5em;
              border-radius: 50%;
              font-size: 1.5em;
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: pointer;
              z-index: 2;
              transition: background 0.2s;
            }
            #pause-screen-close-btn:hover {
              background: rgba(0,0,0,0.8);
            }
            #pause-screen-close-btn:focus-visible {
              background: rgba(0,0,0,0.8);
              outline: 2px solid #fff;
              outline-offset: 2px;
            }
            .layout-tv #pause-screen-close-btn:focus {
              background: rgba(0,0,0,0.8);
              outline: 2px solid #fff;
              outline-offset: 2px;
            }

            #pause-screen-focus-start, #pause-screen-focus-end {
              position: fixed; width:1px; height:1px; overflow:hidden; clip: rect(0 0 0 0);
            }

            #pause-screen-progress-meta .progress-percentage {
                font-size: inherit !important;
                font-weight: normal !important;
                color: inherit !important;
                min-width: auto !important;
                text-align: left !important;
            }


            @media (max-width: 1400px) {
              :root {
                --pause-screen-logo-max-w: 40vw;
                --pause-screen-logo-top: 18vh;
                --pause-screen-logo-left: 6vw;
                --pause-screen-details-top: 42vh;
                --pause-screen-details-left: 6vw;
                --pause-screen-plot-top: 50vh;
                --pause-screen-plot-left: 6vw;
                --pause-screen-plot-max-w: 48vw;
                --pause-screen-disc-w: 24vw;
                --pause-screen-disc-right: 4vw;
                --pause-screen-progress-width: 44vw;
              }
            }


            @media (max-width: 768px) {
              :root {
                --pause-screen-logo-max-w: 70vw;
                --pause-screen-logo-top: 12vh;
                --pause-screen-logo-left: 50%;
                --pause-screen-progress-width: 80vw;
                --pause-screen-progress-top: 88vh;
              }
              #pause-screen-logo { transform: translateX(-50%); }
              #pause-screen-details {
                left: 50%; transform: translateX(-50%);
                top: 32vh; font-size: 14px; justify-content: center;
              }
              #pause-screen-plot {
                top: 40vh; left: 50%; transform: translateX(-50%);
                max-width: 85vw; text-align: center; font-size: 15px; height: 45vh;
              }
              #pause-screen-disc {
                display: none;
              }

              #pause-screen-progress-meta { flex-wrap: wrap; justify-content: space-between; column-gap: 1em; }
              #pause-screen-progress-meta span { white-space: nowrap; }
              #pause-screen-progress-meta span::before, #pause-screen-progress-meta .progress-ends-at::after { content: none; }
            }


            @media (max-height: 500px) and (orientation: landscape) {
              :root {
                --pause-screen-logo-max-h: 18vh;
                --pause-screen-logo-top: 8vh;
                --pause-screen-details-top: 30vh;
                --pause-screen-plot-top: 40vh;
                --pause-screen-plot-max-w: 45vw;
                --pause-screen-plot-font: 14px;
                --pause-screen-progress-top: 78vh;
                --pause-screen-disc-w: 22vw;
              }
              #pause-screen-plot { height: 35vh; }
              #pause-screen-disc { display: block; }
            }


            @media (prefers-reduced-motion: reduce) {
              #pause-screen-disc { animation: none !important; }
            }


            #pause-screen-logo:not([src]), #pause-screen-disc:not([src]) { display: none; }

          `;var O=D;var $=m("features/player/host"),B=f($,"playerHost");var z=m("features/player/wire"),j=f(z,"decodeItem");var{JE:l,ApiClient:v,ctx:g}=B(),b=A(l,"pause-screen"),V=500,q=6;l.initializePauseScreen=function(){if(!l.currentSettings.pauseScreenEnabled){l.pauseScreenInstance?.destroy(),console.log("\u{1FABC} Jellyfin Enhanced: Custom Pause Screen is disabled.");return}let n=(l.currentSettings.pauseScreenDelaySeconds??5)*1e3;if(l.pauseScreenInstance?.overlay?.isConnected){l.pauseScreenInstance.setDelay(n);return}l.pauseScreenInstance?.destroy();let a=()=>g.own.nowPlaying;class u{constructor(){this.generation=0;this.destroyed=!1;this.currentVideo=null;this.currentItemId=null;this.readyItemId=null;this.failedItemId=null;this.askAgain=!1;this.syncing=0;this.pictureMissed=!1;this.cleanupListeners=null;this.imgBlobCache=new Map;this.itemCache=new Map;this.fetchAbort=null;this.observer=null;this.prevFocused=null;this.pauseScreenDelayMs=n;this.pauseScreenTimer=null;this.lastUserInteractionAt=performance.now();this.interactionListeners=null;this._dismissedThisPause=!1;this.overlay=document.createElement("div");this.overlayContent=document.createElement("div");this.overlayLogo=document.createElement("img");this.overlayPlot=document.createElement("div");this.overlayDetails=document.createElement("div");this.overlayDisc=document.createElement("img");this.overlayBackdrop=document.createElement("div");this.progressWrap=document.createElement("div");this.progressBar=document.createElement("div");this.progressMeta=document.createElement("div");this.focusStart=document.createElement("div");this.focusEnd=document.createElement("div");this.closeButton=document.createElement("button");this.keyboardListener=null;this.imageRequests=new Set;this.init()}init(){this.releaseReset=b.onReset(()=>{!this.destroyed&&!T(l,this.currentVideo)&&this.clearState()}),this.releaseUser=l.session?.onUserChange("pause-screen",()=>{if(!this.destroyed){this.clearState();for(let e of this.imgBlobCache.values())URL.revokeObjectURL(e);this.imgBlobCache.clear(),this.itemCache.clear()}}),this.injectStyles(),this.createOverlay(),this.setupKeyboardAccessibility(),this.setupVideoObserver()}authorization(){return{Authorization:`MediaBrowser Token="${v.accessToken()}"`}}injectStyles(){let e=document.createElement("style");e.id="pause-screen-style",e.textContent=O,document.head.appendChild(e)}createOverlay(){this.overlay=document.createElement("div"),this.overlay.id="pause-screen-overlay",this.overlay.setAttribute("role","dialog"),this.overlay.setAttribute("aria-hidden","true"),this.overlay.setAttribute("aria-modal","true"),this.focusStart=document.createElement("div"),this.focusStart.id="pause-screen-focus-start",this.focusStart.tabIndex=0,this.focusEnd=document.createElement("div"),this.focusEnd.id="pause-screen-focus-end",this.focusEnd.tabIndex=0,this.overlayContent=document.createElement("div"),this.overlayContent.id="pause-screen-content",this.overlayContent.tabIndex=-1,this.overlayBackdrop=document.createElement("div"),this.overlayBackdrop.id="pause-screen-backdrop",this.overlayLogo=document.createElement("img"),this.overlayLogo.id="pause-screen-logo",this.overlayDetails=document.createElement("div"),this.overlayDetails.id="pause-screen-details",this.overlayPlot=document.createElement("div"),this.overlayPlot.id="pause-screen-plot",this.progressWrap=document.createElement("div"),this.progressWrap.id="pause-screen-progress-wrap",this.progressBar=document.createElement("div"),this.progressBar.id="pause-screen-progress-bar";let e=document.createElement("span");this.progressBar.appendChild(e),this.progressMeta=document.createElement("div"),this.progressMeta.id="pause-screen-progress-meta",this.progressMeta.innerHTML=`
              <span class="progress-time"></span>
              <span class="progress-percentage"></span>
              <span class="progress-ends-at"></span>
          `,this.progressWrap.appendChild(this.progressBar),this.progressWrap.appendChild(this.progressMeta),this.overlayDisc=document.createElement("img"),this.overlayDisc.id="pause-screen-disc";let t=document.createElement("button");t.id="pause-screen-close-btn",t.innerHTML="&times;",t.onclick=()=>{this.hideOverlay(!0),this.keepSecondPress()},this.closeButton=t,this.overlayContent.appendChild(this.overlayBackdrop),this.overlayContent.appendChild(this.overlayLogo),this.overlayContent.appendChild(this.overlayDetails),this.overlayContent.appendChild(this.overlayPlot),this.overlayContent.appendChild(this.progressWrap),this.overlayContent.appendChild(t),this.overlay.appendChild(this.focusStart),this.overlay.appendChild(this.overlayContent),this.overlay.appendChild(this.overlayDisc),this.overlay.appendChild(this.focusEnd),document.body.appendChild(this.overlay),this.overlay.addEventListener("click",r=>{r.target!==this.overlay&&r.target!==this.overlayContent||(this.hideOverlay(),this.resume(),this.keepSecondPress())});let s=r=>{this.overlay.getAttribute("aria-hidden")==="false"&&(r.target===this.focusStart&&this.overlayContent.focus(),r.target===this.focusEnd&&this.overlayContent.focus())};this.focusStart.addEventListener("focus",s),this.focusEnd.addEventListener("focus",s)}keepSecondPress(){let e=["pointerdown","pointerup","pointercancel","click","dblclick","keydown"],t=!1,s=o=>{if(o.type==="keydown"){r();return}clearTimeout(i),o.type==="pointerdown"?t=!0:i=setTimeout(r,V),!(o.type==="pointerup"||o.type==="pointercancel")&&((t||o.type==="dblclick")&&o.stopImmediatePropagation(),o.type==="dblclick"&&r(),o.type==="click"&&setTimeout(()=>{t=!1}))},r=()=>{for(let o of e)window.removeEventListener(o,s,!0)},i=setTimeout(r,V);for(let o of e)window.addEventListener(o,s,!0)}resume(){!this.currentVideo?.paused||g.own.player?.group?.play()||this.currentVideo.play().catch(e=>console.warn("\u{1FABC} Jellyfin Enhanced: Play() blocked:",e))}handleRemoteKey(e){let t=()=>{e.preventDefault(),e.stopImmediatePropagation()};return e.key==="ArrowUp"||e.key==="ArrowRight"?(t(),this.closeButton.focus(),!0):e.key==="ArrowDown"||e.key==="ArrowLeft"?(t(),this.overlayContent.focus(),!0):I(e)?(t(),this.hideOverlay(!0),!0):e.key==="Enter"&&document.activeElement===this.closeButton?(t(),this.hideOverlay(!0),!0):!1}setupKeyboardAccessibility(){this.keyboardListener=e=>{if(!P(e.target)&&this.overlay.getAttribute("aria-hidden")==="false"){if(l.core.ui.isTvLayout()&&this.handleRemoteKey(e))return;(e.code==="Space"||e.code==="Enter")&&(e.preventDefault(),e.stopPropagation(),this.hideOverlay(),this.resume()),e.code==="Tab"&&(this.overlay.contains(document.activeElement)||(this.overlayContent.focus(),e.preventDefault()))}},document.addEventListener("keydown",this.keyboardListener,{capture:!0})}setupVideoObserver(){this.observer=l.helpers.onBodyMutation("pausescreen",()=>this.checkForVideoChanges(),{outsideCards:!0}),this.checkForVideoChanges()}resetPauseScreenTimer(){this.lastUserInteractionAt=performance.now(),this.schedulePauseOverlayDelay()}setDelay(e){this.pauseScreenDelayMs=e,this.overlay.getAttribute("aria-hidden")!=="false"&&this.schedulePauseOverlayDelay()}joinPause(){let e=this.currentVideo;!e?.paused||e.ended||this.lookUp(e)}lookUp(e){this.askAgain=!0,this.syncItem(e).then(t=>{(t||!this.currentItemId)&&e===this.currentVideo&&e.paused&&this.schedulePauseOverlayDelay()})}sayAgain(){!this.currentItemId||!this.currentVideo||(this.readyItemId=null,this.syncItem(this.currentVideo))}schedulePauseOverlayDelay(){if(this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),!this.currentVideo||!this.currentVideo.paused||this.currentVideo.ended||this._dismissedThisPause)return;let e=()=>{let t=this.currentVideo;if(!t||!t.paused||t.ended){this.pauseScreenTimer=null;return}if(M()){this.lastUserInteractionAt=performance.now(),this.pauseScreenTimer=setTimeout(e,500);return}let s=performance.now()-this.lastUserInteractionAt;if(s>=this.pauseScreenDelayMs){if(this.syncing){this.pauseScreenTimer=setTimeout(e,250);return}this.pauseScreenTimer=null;let i=a().itemIdFromSource(t),o=this.readyItemId??this.failedItemId;if(i&&i!==this.readyItemId&&i!==this.failedItemId){this.syncItem(t).then(()=>this.schedulePauseOverlayDelay());return}if(!o&&this.askAgain){this.askAgain=!1,this.syncItem(t).then(()=>{this.pauseScreenTimer===null&&e()});return}o&&o===this.currentItemId&&this.showOverlay();return}let r=Math.max(100,this.pauseScreenDelayMs-s);this.pauseScreenTimer=setTimeout(e,r)};this.pauseScreenTimer=setTimeout(e,this.pauseScreenDelayMs)}setupInteractionListeners(){if(this.interactionListeners)return;let e=null,t=null,s=15,r=()=>this.resetPauseScreenTimer(),i=["mousedown","click","touchstart","touchmove","keydown","wheel"];this.interactionListeners=i.map(c=>{let p=r;return document.addEventListener(c,p,{passive:!0}),{event:c,listener:p}});let o=c=>{if(!(c instanceof MouseEvent))return;let p=c.clientX,h=c.clientY;e!==null&&t!==null?Math.sqrt(Math.pow(p-e,2)+Math.pow(h-t,2))>s&&r():(e=p,t=h),e=p,t=h};document.addEventListener("mousemove",o,{passive:!0}),this.interactionListeners.push({event:"mousemove",listener:o})}removeInteractionListeners(){this.interactionListeners?.forEach(({event:e,listener:t})=>document.removeEventListener(e,t)),this.interactionListeners=null}checkForVideoChanges(){let e=document.querySelector(".videoPlayerContainer video");e&&e!==this.currentVideo?this.handleVideoChange(e):!e&&this.currentVideo&&this.clearState()}async handleVideoChange(e){this.clearState(),this.currentVideo=e,this.cleanupListeners=this.attachVideoListeners(e),this.lastUserInteractionAt=performance.now(),this.setupInteractionListeners(),this.itemCache.clear();let t=a(),s=t.itemIdFromSource(e)||t.itemIdFromRoute();s&&(this.currentItemId=s,await this.fetchItemInfo(s))}invalidateIdentity(){this.generation++;for(let e of this.imageRequests)e.abort();this.imageRequests.clear(),this.overlay.getAttribute("aria-hidden")==="false"&&this.hideOverlay(),this.clearDisplayData(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),this.fetchAbort&&(this.fetchAbort.abort(),this.fetchAbort=null),this.currentItemId=null,this.readyItemId=this.failedItemId=null}async syncItem(e){let t=e.currentSrc,s=this.generation;this.syncing++;try{let r=await a().resolveItemId(e);if(this.destroyed||s!==this.generation||e!==this.currentVideo||e.currentSrc!==t)return null;if(!r)return this.invalidateIdentity(),null;if(r!==this.currentItemId||r!==this.readyItemId)this.currentItemId=r,this.readyItemId=null,await this.fetchItemInfo(r);else if(this.pictureMissed){let i=this.itemCache.get(r);i&&this.showPictures(i.item,i.domain,r)}return this.readyItemId===r?r:null}finally{this.syncing--}}attachVideoListeners(e){let t=()=>{if(e===this.currentVideo&&!e.ended){this.failedItemId=null,this.lookUp(e),this.updateProgressStatic(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null);let i=g.peer("resumeRatingsPolling");typeof i=="function"&&i(),this._dismissedThisPause=!1,this.lastUserInteractionAt=performance.now(),this.resetPauseScreenTimer()}},s=()=>{if(e===this.currentVideo){this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null);let i=g.peer("pauseRatingsPolling");typeof i=="function"&&i(),this.hideOverlay()}},r=()=>{e===this.currentVideo&&this.invalidateIdentity()};return e.addEventListener("pause",t),e.addEventListener("play",s),e.addEventListener("loadstart",r),e.addEventListener("emptied",r),()=>{e.removeEventListener("pause",t),e.removeEventListener("play",s),e.removeEventListener("loadstart",r),e.removeEventListener("emptied",r)}}showOverlay(){window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches?this.overlayDisc.style.animation="none":this.overlayDisc.style.animation="",this.prevFocused=document.activeElement,document.documentElement.classList.add("pause-screen-active"),this.overlay.setAttribute("aria-hidden","false"),this.overlayContent.focus()}hideOverlay(e=!1){let t=this.overlay.getAttribute("aria-hidden")==="false"?this.prevFocused:null;this.prevFocused=null,document.documentElement.classList.remove("pause-screen-active"),this.overlay.setAttribute("aria-hidden","true"),e&&(this._dismissedThisPause=!0),t instanceof HTMLElement&&document.contains(t)&&t.focus()}clearDisplayData(){this.overlayPlot.textContent="",this.overlayDetails.innerHTML="",this.overlayLogo.removeAttribute("src"),this.overlayDisc.removeAttribute("src"),this.overlayBackdrop.style.backgroundImage="",this.setProgress(0,0)}async fetchItemInfo(e){let t=++this.generation;this.clearDisplayData(),this.fetchAbort?.abort(),this.fetchAbort=new AbortController;try{let s=this.itemCache.get(e);if(!s){let r=await this.fetchWithRetry(v.getUrl(`/Items/${e}`),{headers:{...this.authorization(),Accept:"application/json"},signal:this.fetchAbort.signal});if(this.destroyed||t!==this.generation)return;if(!r)throw new Error("Empty item response");s={item:r,domain:v.serverAddress()},this.itemCache.set(e,s)}this.displayItemInfo(s.item),this.showPictures(s.item,s.domain,e),this.readyItemId=e}catch(s){if(this.destroyed||t!==this.generation)return;s instanceof Error&&s.name==="AbortError"||(console.error("\u{1FABC} Jellyfin Enhanced: Error fetching item info:",s),this.failedItemId=e,this.overlayPlot.textContent=l.t("pausescreen_fetch_error"),this.updateProgressStatic())}}async fetchWithRetry(e,t,s=2){for(let r=0;r<=s;r++){let i=!1;try{let o=await fetch(e,t);if(i=!o.ok&&!y(o.status),!o.ok)throw new Error(`HTTP ${o.status}`);return j(await o.json())}catch(o){if(i||r===s||t.signal?.aborted)throw o;let c=t.signal??b.lease().signal;if(await b.sleep(1e3*(r+1),c),c.aborted)throw new DOMException("Cancelled","AbortError")}}}displayItemInfo(e){let t=e.ProductionYear||"",s=e.OfficialRating||"",r=k(e.RunTimeTicks);this.overlayDetails.replaceChildren();for(let[i,o]of[[t,!1],[s,!0],[r,!1]]){if(!i)continue;let c=document.createElement("span");c.textContent=String(i),o&&(c.className="mediaInfoOfficialRating",c.setAttribute("rating",String(i))),this.overlayDetails.appendChild(c)}this.overlayPlot.textContent=e.Overview||l.t("pausescreen_no_description"),this.updateProgressStatic()}async showPictures(e,t,s){let r=this.generation;this.pictureMissed=!1;let i=c=>c.map(p=>`${p}${p.includes("?")?"&":"?"}maxWidth=${Math.round((window.screen.width||1920)*(window.devicePixelRatio||1))}`),o={Logo:c=>{this.overlayLogo.src=c},Disc:c=>{this.overlayDisc.src=c},Backdrop:c=>{this.overlayBackdrop.style.backgroundImage=`url("${c}")`}};await Promise.all(["Logo","Disc","Backdrop"].map(async c=>{let p=await this.firstAvailableBlobURL(i(R(c,e,t,s)));p&&!this.destroyed&&r===this.generation&&o[c](p)}))}updateProgressStatic(){if(!this.currentVideo)return this.setProgress(0,0);let e=Number.isFinite(this.currentVideo.currentTime)?this.currentVideo.currentTime:0,t=Number.isFinite(this.currentVideo.duration)?this.currentVideo.duration:0;this.setProgress(e,t)}setProgress(e,t){E(this.progressBar,this.progressMeta,e,t,(s,r)=>l.t(s,r))}async firstAvailableBlobURL(e){let t=this.generation;for(let s of e){if(this.destroyed||t!==this.generation)return null;if(!s)continue;let r=await this.toBlobURL(s);if(this.destroyed||t!==this.generation)return null;if(r)return r}return null}async toBlobURL(e,t=5e3){let s=this.generation;if(this.destroyed)return null;let r=this.imgBlobCache.get(e);if(r)return this.imgBlobCache.delete(e),this.imgBlobCache.set(e,r),r;let i=new AbortController;this.imageRequests.add(i);let o=window.setTimeout(()=>i.abort(),t);try{let c=await fetch(e,{headers:this.authorization(),signal:i.signal});if(this.destroyed||s!==this.generation)return null;if(!c.ok)return this.pictureMissed||(this.pictureMissed=y(c.status)),null;let p=await c.blob();if(this.destroyed||s!==this.generation)return null;let h=URL.createObjectURL(p);this.imgBlobCache.set(e,h);for(let[w,U]of this.imgBlobCache)this.imgBlobCache.size>q&&(URL.revokeObjectURL(U),this.imgBlobCache.delete(w));return h}catch{return s===this.generation&&(this.pictureMissed=!0),null}finally{clearTimeout(o),this.imageRequests.delete(i)}}clearState(){this.generation++;for(let e of this.imageRequests)e.abort();this.imageRequests.clear(),this.hideOverlay(),this.clearDisplayData(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),this.cleanupListeners&&(this.cleanupListeners(),this.cleanupListeners=null),this.fetchAbort&&(this.fetchAbort.abort(),this.fetchAbort=null),this.currentItemId=null,this.readyItemId=this.failedItemId=null,this.currentVideo=null,this.removeInteractionListeners()}destroy(){this.destroyed=!0,typeof this.releaseReset=="function"&&this.releaseReset(),typeof this.releaseUser=="function"&&this.releaseUser(),this.keyboardListener&&(document.removeEventListener("keydown",this.keyboardListener,{capture:!0}),this.keyboardListener=null),this.overlay&&this.clearState(),this.observer&&(this.observer.unsubscribe(),this.observer=null),this.removeInteractionListeners();for(let t of this.imgBlobCache.values())URL.revokeObjectURL(t);this.imgBlobCache.clear(),this.itemCache.clear(),this.overlay?.parentNode&&this.overlay.parentNode.removeChild(this.overlay);let e=document.getElementById("pause-screen-style");e&&e.remove()}}l.pauseScreenInstance=new u,console.log("\u{1FABC} Jellyfin Enhanced: Custom Pause Screen initialized.")};l.live?.feature({name:"pause-screen",settings:["pauseScreenEnabled","pauseScreenDelaySeconds"],words:!0,apply({settings:n,words:a}){n.size&&(l.initializePauseScreen(),n.has("pauseScreenEnabled")&&l.currentSettings.pauseScreenEnabled&&l.pauseScreenInstance?.joinPause()),a&&l.pauseScreenInstance?.sayAgain()}});})();
})();
