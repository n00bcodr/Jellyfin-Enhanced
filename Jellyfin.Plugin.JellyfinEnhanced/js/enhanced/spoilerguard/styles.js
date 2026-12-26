(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "spoilerHost");

  // client/src/features/spoiler-guard/spoiler-guard.css
  var spoiler_guard_default = '\n            .je-spoiler-blur-btn.je-spoiler-blur-on .detailButton-icon {\n                color: #d6c8ff;\n            }\n            .je-more-info-modal .je-more-info-secondary-actions {\n                display: flex;\n                flex-wrap: wrap;\n                gap: 0.5rem;\n                margin-top: 0.75rem;\n            }\n            .je-more-info-modal .je-more-info-secondary-actions:empty {\n                display: none;\n            }\n            .je-spoiler-pending-btn {\n                display: inline-flex;\n                align-items: center;\n                gap: 0.4em;\n                padding: 0.45em 0.9em;\n                font-size: 0.85em;\n                font-weight: 500;\n                line-height: 1.2;\n                background: rgba(255, 255, 255, 0.06);\n                color: rgba(255, 255, 255, 0.85);\n                border: 1px solid rgba(255, 255, 255, 0.14);\n                border-radius: 999px;\n                cursor: pointer;\n                transition: background 0.2s, border-color 0.2s, color 0.2s;\n            }\n            .je-spoiler-pending-btn:hover:not(:disabled):not([aria-disabled="true"]) {\n                background: rgba(255, 255, 255, 0.1);\n                border-color: rgba(255, 255, 255, 0.25);\n                color: #fff;\n            }\n            .je-spoiler-pending-btn:disabled, .je-spoiler-pending-btn[aria-disabled="true"] {\n                opacity: 0.55;\n                cursor: progress;\n            }\n            .je-spoiler-pending-btn.je-spoiler-pending-on {\n                background: rgba(90, 63, 184, 0.22);\n                color: #d6c8ff;\n                border-color: rgba(90, 63, 184, 0.55);\n            }\n            .je-spoiler-pending-btn.je-spoiler-pending-on:hover:not(:disabled):not([aria-disabled="true"]) {\n                background: rgba(90, 63, 184, 0.32);\n                border-color: rgba(90, 63, 184, 0.75);\n                color: #fff;\n            }\n            .je-spoiler-pending-btn .material-icons { font-size: 1.1em; }\n        \n\n            /* On and not saved yet: what the server will leave out cannot be made out (shield.ts). */\n            [data-je-guarding~="overview"] .overview,\n            [data-je-guarding~="overview"] .overview-section > p,\n            [data-je-guarding~="seasons"] .season-overview,\n            [data-je-guarding~="seasons"].listItem .listItem-overview,\n            [data-je-guarding~="seasons"].listItem .listItem-bottomoverview,\n            [data-je-guarding~="tagline"] .tagline,\n            [data-je-guarding~="ratings"] .starRatingContainer,\n            [data-je-guarding~="ratings"] .mediaInfoCriticRating,\n            [data-je-guarding~="ratings"] .je-more-info-media-ratings,\n            [data-je-guarding~="ratings"] .je-mdblist-ratings-section,\n            [data-je-guarding~="reviews"] .je-avg-user-rating-chip,\n            [data-je-guarding~="reviews"] .tmdb-reviews-section,\n            [data-je-guarding~="tags"] .itemTags,\n            [data-je-guarding~="tags"] .keywords-grid,\n            [data-je-guarding~="titles"] .trailers-grid,\n            [data-je-guarding~="titles"].card .cardText,\n            [data-je-guarding~="titles"] #castContent .cardText-secondary,\n            [data-je-guarding~="titles"] .person-character,\n            [data-je-guarding~="titles"].season-card .season-name,\n            [data-je-guarding~="titles"].listItem .listItemBodyText {\n                filter: blur(0.5em);\n                user-select: none;\n            }\n            [data-je-guarding~="picture"] .cardImageContainer,\n            [data-je-guarding~="picture"].season-card .season-poster,\n            [data-je-guarding~="picture"] .listItemImage {\n                filter: blur(1em);\n            }\n            /* Asked to go off: it is on until the server has it. */\n            .je-spoiler-blur-btn[aria-busy="true"],\n            .je-spoiler-pending-btn[aria-busy="true"] {\n                opacity: 0.55;\n            }\n';

  // client/src/features/spoiler-guard/styles.ts
  var { JE, internal } = export0();
  internal.injectStyles = function() {
    JE.core.ui.injectCss("je-spoiler-guard-styles", spoiler_guard_default);
  };
})();
})();
//# sourceMappingURL=styles.js.map
