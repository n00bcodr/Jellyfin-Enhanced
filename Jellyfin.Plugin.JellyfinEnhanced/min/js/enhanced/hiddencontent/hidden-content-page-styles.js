(() => {
"use strict";(()=>{var h=30*6e4;var s=window;if(!s.JellyfinEnhanced||!s.ApiClient)throw new Error("Hidden Content host unavailable");var l={JellyfinEnhanced:s.JellyfinEnhanced,Dashboard:s.Dashboard};function c(n,t){let e=n.internals??(n.internals={});if(t==="features")return e.features??(e.features={});if(t==="hiddenContentPage")return e.hiddenContentPage??(e.hiddenContentPage={});let o=e.hiddenContent??(e.hiddenContent={});return new Proxy(o,{get(r,i){if(typeof i!="string")return Reflect.get(r,i);let a=Reflect.get(r,i);if(a===void 0)throw new Error(`Missing hidden-content loader dependency: ${i}`);return a}})}function p(n){let t=n.internals??(n.internals={});if(t.hiddenContentRuntime)return t.hiddenContentRuntime;let e={modules:new Set,arrived(){o=location.href},view:0,policy:0,queues:new Map,cleanups:new Set,identityCleanups:new Set};t.hiddenContentRuntime=e;let o=location.href,r=()=>{o=location.href,e.view++;for(let d of[...e.cleanups])d()},i=()=>{location.href!==o&&r()};window.addEventListener("hashchange",i),window.addEventListener("popstate",i),document.addEventListener("viewhide",r);let a=()=>{r();for(let d of[...e.identityCleanups])d()};return window.addEventListener("pagehide",d=>{(d.target===window||d.target===document)&&!d.persisted&&a()}),n.session?.onUserChange("hidden-content-runtime",a),e}function u(n,t){let e=p(n).modules;return e.has(t)?!1:(e.add(t),!0)}var g=`
    :root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
    .je-hidden-content-page {
      padding: 2em;
      max-width: 95vw;
      margin: 0 auto;
      position: relative;
      z-index: 1;
    }

    .je-hidden-content-toolbar {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      margin-bottom: 1.5em;
    }

    .je-hidden-content-page-search {
      flex: 1;
      background: rgba(var(--je-ink) / 0.08);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      border-radius: 6px;
      color: rgb(var(--je-ink));
      padding: 10px 14px;
      font-size: 14px;
      outline: none;
      max-width: 400px;
    }

    .layout-tv .je-hidden-content-toolbar { flex-wrap: wrap; }
    .layout-tv .je-hidden-content-page-search { flex: 1 0 100%; max-width: none; }

    .je-hidden-content-page-search::placeholder {
      color: rgba(var(--je-ink) / 0.4);
    }

    .je-hidden-content-page-search:focus {
      border-color: rgba(var(--je-ink) / 0.3);
    }

    .je-hidden-content-page-unhide-all {
      background: rgba(220,50,50,0.3);
      border: 1px solid rgba(220,50,50,0.5);
      color: rgb(var(--je-ink));
      padding: 10px 20px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      transition: background 0.2s ease;
    }

    .je-hidden-content-page-unhide-all:hover {
      background: rgba(220,50,50,0.5);
    }

    .je-hidden-content-page-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 16px;
    }

    .je-hidden-content-page-empty {
      text-align: center;
      padding: 60px 24px;
      color: rgba(var(--je-ink) / 0.4);
      font-size: 15px;
    }


    .je-hidden-group-section {
      margin-bottom: 2em;
    }
    .je-hidden-group-section-title {
      font-size: 1.2em;
      font-weight: 600;
      color: rgba(var(--je-ink) / 0.8);
      margin-bottom: 1em;
      padding-bottom: 0.5em;
      border-bottom: 1px solid rgba(var(--je-ink) / 0.1);
    }


    .je-hidden-group-card {
      background: rgba(var(--je-ink) / 0.05);
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid rgba(var(--je-ink) / 0.08);
      transition: border-color 0.2s ease;
    }
    .je-hidden-group-card:hover {
      border-color: rgba(var(--je-ink) / 0.2);
    }
    .je-hidden-group-poster-link {
      display: block;
      width: 100%;
      aspect-ratio: 2 / 3;
      overflow: hidden;
      background: rgba(var(--je-ink) / 0.05);
    }
    .je-hidden-group-poster {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .je-hidden-group-info {
      padding: 8px 10px 4px;
    }
    .je-hidden-group-name {
      font-size: 14px;
      font-weight: 600;
      color: rgb(var(--je-ink));
      margin-bottom: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    a.je-hidden-group-name:hover {
      text-decoration: underline;
    }
    .je-hidden-group-meta {
      font-size: 11px;
      color: rgba(var(--je-ink) / 0.4);
      margin-bottom: 4px;
    }


    .je-hidden-group-expand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: calc(100% - 20px);
      margin: 0 10px 6px;
      background: rgba(var(--je-ink) / 0.06);
      border: 1px solid rgba(var(--je-ink) / 0.1);
      color: rgba(var(--je-ink) / 0.6);
      padding: 5px 10px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 11px;
      font-weight: 500;
      transition: background 0.15s ease;
    }
    .je-hidden-group-expand:hover {
      background: rgba(var(--je-ink) / 0.1);
      color: rgba(var(--je-ink) / 0.85);
    }
    .je-hidden-group-expand .material-icons {
      font-size: 16px;
      transition: transform 0.2s ease;
    }
    .je-hidden-group-expand.expanded .material-icons {
      transform: rotate(180deg);
    }


    .je-hidden-group-items {
      padding: 0 10px 6px;
      display: none;
    }
    .je-hidden-group-items.expanded {
      display: block;
    }
    .je-hidden-group-item {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      padding: 5px 0;
      border-bottom: 1px solid rgba(var(--je-ink) / 0.04);
      gap: 6px;
    }
    .je-hidden-group-item:last-child {
      border-bottom: none;
    }
    .je-hidden-group-item-info {
      flex: 1;
      min-width: 0;
    }
    .je-hidden-group-item-label {
      font-size: 12px;
      color: rgba(var(--je-ink) / 0.7);
      display: block;
      word-break: break-word;
    }
    a.je-hidden-group-item-label:hover {
      color: rgb(var(--je-ink));
      text-decoration: underline;
    }
    .je-hidden-group-item-unhide {
      background: rgba(var(--je-ink) / 0.08);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: rgba(var(--je-ink) / 0.7);
      padding: 2px 8px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 10px;
      font-weight: 500;
      transition: background 0.2s ease;
      flex-shrink: 0;
      margin-top: 1px;
    }
    .je-hidden-group-item-unhide:hover {
      background: rgba(100,200,100,0.3);
      border-color: rgba(100,200,100,0.5);
      color: rgb(var(--je-ink));
    }
    .je-hidden-group-unhide-all {
      width: calc(100% - 20px);
      margin: 4px 10px 10px;
      background: rgba(220,50,50,0.2);
      border: 1px solid rgba(220,50,50,0.3);
      color: rgba(var(--je-ink) / 0.7);
      padding: 5px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 11px;
      font-weight: 500;
      transition: background 0.2s ease;
      display: none;
    }
    .je-hidden-group-unhide-all.expanded {
      display: block;
    }
    .je-hidden-group-unhide-all:hover {
      background: rgba(220,50,50,0.4);
      color: rgb(var(--je-ink));
    }


    .je-hidden-scoped-badge {
      display: inline-block;
      font-size: 9px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 3px;
      background: rgba(100, 149, 237, 0.25);
      color: color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 149, 237));
      border: 1px solid rgba(100, 149, 237, 0.35);
      white-space: nowrap;
      line-height: 1.3;
      margin-top: 2px;
    }


    .je-hidden-group-unhide {
      display: block;
      width: calc(100% - 20px);
      margin: 6px 10px 10px;
      background: rgba(var(--je-ink) / 0.08);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: rgba(var(--je-ink) / 0.7);
      padding: 6px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
      transition: background 0.2s ease;
      text-align: center;
    }
    .je-hidden-group-unhide:hover {
      background: rgba(100,200,100,0.3);
      border-color: rgba(100,200,100,0.5);
      color: rgb(var(--je-ink));
    }


    .je-hidden-section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 1em;
      padding-bottom: 0.5em;
      border-bottom: 1px solid rgba(var(--je-ink) / 0.1);
    }
    .je-hidden-section-header-title {
      font-size: 1.2em;
      font-weight: 600;
      color: rgba(var(--je-ink) / 0.8);
    }
    .je-hidden-expand-all-btn {
      background: rgba(var(--je-ink) / 0.06);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: rgba(var(--je-ink) / 0.6);
      padding: 4px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 11px;
      font-weight: 500;
      transition: background 0.15s ease;
    }
    .je-hidden-expand-all-btn:hover {
      background: rgba(var(--je-ink) / 0.12);
      color: rgba(var(--je-ink) / 0.85);
    }


    .je-hidden-scoped-filter {
      background: rgba(var(--je-ink) / 0.06);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: rgba(var(--je-ink) / 0.6);
      padding: 10px 16px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .je-hidden-scoped-filter:hover {
      background: rgba(var(--je-ink) / 0.1);
      color: rgba(var(--je-ink) / 0.85);
    }
    .je-hidden-scoped-filter.active {
      background: rgba(100, 149, 237, 0.25);
      border-color: rgba(100, 149, 237, 0.5);
      color: color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 149, 237));
    }


    .je-hidden-admin-user-filter {
      background: rgba(var(--je-ink) / 0.06);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: var(--je-hc-text, rgb(var(--je-ink)));
      padding: 10px 12px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      max-width: 240px;
      outline: none;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .je-hidden-admin-user-filter:hover {
      background: rgba(var(--je-ink) / 0.1);
    }
    .je-hidden-admin-user-filter:focus {
      border-color: color-mix(in srgb, var(--je-hc-accent, rgb(150,170,255)) 60%, transparent);
    }
    .je-hidden-admin-edit-toggle {
      background: rgba(var(--je-ink) / 0.06);
      border: 1px solid rgba(var(--je-ink) / 0.12);
      color: var(--je-hc-text, rgb(var(--je-ink)));
      padding: 10px 16px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .je-hidden-admin-edit-toggle:hover {
      background: rgba(var(--je-ink) / 0.1);
    }
    .je-hidden-admin-edit-toggle.active {
      background: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 22%, transparent);
      border-color: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 50%, transparent);
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 200, 120)));
    }
    @media (forced-colors: active) {
      .je-hidden-scoped-filter.active, .je-hidden-admin-edit-toggle.active { forced-color-adjust: none; background: Highlight; color: HighlightText; }
    }
    .je-hidden-admin-add-btn {
      background: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 22%, transparent);
      border: 1px solid color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 50%, transparent);
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 200, 120)));
      padding: 10px 16px;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .je-hidden-admin-add-btn:hover {
      background: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 34%, transparent);
    }

    .je-hidden-admin-viewing-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-left: auto;
      flex: 0 0 auto;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 13px;
      line-height: 1.2;
      white-space: nowrap;
      max-width: 100%;
      background: color-mix(in srgb, var(--je-hc-accent, rgb(100,149,237)) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--je-hc-accent, rgb(100,149,237)) 35%, transparent);
    }
    .je-hidden-admin-viewing-badge.je-hidden-admin-editing {
      background: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 18%, transparent);
      border-color: color-mix(in srgb, var(--je-hc-accent, rgb(100,200,120)) 50%, transparent);
    }
    .je-hidden-admin-viewing-icon {
      font-size: 16px;
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 149, 237)));
    }
    .je-hidden-admin-editing .je-hidden-admin-viewing-icon {
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 200, 120)));
    }
    .je-hidden-admin-viewing-user {
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 149, 237)));
    }
    .je-hidden-admin-editing .je-hidden-admin-viewing-user {
      color: var(--je-hc-accent, color-mix(in srgb, rgb(var(--je-ink)) 60%, rgb(100, 200, 120)));
    }


    .je-hidden-admin-add-overlay {
      padding: 24px 16px;
      overscroll-behavior: contain;
    }
    .je-hidden-admin-add-overlay .je-hidden-management-panel {
      display: flex;
      flex-direction: column;
      flex-shrink: 1;
      max-height: calc(100vh - 48px);
      max-height: calc(100dvh - 48px);
      overflow: hidden;
    }
    .je-hidden-admin-add-overlay .je-hidden-management-grid {
      overflow-y: auto;
      overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch;
      flex: 1 1 auto;
      min-height: 0;

      grid-auto-rows: max-content;
      align-content: start;
    }

    @media (max-width: 768px) {
      .je-hidden-content-page {
        padding: 0.5em;
      }

      .je-hidden-content-toolbar {
        flex-direction: column;
        align-items: stretch;
      }

      .je-hidden-content-page-search {
        max-width: none;
      }

      .je-hidden-content-page-grid {
        grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
        gap: 10px;
      }


      .je-hidden-admin-add-overlay {
        padding: 8px;
      }
      .je-hidden-admin-add-overlay .je-hidden-management-panel {
        max-height: calc(100vh - 16px);
        max-height: calc(100dvh - 16px);
      }
      .je-hidden-admin-add-overlay .je-hidden-management-grid {
        grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
        gap: 10px;
        padding: 12px;
      }
      .je-hidden-admin-add-overlay .je-hidden-item-name { font-size: 12px; }
      .je-hidden-admin-add-overlay .je-hidden-item-meta { font-size: 10px; }
      .je-hidden-admin-add-overlay .je-hidden-item-unhide { font-size: 11px; padding: 5px; }
    }
  `;(function(){if(!u(l.JellyfinEnhanced,"hidden-content-page-styles"))return;let n=l.JellyfinEnhanced,t=c(n,"hiddenContentPage"),e=g;function o(){if(document.getElementById("je-hidden-content-page-styles"))return;let r=document.createElement("style");r.id="je-hidden-content-page-styles",r.textContent=e,document.head.appendChild(r)}Object.assign(t,{injectStyles:o})})();})();
})();
