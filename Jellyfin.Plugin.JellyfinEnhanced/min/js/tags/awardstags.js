(() => {
"use strict";(()=>{function l(a){let n=window.JellyfinEnhanced?.core?.sharedModules?.[a];if(!n)throw new Error(`${a} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return n}function g(a,n){return a[n]}var R=l("features/media-tags/host");var b=g(R,"tagRuntimeHost");var S=l("features/media-tags/pipeline/dto");var w=g(S,"isRecord");var y=(a,n)=>`
                .${a}.je-quality-image-box {
                    display: block;
                    writing-mode: vertical-lr;
                    box-sizing: border-box;
                    min-width: 0;
                }
                .${a}.je-quality-image-box .je-quality-image { display: none; }
                .${a}.je-quality-image-box .je-quality-image-text {
                    display: block;
                    writing-mode: horizontal-tb;
                    width: 0;
                    overflow: hidden;
                    white-space: nowrap;
                    color: transparent;
                }
                .${a}.je-quality-image-chip:not(.je-quality-image-box) {
                    display: block;
                    line-height: 0;
                }
                .${a}:not(.je-quality-image-box) .je-quality-image {
                    display: block;
                    height: calc(${n});
                    width: auto;
                    max-width: calc(5 * (${n}));
                    object-fit: contain;
                }
                .${a}:not(.je-quality-image-box) .je-quality-image-text {
                    position: absolute;
                    width: 1px;
                    height: 1px;
                    overflow: hidden;
                    clip-path: inset(50%);
                    white-space: nowrap;
                }
`;var v={imdbTop250:"awards_tags_imdbTop250",certifiedFresh:"awards_tags_certifiedFresh",oscar:"awards_tags_oscar",emmy:"awards_tags_emmy",letterboxdTop250:"awards_tags_letterboxdTop250"},j={imdbTop250:"awards_tags_label_imdbTop250",certifiedFresh:"awards_tags_label_certifiedFresh",oscar:"awards_tags_oscar",emmy:"awards_tags_emmy",letterboxdTop250:"awards_tags_label_imdbTop250"},C={imdbTop250:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><path fill="#f5c518" d="M1 2H23V14H1Z"/><path fill="#151515" d="M3 4H5V12H3ZM7 4H10L11 8L12 4H15V12H13V7L12 12H10L9 7V12H7ZM17 4H20L22 6V10L20 12H17ZM19 6V10H20V6Z"/></svg>',certifiedFresh:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ef4135" d="M4 7C1 17 9 23 15 20C23 18 23 7 16 6C12 3 7 3 4 7Z"/><path fill="#48a848" d="M12 8L6 2L11 4L14 0L15 5L21 3L17 8Z"/></svg>',oscar:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M10 1H14L15 5L13 8L15 17H18V20H20V23H4V20H6V17H9L11 8L9 5Z"/></svg>',emmy:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M2 3L9 7L12 2L15 7L22 3L19 12L14 14L15 20H19V23H5V20H9L10 14L5 12ZM9 9L12 12L15 9L12 6Z"/></svg>',letterboxdTop250:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ff8000" d="M0 12A5 5 0 1 0 10 12A5 5 0 1 0 0 12"/><path fill="#00e054" d="M7 12A5 5 0 1 0 17 12A5 5 0 1 0 7 12"/><path fill="#40bcf4" d="M14 12A5 5 0 1 0 24 12A5 5 0 1 0 14 12"/></svg>'},T={imdbTop250:"Top 250",certifiedFresh:"Certified Fresh",oscar:"Oscar Winner",emmy:"Emmy Winner",letterboxdTop250:"Top 250"},u=`
        .awards-overlay-container { display:flex; flex-direction:column; gap:calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); pointer-events:none; max-width:100%; }
        /* Only chip anchors intercept hover; empty poster space still reaches Jellyfin. */
        .je-tag-host:has(.awards-overlay-container) { z-index:2; }
        .awards-link { display:inline-flex; color:inherit; text-decoration:none; pointer-events:auto; }
        .je-tag-pill[href] { pointer-events:auto; text-decoration:none; }
        .awards-tag { display:inline-flex; align-items:center; gap:calc(4px * var(--je-tag-scale, 1)); padding:calc(4px * var(--je-tag-scale, 1)) calc(8px * var(--je-tag-scale, 1)); background:rgba(15,15,15,.85); color:#fff; border-radius:4px; font-size:calc(13px * var(--je-tag-scale, 1)); font-weight:700; line-height:1; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,.3); }
        .awards-tag-logo { display:inline-flex; width:calc(14px * var(--je-tag-scale, 1)); height:calc(14px * var(--je-tag-scale, 1)); flex:0 0 calc(14px * var(--je-tag-scale, 1)); }
        .awards-tag-logo svg, .awards-tag-logo img { width:100%; height:100%; display:block; object-fit:contain; }
        @supports (container-type:inline-size) { html:not(.layout-mobile) .je-tag-host .awards-tag { font-size:calc(clamp(9px,6.8cqw,13px) * var(--je-tag-scale, 1)); padding:calc(clamp(2px,2cqw,4px) * var(--je-tag-scale, 1)) calc(clamp(4px,4.5cqw,8px) * var(--je-tag-scale, 1)); } }
        .layout-mobile .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1)); }
        @media(max-width:480px) { .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1)); } }
        ${y("awards-tag","var(--je-award-image-height, 22px * var(--je-tag-scale, 1))")}
        .layout-mobile .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); }
        @media(max-width:480px) { .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); } }
        /* Chromium measures a link around a stretched image chip as wider than the card, so the chip would not fit. */
        .awards-link > .awards-tag.je-quality-image-box { align-self:flex-start; }
        /* A text chip is as tall as its logo, not its words. */
        .awards-tag.je-quality-image-box .je-quality-image-text { height:calc(14px * var(--je-tag-scale, 1)); line-height:calc(14px * var(--je-tag-scale, 1)); }
    `,A={imdbTop250:["mdblist-logos","imdb.png"],letterboxdTop250:["mdblist-logos","letterboxd.png"],certifiedFresh:["mdblist-logos","rottentomatoes_fresh.png"],oscar:["award-logos","oscar"],emmy:["award-logos","emmy"]};var F=["imdbTop250","certifiedFresh","oscar","emmy","letterboxdTop250"];function L(a){function n(e,t){return e[t]??e[t.charAt(0).toUpperCase()+t.slice(1)]}function x(e){if(!w(e)||a.pluginConfig?.AwardsTagsEnabled===!1)return[];let t=[],r=a.pluginConfig||{},o=(i,O,d,h)=>{O&&(d==null?t.push({id:i,rank:void 0,year:h}):typeof d=="number"&&Number.isInteger(d)&&d>0&&d<=250&&t.push({id:i,rank:d,year:h}))},s=n(e,"imdbRank"),c=n(e,"letterboxdRank");return o("imdbTop250",r.AwardsTagsImdb!==!1&&s!=null,s),o("certifiedFresh",r.AwardsTagsCertifiedFresh!==!1&&n(e,"certifiedFresh")===!0),o("oscar",r.AwardsTagsOscar!==!1&&n(e,"oscarWinner")===!0,void 0,n(e,"oscarYear")),o("emmy",r.AwardsTagsEmmy!==!1&&n(e,"emmyWinner")===!0,void 0,n(e,"emmyYear")),o("letterboxdTop250",r.AwardsTagsLetterboxd!==!1&&c!=null,c),t}function f(e){let t=document.createElement("div");t.className="awards-tag",t.dataset.jeAward=e.id;let r=a.t(v[e.id]);t.title=r+(e.rank?" \xB7 "+a.t("awards_tags_rank",{rank:e.rank}):"")+(Number.isInteger(e.year)?" \xB7 "+e.year:""),t.setAttribute("aria-label",t.title);let o=document.createElement("span");o.className="awards-tag-logo",o.setAttribute("aria-hidden","true");let s=A[e.id];if(s&&typeof a.cdn?.url=="function"){let i=document.createElement("img");i.src=a.cdn.url(s[0],s[1]),i.alt="",i.decoding="async",o.appendChild(i)}else o.innerHTML=C[e.id]||"";let c=document.createElement("span");return c.textContent=a.t(j[e.id]),t.append(o,c),t}function p(e,t,r){if(e.shouldIgnore(t)||t.closest(".je-hidden"))return;e.removeExistingOverlay(t);let o=document.createElement("div");o.className="awards-overlay-container";for(let s of x(r))o.appendChild(f(s));e.commitOverlay(t,o)}let m={logPrefix:"[AwardsTags]",settingKey:"awardsTagsEnabled",containerClass:"awards-overlay-container",taggedAttr:"jeAwardsTagged",styleId:"je-awards-tags-css",buildCss:()=>u,position:{userKey:"awardsTagsPosition",pluginKey:"AwardsTagsPosition",fallback:"top-left"},cache:{key:"JellyfinEnhanced-awardsTagsCache",legacyPrefix:"awardsTagsCache",hotBucket:"awards",saveOnUnload:!1},pipeline:{needsFirstEpisode:!1,render(e,t,r){e.setPersistent(String(r.Id),{facts:r.Awards||null}),p(e,t,r.Awards)},renderFromCache(e,t,r){if(e.isTagged(t))return!0;let o=e.hot?.get(r)??e.getPersistent(r);return w(o)?(p(e,t,o.facts),!0):!1},renderFromServerCache(e,t,r){e.isTagged(t)||p(e,t,r.Awards)}}};a.initializeAwardsTags=function(){a.core.tagRenderer.register("awards",m).injectCss()},a.reinitializeAwardsTags=function(){a.core.tagRenderer.reinitialize("awards",m)},a.awardsTags={IDS:F,LABELS:T,resolve:x,chip:f,CSS:u},a.core.tagRenderer.registerStyles(m)}L(b());})();
})();
