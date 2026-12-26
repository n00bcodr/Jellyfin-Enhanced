(() => {
"use strict";(()=>{function m(s){let r=window.JellyfinEnhanced?.core?.sharedModules?.[s];if(!r)throw new Error(`${s} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return r}function g(s,r){return s[r]}var Y=m("features/media-tags/host");var $=g(Y,"mediaTagsContext");var p=m("features/media-tags/pipeline/dto");var j=g(p,"finite");var O=g(p,"isRecord");var x=g(p,"own"),h=g(p,"record");var _=g(p,"tmdbIdOf");var G={ratingTagsOnMovies:"movies",ratingTagsOnSeries:"series",ratingTagsOnSeasons:"seasons",ratingTagsOnEpisodes:"episodes",ratingTagsOnContinueWatching:"continueWatching",ratingTagsOnNextUp:"nextUp"};function A(s){let r=s.core,T="\u{1FABC} Jellyfin Enhanced: Rating Tags:",d="rating-overlay-container",l="rating-tag",E=60*1e3;function I(e){if(e==null)return null;let n=Number(e);return Number.isFinite(n)?Math.max(0,Math.min(100,Math.round(n))):null}let H={Movie:{userKey:"ratingTagsOnMovies",pluginKey:"RatingTagsOnMovies"},Series:{userKey:"ratingTagsOnSeries",pluginKey:"RatingTagsOnSeries"},Season:{userKey:"ratingTagsOnSeasons",pluginKey:"RatingTagsOnSeasons"},Episode:{userKey:"ratingTagsOnEpisodes",pluginKey:"RatingTagsOnEpisodes"}},k={continuewatching:{userKey:"ratingTagsOnContinueWatching",pluginKey:"RatingTagsOnContinueWatching"},nextup:{userKey:"ratingTagsOnNextUp",pluginKey:"RatingTagsOnNextUp"}},W=Object.values(k);function y(e){let n=x(G,e.userKey);if(n&&r.core?.tagScopes)return r.core.tagScopes.allows("rating",n);let t=r.currentSettings?.[e.userKey];if(typeof t=="boolean")return t;let a=r.pluginConfig?.[e.pluginKey];return typeof a=="boolean"?a:!0}function u(e,n){let t=e.closest("[data-type]")?.getAttribute("data-type")||(typeof n=="string"?n:null),a=t?x(H,t):null;if(a&&!y(a))return!0;if(typeof r.detectCardRowSurface=="function"&&W.some(o=>!y(o))){let o=x(k,r.detectCardRowSurface(e));if(o&&!y(o))return!0}return!1}r.isRatingTagExcludedByScope=u;function f(){try{let e=s.peer("spoilerBlur");return!e||r.pluginConfig?.SpoilerBlurEnabled!==!0?!1:typeof e.isLoaded=="function"?e.isLoaded()!==!0:typeof e.isLoadOk=="function"&&e.isLoadOk()!==!0}catch{return!1}}function C(e){try{if(!e||!r.pluginConfig||r.pluginConfig.SpoilerBlurEnabled!==!0||r.pluginConfig.SpoilerStripRatings===!1)return!1;let n=s.peer("spoilerBlur");if(!n||typeof n.isEnabledFor!="function"||typeof n.getUserPrefs=="function"&&n.getUserPrefs()?.HideRatings===!1)return!1;let t=typeof n.isLoadOk=="function"?n.isLoadOk()===!0:!0;return e.Type==="Series"?e.Id?t?n.isEnabledFor(e.Id)===!0:!0:!1:e.Type==="Season"?e.SeriesId?t?n.isEnabledFor(e.SeriesId)===!0:!0:!1:e.Type==="Episode"?h(e.UserData).Played===!0||!e.SeriesId?!1:t?n.isEnabledFor(e.SeriesId)===!0:!0:!1}catch{return!!(r.pluginConfig&&r.pluginConfig.SpoilerBlurEnabled===!0)}}function P(e,n){let t=e.getPersistent(n)??e.hot?.get(n);if(!t)return null;let a=O(t)?j(t.refreshAt):null;return a!==null&&Date.now()>=a?null:typeof t=="string"||typeof t=="number"?{tmdb:String(t),critic:null}:O(t)?R()&&t.reviewed!==!0&&(t.sgType==="Season"||t.sgType==="Episode")?null:{...t,tmdb:t.tmdb??null,critic:t.critic??null}:null}function B(e,n,t){e.setPersistent(n,t),e.hot?.set(n,t)}function b(e,n,t){if(!t)return;let a=r.ratingSources.resolve(t.tmdb,t.critic,t.ratings);if(e.removeExistingOverlay(n),!a.length)return;let o=document.createElement("div");o.className=d;for(let i of a)o.appendChild(r.ratingSources.chip(i));e.commitOverlay(n,o)}let R=()=>!!r.pluginConfig?.ShowUserReviews&&!!r.pluginConfig?.ShowUserRatingOnPosters;function M(e){let n=e.sgType==="Episode";return{Type:e.sgType,ProviderIds:e.tmdbId?{Tmdb:e.tmdbId}:{},SeriesProviderIds:e.seriesTmdbId?{Tmdb:e.seriesTmdbId}:{},IndexNumber:n?e.episodeNumber:e.seasonNumber,ParentIndexNumber:n?e.parentSeasonNumber:null}}let U=new WeakMap,v=(e,n)=>(e.Type==="Series"||e.Type==="Season")&&C({Type:e.Type,Id:n,SeriesId:e.SeriesId});function N(e,n){typeof r.appendUserRatingToContainer!="function"||!(n.TmdbId||n.SeriesTmdbId)||r.appendUserRatingToContainer(e,{Type:n.Type,ProviderIds:n.TmdbId?{Tmdb:n.TmdbId}:{},SeriesProviderIds:n.SeriesTmdbId?{Tmdb:n.SeriesTmdbId}:{},IndexNumber:n.Type==="Episode"?n.EpisodeNumber:n.SeasonNumber,ParentIndexNumber:n.SeasonNumber},null)}let S={logPrefix:T,settingKey:"ratingTagsEnabled",containerClass:d,taggedAttr:"jeRatingTagged",styleId:"jellyfin-enhanced-rating-tags-css",position:{userKey:"ratingTagsPosition",pluginKey:"RatingTagsPosition",fallback:"bottom-right"},cache:{key:"JellyfinEnhanced-ratingTagsCache",legacyPrefix:"ratingTagsCache",hotBucket:"rating",saveOnUnload:!1},buildCss(){return`
                .${d} {
                    display: flex;
                    flex-direction: column;
                    gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    align-items: flex-end;
                    z-index: 10;
                    pointer-events: none;
                    max-width: calc(100% - 12px);
                }

                .${l} {
                    display: inline-flex;
                    align-items: center;
                    gap: calc(4px * var(--je-tag-scale, 1));
                    padding: calc(4px * var(--je-tag-scale, 1)) calc(8px * var(--je-tag-scale, 1));
                    background: rgba(0, 0, 0, 0.8);
                    color: #ffc107;
                    font-size: calc(13px * var(--je-tag-scale, 1));
                    font-weight: 600;
                    border-radius: 4px;
                    /* backdrop-filter removed \u2014 blur causes jank during hover animations */
                    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.3);
                    white-space: nowrap;
                    line-height: 1;
                    pointer-events: none;
                }

                .${l}.rating-tag-critic { color: #ffffff; }
                .${l}.rating-tag-tmdb { background: rgba(0, 0, 0, 0.85); color: #ffc107; }

                .rating-star-icon { color: #ffc107 !important; font-size: calc(14px * var(--je-tag-scale, 1)); line-height: 1; }
                .rating-tomato-icon { width: calc(14px * var(--je-tag-scale, 1)); height: calc(14px * var(--je-tag-scale, 1)); flex-shrink: 0; background-size: contain; background-repeat: no-repeat; background-position: center; display: inline-block; }
                .rating-tomato-icon.fresh { background-image: url(assets/img/fresh.svg); }
                .rating-tomato-icon.rotten { background-image: url(assets/img/rotten.svg); }
                .rating-text { line-height: 1; }
                .je-rating-source-logo { display: inline-flex; width: calc(14px * var(--je-tag-scale, 1)); height: calc(14px * var(--je-tag-scale, 1)); flex-shrink: 0; }
                .je-rating-source-logo svg, .je-rating-source-logo img { width: 100%; height: 100%; display: block; object-fit: contain; }
                .rating-tag--source { color: #fff; }
                .rating-tag[data-je-rating-compact] > :first-child:where(span) { display: none; }
                .rating-tag[data-je-rating-compact]::before { content: ''; width: calc(2px * var(--je-tag-scale, 1)); height: calc(2px * var(--je-tag-scale, 1)); border-radius: 50%; background: var(--je-rating-source-color); }


                .layout-mobile .${l} {
                    padding: calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1));
                    font-size: calc(11px * var(--je-tag-scale, 1));
                    border-radius: 3px;
                }
                .layout-mobile .${d} { gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                .layout-mobile .rating-star-icon { font-size: calc(12px * var(--je-tag-scale, 1)) !important; }
                .layout-mobile .rating-tomato-icon { width: calc(12px * var(--je-tag-scale, 1)); height: calc(12px * var(--je-tag-scale, 1)); }

                @media (max-width: 768px) {
                    .${l} { padding: calc(3px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1)); font-size: calc(12px * var(--je-tag-scale, 1)); }
                    .${d} { gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                }

                @media (max-width: 480px) {
                    .${d} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    .${l} { padding: calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1)); font-size: calc(clamp(10px, 2vw, 11px) * var(--je-tag-scale, 1)); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
                    .rating-star-icon { font-size: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)) !important; }
                    .rating-tomato-icon { width: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)); height: calc(clamp(10px, 2.5vw, 11px) * var(--je-tag-scale, 1)); }
                }
            `},pipeline:{needsFirstEpisode:!1,needsParentSeries:e=>!e.CommunityRating&&!e.CriticRating||R(),render(e,n,t,a){if(e.shouldIgnore(n)||e.isTagged(n)||n.closest(".je-hidden"))return;if(u(n,t.Type)){e.markTagged(n);return}let o=String(t.Id);if(C(t)){e.markTagged(n),!f()&&typeof r.appendUserRatingToContainer=="function"&&r.appendUserRatingToContainer(n,t,a);return}let i=P(e,o);if(i&&i.tmdb!==void 0){(i.tmdb||i.critic!==null||i.ratings)&&b(e,n,i),typeof r.appendUserRatingToContainer=="function"&&r.appendUserRatingToContainer(n,t,a);return}let c=t;a.ratingParentSeries&&!t.CommunityRating&&!t.CriticRating&&(c=a.ratingParentSeries);let F=c.CommunityRating!=null?parseFloat(String(c.CommunityRating)).toFixed(1):null,K=c.CriticRating!=null?I(c.CriticRating):null,w={tmdb:F,critic:K,ratings:t.Ratings??a.ratingParentSeries?.Ratings},J=h(t.ProviderIds),D=J.Tmdb||J.tmdb||null,V=_(a?.parentSeries),z=j(t.RatingsRefreshAt),L=t.RatingsPending===!0?Date.now()+E:z!==null?Math.max(z,Date.now()+E):null;B(e,o,{...w,...L!==null?{refreshAt:L}:{},tmdbId:D,seriesTmdbId:V,reviewed:R(),seasonNumber:t.IndexNumber??null,episodeNumber:t.Type==="Episode"?t.IndexNumber:null,parentSeasonNumber:t.Type==="Episode"?t.ParentIndexNumber:null,sgType:t.Type,sgSeriesId:t.SeriesId||(t.Type==="Series"?t.Id:null),sgPlayed:h(t.UserData).Played===!0}),(F||K!==null||w.ratings)&&b(e,n,w),typeof r.appendUserRatingToContainer=="function"&&r.appendUserRatingToContainer(n,t,a)},renderFromCache(e,n,t){if(e.isTagged(n)||e.shouldIgnore(n)||n.closest(".je-hidden"))return!0;let a=P(e,t);return u(n,a?.sgType)?(e.markTagged(n),!0):a?C({Type:a.sgType,Id:t,SeriesId:a.sgSeriesId,UserData:{Played:a.sgPlayed===!0}})?(e.markTagged(n),f()||r.appendUserRatingToContainer?.(n,M(a)),!0):((a.tmdb||a.critic!==null||a.ratings)&&b(e,n,a),r.appendUserRatingToContainer?.(n,M(a)),!0):!1},renderFromServerCache(e,n,t,a){if(e.isTagged(n)||e.shouldIgnore(n))return;if(u(n,t.Type)){e.markTagged(n);return}let o=v(t,a);if(U.set(n,o),o){if(e.markTagged(n),f())return}else{let i=t.CommunityRating!=null?parseFloat(String(t.CommunityRating)).toFixed(1):null,c=t.CriticRating!=null?I(t.CriticRating):null;(i||c!==null||t.Ratings)&&b(e,n,{tmdb:i,critic:c,ratings:t.Ratings})}N(n,t)},returned(e,n,t,a){u(n,t.Type)||(v(t,a)!==U.get(n)?(e.removeExistingOverlay(n),this.renderFromServerCache?.(e,n,t,a)):v(t,a)&&f()||N(n,t))}}};r.initializeRatingTags=function(){console.log(`${T} Starting...`),r.core.tagRenderer.register("rating",S).injectCss(),r.initializeUserReviewTags?.(),console.log(`${T} Initialized successfully.`)},r.reinitializeRatingTags=function(){r.core.tagRenderer.reinitialize("rating",S)},r.core.tagRenderer.registerStyles(S)}A($());})();
})();
