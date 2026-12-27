(() => {
"use strict";(()=>{function k(n,r,i){let l={},d=(u,s)=>{for(let a of u)Object.defineProperty(l,a,{enumerable:!0,get:()=>s()[a],set:m=>{s()[a]=m}})};d(i.facades??[],()=>r);let c=i.internalsObject;if(i.internalSlots?.length){if(!c)throw new Error(`${n}: internal slots need the host's internalsObject accessor`);d(i.internalSlots,c)}return{feature:n,core:r,own:l,peer:u=>r[u]}}function I(n,r){return k("chrome",n,{facades:r})}function B(){let n=window;return n.JellyfinEnhanced||(n.JellyfinEnhanced={}),n.JellyfinEnhanced}function O(){return window.JellyfinEnhanced}var y=Object.freeze({progressUpdateInterval:150,fadeOutDuration:150,hardTimeout:2e4}),H=[".manualLoginForm",".homeSectionsContainer",".pageContainer",".slides-container",".editorsChoiceItemBanner"],N=".page:not(.hide):not(#fallbackPage), .mainAnimatedPage:not(.hide):not(#fallbackPage)",z="h1:not(:empty), h2:not(:empty), h3:not(:empty), a[href], button, input, select",q="/web/assets/img/banner-light.png";function D(n,r,i){if(n>=95)return{progress:n,lastIncrement:r};let l=Math.max(.5,r*.98);return{progress:Math.min(95,n+l*(.8+i*.4)),lastIncrement:l}}function T(n){return n instanceof HTMLElement&&n.offsetParent!==null}function b(){return H.some(n=>T(document.querySelector(n)))||[...document.querySelectorAll(N)].some(n=>[...n.querySelectorAll(z)].some(T))}function L(n){let r=null,i=null,l=null,d=null,c=null,u=null,s=null,a=null,m=null,h=!1,v=null;function M(){try{let e=document.createElement("style");e.id="je-preempt-styles",e.textContent=`
                html.je-splash-booting .bar-loading,
                html.je-splash-booting #page-loader,
                html.je-splash-booting #splashscreen,
                html.je-splash-booting .splash,
                html.je-splash-booting [data-plugin-splash] {
                    display: none !important;
                }
            `,document.documentElement.classList.add("je-splash-booting"),(document.head||document.documentElement).appendChild(e)}catch(e){console.warn("\u{1FABC} Jellyfin Enhanced: Failed to install preemptive styles",e)}}function x(){if(!l)try{l=document.createElement("style"),l.id="je-permanent-block",l.textContent=`
                #page-loader,
                .bar-loading:not(.je-loading),
                #splashscreen:not(.je-loading),
                .splash:not(.je-loading),
                [data-plugin-splash]:not(.je-loading) {
                    display: none !important;
                    opacity: 0 !important;
                    visibility: hidden !important;
                    pointer-events: none !important;
                }
            `,document.head.appendChild(l),console.log("\u{1FABC} Jellyfin Enhanced: Permanent splash block installed")}catch(e){console.warn("\u{1FABC} Jellyfin Enhanced: Failed to install permanent block",e)}}function g(){let e=[];document.getElementById("page-loader")&&e.push(...document.querySelectorAll("#page-loader")),v??(v=document.getElementsByClassName("bar-loading"));for(let t of v)t.classList.contains("je-loading")||e.push(t);e.forEach(t=>{t.parentNode&&(console.log("\u{1FABC} Jellyfin Enhanced: Removing media-bar splash element"),t.remove())})}function C(){c||(c=new MutationObserver(e=>{for(let t of e)t.addedNodes.forEach(o=>{o instanceof HTMLElement&&(o.id==="page-loader"||o.classList.contains("bar-loading")&&!o.classList.contains("je-loading"))&&(console.log("\u{1FABC} Jellyfin Enhanced: Blocking media-bar splash attempt"),o.remove())})}),c.observe(document.body,{childList:!0,subtree:!1}))}function p(e){if(h)return;h=!0,u!==null&&(clearInterval(u),u=null),s!==null&&(clearTimeout(s),s=null),d&&(d.disconnect(),d=null),m?.(),m=null,a!==null&&(cancelAnimationFrame(a),a=null);let t=r,o=document.getElementById("je-progress-bar"),j=document.getElementById("je-unfilled-bar");o&&(o.style.width="100%"),j&&(j.style.width="0%"),t&&(t.style.pointerEvents="none",t.style.opacity="0"),g(),setTimeout(()=>{t?.remove(),r=null,i?.remove(),i=null,document.body.classList.remove("je-splash-active"),e&&console.log(`\u{1FABC} Jellyfin Enhanced: Splash screen hidden \u2192 ${e}`)},y.fadeOutDuration)}function F(){let e=document.getElementById("je-progress-bar"),t=document.getElementById("je-unfilled-bar");if(!e||!t)return;let o={progress:0,lastIncrement:5};u=setInterval(()=>{o.progress>=95||(o=D(o.progress,o.lastIncrement,Math.random()),e.style.width=o.progress+"%",t.style.width=100-o.progress+"%")},y.progressUpdateInterval)}function J(){if(d)return;if(b()){p("UI already ready");return}d=new MutationObserver(()=>{a??(a=requestAnimationFrame(()=>{a=null,g(),b()&&p("core UI detected")}))}),d.observe(document.body,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["class"]});let e=()=>{b()&&p("hashchange ready")},t=()=>{!document.hidden&&b()&&p("visibilitychange ready")};window.addEventListener("hashchange",e),document.addEventListener("visibilitychange",t),m=()=>{window.removeEventListener("hashchange",e),document.removeEventListener("visibilitychange",t)}}function R(e){let t=document.createElement("div");return t.className="je-loading",t.innerHTML=`
            <div class="je-loader-content">
                <h1><img alt="Server Logo" decoding="async" fetchpriority="high" referrerpolicy="no-referrer"></h1>
                <div class="je-progress">
                    <div id="je-progress-bar"></div>
                    <div class="je-gap"></div>
                    <div id="je-unfilled-bar"></div>
                </div>
            </div>
        `,t.querySelector("img")?.setAttribute("src",e),t}function A(){if(r)return;x(),C(),g(),i=document.createElement("style"),i.id="je-splash-styles",i.textContent=`
            body.je-splash-active .bar-loading:not(.je-loading) { display: none !important; }
            body.je-splash-active #page-loader { display: none !important; }
            .je-loading {
                z-index: 99999999 !important;
                position: fixed;
                top: 0; right: 0; bottom: 0; left: 0;
                background: #000;
                display: flex;
                align-items: center;
                justify-content: center;
                opacity: 1;
                transition: opacity ${y.fadeOutDuration}ms ease-out;
                overflow: hidden;
            }
            .je-loader-content {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 20px;
                width: 250px;
            }
            .je-loading h1 {
                width: 250px;
                height: 250px;
                display: flex;
                justify-content: center;
                align-items: center;
                margin: 0;
            }
            .je-loading h1 img {
                width: 250px;
                max-height: 250px;
                object-fit: contain;
                opacity: 1;
                transition: opacity 0.5s ease-in-out;
            }
            .je-progress {
                width: 200px;
                height: 6px;
                display: flex;
                align-items: center;
                position: relative;
            }
            #je-progress-bar {
                height: 5px;
                background: #fff;
                border-radius: 2px;
                width: 0;
            }
            .je-gap {
                width: 6px;
                height: 5px;
                flex-shrink: 0;
            }
            #je-unfilled-bar {
                height: 5px;
                background: #686868;
                border-radius: 2px;
                flex-grow: 1;
            }
        `,document.head.appendChild(i);let e=n()?.SplashScreenImageUrl;r=R(typeof e=="string"&&e?e:q),document.body.appendChild(r),F(),J(),s=setTimeout(()=>p("hard timeout 20s"),y.hardTimeout),h&&s!==null&&(clearTimeout(s),s=null)}function E(){document.documentElement.classList.remove("je-splash-booting"),document.getElementById("je-preempt-styles")?.remove(),l?.remove(),l=null,c?.disconnect(),c=null}function S(){if(!n()?.EnableCustomSplashScreen){E(),console.log("\u{1FABC} Jellyfin Enhanced: Custom splash screen disabled");return}if(!h){if(!document.body){document.addEventListener("DOMContentLoaded",S,{once:!0});return}document.body.classList.add("je-splash-active"),document.documentElement.classList.remove("je-splash-booting"),document.getElementById("je-preempt-styles")?.remove(),x(),C(),g(),A(),console.log("\u{1FABC} Jellyfin Enhanced: Splash screen initialized")}}function U(){n()?.EnableCustomSplashScreen?(h||(h=!r),x(),C()):(r&&p("switched off"),E())}return{installPreemptiveStyles:M,initializeSplashScreen:S,follow:U,hide:()=>p("requested by plugin.js")}}var w=B(),f=L(()=>O()?.pluginConfig);w.initialized?f.follow():f.installPreemptiveStyles();var P=I(w,["initializeSplashScreen","hideSplashScreen"]).own;P.initializeSplashScreen=f.initializeSplashScreen;P.hideSplashScreen=f.hide;w.live?.feature({name:"splash-screen",config:["EnableCustomSplashScreen"],apply:f.follow});console.log("\u{1FABC} Jellyfin Enhanced: Splash screen module loaded.");})();
})();
//# sourceMappingURL=splashscreen.js.map
