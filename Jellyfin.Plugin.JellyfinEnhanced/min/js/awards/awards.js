(() => {
"use strict";(()=>{function m(e){return String(e??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}function p(e){let r=window.JellyfinEnhanced?.core?.sharedModules?.[e];if(!r)throw new Error(`${e} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return r}function s(e,r){return e[r]}var E=p("features/details-providers/host");var S=s(E,"bridge");var N=s(E,"currentUserId");var F=s(E,"detailsContext");var k=p("features/details-providers/page"),_=s(k,"detailsLease"),B=s(k,"hashItemId"),C=s(k,"lookupDetailsItem");var U=s(k,"removeFirst");var b=p("features/details-providers/wire");var V=s(b,"field");var M=s(b,"isRecord"),z=s(b,"list"),I=s(b,"num");var h=s(b,"str"),L=s(b,"stringList");async function H(e,r,l,i){let c=h(await F(S("Details page")).own.features?.knownAhead?.(r,"seriesTmdb"));return c?{ProviderIds:{Tmdb:c}}:C(e,l,!0,i)}var P=p("features/shared/details-drawn");var G=s(P,"holdPlace");var W=s(P,"onDetailsDrawn");var q=s(P,"visibleDetailPage");function J(e,r){let l=!1;return e.live?.switched(r)??(()=>{l||!r.enabled()||(l=!0,r.start(()=>{}))})}var re=p("features/details-providers/links");var Y=s(re,"pathSegment");async function K(e,r,l){let i=e?.Type;if(!e)return{target:null,unsupported:!0};if(i==="Movie")return{target:O(e.ProviderIds.Tmdb,"movie"),unsupported:!1};if(i==="Person"&&r)return{target:O(e.ProviderIds.Tmdb,"person"),unsupported:!1};if(i==="Series"||i==="Season"||i==="Episode"){let c;if(i==="Series")c=e.ProviderIds.Tmdb;else if(e.SeriesId)try{c=(await l(e.SeriesId))?.ProviderIds.Tmdb}catch{}return{target:O(c,"tv"),unsupported:!1}}return{target:null,unsupported:!0}}function O(e,r){return e?{tmdbId:e,mediaType:r}:null}function Z(e){return V(e,"Confirmed")===!1}function Q(e){return M(e)?{found:!!e.Found,wins:I(e.Wins)||0,nominations:I(e.Nominations)||0,awards:z(e.Awards).filter(M).map(r=>({name:h(r.Name)??"",result:h(r.Result)??"",year:I(r.Year),recipients:L(r.Recipients),works:L(r.Works)}))}:null}function X(e){return[...e].sort((r,l)=>{let i=(l.year||0)-(r.year||0);return i!==0?i:(r.result==="Won"?0:1)-(l.result==="Won"?0:1)})}var ne=[["Academy Award","oscar"],["Golden Globe Award","golden-globe"],["BAFTA Award","bafta"],["Primetime Emmy Award","emmy"],["Daytime Emmy Award","emmy"],["Screen Actors Guild Award","sag"],["Critics' Choice","critics-choice"],["National Board of Review","national-board-of-review"],["Saturn Award","saturn",!0],["Kids' Choice Award","kids-choice"],["Toronto Film Critics Association Award","toronto-critics",!0],["Palme d'Or","cannes"],["Cannes Film Festival Award","cannes"]];function ee(e){let r=ne.find(([l])=>e.startsWith(l));return r?{file:r[1],invert:!!r[2]}:null}function te(){let e=(i,c,y,v,D="")=>`<svg class="${D}" viewBox="0 0 24 24" width="${y}" height="${y}" style="left:${i}%; top:${c}%; opacity:${v};">
                    <path d="M12 0 L14 10 L24 12 L14 14 L12 24 L10 14 L0 12 L10 10 Z"/>
                </svg>`,r=e(38,18,8,.4)+e(50,68,12,.3)+e(28,65,7,.35),l=e(70,20,10,.5,"je-spark-wide")+e(80,60,16,.35,"je-spark-wide")+e(90,25,22,.9,"je-spark-wide");return r+l}var d=S("Awards"),T="\u{1FABC} Jellyfin Enhanced: Awards:";function oe(e){let r=!1;function l(){let t="je-awards-styles";if(document.getElementById(t))return;let o=document.createElement("style");o.id=t,o.textContent=se,document.head.appendChild(o),e(()=>{o.remove()})}function i(t){try{U(t,".je-awards-section")}catch(o){console.warn(`${T} removeAwardsSection failed:`,o)}}async function c(t,o){try{let n=`awards:/${o}/${t}`,a=await d.core.api.plugin(`/awards/${o}/${Y(t)}`,{cacheKey:n});return Z(a)&&d.core.api.manager.clearCacheMatching(n),Q(a)}catch(n){return console.warn(`${T} Failed to fetch awards.`,n),null}}function y(t){let o=document.createElement("div");o.className="je-awards-list";for(let n of X(t.awards)){let a=document.createElement("div");a.className="je-awards-row";let w=n.result==="Won",x=w?"je-awards-badge-won":"je-awards-badge-nominated",R=w?d.t("awards_won"):d.t("awards_nominated"),f="";n.recipients.length?f=`<div class="je-awards-recipients">${m(n.recipients.join(", "))}</div>`:n.works.length&&(f=`<div class="je-awards-recipients">${m(d.t("awards_for_work",{work:n.works.join(", ")}))}</div>`);let g=ee(n.name);if(a.innerHTML=`
                    <div class="je-awards-row-main">
                        <span class="je-awards-badge ${x}">${m(R)}</span>
                        <div>
                            <div class="je-awards-row-name">${m(n.name)}</div>
                            ${f}
                        </div>
                    </div>
                    <div class="je-awards-row-side">
                        ${n.year?`<span class="je-awards-row-year">${m(String(n.year))}</span>`:""}
                    </div>
                `,g){let u=document.createElement("img");u.className=`je-awards-body-icon${g.invert?" je-awards-body-icon-invert":""}`,u.src=d.cdn.url("award-logos",g.file),u.alt="",u.loading="lazy",u.onerror=()=>u.remove(),a.querySelector(".je-awards-row-side")?.prepend(u)}o.appendChild(a)}return o}function v(t){let o=document.createElement("details");o.className="detailSection je-awards-section";let n=[];t.wins>0&&n.push(d.t("awards_wins_count",{count:t.wins})),t.nominations>0&&n.push(d.t("awards_nominations_count",{count:t.nominations}));let a=document.createElement("summary");return a.className="je-awards-summary focusable",a.innerHTML=`
                <div class="je-awards-sparkles" aria-hidden="true">${te()}</div>
                <div class="je-awards-label">
                    <span class="je-msym-rounded je-awards-star" aria-hidden="true">auto_awesome</span>
                    <span class="je-awards-wordmark">${m(d.t("awards_label"))}</span>
                </div>
                <div class="je-awards-divider"></div>
                <div class="je-awards-stats">${n.map(w=>m(w)).join(" &nbsp;|&nbsp; ")}</div>
                <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>
            `,o.appendChild(a),o.appendChild(y(t)),o}function D(t,o){i(t);let n=t.querySelector(".tmdb-reviews-section")||t.querySelector(".streaming-lookup-container")||t.querySelector(".itemExternalLinks")||t.querySelector(".tagline");if(n?.parentNode){n.parentNode.insertBefore(o,n.nextSibling);return}let a=t.querySelector("#similarCollapsible");if(a?.parentNode){a.parentNode.insertBefore(o,a);return}console.error(`${T} Could not find a suitable anchor to insert the awards banner. contextPage:`,t)}async function $(t,o=!1){try{let n=B(),a=N();if(!n||!a)return;let w=_(d.session,n,t),x={current:()=>!r&&w.current()},R=await C(d.helpers,n,!0,a),{target:f}=await K(R,!0,A=>H(d.helpers,n,A,a));if(!x.current())return;if(!f){x.current()&&i(t);return}let g=A=>D(t,A),u=G(t,".je-awards-section",()=>v({found:!0,wins:1,nominations:0,awards:[]}),g,o),j=await c(f.tmdbId,f.mediaType);if(!x.current())return;j?.found&&(j.wins||j.nominations)?g(v(j)):u()}catch(n){console.error(`${T} Error processing page:`,n)}}return l(),e(W(d.helpers,(t,o)=>{$(t,o)})),e(()=>{r=!0,document.querySelectorAll(".je-awards-section").forEach(t=>{t.remove()})}),()=>{let t=q();t&&$(t)}}d.initializeAwardsScript=J(d,{name:"awards",config:["ShowAwards"],answers:!0,words:!0,enabled:()=>!!d.pluginConfig?.ShowAwards,start:oe});var se=`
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
