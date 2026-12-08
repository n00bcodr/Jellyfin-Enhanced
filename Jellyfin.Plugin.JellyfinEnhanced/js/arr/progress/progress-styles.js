// /js/arr/progress/progress-styles.js
//
// Download progress on artwork (D95): the ring's styles, and the group's start-up
// (JE.initializeArrProgress, called from plugin.js's stage 6 for administrators
// when the server has the ring or arrival pickup on, and again once a user's
// settings have loaded after a sign-in or switch without a reload). The ring
// sits over the image, out of the layout (nothing moves), never takes a click,
// stands still for viewers who ask for reduced motion, and pauses its animation
// while its card is off screen.
(function (JE) {
    'use strict';

    const STYLE_ID = 'je-arr-progress-styles';
    const CSS = `
.je-arr-art { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; pointer-events: none;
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
`;

    /**
     * Injects the ring's styles once.
     * @returns {void}
     */
    function ensure() {
        if (document.getElementById(STYLE_ID)) return;
        if (typeof JE.helpers?.addCSS === 'function') {
            JE.helpers.addCSS(STYLE_ID, CSS);
            if (document.getElementById(STYLE_ID)) return;
        }
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        document.head.appendChild(style);
    }

    /**
     * Starts the progress surfaces for an administrator when the server has the ring or
     * arrival pickup on (no-op otherwise): the styles, the cards (ring only), the details page.
     * @returns {void}
     */
    function initializeArrProgress() {
        if (!JE.arrProgress?.active()) return;
        ensure();
        if (JE.arrProgress.ringOn() && typeof JE.initializeArrProgressCards === 'function') JE.initializeArrProgressCards();
        if (typeof JE.initializeArrProgressDetails === 'function') JE.initializeArrProgressDetails();
    }

    // A sign-in or user switch without a reload: the group stays loaded, so plugin.js's stage 6
    // does not run again. The surfaces start once the incoming user's settings are live (an
    // administrator after a sign-out, or after a non-administrator); each start is idempotent.
    document.addEventListener('je:user-data-loaded', () => initializeArrProgress());

    JE.internals = JE.internals || {};
    JE.internals.arrProgressStyles = { ensure, CSS };
    JE.initializeArrProgress = initializeArrProgress;
})(window.JellyfinEnhanced);
