(() => {
"use strict";(()=>{function c(e,r,s){let d=r.core?.featureContext;if(typeof d!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return d(e,r,s)}function l(){let e=window,r=e.JellyfinEnhanced;if(!r)throw new Error("arr-progress loaded before Jellyfin Enhanced");let s=c("arr-progress",r,{facades:["arrProgress","initializeArrProgress","initializeArrProgressCards","initializeArrProgressDetails"],internalSlots:["arrProgressStyles","arrProgressCards","arrProgressDetails","arrProgressArrival"],internalsObject:()=>r.internals||(r.internals={})});return{JE:r,ctx:s,client:()=>e.ApiClient}}var n=`.je-arr-art { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; pointer-events: none;
  background: rgba(0,0,0,0.42); border-radius: inherit; }
.je-arr-art.je-arr-art-upgrade { background: transparent; }
.je-arr-art-ring { position: relative; width: 46%; max-width: 9em; min-width: 2.6em; aspect-ratio: 1 / 1; container-type: inline-size; }
.je-arr-art-ring svg { display: block; width: 100%; height: 100%; transform: rotate(-90deg); filter: drop-shadow(0 1px 3px rgba(0,0,0,0.6)); }
.je-arr-art-track { fill: rgba(0,0,0,0.55); stroke: rgba(255,255,255,0.28); stroke-width: 3; }
.je-arr-art-bar { fill: none; stroke: #4a9eff; stroke-width: 3; stroke-linecap: round; transition: stroke-dasharray 0.4s ease; }
.je-arr-art-almost .je-arr-art-bar { stroke: #a78bfa; }
.je-arr-art-delayed .je-arr-art-bar, .je-arr-art-paused .je-arr-art-bar, .je-arr-art-unavailable .je-arr-art-bar { stroke: #9ca3af; }
.je-arr-art-warning .je-arr-art-bar { stroke: #f59e0b; }
.je-arr-art-warning .je-arr-art-icon { color: #f59e0b; }
.je-arr-art-text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #fff;
  font-weight: 700; font-size: 1em; font-size: 27cqi; line-height: 1; text-shadow: 0 1px 2px rgba(0,0,0,0.8); font-variant-numeric: tabular-nums; }
.je-arr-art-icon { font-size: 1.3em; }
.je-arr-art-busy svg { animation: je-arr-art-spin 1.6s linear infinite; }
.je-arr-art-almost .je-arr-art-ring { animation: je-arr-art-pulse 2.4s ease-in-out infinite; }
.je-arr-art[data-je-arr-paused] svg, .je-arr-art[data-je-arr-paused] .je-arr-art-ring { animation-play-state: paused; }
@keyframes je-arr-art-spin { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }
@keyframes je-arr-art-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.72; transform: scale(0.96); } }
@media (prefers-reduced-motion: reduce) { .je-arr-art-busy svg, .je-arr-art-almost .je-arr-art-ring { animation: none; } .je-arr-art-bar { transition: none; } }
`;var o="je-arr-progress-styles",{JE:a,ctx:t}=l();function u(){if(document.getElementById(o)||(a.helpers?.addCSS?.(o,n),document.getElementById(o)))return;let e=document.createElement("style");e.id=o,e.textContent=n,document.head.appendChild(e)}function i(){let e=t.own.arrProgress;e?.active()&&(u(),e.ringOn()&&t.own.initializeArrProgressCards?.(),t.own.initializeArrProgressDetails?.())}var g=new AbortController;a.core?.lifecycle?.register("arr-progress-start").track(g);document.addEventListener("je:user-data-loaded",()=>i(),{signal:g.signal});var p=["ArrProgressActive","ArrArrivalActive"];a.live?.feature({name:"arr-progress",config:p,apply(){t.own.arrProgress?.follow(),i(),t.own.arrProgressDetails?.update(!0)}});t.own.arrProgressStyles={ensure:u,CSS:n};t.own.initializeArrProgress=i;})();
})();
