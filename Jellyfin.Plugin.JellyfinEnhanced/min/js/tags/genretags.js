(() => {
"use strict";(()=>{function h(t){let n=window.JellyfinEnhanced?.core?.sharedModules?.[t];if(!n)throw new Error(`${t} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return n}function u(t,n){return t[n]}var R=h("features/media-tags/host");var C=u(R,"tagRuntimeHost");var b=h("features/media-tags/pipeline/dto");var O=u(b,"memberText"),g=u(b,"members");var T=u(b,"record");function P(){for(let t=document.body.firstElementChild;t;t=t.nextElementSibling)if(t.classList.contains("videoPlayerContainer"))return!0;return!1}var w={genreIconMap:{default:"theaters",action:"sports_martial_arts",adventure:"explore",animation:"animation",comedy:"mood",crime:"local_police",documentary:"article",drama:"theater_comedy",family:"family_restroom",fantasy:"auto_awesome",history:"history_edu",horror:"skull",music:"music_note",mystery:"psychology_alt",romance:"favorite","science fiction":"science","sci-fi":"science","tv movie":"tv",thriller:"psychology",war:"military_tech",western:"landscape",superhero:"domino_mask",musical:"music_video",biography:"menu_book",sport:"sports_soccer","game-show":"quiz","reality-tv":"live_tv","action & adventure":"sports_martial_arts","sci-fi & fantasy":"science","war & politics":"military_tech",aventure:"explore",com\u00E9die:"mood",drame:"theater_comedy",fantastique:"auto_awesome",histoire:"history_edu",horreur:"skull",musique:"music_note",myst\u00E8re:"psychology_alt","science-fiction":"science",t\u00E9l\u00E9film:"tv",guerre:"military_tech","com\xE9die musicale":"music_video",biographie:"menu_book",familial:"family_restroom",historique:"history_edu","jeu-concours":"quiz","t\xE9l\xE9-r\xE9alit\xE9":"live_tv",acci\u00F3n:"sports_martial_arts",aventura:"explore",animaci\u00F3n:"animation",comedia:"mood",crimen:"local_police",documental:"article",familiar:"family_restroom",fantas\u00EDa:"auto_awesome",historia:"history_edu",terror:"skull",m\u00FAsica:"music_note",misterio:"psychology_alt","ciencia ficci\xF3n":"science","pel\xEDcula de tv":"tv",suspense:"psychology",b\u00E9lica:"military_tech",superh\u00E9roes:"domino_mask",biograf\u00EDa:"menu_book",deporte:"sports_soccer",concurso:"quiz",telerrealidad:"live_tv",abenteuer:"explore",kom\u00F6die:"mood",krimi:"local_police",dokumentarfilm:"article",familienfilm:"family_restroom",geschichte:"history_edu",kriegsfilm:"military_tech",musikfilm:"music_video",liebesfilm:"favorite",fernsehfilm:"tv",spielshow:"quiz",azione:"sports_martial_arts",avventura:"explore",animazione:"animation",commedia:"mood",crimine:"local_police",documentario:"article",drammatico:"theater_comedy",famiglia:"family_restroom",fantastico:"auto_awesome",storico:"history_edu",orrore:"skull",musica:"music_note",mistero:"psychology_alt",romantico:"favorite",fantascienza:"science","film per la tv":"tv",guerra:"military_tech",biografico:"menu_book",sportivo:"sports_soccer","game show":"quiz","reality tv":"live_tv",eventyr:"explore",komedie:"mood",dokumentar:"article",familie:"family_restroom",historie:"history_edu",gyser:"skull",musik:"music_note",mysterie:"psychology_alt",romantik:"favorite",krig:"military_tech","tv-film":"tv",spilshow:"quiz",\u00E4ventyr:"explore",komedi:"mood",brott:"local_police",dokument\u00E4r:"article",familj:"family_restroom",skr\u00E4ck:"skull",mysterium:"psychology_alt",krigs:"military_tech",spelshow:"quiz",akci\u00F3:"sports_martial_arts",kaland:"explore",anim\u00E1ci\u00F3s:"animation",v\u00EDgj\u00E1t\u00E9k:"mood",b\u0171n\u00FCgyi:"local_police",dokumentum:"article",dr\u00E1ma:"theater_comedy",csal\u00E1di:"family_restroom",t\u00F6rt\u00E9nelmi:"history_edu",zenei:"music_note",misztikus:"psychology_alt",romantikus:"favorite","tv film":"tv",h\u00E1bor\u00FAs:"military_tech",\u00E9letrajzi:"menu_book",j\u00E1t\u00E9kshow:"quiz","val\xF3s\xE1g-tv":"live_tv",\u0431\u043E\u0435\u0432\u0438\u043A:"sports_martial_arts",\u043F\u0440\u0438\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F:"explore",\u043C\u0443\u043B\u044C\u0442\u0444\u0438\u043B\u044C\u043C:"animation",\u043A\u043E\u043C\u0435\u0434\u0438\u044F:"mood",\u043A\u0440\u0438\u043C\u0438\u043D\u0430\u043B:"local_police",\u0434\u043E\u043A\u0443\u043C\u0435\u043D\u0442\u0430\u043B\u044C\u043D\u044B\u0439:"article",\u0434\u0440\u0430\u043C\u0430:"theater_comedy",\u0441\u0435\u043C\u0435\u0439\u043D\u044B\u0439:"family_restroom",\u0444\u044D\u043D\u0442\u0435\u0437\u0438:"auto_awesome",\u0438\u0441\u0442\u043E\u0440\u0438\u044F:"history_edu",\u0443\u0436\u0430\u0441\u044B:"skull",\u043C\u0443\u0437\u044B\u043A\u0430:"music_note",\u0434\u0435\u0442\u0435\u043A\u0442\u0438\u0432:"psychology_alt",\u043C\u0435\u043B\u043E\u0434\u0440\u0430\u043C\u0430:"favorite",\u0444\u0430\u043D\u0442\u0430\u0441\u0442\u0438\u043A\u0430:"science","\u043D\u0444 \u0438 \u0444\u044D\u043D\u0442\u0435\u0437\u0438":"science","\u0442\u0435\u043B\u0435\u0432\u0438\u0437\u0438\u043E\u043D\u043D\u044B\u0439 \u0444\u0438\u043B\u044C\u043C":"tv",\u0442\u0440\u0438\u043B\u043B\u0435\u0440:"psychology",\u0432\u043E\u0435\u043D\u043D\u044B\u0439:"military_tech",\u0432\u0435\u0441\u0442\u0435\u0440\u043D:"landscape","\u0440\u0435\u0430\u043B\u0438\u0442\u0438-\u0448\u043E\u0443":"live_tv",actie:"sports_martial_arts",avontuur:"explore",animatie:"animation",misdaad:"local_police",documentaire:"article",fantasie:"auto_awesome",historisch:"history_edu",muziek:"music_note",romantiek:"favorite",sciencefiction:"science",oorlog:"military_tech",biografie:"menu_book"},genreLabelOfIcon:{sports_martial_arts:"action",explore:"adventure",animation:"animation",mood:"comedy",local_police:"crime",article:"documentary",theater_comedy:"drama",family_restroom:"family",auto_awesome:"fantasy",history_edu:"history",skull:"horror",music_note:"music",psychology_alt:"mystery",favorite:"romance",science:"science fiction",tv:"tv movie",psychology:"thriller",military_tech:"war",landscape:"western",domino_mask:"superhero",music_video:"musical",menu_book:"biography",sports_soccer:"sport",quiz:"game-show",live_tv:"reality-tv"},genreOtherLabel:"other"},_=w.genreIconMap,j=w.genreLabelOfIcon,S=w.genreOtherLabel;var I=(t,n)=>Object.prototype.hasOwnProperty.call(t,n);function z(t){let n="\u{1FABC} Jellyfin Enhanced: Genre Tags:",m="genre-overlay-container",a="genre-tag";function f(e){return _[e.toLowerCase()]||_.default||"theaters"}function k(e){return(typeof e=="string"&&I(j,e)?j[e]:void 0)??S}function E(){let e=t.core.tagLayout?.resolveLayout(null).caps.genre;return e===void 0||e>0&&e<=3}function y(e,r,i){if(!r)return;e.removeExistingOverlay(r),r.style.position!=="relative"&&(r.style.position="relative");let o=document.createElement("div");o.className=m,i.forEach(function(p){let s=O(p),c=f(s),l=document.createElement("div");l.className=a,l.title=s,l.dataset.jeGenre=k(c);let d=document.createElement("span");d.className="je-msym-outlined",d.setAttribute("aria-hidden","true"),d.setAttribute("translate","no"),d.textContent=c,l.appendChild(d);let x=document.createElement("span");x.className="genre-text",x.textContent=s,l.appendChild(x),o.appendChild(l)}),e.commitOverlay(r,o)}let v={logPrefix:n,settingKey:"genreTagsEnabled",containerClass:m,taggedAttr:"jeGenreTagged",styleId:"genre-tags-styles",position:{userKey:"genreTagsPosition",pluginKey:"GenreTagsPosition",fallback:"top-right"},cache:{key:"JellyfinEnhanced-genreTagsCache-v2",legacyPrefix:["JellyfinEnhanced-genreTagsCache","genreTagsCache"],hotBucket:"genre"},ignoreSelectors:[".je-hidden","#itemDetailPage .infoWrapper","#itemDetailPage #castCollapsible","#indexPage .verticalSection.MyMedia",".formDialog","#itemDetailPage .chapterCardImageContainer","#pluginsPage, #pluginCatalogPage, #devicesPage, #mediaLibraryPage"],searchPageIgnoreSelector:"#searchPage",shouldIgnore(e,r){return P()?!0:r(e)},buildCss(){return`
                .je-msym-outlined {
                    font-family: 'JE Material Symbols Outlined';
                    font-weight: normal;
                    font-style: normal;
                    font-size: calc(24px * var(--je-tag-scale, 1));
                    line-height: 1;
                    letter-spacing: normal;
                    text-transform: none;
                    display: inline-block;
                    /* The glyph's own width. Until the font is there the box is as
                       wide as the glyph's name, and every tag moved when it came. */
                    width: 1em;
                    overflow: hidden;
                    white-space: nowrap;
                    word-wrap: normal;
                    direction: ltr;
                    -webkit-font-feature-settings: 'liga';
                    -webkit-font-smoothing: antialiased;
                }
                /* The font is there (layout/fonts-refit.ts): nothing to clip. */
                html[data-je-glyphs~="outlined"] .je-tag-host .je-msym-outlined,
                html[data-je-glyphs~="outlined"] .je-tag-caption .je-msym-outlined { overflow: visible; }

                .${m} {
                    display: flex;
                    flex-direction: column;
                    gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                    align-items: flex-end;
                    z-index: 101;
                    pointer-events: none;
                    max-height: 90%;
                    overflow: visible;
                }
                .${a} {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    height: calc(clamp(22px, 4.5vw, 30px) * var(--je-tag-scale, 1));
                    width: calc(clamp(22px, 4.5vw, 30px) * var(--je-tag-scale, 1));
                    border-radius: 50%;
                    box-shadow: 0 1px 4px rgba(0,0,0,0.4);
                    overflow: visible;
                    background-color: rgba(10, 10, 10, 0.8);
                    color: #E0E0E0;
                    border: 1px solid rgba(255, 255, 255, 0.2);
                    flex-shrink: 0;
                    contain: style;
                    position: relative;
                }
                .${a} .je-msym-outlined {
                    font-size: calc(clamp(1em, 2.8vw, 1.4em) * var(--je-tag-scale, 1));
                    line-height: 1;
                }
                .${a} .genre-text {
                    /* Absolutely positioned label = no layout reflow when shown/hidden.
                       Appears beside the icon on hover via opacity (GPU-composited).
                       Direction depends on the slot (layout stylesheet): icons on the
                       right \u2192 label floats left, on the left \u2192 floats right. */
                    position: absolute;
                    right: calc(100% + 4px);
                    top: 50%;
                    transform: translateY(-50%);
                    white-space: nowrap;
                    font-size: calc(clamp(9px, 1.7vw, 11px) * var(--je-tag-scale, 1));
                    font-weight: 500;
                    text-transform: capitalize;
                    background: rgba(10, 10, 10, 0.85);
                    color: #E0E0E0;
                    padding: calc(2px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1));
                    border-radius: 4px;
                    box-sizing: border-box;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    opacity: 0;
                    pointer-events: none;
                    transition: opacity 0.12s ease;
                }
                /* Bounded when the card is revealed (core/tag-layout.js fitReveal): no room left beside the icon. */
                .${a} .genre-text[data-je-genre-fit="hidden"] { display: none; }
                .card:hover .${a} .genre-text,
                .je-tag-reveal .${a} .genre-text {
                    opacity: 1;
                }
                /* Not before it is bounded: a card that scrolls past a still pointer is hovered, not revealed. */
                .card:hover .je-tag-host:not([data-je-genre-bound]) > .je-tag-slot:not([data-je-slot="hover"]) .${a} .genre-text { opacity: 0; }
                .layout-mobile .${m} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                .layout-mobile .${a} {
                    height: calc(clamp(20px, 4vw, 26px) * var(--je-tag-scale, 1));
                    min-width: calc(clamp(20px, 4vw, 26px) * var(--je-tag-scale, 1));
                }
                .layout-mobile .${a} .je-msym-outlined {
                    font-size: calc(clamp(0.95em, 2.4vw, 1.25em) * var(--je-tag-scale, 1));
                }
                @media (max-width: 768px) {
                    .${m} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    .${a} {
                        height: calc(clamp(21px, 4vw, 26px) * var(--je-tag-scale, 1));
                        min-width: calc(clamp(21px, 4vw, 26px) * var(--je-tag-scale, 1));
                    }
                }
                @media (max-width: 480px) {
                    .${m} { gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); max-height: 85%; }
                    .${a} {
                        height: calc(clamp(20px, 3.6vw, 24px) * var(--je-tag-scale, 1));
                        min-width: calc(clamp(20px, 3.6vw, 24px) * var(--je-tag-scale, 1));
                        box-shadow: 0 1px 3px rgba(0,0,0,0.4);
                    }
                    .${a} .je-msym-outlined {
                        font-size: calc(clamp(0.85em, 2.2vw, 1.1em) * var(--je-tag-scale, 1));
                    }
                }
            `},pipeline:{needsFirstEpisode:!0,needsParentSeries:e=>e.Type==="Season"&&!(Array.isArray(e.Genres)&&e.Genres.length>0),render(e,r,i,o){if(e.isTagged(r)||e.shouldIgnore(r))return;let p=g(i.Genres),s=g(o.parentSeries?.Genres),c=g(o.firstEpisode?.Genres),l=p.length?p:s.length?s:c,d=i.Id;d&&e.setPersistent(String(d),{genres:l.slice(),full:!0,timestamp:Date.now()}),y(e,r,l)},renderFromCache(e,r,i){if(e.isTagged(r)||e.shouldIgnore(r))return!0;let o=e.hot?.get(i)||e.getPersistent(i);if(o){let p=T(o),s=Array.isArray(o)?o:p.genres;if(Array.isArray(s)){let c=s;return c.length>=3&&!p.full&&!E()?!1:(c.length&&y(e,r,c),!0)}}return!1},renderFromServerCache(e,r,i){if(e.isTagged(r)||e.shouldIgnore(r))return;let o=g(i.Genres);o.length>0&&y(e,r,o)}}};t.genreTags={iconFor:f,labelFor:e=>k(f(String(e)))},t.initializeGenreTags=function(){t.core.tagRenderer.register("genre",v),console.log(`${n} Initialized successfully.`)},t.reinitializeGenreTags=function(){t.core.tagRenderer.reinitialize("genre",v)},t.core.tagRenderer.registerStyles(v)}z(C());})();
})();
