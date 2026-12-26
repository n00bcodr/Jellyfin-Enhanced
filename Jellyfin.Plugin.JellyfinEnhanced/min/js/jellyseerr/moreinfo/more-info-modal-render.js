(() => {
"use strict";(()=>{function A(e,n,t){let r=n.core?.featureContext;if(typeof r!="function")throw new Error(`${e}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);return r(e,n,t)}function D(){let e=window;if(!e.JellyfinEnhanced)throw new Error("Seerr details loaded before Jellyfin Enhanced");return e.JellyfinEnhanced}var O=new WeakMap;function T(e){let n=O.get(e);return n||(n=A("seerr",e,{internalSlots:["moreInfoModal","seerrAsked"],internalsObject:()=>e.internals??(e.internals={})}),O.set(e,n)),n}function L(e){let n=T(e).own;return n.moreInfoModal??(n.moreInfoModal={state:{currentModal:null}})}function k(e,n){let t=e[n];if(t===void 0)throw new Error(`More Info loader dependency missing: ${n}`);return t}function J(e){return(n,t="",r)=>(r?e.t?.(n,r):e.t?.(n))||t}var de=/^\d{4}-\d{2}-\d{2}/,F={year:"numeric",month:"long",day:"numeric"};function N(e){return de.test(e)}function U(e){if(N(e))return Number(e.slice(0,4));let n=new Date(e).getFullYear();return Number.isNaN(n)?void 0:n}function B(e,n){let t=N(e),r=new Date(t?`${e.slice(0,10)}T00:00:00Z`:e);if(Number.isNaN(r.getTime()))return;let i=t?{...F,timeZone:"UTC"}:F;try{return r.toLocaleDateString(n,i)}catch{return r.toLocaleDateString("en-US",i)}}function h(e){return typeof e=="object"&&e!==null&&!Array.isArray(e)}function m(e){return h(e)?e:null}function l(e){return typeof e=="string"?e:void 0}function f(e){return typeof e=="string"&&e.length>0?e:null}function j(e){return typeof e=="number"&&Number.isFinite(e)?e:void 0}function ue(e){return Array.isArray(e)?e:[]}function g(e){return ue(e).filter(h)}function S(e){return typeof e=="number"&&Number.isFinite(e)?String(e):f(e)}var q=e=>typeof e=="string"&&/^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(e);function w(e,n){let t=q(n)?n:"";return t&&`https://image.tmdb.org/t/p/${e}${t}`}function H(e){if(typeof e!="string"||!/^https?:\/\/[^/?#]+/i.test(e)||/[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(e))return!1;let n=e.split(/[/?#]/)[2]??"";if(/[@%]|:$/.test(n))return!1;try{let{hostname:t}=new URL(e);return t.length<=253&&!/\.(?:localhost|local|internal|lan|\d+)$/.test(t)&&t.includes(".")&&t.split(".").every(r=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(r))}catch{return!1}}function $(e){return typeof e=="string"&&/^[A-Za-z0-9_-]{11}$/.test(e)}function K(e,n){return`href="${n(e)}" target="_blank" rel="noopener noreferrer"`}function Q(e,n){return l(n==="movie"?e.title:e.name)??""}function ce(e,n){return e.find(t=>t.iso_3166_1===n)??e.find(t=>t.iso_3166_1==="US")??e[0]}function Y(e,n,t=!0){let r=g(e.watchProviders),i=t?ce(r,n):r.find(u=>u.iso_3166_1===n),d=[],s=new Set;for(let u of g(i?.flatrate))if(!s.has(u.id)&&(s.add(u.id),d.push(u),d.length>=6))break;return{region:l(i?.iso_3166_1)||n,providers:d}}function ge(e){return`${e>=60?`${Math.floor(e/60)}h `:""}${e%60?`${e%60}m`:""}`.trim()}function z(e,n,t){if(n==="movie"){let i=j(e.runtime);return i?ge(i):"N/A"}let r=Array.isArray(e.episodeRunTime)?j(e.episodeRunTime[0]):void 0;return r!==void 0?t("jellyseerr_modal_episode_minutes","",{minutes:r}):"N/A"}function G(e,n){return S(e.jeYear)??(n?U(n)??"N/A":"N/A")}function V(e){let n=m(e.credits);if(!n||!Array.isArray(n.crew))return null;let t=g(n.crew);return{director:t.find(r=>r.job==="Director"),writers:t.filter(r=>r.job==="Screenplay"||r.job==="Writer"||r.job==="Story").slice(0,3)}}function o(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}var p=D(),me=T(p),c=L(p),Z=J(p),a=(e,n="")=>o(Z(e,n)),x=e=>e==="N/A"?a("common_not_available","N/A"):o(e),pe={Rumored:"jellyseerr_modal_status_rumored",Planned:"jellyseerr_modal_status_planned",Pilot:"jellyseerr_modal_status_pilot","In Production":"jellyseerr_modal_status_in_production","Post Production":"jellyseerr_modal_status_post_production",Released:"discovery_filter_released","Returning Series":"jellyseerr_modal_status_returning",Ended:"status_tag_ended",Canceled:"status_tag_cancelled"};function fe(e){let n=e&&pe[e];return n?a(n,e):x(e??"N/A")}function y(e,n){return`
                <div class="je-more-info-stat-row">
                    <div class="je-more-info-stat-label">${e}</div>
                    <div class="je-more-info-stat-value">${n}</div>
                </div>
            `}function P(e,n){let t=f(n),r=t?B(t,p.core?.mediaLanguage?.dateLocale?.()):void 0;return r?y(a(e),o(r)):""}function be(e,n){let t=k(c,"getContentRating")(e,n);return p.pluginConfig?.ColoredRatingsEnabled&&t&&t!=="N/A"?`<span class="rating-badge mediaInfoOfficialRating" rating="${o(me.peer("normalizeOfficialRating")?.(t)||t)}">${o(t)}</span>`:`<span class="rating-badge">${x(t)}</span>`}function X(e,n,{budget:t,revenue:r,releaseDate:i,tmdbId:d}){let s=m(e)??{},u=g(s.productionCountries),I=g(s.productionCompanies),C=f(s.originalLanguage);return`
        <div class="je-more-info-right-panel">
            <div class="je-more-info-media-ratings" data-mount="ratings">
                ${s.ratings!==void 0?k(c,"buildRatingLogos")(s.ratings,s,n,d):`
                    <div class="je-more-info-ratings-skeleton">
                        <span class="je-skel-badge"></span>
                        <span class="je-skel-badge" style="width:72px"></span>
                    </div>
                `}
            </div>
            ${n==="movie"&&s.collection?ne(s.collection):""}
            <div class="je-more-info-stats-panel">
                ${y(a("jellyseerr_modal_status"),fe(f(s.status)))}
                ${n==="tv"?`${P("jellyseerr_modal_first_air_date",s.firstAirDate)}${P("jellyseerr_modal_last_air_date",s.lastAirDate)}`:P("jellyseerr_modal_release_date",i)}
                ${r?y(a("jellyseerr_modal_revenue"),o(r)):""}
                ${t?y(a("jellyseerr_modal_budget"),o(t)):""}
                ${C?y(a("jellyseerr_modal_original_language"),o(C.toUpperCase())):""}
                ${u.length?y(a("jellyseerr_modal_production_country"),u.map(b=>{let M=l(b.name)??"",v=M==="United States of America"?"United States":M,R=p.cdn?.flagPng((l(b.iso_3166_1)??"").toLowerCase())??"";return`<div><img src="${o(R)}" alt="${o(v)}" title="${o(v)}" style="margin-right: 6px; vertical-align: middle;" /> ${o(v)}</div>`}).join("")):""}
                ${I.length?y(a("jellyseerr_modal_studios"),I.slice(0,3).map(b=>o(l(b.name))).join(", ")):""}
                ${ee(s)}
            </div>
            ${k(c,"buildMediaFacts")(s,n,d)}
        </div>
    `}function ee(e){if(!h(e))return"";let n=p.pluginConfig,r=(n?.ElsewhereUseSeerrRegion&&n.JellyseerrEnabled?p.jellyseerrAPI?.streamingRegion:null)||String(p.userConfig?.elsewhere?.Region||"").toUpperCase()||String(n?.DEFAULT_REGION||"US").toUpperCase(),{region:i,providers:d}=Y(e,r,!!n?.TmdbEnabled);return d.length?`
        <div class="je-more-info-stat-row">
            <div class="je-more-info-stat-label">${a("jellyseerr_modal_streaming")}</div>
            <div class="je-more-info-providers-list" title="${o(i)}">
                ${d.map(s=>{let u=o(l(s.name));return`<img referrerpolicy="no-referrer" src="${o(w("w92",s.logoPath))}" alt="${u}" title="${u}" />`}).join("")}
            </div>
        </div>
    `:""}function ne(e){let n=m(e);if(!n)return"";let t=o(l(n.name)),r=f(n.backdropPath),i=w("w1440_and_h320_multi_faces",r)||"data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22400%22 height=%22200%22%3E%3Crect fill=%22%23374151%22 width=%22400%22 height=%22200%22/%3E%3C/svg%3E";return`
        <div class="je-collection-card">
            <div class="je-collection-card-backdrop">
                <img referrerpolicy="no-referrer" src="${o(i)}" alt="${t}" loading="lazy" />
                <div class="je-collection-card-overlay"></div>
            </div>
            <div class="je-collection-card-content">
                <div class="je-collection-card-title">${t}</div>
                <button class="je-collection-card-button" data-collection-id="${o(S(n.id))}" data-collection-name="${t}">
                    ${a("jellyseerr_btn_view_collection","View")}
                </button>
            </div>
        </div>
    `}function te(e){let n=g(m(e)?.keywords);return n.length?`
        <div class="keywords-section">
            <h3>${a("jellyseerr_modal_keywords","Keywords")}</h3>
            <div class="keywords-grid">
                ${n.slice(0,20).map(t=>`<span class="keyword">${o(l(t.name))}</span>`).join("")}
            </div>
        </div>
    `:""}function W(e,n){return`
                <div class="crew-item">
                    <h4>${e}</h4>
                    <p>${n}</p>
                </div>
            `}function re(e,n){let t=m(e)??{},r=g(t.createdBy);if(n==="tv"&&r.length)return`
            <div class="creators">
                <h4>${a("jellyseerr_modal_created_by","Created By")}</h4>
                <p>${r.map(s=>o(l(s.name))).join(", ")}</p>
            </div>
        `;let i=V(t);if(!i)return"";let d=[i.director?W(a("jellyseerr_modal_director","Director"),o(l(i.director.name))):"",i.writers.length?W(a("jellyseerr_modal_writers","Writers"),i.writers.map(s=>o(l(s.name))).join(", ")):""].join("");return d?`<div class="crew-section">${d}</div>`:""}function we({site:e,key:n,url:t}){return p.core?.ui?.isTvLayout?.()!==!0?H(t)?"a":null:e==="YouTube"&&$(n)&&(t===void 0||t===`https://www.youtube.com/watch?v=${n}`)?"button":null}function ye(e,n){return e==="a"?`is="emby-linkbutton" ${K(l(n.url)??"",o)}`:`type="button" data-video="${o(l(n.key))}"`}function ve(e){let n=o(l(e.name)),t=we(e);if(!t)return`<span class="je-clip-unavailable">${n} \u2014 ${a("tv_clip_unavailable")}</span>`;let r=e.site==="YouTube",i=r&&$(e.key)?`https://img.youtube.com/vi/${e.key}/mqdefault.jpg`:"",d=r?`<img src="${o(p.cdn?.selfhst("png/youtube.png"))}" alt="YouTube" class="trailer-youtube-icon" />`:"";return`
                        <${t} ${ye(t,e)} title="${n}" class="trailer-item">
                            <div class="trailer-thumbnail">
                                ${i?`<img referrerpolicy="no-referrer" src="${o(i)}" alt="${n}" />`:""}
                                <div class="je-modal-play-button">
                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M8 5v14l11-7z"/>
                                    </svg>
                                </div>
                                ${d}
                            </div>
                            <div class="trailer-info">
                                <div class="trailer-name">${n}</div>
                                <div class="trailer-type">${o(l(e.type))}</div>
                            </div>
                        </${t}>
                    `}function oe(e){let n=g(m(e)?.relatedVideos).filter(t=>t.type==="Trailer"||t.type==="Teaser").slice(0,6).map(ve);return n.length?`
        <div class="trailers-section">
            <h3>${a("jellyseerr_modal_trailers")}</h3>
            <div class="trailers-grid">
                ${n.join("")}
            </div>
        </div>
    `:""}function ie(){return`
        <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <rect width="100" height="100" fill="#2a2a2a"/>
            <circle cx="50" cy="40" r="15" fill="#555"/>
            <path d="M 25 75 Q 25 60, 50 60 Q 75 60, 75 75 L 75 100 L 25 100 Z" fill="#555"/>
        </svg>
    `}function se(e){let n=g(m(m(e)?.credits)?.cast);return n.length?`
        <div class="cast-section">
            <h3>${a("jellyseerr_modal_cast")}</h3>
            <div class="cast-scroll">
                ${n.slice(0,20).map(t=>{let r=o(l(t.name)),i=o(l(t.character)??""),d=w("w185",t.profilePath);return`
                        <div class="cast-member">
                            <div class="person-avatar">
                                ${d?`<img referrerpolicy="no-referrer" src="${o(d)}" alt="${r}" />`:ie()}
                            </div>
                            <div class="person-name" title="${r}">${r}</div>
                            <div class="person-character" title="${i}">${i}</div>
                        </div>
                    `}).join("")}
            </div>
        </div>
    `:""}var E=(e,n)=>`<span class="je-skel-badge" style="width:${e};height:${n};max-width:100%"></span>`;function ke(e,n,t=!1){let r=m(e)??{},i=Q(r,n),d=l(n==="movie"?r.releaseDate:r.firstAirDate),s=G(r,d),u=k(c,"formatCurrency"),I=r.budget?u(r.budget):null,C=r.revenue?u(r.revenue):null,_=w("original",r.backdropPath),b=w("w500",r.posterPath),M=g(r.genres).map(le=>o(l(le.name))).join(", ")||x("N/A"),v=f(r.tagline),R=f(r.overview),ae=S(r.id)??"";return`
        <div class="modal-overlay">
            <div class="modal-container">
                <button class="modal-refresh" aria-label="${a("common_refresh")}" title="${a("common_refresh")}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="23 4 23 10 17 10"></polyline>
                        <polyline points="1 20 1 14 7 14"></polyline>
                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36M20.49 15a9 9 0 0 1-14.85 3.36"></path>
                    </svg>
                </button>
                <button class="modal-close" aria-label="${a("awards_close")}">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>

                <div class="modal-backdrop" style="background-image: url('${o(_)}');">
                    <div class="je-modal-backdrop-overlay"></div>
                </div>

                <div class="modal-content">
                    <div class="modal-main">
                        <div class="modal-left">
                            <div class="header-section">
                                <div class="header-poster">
                                    ${b?`<img referrerpolicy="no-referrer" src="${o(b)}" alt="${o(i)}" />`:""}
                                </div>
                                <div class="header-info">
                                    <div class="title-row">
                                    <h1 class="title">${o(i)} ${s?`<span class="year">(${x(s)})</span>`:""}</h1>
                                    <div class="title-chip" data-mount="je-status-chip"></div>
                                    </div>
                                    <div class="meta-info">
                                        ${t?E("16em","1.4em"):`${be(r,n)}
                                        <span class="runtime">${x(z(r,n,Z))}</span>
                                        <span class="genres">${M}</span>`}
                                    </div>
                                    ${v?`<p class="tagline">${o(v)}</p>`:""}
                                    <div class="je-requested-by" data-mount="je-requested-by"></div>
                                    <div class="je-downloads" data-mount="je-downloads"></div>
                                    <div class="je-more-info-actions" data-mount="je-actions"></div>
                                    <div class="je-more-info-secondary-actions" data-mount="je-secondary-actions"></div>
                                </div>
                            </div>

                            ${t?`<div class="overview-section">${E("100%","5em")}</div>`:""}
                            ${R?`
                                <div class="overview-section">
                                    <h3>${a("jellyseerr_modal_overview","Overview")}</h3>
                                    <p>${o(R)}</p>
                                </div>
                            `:""}

                            ${re(r,n)}

                            ${se(r)}

                            ${oe(r)}

                            ${te(r)}
                        </div>

                        <div class="modal-right">
                            ${t?`<div class="je-more-info-right-panel">${E("100%","14em")}</div>`:X(r,n,{budget:I,revenue:C,releaseDate:d,tmdbId:ae})}
                        </div>
                    </div>

                    ${n==="tv"?k(c,"buildSeasonsSection")(r):""}
                </div>
            </div>
        </div>
    `}c.buildModalContent=ke;c.buildRightPanel=X;c.buildStreamingProviders=ee;c.buildCollectionCard=ne;c.buildKeywordsSection=te;c.buildCrewSection=re;c.buildTrailersSection=oe;c.buildCastSection=se;c.buildPersonPlaceholder=ie;})();
})();
