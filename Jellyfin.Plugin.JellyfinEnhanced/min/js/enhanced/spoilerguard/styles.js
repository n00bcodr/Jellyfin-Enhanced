(() => {
"use strict";(()=>{function n(e){let r=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!r)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return r}function t(e,r){return e[r]}var i=n("features/spoiler-guard/host"),o=t(i,"spoilerHost");var a=`
            .je-spoiler-blur-btn.je-spoiler-blur-on .detailButton-icon {
                color: #d6c8ff;
            }
            .je-more-info-modal .je-more-info-secondary-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 0.5rem;
                margin-top: 0.75rem;
            }
            .je-more-info-modal .je-more-info-secondary-actions:empty {
                display: none;
            }
            .je-spoiler-pending-btn {
                display: inline-flex;
                align-items: center;
                gap: 0.4em;
                padding: 0.45em 0.9em;
                font-size: 0.85em;
                font-weight: 500;
                line-height: 1.2;
                background: rgba(255, 255, 255, 0.06);
                color: rgba(255, 255, 255, 0.85);
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 999px;
                cursor: pointer;
                transition: background 0.2s, border-color 0.2s, color 0.2s;
            }
            .je-spoiler-pending-btn:hover:not(:disabled):not([aria-disabled="true"]) {
                background: rgba(255, 255, 255, 0.1);
                border-color: rgba(255, 255, 255, 0.25);
                color: #fff;
            }
            .je-spoiler-pending-btn:disabled, .je-spoiler-pending-btn[aria-disabled="true"] {
                opacity: 0.55;
                cursor: progress;
            }
            .je-spoiler-pending-btn.je-spoiler-pending-on {
                background: rgba(90, 63, 184, 0.22);
                color: #d6c8ff;
                border-color: rgba(90, 63, 184, 0.55);
            }
            .je-spoiler-pending-btn.je-spoiler-pending-on:hover:not(:disabled):not([aria-disabled="true"]) {
                background: rgba(90, 63, 184, 0.32);
                border-color: rgba(90, 63, 184, 0.75);
                color: #fff;
            }
            .je-spoiler-pending-btn .material-icons { font-size: 1.1em; }
        


            [data-je-guarding~="overview"] .overview,
            [data-je-guarding~="overview"] .overview-section > p,
            [data-je-guarding~="seasons"] .season-overview,
            [data-je-guarding~="seasons"].listItem .listItem-overview,
            [data-je-guarding~="seasons"].listItem .listItem-bottomoverview,
            [data-je-guarding~="tagline"] .tagline,
            [data-je-guarding~="ratings"] .starRatingContainer,
            [data-je-guarding~="ratings"] .mediaInfoCriticRating,
            [data-je-guarding~="ratings"] .je-more-info-media-ratings,
            [data-je-guarding~="ratings"] .je-mdblist-ratings-section,
            [data-je-guarding~="reviews"] .je-avg-user-rating-chip,
            [data-je-guarding~="reviews"] .tmdb-reviews-section,
            [data-je-guarding~="tags"] .itemTags,
            [data-je-guarding~="tags"] .keywords-grid,
            [data-je-guarding~="titles"] .trailers-grid,
            [data-je-guarding~="titles"].card .cardText,
            [data-je-guarding~="titles"] #castContent .cardText-secondary,
            [data-je-guarding~="titles"] .person-character,
            [data-je-guarding~="titles"].season-card .season-name,
            [data-je-guarding~="titles"].listItem .listItemBodyText {
                filter: blur(0.5em);
                user-select: none;
            }
            [data-je-guarding~="picture"] .cardImageContainer,
            [data-je-guarding~="picture"].season-card .season-poster,
            [data-je-guarding~="picture"] .listItemImage {
                filter: blur(1em);
            }

            .je-spoiler-blur-btn[aria-busy="true"],
            .je-spoiler-pending-btn[aria-busy="true"] {
                opacity: 0.55;
            }
`;var{JE:d,internal:c}=o();c.injectStyles=function(){d.core.ui.injectCss("je-spoiler-guard-styles",a)};})();
})();
