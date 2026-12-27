(() => {
"use strict";(()=>{function o(e,r){if(typeof document>"u"||!document.head||document.getElementById(e))return;let t=document.createElement("style");t.id=e,t.textContent=r,document.head.appendChild(t)}var i=`      .je-msym-rounded {
        font-family: 'JE Material Symbols Rounded';
        font-weight: normal;
        font-style: normal;
        font-size: 24px;
        line-height: 1;
        letter-spacing: normal;
        text-transform: none;
        display: inline-block;
        white-space: nowrap;
        word-wrap: normal;
        direction: ltr;
        -webkit-font-feature-settings: 'liga';
        -moz-font-feature-settings: 'liga';
        font-feature-settings: 'liga';
        -webkit-font-smoothing: antialiased;
      }
`;var a=`      #je-recommendations-container { padding: 5em 0.5em 0; }

      [dir="ltr"] .je-pad-left {
        padding-left: max(3.3vw, env(safe-area-inset-left)) !important;
      }
      [dir="rtl"] .je-pad-left {
        padding-right: max(3.3vw, env(safe-area-inset-right)) !important;
      }
      [dir="ltr"] .je-pad-right {
        padding-right: max(3.3vw, env(safe-area-inset-right)) !important;
      }
      [dir="rtl"] .je-pad-right {
        padding-left: max(3.3vw, env(safe-area-inset-left)) !important;
      }

      [dir="ltr"] .je-recommendations-section .card > .cardBox,
      [dir="ltr"] #je-recommendations-category-container > .card > .cardBox { margin-left: 0; margin-right: 1.2em; }
      [dir="rtl"] .je-recommendations-section .card > .cardBox,
      [dir="rtl"] #je-recommendations-category-container > .card > .cardBox { margin-right: 0; margin-left: 1.2em; }

      .userPluginSettingsContainer .je-recommendations-page {
        margin-left: calc(-1 * max(3.3vw, env(safe-area-inset-left)));
        margin-right: calc(-1 * max(3.3vw, env(safe-area-inset-right)));
      }

      .je-recommendations-title {
        position: sticky;
        top: var(--je-sticky-top, 0px);
        z-index: 3;
        padding-top: 8px;
        padding-bottom: 14px;
        display: flex;
        align-items: center;
        gap: 19px;
        margin-bottom: 8px;
        color: rgb(var(--jf-palette-text-primaryChannel, 255 255 255));
      }


      .je-recommendations-section {

        position: relative;
        --je-fade: 56px;
      }
      .je-recommendations-section .emby-scroller {
        scrollbar-width: none;

        overflow-x: auto;
        overflow-y: hidden;
      }
      .je-recommendations-section .emby-scroller::-webkit-scrollbar {
        display: none;
      }

      @media (hover: hover) {
        .je-recommendations-section .emby-scroller.je-fade-r {
          -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - var(--je-fade)), transparent);
          mask-image: linear-gradient(90deg, #000 calc(100% - var(--je-fade)), transparent);
        }
        .je-recommendations-section .emby-scroller.je-fade-l {
          -webkit-mask-image: linear-gradient(90deg, transparent, #000 var(--je-fade));
          mask-image: linear-gradient(90deg, transparent, #000 var(--je-fade));
        }
        .je-recommendations-section .emby-scroller.je-fade-l.je-fade-r {
          -webkit-mask-image: linear-gradient(90deg, transparent, #000 var(--je-fade), #000 calc(100% - var(--je-fade)), transparent);
          mask-image: linear-gradient(90deg, transparent, #000 var(--je-fade), #000 calc(100% - var(--je-fade)), transparent);
        }
      }
      .je-scroll-btn {
        position: absolute;
        z-index: 20;
        display: none;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        padding: 0;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: rgba(15, 23, 42, 0.8);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        color: #fff;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
        opacity: 0;
        transition: opacity 0.2s, background 0.2s, transform 0.2s;
      }
      .je-scroll-btn.left { left: 10px; }
      .je-scroll-btn.right { right: 10px; }
      .je-scroll-btn:hover {
        background: rgba(79, 70, 229, 0.9);
        transform: scale(1.08);
      }
      .je-scroll-btn .je-msym-rounded { font-size: 28px; }
      @media (hover: hover) {
        .je-scroll-btn.show { display: flex; }
        .je-recommendations-section:hover .je-scroll-btn.show { opacity: 1; }
      }
      .je-tile-image {

        background: linear-gradient(145deg, #f3f5f9, #dfe4ee);
        border-radius: 12px;
        box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.07), 0 4px 14px rgba(0, 0, 0, 0.28);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0.8em;
      }
      .je-tile-logo {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }
      .je-tile-fallback-text {
        color: #111;
        font-weight: 600;
        text-align: center;
      }
      .je-genre-tile-image {
        overflow: hidden;
        background: #222;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .je-genre-tile-image::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background:
          radial-gradient(ellipse 70% 55% at 50% 50%, rgba(0, 0, 0, 0.5) 0%, rgba(0, 0, 0, 0.22) 60%, rgba(0, 0, 0, 0) 100%),
          linear-gradient(180deg, rgba(0, 0, 0, 0) 45%, rgba(0, 0, 0, 0.3) 100%);
      }
      .je-genre-tile-backdrop {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0.35;
        mix-blend-mode: luminosity;
      }
      .je-genre-tile-title {
        position: relative;
        z-index: 1;
        color: #fff;
        font-weight: 800;
        text-align: center;
        text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75), 0 2px 14px rgba(0, 0, 0, 0.6);
        padding: 0.5em;
        font-size: 2em;
        letter-spacing: 1px;
        min-width: 0;
        max-width: 100%;
        overflow-wrap: break-word;
        box-sizing: border-box;
        line-height: 1.15;
      }
      #je-recommendations-category-page > [data-role="content"],
      #je-recommendations-category-page .content-primary.je-recommendations-category-page,
      .content-primary.je-recommendations-category-page {
        overflow: visible !important;
      }

      .je-recommendations-category-header {
        position: sticky;
        top: var(--je-sticky-top, 5.5em);
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 1em;
        padding: 0.8em 1.5em;
        margin-top: calc(var(--je-sticky-top, 5.5em) + 0.5em);
      }

      .je-recommendations-category-header::before,
      .je-recommendations-title::before {
        content: "";
        position: absolute;
        z-index: -1;
        top: 0;
        bottom: 0;
        left: calc(-1 * var(--je-bleed-l, 0px));
        right: calc(-1 * var(--je-bleed-r, 0px));
        background-color: transparent;
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        transition: background-color 0.2s ease;
        pointer-events: none;
      }
      .je-recommendations-category-header.je-stuck::before,
      .je-recommendations-title.je-stuck::before {
        background-color: rgba(8, 14, 20, 0.82);
      }
      @supports (color: color-mix(in srgb, red 82%, transparent)) {
        .je-recommendations-category-header.je-stuck::before,
        .je-recommendations-title.je-stuck::before {
          background-color: color-mix(in srgb, var(--jf-palette-background-default, rgb(var(--jf-palette-common-backgroundChannel, 8 14 20))) 82%, transparent);
        }
      }
      .je-recommendations-category-header #je-recommendations-category-back {
        flex: 0 0 auto;
      }
      .je-recommendations-category-header h1 {
        margin: 0;
      }


      .je-recommendations-title.je-reco-header {
        flex-wrap: wrap;
        row-gap: 13px;
        margin-top: 4px;
      }
      .je-reco-tools,
      .je-recommendations-category-controls {
        display: flex;
        align-items: center;
        gap: 0.6em;
        flex: 0 1 auto;
        flex-wrap: wrap;
      }
      .je-reco-tools {
        margin-inline-start: auto;
        font-size: 1rem;
        font-weight: 400;
        letter-spacing: normal;
      }
      .je-recommendations-category-controls > :empty { display: none; }
      .je-recommendations-category-header .jellyseerr-discovery-filter,
      .je-reco-tools .jellyseerr-discovery-filter {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 3px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.08);
        background: color-mix(in srgb, currentColor 8%, transparent);
      }
      .je-recommendations-category-header .jellyseerr-discovery-filter .jellyseerr-filter-btn.emby-tab-button,
      .je-reco-tools .jellyseerr-discovery-filter .jellyseerr-filter-btn.emby-tab-button {
        border-radius: 999px;
        padding: 0 0.95em;
        min-height: 34px;
        margin: 0;
      }

      .je-recommendations-category-header .jellyseerr-filter-btn.emby-tab-button-active,
      .je-reco-tools .jellyseerr-filter-btn.emby-tab-button-active {
        background: var(--jf-palette-text-primary, #e8e8e8);
        color: var(--jf-palette-background-default, #101010);
      }
      .je-recommendations-category-header .jellyseerr-filter-btn:focus-visible,
      .je-reco-tools .jellyseerr-filter-btn:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--jf-palette-primary-main, #00a4dc);
      }
      .je-reco-tools .jellyseerr-filters-btn.emby-tab-button,
      .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button {
        display: inline-flex;
        align-items: center;
        gap: 0.4em;
        margin: 0;
        min-height: 40px;
        padding: 0 1.05em 0 0.85em;
        border-radius: 999px;
        color: var(--jf-palette-text-primary, #fff);
        background: rgba(255, 255, 255, 0.08);
        background: color-mix(in srgb, currentColor 8%, transparent);
      }
      .je-reco-tools .jellyseerr-filters-btn.emby-tab-button:hover,
      .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button:hover { background: rgba(255, 255, 255, 0.14); background: color-mix(in srgb, currentColor 14%, transparent); }
      .je-reco-tools .jellyseerr-filters-btn.emby-tab-button[data-on],
      .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button[data-on] {
        background: var(--jf-palette-text-primary, #e8e8e8);
        color: var(--jf-palette-background-default, #101010);
      }

      .je-reco-tools .jellyseerr-filters-btn.emby-tab-button::after,
      .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button::after { background: none; }

      @media (forced-colors: active) {
        .je-reco-tools .jellyseerr-filters-btn.emby-tab-button,
        .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button,
        .je-reco-tools .jellyseerr-discovery-filter,
        .je-recommendations-category-header .jellyseerr-discovery-filter { border: 1px solid ButtonText; }
        .je-reco-tools .jellyseerr-filters-btn.emby-tab-button[data-on],
        .je-recommendations-category-controls .jellyseerr-filters-btn.emby-tab-button[data-on],
        .je-recommendations-category-header .jellyseerr-filter-btn.emby-tab-button-active,
        .je-reco-tools .jellyseerr-filter-btn.emby-tab-button-active { forced-color-adjust: none; background: Highlight; color: HighlightText; }
      }
      .je-reco-tools .jellyseerr-filters-btn .material-icons,
      .je-recommendations-category-controls .jellyseerr-filters-btn .material-icons { font-size: 1.2em; }

      .je-reco-tools .jellyseerr-filters-btn[data-on] .material-icons::after,
      .je-recommendations-category-controls .jellyseerr-filters-btn[data-on] .material-icons::after { display: none; }
      .je-reco-tools .jellyseerr-filters-name,
      .je-recommendations-category-controls .jellyseerr-filters-name {
        position: static;
        width: auto;
        height: auto;
        overflow: visible;
        clip-path: none;
      }
      .je-reco-tools .jellyseerr-filters-btn:focus-visible,
      .je-recommendations-category-controls .jellyseerr-filters-btn:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--jf-palette-primary-main, #00a4dc);
        border-radius: 999px;
      }

      .je-recommendations-title + .jellyseerr-filters-set,
      .je-recommendations-category-header + .jellyseerr-filters-set {
        margin: 0.2em max(3.3vw, env(safe-area-inset-right)) 0.8em max(3.3vw, env(safe-area-inset-left));
      }

      .je-reco-filters-none { padding-top: 1.5em; }

      @media (max-width: 699px) {
        .je-reco-tools { flex: 1 1 100%; margin-inline-start: 0; }
        .je-recommendations-category-header { flex-wrap: wrap; row-gap: 0.7em; }
        .je-recommendations-category-controls {
          flex: 1 1 100%;
          margin-left: 0 !important;
        }
        .je-recommendations-category-controls > #je-recommendations-category-sort { margin-inline-start: auto; }
        .je-recommendations-category-controls:has(> #je-recommendations-category-filter > .jellyseerr-discovery-filter) .jellyseerr-filters-btn.emby-tab-button { padding: 0 0.7em; }
        .je-recommendations-category-controls:has(> #je-recommendations-category-filter > .jellyseerr-discovery-filter) .jellyseerr-discovery-filter .jellyseerr-filter-btn.emby-tab-button { padding: 0 0.75em; }
        .je-recommendations-category-controls:has(> #je-recommendations-category-filter > .jellyseerr-discovery-filter) .jellyseerr-filters-name {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
        }
        .je-recommendations-category-controls:has(> #je-recommendations-category-filter > .jellyseerr-discovery-filter) .jellyseerr-filters-btn[data-on] .material-icons::after { display: block; }
      }
    `;function s(e,r,t){let n=r.core?.featureContext;if(typeof n!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return n(e,r,t)}function l(){let e=window;return{JE:e.JellyfinEnhanced??(e.JellyfinEnhanced={}),api:()=>e.ApiClient}}var c=new WeakMap;function d(e){let r=c.get(e);return r||(r=s("seerr",e,{internalSlots:["recommendationsPage"],internalsObject:()=>e.internals??(e.internals={})}),c.set(e,r)),r}function m(){let{JE:e}=l(),r=d(e).own;return{JE:e,P:r.recommendationsPage??(r.recommendationsPage={})}}o("je-recommendations-icon-styles",i);m().P.injectTileStyles=()=>{o("je-recommendations-tile-styles",a)};})();
})();
