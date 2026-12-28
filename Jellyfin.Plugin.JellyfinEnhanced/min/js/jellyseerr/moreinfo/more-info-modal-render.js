(() => {
"use strict";(()=>{function O(e,n,t){let r=n.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,n,t)}function L(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Seerr details loaded before Jellyfin Enhanced");return e.JellyfinEnhanced}var D=new WeakMap;function R(e){let n=D.get(e);return n||(n=O("seerr",e,{internalSlots:["moreInfoModal","seerrAsked"],internalsObject:()=>e.internals??(e.internals={})}),D.set(e,n)),n}function J(e){let n=R(e).own;return n.moreInfoModal??(n.moreInfoModal={state:{currentModal:null}})}function v(e,n){let t=e[n];if(t===void 0)throw new Error(`More Info loader dependency missing: ${n}`);return t}function N(e){return(n,t="",r)=>(r?e.t?.(n,r):e.t?.(n))||t}var we=/^\d{4}-\d{2}-\d{2}/,F={year:"numeric",month:"long",day:"numeric"};function C(e){return we.test(e)}function U(e){if(C(e))return Number(e.slice(0,4));let n=new Date(e).getFullYear();return Number.isNaN(n)?void 0:n}function B(e,n){let t=C(e),r=new Date(t?`${e.slice(0,10)}T00:00:00Z`:e);if(Number.isNaN(r.getTime()))return;let o=t?{...F,timeZone:"UTC"}:F;try{return r.toLocaleDateString(n,o)}catch{return r.toLocaleDateString("en-US",o)}}function k(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function p(e){return k(e)?e:null}function d(e){return typeof e=="string"?e:void 0}function m(e){return typeof e=="string"&&e.length>0?e:null}function T(e){return typeof e=="number"&&Number.isFinite(e)?e:void 0}function ye(e){return Array.isArray(e)?e:[]}function c(e){return ye(e).filter(k)}function h(e){return typeof e=="number"&&Number.isFinite(e)?String(e):m(e)}var q=e=>typeof e=="string"&&/^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(e);function w(e,n){let t=q(n)?n:"";return t&&`https://image.tmdb.org/t/p/${e}${t}`}function H(e){if(typeof e!="string"||!/^https?:\/\/[^/?#]+/i.test(e)||/[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(e))return!1;let n=e.split(/[/?#]/)[2]??"";if(/[@%]|:$/.test(n))return!1;try{let{hostname:t}=new URL(e);return t.length<=253&&!/\.(?:localhost|local|internal|lan|\d+)$/.test(t)&&t.includes(".")&&t.split(".").every(r=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(r))}catch{return!1}}function $(e){return typeof e=="string"&&/^[A-Za-z0-9_-]{11}$/.test(e)}function K(e,n){return`href="${n(e)}" target="_blank" rel="noopener noreferrer"`}function z(e,n){return d(n==="movie"?e.title:e.name)??""}function ve(e,n){return e.find(t=>t.iso_3166_1===n)??e.find(t=>t.iso_3166_1==="US")??e[0]}function Q(e,n,t=!0){let r=c(e.watchProviders),o=t?ve(r,n):r.find(g=>g.iso_3166_1===n),i=[],a=new Set;for(let g of c(o?.flatrate))if(!a.has(g.id)&&(a.add(g.id),i.push(g),i.length>=6))break;return{region:d(o?.iso_3166_1)||n,providers:i}}function ke(e){return`${e>=60?`${Math.floor(e/60)}h `:""}${e%60?`${e%60}m`:""}`.trim()}function Y(e,n,t){if(n==="movie"){let o=T(e.runtime);return o?ke(o):"N/A"}let r=Array.isArray(e.episodeRunTime)?T(e.episodeRunTime[0]):void 0;return r!==void 0?t("jellyseerr_modal_episode_minutes","",{minutes:r}):"N/A"}function G(e,n){return h(e.jeYear)??(n?U(n)??"N/A":"N/A")}function W(e){let n=p(e.credits);if(!n||!Array.isArray(n.crew))return null;let t=c(n.crew);return{director:t.find(r=>r.job==="Director"),writers:t.filter(r=>r.job==="Screenplay"||r.job==="Writer"||r.job==="Story").slice(0,3)}}var V=[{types:[3,2],icon:"local_movies",titleKey:"calendar_cinema_release"},{types:[4],icon:"cloud",titleKey:"calendar_digital_release"},{types:[5],icon:"album",titleKey:"calendar_physical_release"}];function Z(e){let n=m(e),t=n&&C(n)?n.slice(0,10):void 0;return t&&!Number.isNaN(Date.parse(`${t}T00:00:00Z`))?t:void 0}function he(e,n,t){let r=c(e.find(o=>o.iso_3166_1===n)?.release_dates);for(let o of t.types){let[i]=r.filter(a=>a.type===o).flatMap(a=>Z(a.release_date)??[]).sort();if(i)return i}}function X(e,n){let t=c(p(e.releases)?.results),r=[];for(let i of V)for(let a of[n,"US"]){let g=he(t,a,i);if(g){r.push({day:g,kind:i,country:a});break}}r.sort((i,a)=>i.day<a.day?-1:i.day>a.day?1:0);let o=Z(e.releaseDate);return o&&!r.some(i=>i.kind===V[0])&&!(r[0]&&r[0].day<=o)&&r.unshift({day:o}),r}function s(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var ee=`

        .je-more-info-stat-row.je-more-info-stat-row-list {
            align-items: baseline;
        }


        html:not(.layout-tv) .je-more-info-stat-row-dates {
            display: flex;
            flex-wrap: wrap;
            gap: .25rem 1rem;
        }

        html:not(.layout-tv) .je-more-info-stat-row-dates > .je-more-info-stat-value {
            flex: 1 1 auto;
        }


        .je-more-info-modal .je-more-info-release-icon {
            font-family: 'JE Material Symbols Rounded';
            font-weight: normal;
            font-style: normal;
            font-size: 1.2em;
            line-height: 1;
            letter-spacing: normal;
            text-transform: none;
            display: inline-block;
            white-space: nowrap;
            word-wrap: normal;
            direction: ltr;
            -webkit-font-feature-settings: 'liga';
            font-feature-settings: 'liga';
            vertical-align: middle;
            margin-right: 6px;
            opacity: 0.7;
        }


        html[dir="rtl"] .je-more-info-modal .je-more-info-release-icon {
            margin-right: 0;
            margin-left: 6px;
        }

        .je-more-info-studios-toggle {
            background: none;
            border: 0;
            padding: 2px 0;
            color: inherit;
            font: inherit;
            font-weight: 600;
            cursor: pointer;
        }

        .je-more-info-studios-toggle:hover,
        .je-more-info-studios-toggle:focus-visible {
            text-decoration: underline;
        }

        html.layout-tv .je-more-info-studios-toggle:focus {
            outline: 3px solid currentColor;
            outline-offset: 3px;
        }
`;var f=L(),Se=R(f),u=J(f),M=N(f),l=(e,n="")=>s(M(e,n)),x=e=>e==="N/A"?l("common_not_available","N/A"):s(e);f.core?.ui?.injectCss?.("je-more-info-facts-styles",ee);var Ie={Rumored:"jellyseerr_modal_status_rumored",Planned:"jellyseerr_modal_status_planned",Pilot:"jellyseerr_modal_status_pilot","In Production":"jellyseerr_modal_status_in_production","Post Production":"jellyseerr_modal_status_post_production",Released:"discovery_filter_released","Returning Series":"jellyseerr_modal_status_returning",Ended:"status_tag_ended",Canceled:"status_tag_cancelled"};function Ce(e){let n=e&&Ie[e];return n?l(n,e):x(e??"N/A")}function b(e,n,t=!1,r=!1){return`
                <div class="je-more-info-stat-row${t?" je-more-info-stat-row-list":""}${r?" je-more-info-stat-row-dates":""}">
                    <div class="je-more-info-stat-label">${e}</div>
                    <div class="je-more-info-stat-value">${n}</div>
                </div>
            `}var oe=e=>B(e,f.core?.mediaLanguage?.dateLocale?.()),ie=(e,n="")=>`<span class="je-msym-rounded je-more-info-release-icon" ${n?`role="img" aria-label="${s(n)}"`:'aria-hidden="true"'}>${s(e)}</span>`;function ne(e,n){let t=m(n),r=t?oe(t):void 0;return r?b(l(e),ie("tv")+s(r),!1,!0):""}function se(){let e=f.pluginConfig;return(e?.ElsewhereUseSeerrRegion&&e.JellyseerrEnabled?f.jellyseerrAPI?.streamingRegion:null)||String(f.userConfig?.elsewhere?.Region||"").toUpperCase()||String(e?.DEFAULT_REGION||"US").toUpperCase()}function Me(e){let n=X(e,se()).map(({day:t,kind:r,country:o})=>{let i=s(oe(t));if(!r)return`<div>${i}</div>`;let a=`${M(r.titleKey)} (${o})`;return`<div title="${s(a)}">${ie(r.icon,a)}${i}</div>`});return n.length?b(l("jellyseerr_modal_release_date"),n.join(""),!0,!0):""}function je(e,n){let t=f.core?.mediaLanguage,r=n==="cn"?"yue":n==="xx"?"zxx":n,o=t?.localName?.(r);if(o&&o.toLowerCase()!==r.toLowerCase())return o.charAt(0).toLocaleUpperCase(t?.uiLocale?.())+o.slice(1);let i=c(e.spokenLanguages).find(a=>a.iso_639_1===n);return m(i?.english_name)??m(i?.englishName)??n.toUpperCase()}var te=3;function Re(e){let n=c(e.productionCompanies).flatMap(o=>m(o.name)??[]);if(!n.length)return"";let t=n.map((o,i)=>`<div${i<te?"":" data-extra-studio hidden"}>${s(o)}</div>`).join(""),r=n.length>te?`<button type="button" class="je-more-info-studios-toggle" aria-expanded="false">${l("reviews_read_more")}</button>`:"";return b(l("jellyseerr_modal_studios"),t+r,!0)}function Te(e){let n=e.getAttribute("aria-expanded")!=="true";e.parentElement?.querySelectorAll("[data-extra-studio]").forEach(t=>{t.hidden=!n}),e.setAttribute("aria-expanded",String(n)),e.textContent=M(n?"reviews_read_less":"reviews_read_more")}function $e(e,n){let t=v(u,"getContentRating")(e,n);return f.pluginConfig?.ColoredRatingsEnabled&&t&&t!=="N/A"?`<span class="rating-badge mediaInfoOfficialRating" rating="${s(Se.peer("normalizeOfficialRating")?.(t)||t)}">${s(t)}</span>`:`<span class="rating-badge">${x(t)}</span>`}function ae(e,n,{budget:t,revenue:r,tmdbId:o}){let i=p(e)??{},a=c(i.productionCountries),g=m(i.originalLanguage);return`
        <div class="je-more-info-right-panel">
            <div class="je-more-info-media-ratings" data-mount="ratings">
                ${i.ratings!==void 0?v(u,"buildRatingLogos")(i.ratings,i,n,o):`
                    <div class="je-more-info-ratings-skeleton">
                        <span class="je-skel-badge"></span>
                        <span class="je-skel-badge" style="width:72px"></span>
                    </div>
                `}
            </div>
            ${n==="movie"&&i.collection?de(i.collection):""}
            <div class="je-more-info-stats-panel">
                ${b(l("jellyseerr_modal_status"),Ce(m(i.status)))}
                ${n==="tv"?`${ne("jellyseerr_modal_first_air_date",i.firstAirDate)}${ne("jellyseerr_modal_last_air_date",i.lastAirDate)}`:Me(i)}
                ${r?b(l("jellyseerr_modal_revenue"),s(r)):""}
                ${t?b(l("jellyseerr_modal_budget"),s(t)):""}
                ${g?b(l("jellyseerr_modal_original_language"),s(je(i,g))):""}
                ${a.length?b(l("jellyseerr_modal_production_country"),a.map(S=>{let I=d(S.name)??"",y=I==="United States of America"?"United States":I,j=f.cdn?.flagPng((d(S.iso_3166_1)??"").toLowerCase())??"";return`<div><img src="${s(j)}" alt="${s(y)}" title="${s(y)}" style="margin-right: 6px; vertical-align: middle;" /> ${s(y)}</div>`}).join(""),!0):""}
                ${Re(i)}
                ${le(i)}
            </div>
            ${v(u,"buildMediaFacts")(i,n,o)}
        </div>
    `}function le(e){if(!k(e))return"";let{region:n,providers:t}=Q(e,se(),!!f.pluginConfig?.TmdbEnabled);return t.length?`
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${l("jellyseerr_modal_streaming")}</div>
            <div class="je-more-info-providers-list" title="${s(n)}">
                ${t.map(r=>{let o=s(d(r.name));return`<img referrerpolicy="no-referrer" src="${s(w("w92",r.logoPath))}" alt="${o}" title="${o}" />`}).join("")}
            </div>
        </div>
    `:""}function de(e){let n=p(e);if(!n)return"";let t=s(d(n.name)),r=m(n.backdropPath),o=w("w1440_and_h320_multi_faces",r)||"data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E";return`
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img referrerpolicy="no-referrer" src="${s(o)}" alt="${t}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${t}</div>
                <button class="je-collection-card-button" data-collection-id="${s(h(n.id))}" data-collection-name="${t}">
                    ${l("jellyseerr_btn_view_collection","View")}
                </button>
            </div>
        </div>
    `}function ce(e){let n=c(p(e)?.keywords);return n.length?`
        <div class="keywords-section">
            <h3>${l("jellyseerr_modal_keywords","Keywords")}</h3>
            <div class="keywords-grid">
                ${n.slice(0,20).map(t=>`<span class="keyword">${s(d(t.name))}</span>`).join("")}
            </div>
        </div>
    `:""}function re(e,n){return`
                <div class="crew-item">
                    <h4>${e}</h4>
                    <p>${n}</p>
                </div>
            `}function ue(e,n){let t=p(e)??{},r=c(t.createdBy);if(n==="tv"&&r.length)return`
            <div class="creators">
                <h4>${l("jellyseerr_modal_created_by","Created By")}</h4>
                <p>${r.map(a=>s(d(a.name))).join(", ")}</p>
            </div>
        `;let o=W(t);if(!o)return"";let i=[o.director?re(l("jellyseerr_modal_director","Director"),s(d(o.director.name))):"",o.writers.length?re(l("jellyseerr_modal_writers","Writers"),o.writers.map(a=>s(d(a.name))).join(", ")):""].join("");return i?`<div class="crew-section">${i}</div>`:""}function _e({site:e,key:n,url:t}){return f.core?.ui?.isTvLayout?.()!==!0?H(t)?"a":null:e==="YouTube"&&$(n)&&(t===void 0||t===`https://www.youtube.com/watch?v=${n}`)?"button":null}function Pe(e,n){return e==="a"?`is="emby-linkbutton" ${K(d(n.url)??"",s)}`:`type="button" data-video="${s(d(n.key))}"`}function Ee(e){let n=s(d(e.name)),t=_e(e);if(!t)return`<span class="je-clip-unavailable">${n} \u2014 ${l("tv_clip_unavailable")}</span>`;let r=e.site==="YouTube",o=r&&$(e.key)?`https://img.youtube.com/vi/${e.key}/mqdefault.jpg`:"",i=r?`<img src="${s(f.cdn?.selfhst("png/youtube.png"))}" alt="YouTube" class="trailer-youtube-icon" />`:"";return`
                        <${t} ${Pe(t,e)} title="${n}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${o?`<img referrerpolicy="no-referrer" src="${s(o)}" alt="${n}" />`:""}
                                <div class="je-modal-play-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M8 5v14l11-7z"/>
                                    </svg>
                                </div>
                                ${i}
                            </div>
                            <div class="trailer-info">
                                <div class="trailer-name">${n}</div>
                                <div class="trailer-type">${s(d(e.type))}</div>
                            </div>
                        </${t}>
                    `}function ge(e){let n=c(p(e)?.relatedVideos).filter(t=>t.type==="Trailer"||t.type==="Teaser").slice(0,6).map(Ee);return n.length?`
        <div class="trailers-section">
            <h3>${l("jellyseerr_modal_trailers")}</h3>
            <div class="trailers-grid">
                ${n.join("")}
            </div>
        </div>
    `:""}function me(){return`
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `}function fe(e){let n=c(p(p(e)?.credits)?.cast);return n.length?`
        <div class="cast-section">
            <h3>${l("jellyseerr_modal_cast")}</h3>
            <div class="cast-scroll">
                ${n.slice(0,20).map(t=>{let r=s(d(t.name)),o=s(d(t.character)??""),i=w("w185",t.profilePath);return`
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${i?`<img referrerpolicy="no-referrer" src="${s(i)}" alt="${r}" />`:me()}
                            </div>
                            <div class="person-name" title="${r}">${r}</div>
                            <div class="person-character" title="${o}">${o}</div>
                        </div>
                    `}).join("")}
            </div>
        </div>
    `:""}var _=(e,n)=>`<span class="je-skel-badge" style="width:${e};height:${n};max-width:100%"></span>`;function Ae(e,n,t=!1){let r=p(e)??{},o=z(r,n),i=d(n==="movie"?r.releaseDate:r.firstAirDate),a=G(r,i),g=v(u,"formatCurrency"),P=r.budget?g(r.budget):null,S=r.revenue?g(r.revenue):null,I=w("original",r.backdropPath),y=w("w500",r.posterPath),j=c(r.genres).map(be=>s(d(be.name))).join(", ")||x("N/A"),E=m(r.tagline),A=m(r.overview),pe=h(r.id)??"";return`
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="${l("common_refresh")}" title="${l("common_refresh")}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="${l("awards_close")}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>

                <div class="modal-backdrop" style="background-image: url('${s(I)}');">
                    <div class="je-modal-backdrop-overlay"></div>
                </div>

                <div class="modal-content">
                    <div class="modal-main">
                        <div class="modal-left">
                            <div class="header-section">
                                <div class="header-poster">
                                    ${y?`<img referrerpolicy="no-referrer" src="${s(y)}" alt="${s(o)}" />`:""}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${s(o)} ${a?`<span class="year">(${x(a)})</span>`:""}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${t?_("16em","1.4em"):`${$e(r,n)}
                                        <span class="runtime">${x(Y(r,n,M))}</span>
                                        <span class="genres">${j}</span>`}
                                    </div>
                                    ${E?`<p class="tagline">${s(E)}</p>`:""}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${t?`<div class="overview-section">${_("100%","5em")}</div>`:""}
                            ${A?`
                                <div class="overview-section">
                                    <h3>${l("jellyseerr_modal_overview","Overview")}</h3>
                                    <p>${s(A)}</p>
                                </div>
                            `:""}

                            ${ue(r,n)}

                            ${fe(r)}

                            ${ge(r)}

                            ${ce(r)}
                        </div>

                        <div class="modal-right">
                            ${t?`<div class="je-more-info-right-panel">${_("100%","14em")}</div>`:ae(r,n,{budget:P,revenue:S,tmdbId:pe})}
                        </div>
                    </div>

                    ${n==="tv"?v(u,"buildSeasonsSection")(r):""}
                </div>
            </div>
        </div>
    `}u.buildModalContent=Ae;u.buildRightPanel=ae;u.buildStreamingProviders=le;u.buildCollectionCard=de;u.buildKeywordsSection=ce;u.buildCrewSection=ue;u.buildTrailersSection=ge;u.buildCastSection=fe;u.buildPersonPlaceholder=me;u.toggleStudios=Te;})();
})();
