(() => {
"use strict";(()=>{function P(e,n,t){let r=n.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,n,t)}function E(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Seerr details loaded before Jellyfin Enhanced");return e.JellyfinEnhanced}var A=new WeakMap;function T(e){let n=A.get(e);return n||(n=P("seerr",e,{internalSlots:["moreInfoModal"],internalsObject:()=>e.internals??(e.internals={})}),A.set(e,n)),n}function D(e){let n=T(e).own;return n.moreInfoModal??(n.moreInfoModal={state:{currentModal:null}})}function v(e,n){let t=e[n];if(t===void 0)throw new Error(`More Info loader dependency missing: ${n}`);return t}function _(e){return(n,t="",r)=>(r?e.t?.(n,r):e.t?.(n))||t}function O(e){return n=>e.escapeHtml?e.escapeHtml(n):String(n??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var oe=/^\d{4}-\d{2}-\d{2}/,L={year:"numeric",month:"long",day:"numeric"};function J(e){return oe.test(e)}function F(e){if(J(e))return Number(e.slice(0,4));let n=new Date(e).getFullYear();return Number.isNaN(n)?void 0:n}function N(e,n){let t=J(e),r=new Date(t?`${e.slice(0,10)}T00:00:00Z`:e);if(Number.isNaN(r.getTime()))return;let i=t?{...L,timeZone:"UTC"}:L;try{return r.toLocaleDateString(n,i)}catch{return r.toLocaleDateString("en-US",i)}}function h(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function p(e){return h(e)?e:null}function a(e){return typeof e=="string"?e:void 0}function f(e){return typeof e=="string"&&e.length>0?e:null}function j(e){return typeof e=="number"&&Number.isFinite(e)?e:void 0}function ie(e){return Array.isArray(e)?e:[]}function g(e){return ie(e).filter(h)}function x(e){return typeof e=="number"&&Number.isFinite(e)?String(e):f(e)}function U(e){if(typeof e!="string"||!/^https?:\/\/[^/?#]+/i.test(e)||/[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(e))return!1;let n=e.split(/[/?#]/)[2]??"";if(/[@%]|:$/.test(n))return!1;try{let{hostname:t}=new URL(e);return t.length<=253&&!/\.(?:localhost|local|internal|lan|\d+)$/.test(t)&&t.includes(".")&&t.split(".").every(r=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(r))}catch{return!1}}function se(e){return e.replace(/[\s'"()\\<>]/g,n=>encodeURIComponent(n).replace(/[()']/g,t=>`%${t.charCodeAt(0).toString(16).toUpperCase()}`))}function S(e,n){let t=a(n);return t?`https://image.tmdb.org/t/p/${e}${se(t)}`:""}function B(e,n,t){return t?'href="#"':`href="${n(e)}" target="_blank" rel="noopener noreferrer"`}function q(e,n){return a(n==="movie"?e.title:e.name)??""}function ae(e,n){return e.find(t=>t.iso_3166_1===n)??e.find(t=>t.iso_3166_1==="US")??e[0]}function H(e,n,t=!0){let r=g(e.watchProviders),i=t?ae(r,n):r.find(u=>u.iso_3166_1===n),l=[],s=new Set;for(let u of g(i?.flatrate))if(!s.has(u.id)&&(s.add(u.id),l.push(u),l.length>=6))break;return{region:a(i?.iso_3166_1)||n,providers:l}}function le(e){return`${e>=60?`${Math.floor(e/60)}h `:""}${e%60?`${e%60}m`:""}`.trim()}function K(e,n){if(n==="movie"){let r=j(e.runtime);return r?le(r):"N/A"}let t=Array.isArray(e.episodeRunTime)?j(e.episodeRunTime[0]):void 0;return t!==void 0?`${t} min episodes`:"N/A"}function z(e,n){return x(e.jeYear)??(n?F(n)??"N/A":"N/A")}function Q(e){let n=p(e.credits);if(!n||!Array.isArray(n.crew))return null;let t=g(n.crew);return{director:t.find(r=>r.job==="Director"),writers:t.filter(r=>r.job==="Screenplay"||r.job==="Writer"||r.job==="Story").slice(0,3)}}var m=E(),de=T(m),c=D(m),o=O(m),ce=_(m),d=(e,n="")=>o(ce(e,n));function b(e,n){return`
                <div class="je-more-info-stat-row">
                    <div class="je-more-info-stat-label">${e}</div>
                    <div class="je-more-info-stat-value">${n}</div>
                </div>
            `}function $(e,n){let t=f(n),r=t?N(t,m.core?.mediaLanguage?.uiLocale?.()||void 0):void 0;return r?b(d(e),o(r)):""}function ue(e,n){let t=v(c,"getContentRating")(e,n);return m.pluginConfig?.ColoredRatingsEnabled&&t&&t!=="N/A"?`<span class="rating-badge mediaInfoOfficialRating" rating="${o(de.peer("normalizeOfficialRating")?.(t)||t)}">${o(t)}</span>`:`<span class="rating-badge">${o(t)}</span>`}function Y(e,n,{budget:t,revenue:r,releaseDate:i,tmdbId:l}){let s=p(e)??{},u=g(s.productionCountries),C=g(s.productionCompanies),M=f(s.originalLanguage);return`
        <div class="je-more-info-right-panel">
            <div class="je-more-info-media-ratings" data-mount="ratings">
                ${s.ratings?v(c,"buildRatingLogos")(s.ratings,s,n,l):`
                    <div class="je-more-info-ratings-skeleton">
                        <span class="je-skel-badge"></span>
                        <span class="je-skel-badge" style="width:72px"></span>
                    </div>
                `}
            </div>
            ${n==="movie"&&s.collection?V(s.collection):""}
            <div class="je-more-info-stats-panel">
                ${b(d("jellyseerr_modal_status"),o(f(s.status)??"N/A"))}
                ${n==="tv"?`${$("jellyseerr_modal_first_air_date",s.firstAirDate)}${$("jellyseerr_modal_last_air_date",s.lastAirDate)}`:$("jellyseerr_modal_release_date",i)}
                ${r?b(d("jellyseerr_modal_revenue"),o(r)):""}
                ${t?b(d("jellyseerr_modal_budget"),o(t)):""}
                ${M?b(d("jellyseerr_modal_original_language"),o(M.toUpperCase())):""}
                ${u.length?b(d("jellyseerr_modal_production_country"),u.map(w=>{let k=a(w.name)??"",y=k==="United States of America"?"United States":k,R=m.cdn?.flagPng((a(w.iso_3166_1)??"").toLowerCase())??"";return`<div><img src="${o(R)}" alt="${o(y)}" title="${o(y)}" style="margin-right: 6px; vertical-align: middle;" /> ${o(y)}</div>`}).join("")):""}
                ${C.length?b(d("jellyseerr_modal_studios"),C.slice(0,3).map(w=>o(a(w.name))).join(", ")):""}
                ${G(s)}
            </div>
            ${v(c,"buildMediaFacts")(s,n,l)}
        </div>
    `}function G(e){if(!h(e))return"";let n=m.pluginConfig,r=(n?.ElsewhereUseSeerrRegion&&n.JellyseerrEnabled?m.jellyseerrAPI?.streamingRegion:null)||String(m.userConfig?.elsewhere?.Region||"").toUpperCase()||String(n?.DEFAULT_REGION||"US").toUpperCase(),{region:i,providers:l}=H(e,r,!!n?.TmdbEnabled);return l.length?`
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${d("jellyseerr_modal_streaming")}</div>
            <div class="je-more-info-providers-list" title="${o(i)}">
                ${l.map(s=>{let u=o(a(s.name));return`<img src="${o(S("w92",s.logoPath))}" alt="${u}" title="${u}" />`}).join("")}
            </div>
        </div>
    `:""}function V(e){let n=p(e);if(!n)return"";let t=o(a(n.name)),r=f(n.backdropPath),i=r?`https://image.tmdb.org/t/p/w1440_and_h320_multi_faces/${encodeURI(r)}`:"data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E";return`
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img src="${o(i)}" alt="${t}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${t}</div>
                <button class="je-collection-card-button" data-collection-id="${o(x(n.id))}" data-collection-name="${t}">
                    ${d("jellyseerr_btn_view_collection","View")}
                </button>
            </div>
        </div>
    `}function Z(e){let n=g(p(e)?.keywords);return n.length?`
        <div class="keywords-section">
            <h3>${d("jellyseerr_modal_keywords","Keywords")}</h3>
            <div class="keywords-grid">
                ${n.slice(0,20).map(t=>`<span class="keyword">${o(a(t.name))}</span>`).join("")}
            </div>
        </div>
    `:""}function W(e,n){return`
                <div class="crew-item">
                    <h4>${e}</h4>
                    <p>${n}</p>
                </div>
            `}function X(e,n){let t=p(e)??{},r=g(t.createdBy);if(n==="tv"&&r.length)return`
            <div class="creators">
                <h4>${d("jellyseerr_modal_created_by","Created By")}</h4>
                <p>${r.map(s=>o(a(s.name))).join(", ")}</p>
            </div>
        `;let i=Q(t);if(!i)return"";let l=[i.director?W(d("jellyseerr_modal_director","Director"),o(a(i.director.name))):"",i.writers.length?W(d("jellyseerr_modal_writers","Writers"),i.writers.map(s=>o(a(s.name))).join(", ")):""].join("");return l?`<div class="crew-section">${l}</div>`:""}function ge(e,n){let t=o(a(e.name)),r=e.site==="YouTube",i=a(e.key),l=r&&i&&/^[A-Za-z0-9_-]{11}$/.test(i)?`https://img.youtube.com/vi/${i}/mqdefault.jpg`:"",s=r?`<img src="${o(m.cdn?.selfhst("png/youtube.png"))}" alt="YouTube" class="trailer-youtube-icon" />`:"";return`
                        <a is="emby-linkbutton" ${B(n,o,m.core?.ui?.isTvLayout?.()===!0)} title="${t}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${l?`<img src="${o(l)}" alt="${t}" />`:""}
                                <div class="je-modal-play-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M8 5v14l11-7z"/>
                                    </svg>
                                </div>
                                ${s}
                            </div>
                            <div class="trailer-info">
                                <div class="trailer-name">${t}</div>
                                <div class="trailer-type">${o(a(e.type))}</div>
                            </div>
                        </a>
                    `}function ee(e){let n=g(p(e)?.relatedVideos).filter(t=>t.type==="Trailer"||t.type==="Teaser").slice(0,6).map(t=>U(t.url)?ge(t,t.url):`<span class="je-clip-unavailable">${o(a(t.name)??"")} — ${d("tv_clip_unavailable")}</span>`);return n.length?`
        <div class="trailers-section">
            <h3>${d("jellyseerr_modal_trailers")}</h3>
            <div class="trailers-grid">
                ${n.join("")}
            </div>
        </div>
    `:""}function ne(){return`
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `}function te(e){let n=g(p(p(e)?.credits)?.cast);return n.length?`
        <div class="cast-section">
            <h3>${d("jellyseerr_modal_cast")}</h3>
            <div class="cast-scroll">
                ${n.slice(0,20).map(t=>{let r=o(a(t.name)),i=o(a(t.character)??""),l=S("w185",t.profilePath);return`
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${l?`<img src="${o(l)}" alt="${r}" />`:ne()}
                            </div>
                            <div class="person-name" title="${r}">${r}</div>
                            <div class="person-character" title="${i}">${i}</div>
                        </div>
                    `}).join("")}
            </div>
        </div>
    `:""}function me(e,n){let t=p(e)??{},r=q(t,n),i=a(n==="movie"?t.releaseDate:t.firstAirDate),l=z(t,i),s=v(c,"formatCurrency"),u=t.budget?s(t.budget):null,C=t.revenue?s(t.revenue):null,M=S("original",t.backdropPath),I=S("w500",t.posterPath),w=g(t.genres).map(re=>o(a(re.name))).join(", ")||"N/A",k=f(t.tagline),y=f(t.overview),R=x(t.id)??"";return`
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="Refresh" title="Refresh status">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="Close">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>

                <div class="modal-backdrop" style="background-image: url('${o(M)}');">
                    <div class="je-modal-backdrop-overlay"></div>
                </div>

                <div class="modal-content">
                    <div class="modal-main">
                        <div class="modal-left">
                            <div class="header-section">
                                <div class="header-poster">
                                    ${I?`<img src="${o(I)}" alt="${o(r)}" />`:""}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${o(r)} ${l?`<span class="year">(${o(l)})</span>`:""}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${ue(t,n)}
                                        <span class="runtime">${o(K(t,n))}</span>
                                        <span class="genres">${w}</span>
                                    </div>
                                    ${k?`<p class="tagline">${o(k)}</p>`:""}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${y?`
                                <div class="overview-section">
                                    <h3>${d("jellyseerr_modal_overview","Overview")}</h3>
                                    <p>${o(y)}</p>
                                </div>
                            `:""}

                            ${X(t,n)}

                            ${te(t)}

                            ${ee(t)}

                            ${Z(t)}
                        </div>

                        <div class="modal-right">
                            ${Y(t,n,{budget:u,revenue:C,releaseDate:i,tmdbId:R})}
                        </div>
                    </div>

                    ${n==="tv"?v(c,"buildSeasonsSection")(t):""}
                </div>
            </div>
        </div>
    `}c.buildModalContent=me;c.buildRightPanel=Y;c.buildStreamingProviders=G;c.buildCollectionCard=V;c.buildKeywordsSection=Z;c.buildCrewSection=X;c.buildTrailersSection=ee;c.buildCastSection=te;c.buildPersonPlaceholder=ne;})();
})();
