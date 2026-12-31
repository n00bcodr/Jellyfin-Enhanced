(() => {
"use strict";(()=>{function A(i){let w=window.JellyfinEnhanced?.core?.sharedModules?.[i];if(!w)throw new Error(`${i} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return w}function x(i,w){return i[w]}var Z=A("features/media-tags/host");var G=x(Z,"tagRuntimeHost");var v=A("features/media-tags/pipeline/dto");var P=x(v,"isRecord"),I=x(v,"memberRecord"),q=x(v,"memberText"),y=x(v,"members");var $=x(v,"record");var J=864e5;function ee(i){return i.tagName==="IMG"}function V(i){let w="\u{1FABC} Jellyfin Enhanced: Language Tags:",h="language-overlay-container",C="language-flag",S="language-flag-partial",Y=typeof Intl.DisplayNames=="function"?new Intl.DisplayNames(["en"],{type:"language"}):null,_=new Map;function T(e){let a=_.get(e);if(a===void 0){try{a=Y?.of(e)||e.toUpperCase()}catch{a=e.toUpperCase()}_.set(e,a)}return a}function D(e,a="Audio"){if(!e)return[];let s=new Set,t=function(n){y(n).map(I).filter(function(o){return o.Type===a&&!(a==="Audio"?i.core.mediaLanguage.isSecondaryAudio(o):o.IsForced===!0)}).forEach(function(o){let l=o.Language;typeof l=="string"&&l&&!i.core.mediaLanguage.isLanguageless(l)&&s.add(JSON.stringify({name:T(l),code:l,sdh:a==="Subtitle"&&(o.IsHearingImpaired===!0||/\b(SDH|CC)\b/i.test(`${String(o.Title||"")} ${String(o.DisplayTitle||"")}`))}))})};return y(e.MediaSources).forEach(function(n){t(I(n).MediaStreams)}),t(e.MediaStreams),H(Array.from(s,n=>JSON.parse(n)))}function B(e){let a=new Set(y(e.PartialAudioLanguages)),s=y(e.SdhSubtitleLanguages);return{audio:y(e.AudioLanguages).map(t=>{let n=q(t);return{name:T(n),code:n,partial:a.has(n)}}),subtitles:y(e.SubtitleLanguages).map(t=>({code:t,sdh:s.some(n=>i.core.mediaLanguage.matchesLanguage(t,n,{requireRegion:!0}))}))}}function Q(e,a){let s=D(e,"Subtitle"),t=e.SubtitleLanguages||a.SubtitleLanguages;if(!t)return s;let n=y(e.SdhSubtitleLanguages||a.SdhSubtitleLanguages||s.filter(o=>o.sdh).map(o=>o.code));return y(t).map(o=>({code:o,sdh:n.some(l=>i.core.mediaLanguage.matchesLanguage(o,l,{requireRegion:!0}))}))}function H(e){if(!Array.isArray(e))return[];let a=[],s=new Set;for(let t of e){let n=null;if(!t)continue;if(typeof t=="string"){let l=t.toLowerCase();n={name:T(l),code:l}}else if(P(t)){let l=String(t.code||t.Code||""),d=String(t.name||t.Name||"")||null;l&&(n={name:d||T(l),code:l},t.partial&&(n.partial=!0),t.sdh&&(n.sdh=!0))}if(!n)continue;let o=`${n.code.toLowerCase()}|${(n.name||"").toLowerCase()}`;if(!s.has(o))s.add(o),a.push(n);else if(n.sdh){let l=a.find(d=>`${d.code.toLowerCase()}|${(d.name||"").toLowerCase()}`===o);l&&(l.sdh=!0)}}return a}function z(e){let a=e.code&&i.core.mediaLanguage?.localName?.(e.code)||e.name;return e.partial?`${a} (${i.t("language_tags_partial_tooltip")})`:a}function W(e){let a=i.core.mediaLanguage.priorityPolicy(),s=a.terms;if(!s.length)return e;let t=i.core.mediaLanguage.matchesLanguage,n=o=>{let l=(o.code||"").toLowerCase(),d=a.personal?o.allCodes.map(g=>j(g)):[l,l.split("-")[0],...o.allLanguages.map(g=>g.toLowerCase())],c=a.personal?[]:o.allCodes,p=-1;for(let g=0;g<s.length&&!(p!==-1&&g>=p);g++){let m=s[g];(d.includes(m)||c.some(O=>t(O,m)))&&(p=g)}return p};return e.map((o,l)=>({flag:o,i:l,rank:n(o)})).filter(o=>!a.strict||o.rank!==-1).sort((o,l)=>{let d=o.rank===-1?s.length:o.rank,c=l.rank===-1?s.length:l.rank;return d-c||o.i-l.i}).map(o=>o.flag)}function U(){let e=(t,n)=>i.currentSettings?.[t]??i.pluginConfig?.[t.charAt(0).toUpperCase()+t.slice(1)]??n,a=String(e("languageTagsStyle","flags")).trim().toLowerCase(),s=String(e("languageTagsCountBadge","off")).trim().toLowerCase();return{audio:e("languageTagsShowAudio",!0)!==!1,subtitles:e("languageTagsShowSubtitles",!1)===!0,style:a==="codes"?"codes":"flags",badge:["only","both"].includes(s)?s:"off"}}function j(e){return i.core.mediaLanguage.canonicalBase(i.core.mediaLanguage.parseLanguageTag(e)?.base??"")}function X(e){let a=i.core.mediaLanguage.resolveFlag(e);if(a!=null)return a;let s=[e.name,e.code].find(t=>t in Object.prototype);return s===void 0?a:{unrenderable:s}}function M(e,a){let s=new Map;for(let t of H(e)){let n=X(t),o=i.core.mediaLanguage.displayCode(t.code),l=i.core.mediaLanguage.parseLanguageTag(t.code),d=a==="codes"||n==null,c=d?"code:"+i.core.mediaLanguage.canonicalBase(l?.base??"")+(i.pluginConfig?.LanguageTagsMergeRegions?"":":"+(l?.region||l?.script||"")):typeof n=="object"&&n?`unrenderable:${n.unrenderable}`:n;if(!c||d&&!o)continue;let p=t.name||t.code.toUpperCase(),g=s.get(c);if(!g)s.set(c,{countryCode:n,asCode:d,code:t.code,text:o,partial:!!t.partial,sdh:!!t.sdh,allCodes:[t.code],allLanguages:[p],labels:[z({name:p,code:t.code,partial:t.partial})]});else{g.partial=g.partial&&!!t.partial,g.sdh||(g.sdh=!!t.sdh),g.allCodes.includes(t.code)||g.allCodes.push(t.code),g.allLanguages.includes(p)||g.allLanguages.push(p);let m=z({name:p,code:t.code,partial:t.partial});g.labels.includes(m)||g.labels.push(m)}}return W(Array.from(s.values()).sort((t,n)=>Number(t.partial)-Number(n.partial)))}function K(e,a=3,s=i.core.mediaLanguage.flagSrc){let t=Array.isArray(e)?{audio:e}:$(e),n=U(),o=i.core.tagHidden,l=r=>{let b=typeof r=="string"?r:P(r)?r.code??r.Code:null;return b&&j(String(b))||null},d=r=>Array.isArray(r)&&o?.any("language")?r.filter(b=>!o.hides("language",l(b))):r,c=n.audio?M(d(t.audio),n.style):[],p=n.subtitles?M(d(t.subtitles),n.style):[],g=n.audio&&n.badge!=="off"?M(t.audio,"codes").filter(r=>j(r.code)!=="zxx"):[],m=new Set(g.map(r=>j(r.code))).size,O=n.badge!=="off"&&m>=2,L=[];O&&L.push({badge:m===2?"dual":"multi"}),(!O||n.badge!=="only")&&L.push(...c),L.push(...p.map(r=>({...r,subtitle:!0})));let R=document.createElement("div");if(R.className=h,(a>0?L.slice(0,a):L).some(r=>!r.badge&&!r.asCode&&typeof r.countryCode!="string"))return R;for(let r of L){if(!r.badge&&!r.asCode&&typeof r.countryCode!="string")continue;let b=!r.badge&&r.asCode,u=document.createElement(r.badge||r.subtitle||b?"span":"img");if(u.className=r.badge?"language-count-badge language-chip":b?"language-code language-chip":r.subtitle?"language-subtitle language-chip":C,r.partial&&(u.classList.add(S),u.dataset.partial="true"),u.dataset.jeLanguage=r.badge?"countBadge":r.subtitle?"subtitles":"flag",u.tagName!=="IMG"&&(u.dataset.jeLanguageLabel=r.badge||r.text.toLowerCase()),r.badge)u.textContent=i.t(i.core.tagLayout?.VOCABULARY_KEYS.language[`${r.badge}`]??""),u.title=`${i.t("language_tags_count_tooltip",{count:m})}: ${g.flatMap(F=>F.labels).join(", ")}`;else{let F=r.labels.join(", ");u.title=`${i.t(r.subtitle?r.sdh?"language_tags_subtitles_sdh":"jellyseerr_report_issue_type_subtitles":"jellyseerr_report_issue_type_audio")}: ${F}`,u.dataset.langName=r.allLanguages.join(", ");let E=typeof r.countryCode=="string"?r.countryCode:"";if(u.dataset.lang=b?r.text.toLowerCase():E.toLowerCase(),r.subtitle){let f=document.createElement("span");f.className="language-cc",f.textContent=r.sdh?"SDH":"CC",r.sdh&&(u.dataset.jeSdh="true"),f.setAttribute("aria-hidden","true"),u.appendChild(f)}if(b)u.appendChild(document.createTextNode(r.text));else{let f=ee(u)?u:document.createElement("img");f.src=s(E),f.className=r.subtitle?C:u.className,f.alt=u.title,f.loading="lazy",f.onerror=()=>u.remove(),r.subtitle&&u.appendChild(f)}}u.tagName!=="IMG"&&u.setAttribute("role","img"),u.setAttribute("aria-label",u.title),R.appendChild(u)}return R}function k(e,a,s){if(!a||e.isTagged(a))return;e.removeExistingOverlay(a),a.style.position!=="relative"&&(a.style.position="relative");let t=i.core.tagLayout?i.core.tagLayout.resolveLayout(a).caps.language:3;e.commitOverlay(a,K(s,t))}i.core.languageTags={readSettings:U,buildGroup:K};let N={logPrefix:w,settingKey:"languageTagsEnabled",containerClass:h,taggedAttr:"jeLanguageTagged",styleId:"language-tags-styles",position:{userKey:"languageTagsPosition",pluginKey:"LanguageTagsPosition",fallback:"bottom-left"},cache:{key:"JellyfinEnhanced-languageTagsCache-v5",legacyPrefix:["JellyfinEnhanced-languageTagsCache-v4","JellyfinEnhanced-languageTagsCache-v3","JellyfinEnhanced-languageTagsCache-v2","JellyfinEnhanced-languageTagsCache","languageTagsCache"],hotBucket:"language"},buildCss(){return i.core.tagRenderer.chipBaseCss(".language-chip")+i.core.tagRenderer.chipBaseCss('.language-code:not([data-je-language="subtitles"])',!0)+`
                .${h} {
                    display: flex;
                    flex-direction: column;
                    gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    z-index: 101;
                    pointer-events: none;
                    max-height: 90%;
                    overflow: hidden;
                }
                .${C} {
                    width: calc(clamp(24px, 6vw, 32px) * var(--je-tag-scale, 1));
                    height: auto;
                    /* The shape of every flag image: its room is there before it has loaded, so the tags beside it stay where they are. */
                    aspect-ratio: auto 4 / 3;
                    border-radius: 2px;
                    box-shadow: 0 1px 3px rgba(0,0,0,0.4);
                    flex-shrink: 0;
                    object-fit: cover;
                }
                /* The host is otherwise below Jellyfin's full-card image link.
                   Its empty space remains pointer-transparent; only language
                   chips receive hover through native anchors supplied by the layout. */
                .je-tag-host:has(.${h}) { z-index: 2; }
                ${["language-chip",C,"language-link","je-tag-more"].map(e=>`:where(.${h}) > .${e}`).join(", ")} { pointer-events: auto; }
                .language-link { display: inline-flex; color: inherit; text-decoration: none; }
                .je-tag-pill[href] { pointer-events: auto; text-decoration: none; }
                .language-chip {
                    display: inline-flex; align-items: center; gap: calc(3px * var(--je-tag-scale, 1));
                    align-self: flex-start; flex-shrink: 0; width: max-content;
                    background: rgba(15,15,15,0.72); color: #fff;
                    font-family: inherit;
                }
                .language-cc { font-size: inherit; }
                .language-subtitle .language-flag { box-shadow: none; }
                /* Dub that doesn't cover every episode: dimmed, washed out and
                   dash-outlined so it reads as "incomplete" next to a full flag.
                   The dark ring keeps the white dashes (and a white flag's edge)
                   visible on light posters. */
                .${S} { opacity: 0.55; }
                img.${S} {
                    opacity: 0.55;
                    filter: saturate(0.5);
                    outline: 1px dashed rgba(255, 255, 255, 0.95);
                    outline-offset: -1px;
                    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6);
                }
                /* A dimmed flag or chip paints late (its opacity makes it a layer).
                   The chips beside one stay positioned so they still paint after
                   it, its dark ring under their edge, as when every chip had a
                   transform; without one in the group no chip needs a layer. */
                .${h}:has(.${S}) .language-chip { position: relative; }
                /* A browser without :has() drops that rule: every chip stays positioned there, as when each had a transform. */
                @supports not selector(:has(*)) { .${h} .language-chip { position: relative; } }
                .layout-mobile .${C} {
                    width: calc(clamp(20px, 5vw, 26px) * var(--je-tag-scale, 1));
                }
                .layout-mobile .${h} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                @media (max-width: 768px) {
                    .${C} {
                        width: calc(clamp(20px, 5vw, 26px) * var(--je-tag-scale, 1));
                        gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    }
                }
                @media (max-width: 480px) {
                    .${C} {
                        width: calc(clamp(16px, 4vw, 20px) * var(--je-tag-scale, 1));
                    }
                    .${h} {
                        gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    }
                }
            `},pipeline:{needsFirstEpisode:!0,render(e,a,s,t){if(e.shouldIgnore(a)||e.isTagged(a)||a.closest(".je-hidden"))return;let n=String(s.Id),o=$(e.hot?.get(n));if(typeof o.timestamp=="number"&&Date.now()-o.timestamp<e.cacheTtl){o.value&&k(e,a,o.value);return}let l=s.Type==="Series"||s.Type==="Season",d=l&&!s.AudioLanguages?t.firstEpisode:s;if(!d)return;let c=s.AudioLanguages?B(s):{audio:D(d),subtitles:Q(d,s)};if(l&&!s.FirstEpisode&&!c.audio.length&&!c.subtitles.length)return;let p=Date.now()-(l?Math.max(0,e.cacheTtl-J):0);e.setPersistent(n,{...c,timestamp:p}),e.hot?.set(n,{value:c,timestamp:p}),k(e,a,c)},renderFromCache(e,a,s){if(e.isTagged(a)||e.shouldIgnore(a)||a.closest(".je-hidden"))return!0;let n=e.hot?.get(s)||e.getPersistent(s);if(n){let o=$(n),l=Array.isArray(n)?n:o.value||o.languages||n;if(l&&!Array.isArray(l))return k(e,a,l),!0}return!1},renderFromServerCache(e,a,s){e.isTagged(a)||e.shouldIgnore(a)||k(e,a,B(s))}}};i.initializeLanguageTags=function(){i.core.tagRenderer.register("language",N)},i.reinitializeLanguageTags=function(){i.core.tagRenderer.reinitialize("language",N)},i.core.tagRenderer.registerStyles(N)}V(G());})();
})();
