(() => {
"use strict";(()=>{function f(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}function p(e){let r=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!r)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return r}function s(e,r){return e[r]}var R=p("features/details-providers/host");var v=s(R,"bridge");var P=s(R,"currentUserId");var O=s(R,"detailsContext");var j=p("features/details-providers/page"),$=s(j,"detailsLease"),N=s(j,"hashItemId"),S=s(j,"lookupDetailsItem");var F=s(j,"removeFirst");var g=p("features/details-providers/wire");var _=s(g,"field");var A=s(g,"isRecord"),B=s(g,"list"),k=s(g,"num");var h=s(g,"str"),E=s(g,"stringList");async function U(e,r,l,a){let c=h(await O(v("Details page")).own.features?.knownAhead?.(r,"seriesTmdb"));return c?{ProviderIds:{Tmdb:c}}:S(e,l,!0,a)}var V=p("features/shared/details-drawn");var z=s(V,"onDetailsDrawn");var G=s(V,"visibleDetailPage");function H(e,r){let l=!1;return e.live?.switched(r)??(()=>{l||!r.enabled()||(l=!0,r.start(()=>{}))})}var X=p("features/details-providers/links");var W=s(X,"pathSegment");async function q(e,r,l){let a=e?.Type;if(!e)return{target:null,unsupported:!0};if(a==="Movie")return{target:M(e.ProviderIds.Tmdb,"movie"),unsupported:!1};if(a==="Person"&&r)return{target:M(e.ProviderIds.Tmdb,"person"),unsupported:!1};if(a==="Series"||a==="Season"||a==="Episode"){let c;if(a==="Series")c=e.ProviderIds.Tmdb;else if(e.SeriesId)try{c=(await l(e.SeriesId))?.ProviderIds.Tmdb}catch{}return{target:M(c,"tv"),unsupported:!1}}return{target:null,unsupported:!0}}function M(e,r){return e?{tmdbId:e,mediaType:r}:null}function J(e){return _(e,"Confirmed")===!1}function Y(e){return A(e)?{found:!!e.Found,wins:k(e.Wins)||0,nominations:k(e.Nominations)||0,awards:B(e.Awards).filter(A).map(r=>({name:h(r.Name)??"",result:h(r.Result)??"",year:k(r.Year),recipients:E(r.Recipients),works:E(r.Works)}))}:null}function K(e){return[...e].sort((r,l)=>{let a=(l.year||0)-(r.year||0);return a!==0?a:(r.result==="Won"?0:1)-(l.result==="Won"?0:1)})}var ee=[["Academy Award","oscar"],["Golden Globe Award","golden-globe"],["BAFTA Award","bafta"],["Primetime Emmy Award","emmy"],["Daytime Emmy Award","emmy"],["Screen Actors Guild Award","sag"],["Critics' Choice","critics-choice"],["National Board of Review","national-board-of-review"],["Saturn Award","saturn",!0],["Kids' Choice Award","kids-choice"],["Toronto Film Critics Association Award","toronto-critics",!0],["Palme d'Or","cannes"],["Cannes Film Festival Award","cannes"]];function Z(e){let r=ee.find(([l])=>e.startsWith(l));return r?{file:r[1],invert:!!r[2]}:null}function Q(){let e=(a,c,y,I,T="")=>`<svg class="${T}" viewBox="0 0 24 24" width="${y}" height="${y}" style="left:${a}%; top:${c}%; opacity:${I};">
                    <path d="M12 0 L14 10 L24 12 L14 14 L12 24 L10 14 L0 12 L10 10 Z"/>
                </svg>`,r=e(38,18,8,.4)+e(50,68,12,.3)+e(28,65,7,.35),l=e(70,20,10,.5,"je-spark-wide")+e(80,60,16,.35,"je-spark-wide")+e(90,25,22,.9,"je-spark-wide");return r+l}var d=v("Awards"),C="\u{1FABC} Jellyfin Enhanced: Awards:";function te(e){let r=!1;function l(){let t="je-awards-styles";if(document.getElementById(t))return;let n=document.createElement("style");n.id=t,n.textContent=re,document.head.appendChild(n),e(()=>{n.remove()})}function a(t){try{F(t,".je-awards-section")}catch(n){console.warn(`${C} removeAwardsSection failed:`,n)}}async function c(t,n){try{let o=`awards:/${n}/${t}`,i=await d.core.api.plugin(`/awards/${n}/${W(t)}`,{cacheKey:o});return J(i)&&d.core.api.manager.clearCacheMatching(o),Y(i)}catch(o){return console.warn(`${C} Failed to fetch awards.`,o),null}}function y(t){let n=document.createElement("div");n.className="je-awards-list";for(let o of K(t.awards)){let i=document.createElement("div");i.className="je-awards-row";let u=o.result==="Won",D=u?"je-awards-badge-won":"je-awards-badge-nominated",b=u?d.t("awards_won"):d.t("awards_nominated"),m="";o.recipients.length?m=`<div class="je-awards-recipients">${f(o.recipients.join(", "))}</div>`:o.works.length&&(m=`<div class="je-awards-recipients">${f(d.t("awards_for_work",{work:o.works.join(", ")}))}</div>`);let x=Z(o.name);if(i.innerHTML=`
                    <div class="je-awards-row-main">
                        <span class="je-awards-badge ${D}">${f(b)}</span>
                        <div>
                            <div class="je-awards-row-name">${f(o.name)}</div>
                            ${m}
                        </div>
                    </div>
                    <div class="je-awards-row-side">
                        ${o.year?`<span class="je-awards-row-year">${f(String(o.year))}</span>`:""}
                    </div>
                `,x){let w=document.createElement("img");w.className=`je-awards-body-icon${x.invert?" je-awards-body-icon-invert":""}`,w.src=d.cdn.url("award-logos",x.file),w.alt="",w.loading="lazy",w.onerror=()=>w.remove(),i.querySelector(".je-awards-row-side")?.prepend(w)}n.appendChild(i)}return n}function I(t){let n=document.createElement("details");n.className="detailSection je-awards-section";let o=[];t.wins>0&&o.push(d.t("awards_wins_count",{count:t.wins})),t.nominations>0&&o.push(d.t("awards_nominations_count",{count:t.nominations}));let i=document.createElement("summary");return i.className="je-awards-summary focusable",i.innerHTML=`
                <div class="je-awards-sparkles" aria-hidden="true">${Q()}</div>
                <div class="je-awards-label">
                    <span class="je-msym-rounded je-awards-star" aria-hidden="true">auto_awesome</span>
                    <span class="je-awards-wordmark">${f(d.t("awards_label"))}</span>
                </div>
                <div class="je-awards-divider"></div>
                <div class="je-awards-stats">${o.map(u=>f(u)).join(" &nbsp;|&nbsp; ")}</div>
                <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>
            `,n.appendChild(i),n.appendChild(y(t)),n}function T(t,n){a(t);let o=t.querySelector(".tmdb-reviews-section")||t.querySelector(".streaming-lookup-container")||t.querySelector(".itemExternalLinks")||t.querySelector(".tagline");if(o?.parentNode){o.parentNode.insertBefore(n,o.nextSibling);return}let i=t.querySelector("#similarCollapsible");if(i?.parentNode){i.parentNode.insertBefore(n,i);return}console.error(`${C} Could not find a suitable anchor to insert the awards banner. contextPage:`,t)}async function L(t){try{let n=N(),o=P();if(!n||!o)return;let i=$(d.session,n,t),u={current:()=>!r&&i.current()},D=await S(d.helpers,n,!0,o),{target:b}=await q(D,!0,x=>U(d.helpers,n,x,o));if(!u.current())return;if(!b){u.current()&&a(t);return}let m=await c(b.tmdbId,b.mediaType);if(!u.current())return;m?.found&&(m.wins||m.nominations)?T(t,I(m)):a(t)}catch(n){console.error(`${C} Error processing page:`,n)}}return l(),e(z(d.helpers,t=>{L(t)})),e(()=>{r=!0,document.querySelectorAll(".je-awards-section").forEach(t=>{t.remove()})}),()=>{let t=G();t&&L(t)}}d.initializeAwardsScript=H(d,{name:"awards",config:["ShowAwards"],answers:!0,words:!0,enabled:()=>!!d.pluginConfig?.ShowAwards,start:te});var re=`
                .je-awards-label .je-msym-rounded {
                    font-family: 'JE Material Symbols Rounded';
                    font-weight: normal;
                    font-style: normal;
                    line-height: 1;
                    letter-spacing: normal;
                    text-transform: none;
                    display: inline-block;
                    white-space: nowrap;
                    word-wrap: normal;
                    direction: ltr;
                    -webkit-font-feature-settings: 'liga';
                    font-feature-settings: 'liga';
                }
                .layout-tv .je-awards-section:not([open]) > :not(summary) { display: none; } /* as .tmdb-reviews-section: a TV remote */
                .je-awards-section {
                    /* Some themes (e.g. ElegantFin) style .detailSection as a
                       grid, which blows this <details> out to a huge width \u2014
                       force flex like reviews.js's .tmdb-reviews-section. */
                    display: flex !important;
                    flex-direction: column;
                    width: 100%;
                    min-width: 0;
                    row-gap: 0px !important;
                    position: relative;
                    overflow: hidden;
                    margin: 1em 0;
                    border-radius: 10px;
                    color: #fff;
                    background: linear-gradient(115deg, #0d2b3a 0%, #113a4d 45%, #0f4a63 100%);
                    box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08);
                }
                .je-awards-summary {
                    position: relative;
                    display: flex;
                    align-items: center;
                    gap: 14px;
                    padding: 14px 20px;
                    cursor: pointer;
                    list-style: none;
                }
                .je-awards-summary::-webkit-details-marker {
                    display: none;
                }
                .je-awards-summary .je-awards-sparkles {
                    position: absolute;
                    inset: 0;
                    pointer-events: none;
                    opacity: 0.55;
                }
                .je-awards-summary .je-awards-sparkles svg {
                    position: absolute;
                    fill: #fff;
                }
                @media (max-width: 480px) {
                    .je-awards-summary .je-awards-sparkles .je-spark-wide {
                        display: none;
                    }
                }
                .je-awards-label {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    z-index: 1;
                    white-space: nowrap;
                    line-height: 1;
                }
                .je-awards-label .je-awards-star {
                    font-size: 20px;
                    color: #ffd76b;
                }
                .je-awards-wordmark {
                    font-family: Georgia, 'Times New Roman', serif;
                    letter-spacing: 0.12em;
                    font-size: 18px;
                    font-weight: 600;
                    text-transform: uppercase;
                    line-height: 1;
                }
                .je-awards-divider {
                    z-index: 1;
                    width: 1px;
                    align-self: stretch;
                    background: rgba(255,255,255,0.25);
                }
                .je-awards-stats {
                    z-index: 1;
                    font-size: 13px;
                    font-weight: 500;
                    color: rgba(255,255,255,0.92);
                    white-space: nowrap;
                    line-height: 1;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }
                .je-awards-summary .expand-icon {
                    z-index: 1;
                    margin-left: auto;
                    opacity: 0.75;
                    transition: transform 0.2s ease-in-out;
                }
                .je-awards-section[open] .je-awards-summary .expand-icon {
                    transform: rotate(180deg);
                }

                .je-awards-list {
                    padding: 4px 12px 14px;
                }
                .je-awards-row {
                    display: flex;
                    align-items: flex-start;
                    justify-content: space-between;
                    gap: 12px;
                    padding: 10px 8px;
                    border-top: 1px solid rgba(255,255,255,0.08);
                }
                .je-awards-row-main {
                    display: flex;
                    align-items: flex-start;
                    gap: 10px;
                    min-width: 0;
                }
                .je-awards-row-side {
                    flex: none;
                    display: flex;
                    align-items: center;
                    gap: 6px;
                }
                .je-awards-body-icon {
                    flex: none;
                    width: 25px;
                    height: 25px;
                    object-fit: contain;
                }
                .je-awards-body-icon-invert {
                    /* Flat black silhouette on transparent, e.g. Saturn Award \u2014
                       force white so it reads against the dark banner instead
                       of nearly disappearing. */
                    filter: brightness(0) invert(1);
                }
                .je-awards-badge {
                    flex: none;
                    margin-top: 1px;
                    padding: 2px 8px;
                    border-radius: 20px;
                    font-size: 11px;
                    font-weight: 700;
                    text-transform: uppercase;
                    letter-spacing: 0.03em;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    min-width: 88px;
                    text-align: center;
                }
                @media (max-width: 480px) {
                    .je-awards-badge {
                        min-width: 58px;
                        padding: 2px 6px;
                        font-size: 9px;
                    }
                }
                .je-awards-badge-won {
                    background: rgba(255,215,107,0.18);
                    color: #ffd76b;
                }
                .je-awards-badge-nominated {
                    background: rgba(255,255,255,0.1);
                    color: rgba(255,255,255,0.75);
                }
                .je-awards-row-name {
                    font-size: 13.5px;
                    font-weight: 500;
                    line-height: 1.35;
                    color: #fff;
                }
                .je-awards-recipients {
                    margin-top: 2px;
                    font-size: 12px;
                    color: rgba(255,255,255,0.6);
                    line-height: 1.35;
                }
                .je-awards-row-year {
                    flex: none;
                    font-size: 12px;
                    color: rgba(255,255,255,0.5);
                }
            `;})();
})();
