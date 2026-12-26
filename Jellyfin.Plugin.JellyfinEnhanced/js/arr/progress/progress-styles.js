(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared = core.core?.featureContext;
    if (typeof shared !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared(feature, core, slots);
  }

  // client/src/features/arr-progress/host.ts
  function arrProgressHost() {
    const host = window;
    const JE2 = host.JellyfinEnhanced;
    if (!JE2) throw new Error("arr-progress loaded before Jellyfin Enhanced");
    const ctx2 = featureContext("arr-progress", JE2, {
      facades: ["arrProgress", "initializeArrProgress", "initializeArrProgressCards", "initializeArrProgressDetails"],
      internalSlots: ["arrProgressStyles", "arrProgressCards", "arrProgressDetails", "arrProgressArrival"],
      internalsObject: () => JE2.internals || (JE2.internals = {})
    });
    return { JE: JE2, ctx: ctx2, client: () => host.ApiClient };
  }

  // client/src/features/arr-progress/ring.css
  var ring_default = ".je-arr-art { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; pointer-events: none;\n  background: rgba(0,0,0,0.42); border-radius: inherit; }\n.je-arr-art.je-arr-art-upgrade { background: transparent; }\n.je-arr-art-ring { position: relative; width: 46%; max-width: 9em; min-width: 2.6em; aspect-ratio: 1 / 1; container-type: inline-size; }\n.je-arr-art-ring svg { display: block; width: 100%; height: 100%; transform: rotate(-90deg); filter: drop-shadow(0 1px 3px rgba(0,0,0,0.6)); }\n.je-arr-art-track { fill: rgba(0,0,0,0.55); stroke: rgba(255,255,255,0.28); stroke-width: 3; }\n.je-arr-art-bar { fill: none; stroke: #4a9eff; stroke-width: 3; stroke-linecap: round; transition: stroke-dasharray 0.4s ease; }\n.je-arr-art-almost .je-arr-art-bar { stroke: #a78bfa; }\n.je-arr-art-delayed .je-arr-art-bar, .je-arr-art-paused .je-arr-art-bar, .je-arr-art-unavailable .je-arr-art-bar { stroke: #9ca3af; }\n.je-arr-art-warning .je-arr-art-bar { stroke: #f59e0b; }\n.je-arr-art-warning .je-arr-art-icon { color: #f59e0b; }\n.je-arr-art-text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #fff;\n  font-weight: 700; font-size: 1em; font-size: 27cqi; line-height: 1; text-shadow: 0 1px 2px rgba(0,0,0,0.8); font-variant-numeric: tabular-nums; }\n.je-arr-art-icon { font-size: 1.3em; }\n.je-arr-art-busy svg { animation: je-arr-art-spin 1.6s linear infinite; }\n.je-arr-art-almost .je-arr-art-ring { animation: je-arr-art-pulse 2.4s ease-in-out infinite; }\n.je-arr-art[data-je-arr-paused] svg, .je-arr-art[data-je-arr-paused] .je-arr-art-ring { animation-play-state: paused; }\n@keyframes je-arr-art-spin { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }\n@keyframes je-arr-art-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.72; transform: scale(0.96); } }\n@media (prefers-reduced-motion: reduce) { .je-arr-art-busy svg, .je-arr-art-almost .je-arr-art-ring { animation: none; } .je-arr-art-bar { transition: none; } }\n";

  // client/src/features/arr-progress/styles-entry.ts
  var STYLE_ID = "je-arr-progress-styles";
  var { JE, ctx } = arrProgressHost();
  function ensure() {
    if (document.getElementById(STYLE_ID)) return;
    JE.helpers?.addCSS?.(STYLE_ID, ring_default);
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = ring_default;
    document.head.appendChild(style);
  }
  function initializeArrProgress() {
    const core = ctx.own.arrProgress;
    if (!core?.active()) return;
    ensure();
    if (core.ringOn()) ctx.own.initializeArrProgressCards?.();
    ctx.own.initializeArrProgressDetails?.();
  }
  var lifetime = new AbortController();
  JE.core?.lifecycle?.register("arr-progress-start").track(lifetime);
  document.addEventListener("je:user-data-loaded", () => initializeArrProgress(), { signal: lifetime.signal });
  var SWITCHES = ["ArrProgressActive", "ArrArrivalActive"];
  JE.live?.feature({
    name: "arr-progress",
    config: SWITCHES,
    apply() {
      ctx.own.arrProgress?.follow();
      initializeArrProgress();
      void ctx.own.arrProgressDetails?.update(true);
    }
  });
  ctx.own.arrProgressStyles = { ensure, CSS: ring_default };
  ctx.own.initializeArrProgress = initializeArrProgress;
})();
})();
//# sourceMappingURL=progress-styles.js.map
