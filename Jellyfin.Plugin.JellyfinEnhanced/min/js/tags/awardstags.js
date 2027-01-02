(() => {
"use strict";(()=>{function w(t){let n=window.JellyfinEnhanced?.core?.sharedModules?.[t];if(!n)throw new Error(`${t} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return n}function m(t,n){return t[n]}var F=w("features/media-tags/host");var v=m(F,"tagRuntimeHost");var I=w("features/media-tags/pipeline/dto");var h=m(I,"isRecord");var j=(t,n)=>`
                .${t}.je-quality-image-box {
                    display: block;
                    writing-mode: vertical-lr;
                    box-sizing: border-box;
                    min-width: 0;
                }
                .${t}.je-quality-image-box .je-quality-image { display: none; }
                .${t}.je-quality-image-box .je-quality-image-text {
                    display: block;
                    writing-mode: horizontal-tb;
                    width: 0;
                    overflow: hidden;
                    white-space: nowrap;
                    color: transparent;
                }
                .${t}.je-quality-image-chip:not(.je-quality-image-box) {
                    display: block;
                    line-height: 0;
                }
                .${t}:not(.je-quality-image-box) .je-quality-image {
                    display: block;
                    height: calc(${n});
                    width: auto;
                    max-width: calc(5 * (${n}));
                    object-fit: contain;
                }
                .${t}:not(.je-quality-image-box) .je-quality-image-text {
                    position: absolute;
                    width: 1px;
                    height: 1px;
                    overflow: hidden;
                    clip-path: inset(50%);
                    white-space: nowrap;
                }
`;var C=["oscar","emmy","imdbTop250","letterboxdTop250","certifiedFresh"];function T(t){let n=Array.isArray(t)?t.flatMap(c=>C.filter(g=>g===c)):[];return[...new Set([...n,...C])]}var A={imdbTop250:"awards_tags_imdbTop250",certifiedFresh:"awards_tags_certifiedFresh",oscar:"awards_tags_oscar",emmy:"awards_tags_emmy",letterboxdTop250:"awards_tags_letterboxdTop250"},O={imdbTop250:"awards_tags_label_imdbTop250",certifiedFresh:"awards_tags_label_certifiedFresh",oscar:"awards_tags_oscar",emmy:"awards_tags_emmy",letterboxdTop250:"awards_tags_label_imdbTop250"},L={imdbTop250:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><path fill="#f5c518" d="M1 2H23V14H1Z"/><path fill="#151515" d="M3 4H5V12H3ZM7 4H10L11 8L12 4H15V12H13V7L12 12H10L9 7V12H7ZM17 4H20L22 6V10L20 12H17ZM19 6V10H20V6Z"/></svg>',certifiedFresh:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ef4135" d="M4 7C1 17 9 23 15 20C23 18 23 7 16 6C12 3 7 3 4 7Z"/><path fill="#48a848" d="M12 8L6 2L11 4L14 0L15 5L21 3L17 8Z"/></svg>',oscar:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M10 1H14L15 5L13 8L15 17H18V20H20V23H4V20H6V17H9L11 8L9 5Z"/></svg>',emmy:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#d7ae52" d="M2 3L9 7L12 2L15 7L22 3L19 12L14 14L15 20H19V23H5V20H9L10 14L5 12ZM9 9L12 12L15 9L12 6Z"/></svg>',letterboxdTop250:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ff8000" d="M0 12A5 5 0 1 0 10 12A5 5 0 1 0 0 12"/><path fill="#00e054" d="M7 12A5 5 0 1 0 17 12A5 5 0 1 0 7 12"/><path fill="#40bcf4" d="M14 12A5 5 0 1 0 24 12A5 5 0 1 0 14 12"/></svg>'},R={imdbTop250:"Top 250",certifiedFresh:"Certified Fresh",oscar:"Oscar Winner",emmy:"Emmy Winner",letterboxdTop250:"Top 250"},b=`
        .awards-overlay-container { display:flex; flex-direction:column; gap:calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); pointer-events:none; max-width:100%; }
        /* Only chip anchors intercept hover; empty poster space still reaches Jellyfin. */
        .je-tag-host:has(.awards-overlay-container) { z-index:2; }
        /* A large award image stays under the buttons Jellyfin shows on a hovered card, whatever its other tags ask for (flags, a status tag at the edge). */
        .je-tag-host:has(.je-award-large) { z-index:0 !important; }
        .awards-link { display:inline-flex; color:inherit; text-decoration:none; pointer-events:auto; }
        .je-tag-pill[href] { pointer-events:auto; text-decoration:none; }
        .awards-tag { display:inline-flex; align-items:center; gap:calc(4px * var(--je-tag-scale, 1)); padding:calc(4px * var(--je-tag-scale, 1)) calc(8px * var(--je-tag-scale, 1)); background:rgba(15,15,15,.85); color:#fff; border-radius:4px; font-size:calc(13px * var(--je-tag-scale, 1)); font-weight:700; line-height:1; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,.3); }
        .awards-tag-logo { display:inline-flex; width:calc(14px * var(--je-tag-scale, 1)); height:calc(14px * var(--je-tag-scale, 1)); flex:0 0 calc(14px * var(--je-tag-scale, 1)); }
        .awards-tag-logo svg, .awards-tag-logo img { width:100%; height:100%; display:block; object-fit:contain; }
        @supports (container-type:inline-size) { html:not(.layout-mobile) .je-tag-host .awards-tag { font-size:calc(clamp(9px,6.8cqw,13px) * var(--je-tag-scale, 1)); padding:calc(clamp(2px,2cqw,4px) * var(--je-tag-scale, 1)) calc(clamp(4px,4.5cqw,8px) * var(--je-tag-scale, 1)); } }
        .layout-mobile .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1)); }
        @media(max-width:480px) { .awards-tag { font-size:calc(11px * var(--je-tag-scale, 1)); padding:calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1)); } }
        ${j("awards-tag","var(--je-award-image-height, 22px * var(--je-tag-scale, 1))")}
        .layout-mobile .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); }
        @media(max-width:480px) { .awards-tag { --je-award-image-height:18px * var(--je-tag-scale, 1); } }
        /* Chromium measures a link around a stretched image chip as wider than the card, so the chip would not fit. */
        .awards-link > .awards-tag.je-quality-image-box { align-self:flex-start; }
        /* A text chip is as tall as its logo, not its words. */
        .awards-tag.je-quality-image-box .je-quality-image-text { height:calc(14px * var(--je-tag-scale, 1)); line-height:calc(14px * var(--je-tag-scale, 1)); }
    `,S={imdbTop250:["mdblist-logos","imdb.png"],letterboxdTop250:["mdblist-logos","letterboxd.png"],certifiedFresh:["mdblist-logos","rottentomatoes_fresh.png"],oscar:["award-logos","oscar"],emmy:["award-logos","emmy"]};var M=["imdbTop250","certifiedFresh","oscar","emmy","letterboxdTop250"];function k(t){function n(e,a){return e[a]??e[a.charAt(0).toUpperCase()+a.slice(1)]}function c(e){if(!h(e)||t.pluginConfig?.AwardsTagsEnabled===!1)return[];let a=[],r=t.pluginConfig||{},o=(p,f,d,y)=>{f&&(d==null?a.push({id:p,rank:void 0,year:y}):typeof d=="number"&&Number.isInteger(d)&&d>0&&d<=250&&a.push({id:p,rank:d,year:y}))},s=n(e,"imdbRank"),l=n(e,"letterboxdRank");o("imdbTop250",r.AwardsTagsImdb!==!1&&s!=null,s),o("certifiedFresh",r.AwardsTagsCertifiedFresh!==!1&&n(e,"certifiedFresh")===!0),o("oscar",r.AwardsTagsOscar!==!1&&n(e,"oscarWinner")===!0,void 0,n(e,"oscarYear")),o("emmy",r.AwardsTagsEmmy!==!1&&n(e,"emmyWinner")===!0,void 0,n(e,"emmyYear")),o("letterboxdTop250",r.AwardsTagsLetterboxd!==!1&&l!=null,l);let i=T(r.AwardsTagsOrder);return a.sort((p,f)=>i.indexOf(p.id)-i.indexOf(f.id))}function g(e){let a=document.createElement("div");a.className="awards-tag",a.dataset.jeAward=e.id;let r=t.t(A[e.id]);a.title=r+(e.rank?" \xB7 "+t.t("awards_tags_rank",{rank:e.rank}):"")+(Number.isInteger(e.year)?" \xB7 "+e.year:""),a.setAttribute("aria-label",a.title);let o=document.createElement("span");o.className="awards-tag-logo",o.setAttribute("aria-hidden","true");let s=S[e.id];if(s&&typeof t.cdn?.url=="function"){let i=document.createElement("img");i.src=t.cdn.url(s[0],s[1]),i.alt="",i.decoding="async",o.appendChild(i)}else o.innerHTML=L[e.id]||"";let l=document.createElement("span");return l.textContent=t.t(O[e.id]),a.append(o,l),a}function u(e,a,r){if(e.shouldIgnore(a)||a.closest(".je-hidden"))return;e.removeExistingOverlay(a);let o=document.createElement("div");o.className="awards-overlay-container";for(let s of c(r))o.appendChild(g(s));e.commitOverlay(a,o)}let x={logPrefix:"[AwardsTags]",settingKey:"awardsTagsEnabled",containerClass:"awards-overlay-container",taggedAttr:"jeAwardsTagged",styleId:"je-awards-tags-css",buildCss:()=>b,position:{userKey:"awardsTagsPosition",pluginKey:"AwardsTagsPosition",fallback:"top-left"},cache:{key:"JellyfinEnhanced-awardsTagsCache",legacyPrefix:"awardsTagsCache",hotBucket:"awards",saveOnUnload:!1},pipeline:{needsFirstEpisode:!1,render(e,a,r){e.setPersistent(String(r.Id),{facts:r.Awards||null}),u(e,a,r.Awards)},renderFromCache(e,a,r){if(e.isTagged(a))return!0;let o=e.hot?.get(r)??e.getPersistent(r);return h(o)?(u(e,a,o.facts),!0):!1},renderFromServerCache(e,a,r){e.isTagged(a)||u(e,a,r.Awards)}}};t.initializeAwardsTags=function(){t.core.tagRenderer.register("awards",x).injectCss()},t.reinitializeAwardsTags=function(){t.core.tagRenderer.reinitialize("awards",x)},t.awardsTags={IDS:M,LABELS:R,resolve:c,chip:g,CSS:b},t.core.tagRenderer.registerStyles(x)}k(v());})();
})();
