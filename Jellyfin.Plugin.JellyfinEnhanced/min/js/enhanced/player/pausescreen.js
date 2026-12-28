(() => {
"use strict";(()=>{var q=s=>s.key==="Enter"||s.key===" "||s.code==="Space"||s.keyCode===13||s.keyCode===195;function I(){window.addEventListener("keydown",C,!0),window.addEventListener("keyup",b,!0)}function b(){window.removeEventListener("keydown",C,!0),window.removeEventListener("keyup",b,!0)}function C(s){if(!s.repeat){b();return}q(s)&&(s.preventDefault(),s.stopImmediatePropagation())}function S(s){let c="key"in s?s.key:void 0,l="keyCode"in s?s.keyCode:void 0;return l!==229&&(c==="Escape"||c==="BrowserBack"||c==="GoBack"||l===27||l===10009||l===461)}function k(){let s=window;if(!s.JellyfinEnhanced)throw new Error("Jellyfin Enhanced must initialize first");return s.JellyfinEnhanced}var L=()=>k().core?.mediaLanguage?.dateLocale?.();function P(s){s();let c=setInterval(s,3e4),l=["ratechange","seeked"];for(let p of l)document.addEventListener(p,s,!0);return()=>{clearInterval(c);for(let p of l)document.removeEventListener(p,s,!0)}}function M(s,c,l,p,e,t){let n=s.firstElementChild,r=p>0?Math.max(0,Math.min(100,l/p*100)):0;n instanceof HTMLElement&&(n.style.width=`${r}%`);let o=c.querySelector(".progress-time"),a=c.querySelector(".progress-ends-at"),i=c.querySelector(".progress-percentage");if(o&&(o.textContent=`${T(l)} / ${T(p)}`),i&&(i.textContent=t("pausescreen_watched_percent",{percent:Math.round(r)})),a)if(p>0&&l<p){let d=(p-l)/(e||1),g=new Date(Date.now()+d*1e3).toLocaleTimeString(L(),{hour:"numeric",minute:"2-digit"});a.textContent=t("pausescreen_ends_at",{time:g})}else a.textContent=""}function R(s){if(!s)return"";let c=Math.floor(s/6e8),l=Math.floor(c/60),p=c%60;return l>0?`${l}h ${p}m`:`${p}m`}var w=s=>s>=500||s===408||s===429;function T(s){if(!isFinite(s)||s<=0)return"0:00";let c=Math.floor(s%60).toString().padStart(2,"0"),l=Math.floor(s/60%60).toString().padStart(2,"0"),p=Math.floor(s/3600);return p>0?`${p}:${l}:${c}`:`${Number(l)}:${c}`}function A(s,c){return!!c?.isConnected&&!!s.isVideoPage?.()}var O='[data-je-own-keys], #jellyfin-enhanced-panel, .je-bm-player-modal-overlay, .dialogContainer .dialog, .dialog.opened, .actionSheet, .MuiModal-root, [role="dialog"]:not(#pause-screen-overlay)',D=s=>s instanceof Element&&!!s.closest(O),y=s=>s.key==="Enter"||s.key===" "||s.code==="Space"||s.keyCode===13,B=()=>[...document.querySelectorAll(O)].some(s=>{let{display:c,visibility:l}=getComputedStyle(s);return c!=="none"&&l!=="hidden"&&!s.closest('.hide, [hidden], [aria-hidden="true"]')});function j(s,c,l,p){let e=(o,a)=>o?[`${l}/Items/${encodeURIComponent(o)}/Images/${s}${a?`?tag=${encodeURIComponent(a)}`:""}`]:[],t=s==="Backdrop"?c.BackdropImageTags?.[0]:c.ImageTags?.[s];if(t)return e(p,t);if(s==="Disc")return[...e(c.ParentId),...e(c.SeriesId)];let[n,r]=s==="Logo"?[c.ParentLogoItemId,c.ParentLogoImageTag]:[c.ParentBackdropItemId,c.ParentBackdropImageTags?.[0]];return r?e(n,r):[]}var J='input, select, textarea, [contenteditable]:not([contenteditable="false"])',N='button, a[href], summary, [role="button"]';function V(s,c){let l=document.createElement("div");l.id="pause-screen-extensions",c.before(l);let p=new MutationObserver(()=>s.classList.toggle("pause-screen-extended",!l.matches(":empty")));p.observe(l,{childList:!0});let e=null,t=[];function n(i,d){if(t.push(new CustomEvent(`je:pause-screen-${i}`,{detail:{itemId:d,container:l}})),!(t.length>1))for(;t[0];)document.dispatchEvent(t[0]),t.shift()}function r(i){if(!(i.target instanceof Node&&l.contains(i.target)))return!1;let d=i.composedPath()[0];return d instanceof Element&&(!!d.closest(J)||y(i)&&!!d.closest(N))}l.addEventListener("wheel",i=>i.stopPropagation(),{passive:!0}),l.addEventListener("keydown",i=>{r(i)&&i.stopPropagation()});let o=i=>{if(i.target instanceof Node&&l.contains(i.target))for(let d of["pointerdown","pointerup"])l.addEventListener(d,h=>h.stopPropagation(),{capture:!0,once:!0}),i.target.dispatchEvent(new Event(d,{bubbles:!0}))};window.addEventListener("click",o,!0);function a(){if(!e)return;let{itemId:i}=e;e=null,n("hidden",i)}return{ownsKey:r,open(i){e?.itemId!==i&&(a(),l.replaceChildren(),c.before(l),e={itemId:i},n("shown",i))},close:a,destroy(){p.disconnect(),window.removeEventListener("click",o,!0)}}}function m(s){let c=window.JellyfinEnhanced?.core?.sharedModules?.[s];if(!c)throw new Error(`${s} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return c}function f(s,c){return s[c]}var W=m("features/player/lifetime"),U=f(W,"createPlayerLifetime");var H=`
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


            #pause-screen-extensions {
              position: absolute;
              top: 50vh;
              right: var(--pause-screen-disc-right);
              transform: translateY(-50%);
              box-sizing: border-box;
              width: var(--pause-screen-disc-w);
              max-height: 70vh;
              overflow-y: auto;
              font-size: var(--pause-screen-text-size);
              z-index: 1;
            }
            #pause-screen-extensions:empty { display: none; }
            #pause-screen-extensions:not(:empty) ~ #pause-screen-disc { display: none; }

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
              #pause-screen-extensions { display: none; }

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
              #pause-screen-extensions { display: block; font-size: .85rem; }
            }


            @media (max-width: 768px) and (max-height: 500px) and (orientation: landscape) {
              .pause-screen-extended #pause-screen-logo,
              .pause-screen-extended #pause-screen-details,
              .pause-screen-extended #pause-screen-plot { left: 38vw; max-width: 64vw; }
              .pause-screen-extended #pause-screen-progress-wrap { width: 64vw; }
            }


            @media (prefers-reduced-motion: reduce) {
              #pause-screen-disc { animation: none !important; }
            }


            #pause-screen-logo:not([src]), #pause-screen-disc:not([src]) { display: none; }

          `;var F=H;var X=m("features/player/host"),$=f(X,"playerHost");var G=m("features/player/wire"),z=f(G,"decodeItem");var{JE:u,ApiClient:x,ctx:v}=$(),E=U(u,"pause-screen"),K=500,Z=6;u.initializePauseScreen=function(){if(!u.currentSettings.pauseScreenEnabled){u.pauseScreenInstance?.destroy(),console.log("\u{1FABC} Jellyfin Enhanced: Custom Pause Screen is disabled.");return}let s=(u.currentSettings.pauseScreenDelaySeconds??5)*1e3;if(u.pauseScreenInstance?.overlay?.isConnected){u.pauseScreenInstance.setDelay(s);return}u.pauseScreenInstance?.destroy();let c=()=>v.own.nowPlaying;class l{constructor(){this.generation=0;this.destroyed=!1;this.currentVideo=null;this.currentItemId=null;this.readyItemId=null;this.failedItemId=null;this.askAgain=!1;this.syncing=0;this.pictureMissed=!1;this.cleanupListeners=null;this.imgBlobCache=new Map;this.itemCache=new Map;this.fetchAbort=null;this.observer=null;this.prevFocused=null;this.pauseScreenDelayMs=s;this.pauseScreenTimer=null;this.lastUserInteractionAt=performance.now();this.interactionListeners=null;this._dismissedThisPause=!1;this.overlay=document.createElement("div");this.overlayContent=document.createElement("div");this.overlayLogo=document.createElement("img");this.overlayPlot=document.createElement("div");this.overlayDetails=document.createElement("div");this.overlayDisc=document.createElement("img");this.overlayBackdrop=document.createElement("div");this.progressWrap=document.createElement("div");this.progressBar=document.createElement("div");this.progressMeta=document.createElement("div");this.focusStart=document.createElement("div");this.focusEnd=document.createElement("div");this.closeButton=document.createElement("button");this.extensions=null;this.keyboardListener=null;this.imageRequests=new Set;this.init()}init(){this.releaseReset=E.onReset(()=>{!this.destroyed&&!A(u,this.currentVideo)&&this.clearState()}),this.releaseUser=u.session?.onUserChange("pause-screen",()=>{if(!this.destroyed){this.clearState();for(let e of this.imgBlobCache.values())URL.revokeObjectURL(e);this.imgBlobCache.clear(),this.itemCache.clear()}}),this.injectStyles(),this.createOverlay(),this.setupKeyboardAccessibility(),this.setupVideoObserver()}authorization(){return{Authorization:`MediaBrowser Token="${x.accessToken()}"`}}injectStyles(){let e=document.createElement("style");e.id="pause-screen-style",e.textContent=F,document.head.appendChild(e)}createOverlay(){this.overlay=document.createElement("div"),this.overlay.id="pause-screen-overlay",this.overlay.setAttribute("role","dialog"),this.overlay.setAttribute("aria-hidden","true"),this.overlay.setAttribute("aria-modal","true"),this.focusStart=document.createElement("div"),this.focusStart.id="pause-screen-focus-start",this.focusStart.tabIndex=0,this.focusEnd=document.createElement("div"),this.focusEnd.id="pause-screen-focus-end",this.focusEnd.tabIndex=0,this.overlayContent=document.createElement("div"),this.overlayContent.id="pause-screen-content",this.overlayContent.tabIndex=-1,this.overlayBackdrop=document.createElement("div"),this.overlayBackdrop.id="pause-screen-backdrop",this.overlayLogo=document.createElement("img"),this.overlayLogo.id="pause-screen-logo",this.overlayDetails=document.createElement("div"),this.overlayDetails.id="pause-screen-details",this.overlayPlot=document.createElement("div"),this.overlayPlot.id="pause-screen-plot",this.progressWrap=document.createElement("div"),this.progressWrap.id="pause-screen-progress-wrap",this.progressBar=document.createElement("div"),this.progressBar.id="pause-screen-progress-bar";let e=document.createElement("span");this.progressBar.appendChild(e),this.progressMeta=document.createElement("div"),this.progressMeta.id="pause-screen-progress-meta",this.progressMeta.innerHTML=`
              <span class="progress-time"></span>
              <span class="progress-percentage"></span>
              <span class="progress-ends-at"></span>
          `,this.progressWrap.appendChild(this.progressBar),this.progressWrap.appendChild(this.progressMeta),this.overlayDisc=document.createElement("img"),this.overlayDisc.id="pause-screen-disc";let t=document.createElement("button");t.id="pause-screen-close-btn",t.innerHTML="&times;",t.onclick=()=>{this.hideOverlay(!0),this.keepSecondPress()},this.closeButton=t,this.overlayContent.appendChild(this.overlayBackdrop),this.overlayContent.appendChild(this.overlayLogo),this.overlayContent.appendChild(this.overlayDetails),this.overlayContent.appendChild(this.overlayPlot),this.overlayContent.appendChild(this.progressWrap),this.overlayContent.appendChild(t),this.overlay.appendChild(this.focusStart),this.overlay.appendChild(this.overlayContent),this.overlay.appendChild(this.overlayDisc),this.extensions=V(this.overlay,this.overlayDisc),this.overlay.appendChild(this.focusEnd),document.body.appendChild(this.overlay),this.overlay.addEventListener("click",r=>{r.target!==this.overlay&&r.target!==this.overlayContent||(this.hideOverlay(),this.resume(),this.keepSecondPress())});let n=r=>{this.overlay.getAttribute("aria-hidden")==="false"&&(r.target===this.focusStart&&this.overlayContent.focus(),r.target===this.focusEnd&&this.overlayContent.focus())};this.focusStart.addEventListener("focus",n),this.focusEnd.addEventListener("focus",n)}keepSecondPress(){let e=["pointerdown","pointerup","pointercancel","click","dblclick","keydown"],t=!1,n=a=>{if(a.type==="keydown"){r();return}clearTimeout(o),a.type==="pointerdown"?t=!0:o=setTimeout(r,K),!(a.type==="pointerup"||a.type==="pointercancel")&&((t||a.type==="dblclick")&&a.stopImmediatePropagation(),a.type==="dblclick"&&r(),a.type==="click"&&setTimeout(()=>{t=!1}))},r=()=>{for(let a of e)window.removeEventListener(a,n,!0)},o=setTimeout(r,K);for(let a of e)window.addEventListener(a,n,!0)}resume(){!this.currentVideo?.paused||v.own.player?.group?.play()||this.currentVideo.play().catch(e=>console.warn("\u{1FABC} Jellyfin Enhanced: Play() blocked:",e))}handleRemoteKey(e){let t=()=>{e.preventDefault(),e.stopImmediatePropagation()};return e.key==="ArrowUp"||e.key==="ArrowRight"?(t(),this.closeButton.focus(),!0):e.key==="ArrowDown"||e.key==="ArrowLeft"?(t(),this.overlayContent.focus(),!0):S(e)?(t(),this.hideOverlay(!0),!0):!1}setupKeyboardAccessibility(){this.keyboardListener=e=>{if(!D(e.target)&&this.overlay.getAttribute("aria-hidden")==="false"){if(u.core.ui.isTvLayout()&&this.handleRemoteKey(e)||this.extensions?.ownsKey(e))return;if(y(e)){e.preventDefault(),e.stopPropagation();let t=document.activeElement===this.closeButton;this.hideOverlay(t),t||this.resume()}e.code==="Tab"&&(this.overlay.contains(document.activeElement)||(this.overlayContent.focus(),e.preventDefault()))}},document.addEventListener("keydown",this.keyboardListener,{capture:!0})}setupVideoObserver(){this.observer=u.helpers.onBodyMutation("pausescreen",()=>this.checkForVideoChanges(),{outsideCards:!0}),this.checkForVideoChanges()}resetPauseScreenTimer(){this.lastUserInteractionAt=performance.now(),this.schedulePauseOverlayDelay()}setDelay(e){this.pauseScreenDelayMs=e,this.overlay.getAttribute("aria-hidden")!=="false"&&this.schedulePauseOverlayDelay()}joinPause(){let e=this.currentVideo;!e?.paused||e.ended||this.lookUp(e)}lookUp(e){this.askAgain=!0,this.syncItem(e).then(t=>{(t||!this.currentItemId)&&e===this.currentVideo&&e.paused&&this.schedulePauseOverlayDelay()})}nameCross(){this.closeButton.setAttribute("aria-label",u.t("awards_close"))}sayAgain(){this.nameCross(),!(!this.currentItemId||!this.currentVideo)&&(this.readyItemId=null,this.syncItem(this.currentVideo))}schedulePauseOverlayDelay(){if(this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),!this.currentVideo||!this.currentVideo.paused||this.currentVideo.ended||this._dismissedThisPause)return;let e=()=>{let t=this.currentVideo;if(!t||!t.paused||t.ended||this._dismissedThisPause){this.pauseScreenTimer=null;return}if(B()){this.lastUserInteractionAt=performance.now(),this.pauseScreenTimer=setTimeout(e,500);return}let n=performance.now()-this.lastUserInteractionAt;if(n>=this.pauseScreenDelayMs){if(this.syncing){this.pauseScreenTimer=setTimeout(e,250);return}this.pauseScreenTimer=null;let o=c().itemIdFromSource(t),a=this.readyItemId??this.failedItemId;if(o&&o!==this.readyItemId&&o!==this.failedItemId){this.syncItem(t).then(()=>this.schedulePauseOverlayDelay());return}if(!a&&this.askAgain){this.askAgain=!1,this.syncItem(t).then(()=>{this.pauseScreenTimer===null&&e()});return}a&&a===this.currentItemId&&this.showOverlay();return}let r=Math.max(100,this.pauseScreenDelayMs-n);this.pauseScreenTimer=setTimeout(e,r)};this.pauseScreenTimer=setTimeout(e,this.pauseScreenDelayMs)}setupInteractionListeners(){if(this.interactionListeners)return;let e=null,t=null,n=15,r=()=>this.resetPauseScreenTimer(),o=["mousedown","click","touchstart","touchmove","keydown","wheel"];this.interactionListeners=o.map(i=>{let d=r;return document.addEventListener(i,d,{passive:!0}),{event:i,listener:d}});let a=i=>{if(!(i instanceof MouseEvent))return;let d=i.clientX,h=i.clientY;e!==null&&t!==null?Math.sqrt(Math.pow(d-e,2)+Math.pow(h-t,2))>n&&r():(e=d,t=h),e=d,t=h};document.addEventListener("mousemove",a,{passive:!0}),this.interactionListeners.push({event:"mousemove",listener:a})}removeInteractionListeners(){this.interactionListeners?.forEach(({event:e,listener:t})=>document.removeEventListener(e,t)),this.interactionListeners=null}checkForVideoChanges(){let e=document.querySelector(".videoPlayerContainer video");e&&e!==this.currentVideo?this.handleVideoChange(e):!e&&this.currentVideo&&this.clearState()}async handleVideoChange(e){this.clearState(),this.currentVideo=e,this.cleanupListeners=this.attachVideoListeners(e),this.lastUserInteractionAt=performance.now(),this.setupInteractionListeners(),this.itemCache.clear();let t=c(),n=t.itemIdFromSource(e)||t.itemIdFromRoute();n&&(this.currentItemId=n,await this.fetchItemInfo(n))}invalidateIdentity(){this.generation++;for(let e of this.imageRequests)e.abort();this.imageRequests.clear(),this.overlay.getAttribute("aria-hidden")==="false"&&this.hideOverlay(),this.clearDisplayData(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),this.fetchAbort&&(this.fetchAbort.abort(),this.fetchAbort=null),this.currentItemId=null,this.readyItemId=this.failedItemId=null}async syncItem(e){let t=e.currentSrc,n=this.generation;this.syncing++;try{let r=await c().resolveItemId(e);if(this.destroyed||n!==this.generation||e!==this.currentVideo||e.currentSrc!==t)return null;if(!r)return this.invalidateIdentity(),null;if(r!==this.currentItemId||r!==this.readyItemId)this.currentItemId=r,this.readyItemId=null,this.overlay.getAttribute("aria-hidden")==="false"&&this.extensions?.open(r),await this.fetchItemInfo(r);else if(this.pictureMissed){let o=this.itemCache.get(r);o&&this.showPictures(o.item,o.domain,r)}return this.readyItemId===r?r:null}finally{this.syncing--}}attachVideoListeners(e){let t=()=>{if(e===this.currentVideo&&!e.ended){this.failedItemId=null,this.lookUp(e),this.updateProgressStatic(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null);let o=v.peer("resumeRatingsPolling");typeof o=="function"&&o(),this._dismissedThisPause=!1,this.lastUserInteractionAt=performance.now(),this.resetPauseScreenTimer()}},n=()=>{if(e===this.currentVideo){this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null);let o=v.peer("pauseRatingsPolling");typeof o=="function"&&o(),this.hideOverlay()}},r=()=>{e===this.currentVideo&&this.invalidateIdentity()};return e.addEventListener("pause",t),e.addEventListener("play",n),e.addEventListener("loadstart",r),e.addEventListener("emptied",r),()=>{e.removeEventListener("pause",t),e.removeEventListener("play",n),e.removeEventListener("loadstart",r),e.removeEventListener("emptied",r)}}showOverlay(){this.overlay.getAttribute("aria-hidden")!=="false"&&(this.stopEnd=P(()=>this.updateProgressStatic()),window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches?this.overlayDisc.style.animation="none":this.overlayDisc.style.animation="",this.prevFocused=document.activeElement,document.documentElement.classList.add("pause-screen-active"),this.nameCross(),this.overlay.setAttribute("aria-hidden","false"),this.leaveStep=u.core?.ui?.windowStep?.(this.overlay,()=>this.hideOverlay(!0)),this.overlayContent.focus(),this.extensions?.open(this.currentItemId))}hideOverlay(e=!1){this.stopEnd?.();let t=this.overlay.getAttribute("aria-hidden")==="false"?this.prevFocused:null;this.prevFocused=null,document.documentElement.classList.remove("pause-screen-active"),this.overlay.setAttribute("aria-hidden","true"),this.leaveStep?.(),e&&(this._dismissedThisPause=!0),t instanceof HTMLElement&&document.contains(t)&&(I(),t.focus()),this.extensions?.close()}clearDisplayData(){this.overlayPlot.textContent="",this.overlayDetails.innerHTML="",this.overlayLogo.removeAttribute("src"),this.overlayDisc.removeAttribute("src"),this.overlayBackdrop.style.backgroundImage="",this.setProgress(0,0)}async fetchItemInfo(e){let t=++this.generation;this.clearDisplayData(),this.fetchAbort?.abort(),this.fetchAbort=new AbortController;try{let n=this.itemCache.get(e);if(!n){let r=await this.fetchWithRetry(x.getUrl(`/Items/${e}`),{headers:{...this.authorization(),Accept:"application/json"},signal:this.fetchAbort.signal});if(this.destroyed||t!==this.generation)return;if(!r)throw new Error("Empty item response");n={item:r,domain:x.serverAddress()},this.itemCache.set(e,n)}this.displayItemInfo(n.item),this.showPictures(n.item,n.domain,e),this.readyItemId=e}catch(n){if(this.destroyed||t!==this.generation)return;n instanceof Error&&n.name==="AbortError"||(console.error("\u{1FABC} Jellyfin Enhanced: Error fetching item info:",n),this.failedItemId=e,this.overlayPlot.textContent=u.t("pausescreen_fetch_error"),this.updateProgressStatic())}}async fetchWithRetry(e,t,n=2){for(let r=0;r<=n;r++){let o=!1;try{let a=await fetch(e,t);if(o=!a.ok&&!w(a.status),!a.ok)throw new Error(`HTTP ${a.status}`);return z(await a.json())}catch(a){if(o||r===n||t.signal?.aborted)throw a;let i=t.signal??E.lease().signal;if(await E.sleep(1e3*(r+1),i),i.aborted)throw new DOMException("Cancelled","AbortError")}}}displayItemInfo(e){let t=e.ProductionYear||"",n=e.OfficialRating||"",r=R(e.RunTimeTicks);this.overlayDetails.replaceChildren();for(let[o,a]of[[t,!1],[n,!0],[r,!1]]){if(!o)continue;let i=document.createElement("span");i.textContent=String(o),a&&(i.className="mediaInfoOfficialRating",i.setAttribute("rating",String(o))),this.overlayDetails.appendChild(i)}this.overlayPlot.textContent=e.Overview||u.t("pausescreen_no_description"),this.updateProgressStatic()}async showPictures(e,t,n){let r=this.generation;this.pictureMissed=!1;let o=i=>i.map(d=>`${d}${d.includes("?")?"&":"?"}maxWidth=${Math.round((window.screen.width||1920)*(window.devicePixelRatio||1))}`),a={Logo:i=>{this.overlayLogo.src=i},Disc:i=>{this.overlayDisc.src=i},Backdrop:i=>{this.overlayBackdrop.style.backgroundImage=`url("${i}")`}};await Promise.all(["Logo","Disc","Backdrop"].map(async i=>{let d=await this.firstAvailableBlobURL(o(j(i,e,t,n)));d&&!this.destroyed&&r===this.generation&&a[i](d)}))}updateProgressStatic(){let{currentTime:e=0,duration:t=0,playbackRate:n}=this.currentVideo??{};this.setProgress(Number.isFinite(e)?e:0,Number.isFinite(t)?t:0,n)}setProgress(e,t,n=1){M(this.progressBar,this.progressMeta,e,t,n,(r,o)=>u.t(r,o))}async firstAvailableBlobURL(e){let t=this.generation;for(let n of e){if(this.destroyed||t!==this.generation)return null;if(!n)continue;let r=await this.toBlobURL(n);if(this.destroyed||t!==this.generation)return null;if(r)return r}return null}async toBlobURL(e,t=5e3){let n=this.generation;if(this.destroyed)return null;let r=this.imgBlobCache.get(e);if(r)return this.imgBlobCache.delete(e),this.imgBlobCache.set(e,r),r;let o=new AbortController;this.imageRequests.add(o);let a=window.setTimeout(()=>o.abort(),t);try{let i=await fetch(e,{headers:this.authorization(),signal:o.signal});if(this.destroyed||n!==this.generation)return null;if(!i.ok)return this.pictureMissed||(this.pictureMissed=w(i.status)),null;let d=await i.blob();if(this.destroyed||n!==this.generation)return null;let h=URL.createObjectURL(d);this.imgBlobCache.set(e,h);for(let[g,_]of this.imgBlobCache)this.imgBlobCache.size>Z&&(URL.revokeObjectURL(_),this.imgBlobCache.delete(g));return h}catch{return n===this.generation&&(this.pictureMissed=!0),null}finally{clearTimeout(a),this.imageRequests.delete(o)}}clearState(){this.generation++;for(let e of this.imageRequests)e.abort();this.imageRequests.clear(),this.hideOverlay(),this.clearDisplayData(),this.pauseScreenTimer&&(clearTimeout(this.pauseScreenTimer),this.pauseScreenTimer=null),this.cleanupListeners&&(this.cleanupListeners(),this.cleanupListeners=null),this.fetchAbort&&(this.fetchAbort.abort(),this.fetchAbort=null),this.currentItemId=null,this.readyItemId=this.failedItemId=null,this.currentVideo=null,this.removeInteractionListeners()}destroy(){this.destroyed=!0,typeof this.releaseReset=="function"&&this.releaseReset(),typeof this.releaseUser=="function"&&this.releaseUser(),this.keyboardListener&&(document.removeEventListener("keydown",this.keyboardListener,{capture:!0}),this.keyboardListener=null),this.overlay&&this.clearState(),this.extensions?.destroy(),this.observer&&(this.observer.unsubscribe(),this.observer=null),this.removeInteractionListeners();for(let t of this.imgBlobCache.values())URL.revokeObjectURL(t);this.imgBlobCache.clear(),this.itemCache.clear(),this.overlay?.parentNode&&this.overlay.parentNode.removeChild(this.overlay);let e=document.getElementById("pause-screen-style");e&&e.remove()}}u.pauseScreenInstance=new l,console.log("\u{1FABC} Jellyfin Enhanced: Custom Pause Screen initialized.")};u.live?.feature({name:"pause-screen",settings:["pauseScreenEnabled","pauseScreenDelaySeconds"],words:!0,apply({settings:s,words:c}){s.size&&(u.initializePauseScreen(),s.has("pauseScreenEnabled")&&u.currentSettings.pauseScreenEnabled&&u.pauseScreenInstance?.joinPause()),c&&u.pauseScreenInstance?.sayAgain()}});})();
})();
