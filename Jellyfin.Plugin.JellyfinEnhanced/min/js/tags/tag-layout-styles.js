(() => {
"use strict";(()=>{function q(s){let a=window.JellyfinEnhanced?.core?.sharedModules?.[s];if(!a)throw new Error(`${s} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);return a}function _(s,a){return s[a]}var B=q("features/media-tags/host");var H=_(B,"tagRuntimeHost");var X=[".quality-overlay-label",".rating-tag",".age-rating-tag",".status-tag",".awards-tag",".je-logo-chip",".custom-tag",".language-chip"],b=[...X,".genre-tag"],E=[...b,".language-flag",".awards-link",".language-link",".je-tag-more"],F=E.map(s=>`:where(${s})`);function N(s){let a=(r,o,I="")=>o.map(G=>`${r}${G}${I}`).join(", "),n=":where([data-je-group])",k=":is(:is(.card, .listItem):is(:hover, :focus-within), .je-tag-reveal)",A="body.je-tags-hide-on-hover .card:hover",R=':is(.je-mtp, .je-tie-side)[data-je-hide-on-hover="true"] .je-tag-reveal',e=".je-tag-host > .je-tag-slot",t=r=>`.je-tag-host[data-je-layout="${r}"] > .je-tag-slot`,m=".cardScalable:has(.countIndicator, .playedIndicator) > .je-tag-host",p="@supports not selector(:has(*))",d=".cardScalable > .je-tag-host",j=r=>`max(${r} + clamp(20px, 3vw, 30px) * var(--je-tag-scale, 1), 2em + 2px)`,C="max(clamp(20px, 3vw, 30px), 2em - 2px)",L=`${e}:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"])`,v=`:is([data-je-group="rating"], [data-je-group="ageRating"], [data-je-group="status"])${n}`,h=r=>`.je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="${r}"] > ${v}`,l='.je-tag-host[data-je-layout="corners"][data-je-edge] > .je-tag-slot',O=`border-top-color: transparent !important; --je-flush-clip-top: -1px;
                --je-flush-ring-top: 0px; --je-flush-ring-content: ''; --je-tag-ring-outline: transparent;
                border-top-left-radius: 0; border-top-right-radius: 0;`,S='.je-tag-host[data-je-layout="corners"][data-je-edge="flush"] > .je-tag-slot',x=".je-tag-host[data-je-flow]:not([data-je-live])",c=`${x} > .je-tag-slot`,$=`${c}:is([data-je-slot="bl"], [data-je-slot="br"])`,z=12,w="var(--je-snap-x, 0px)",g="var(--je-snap-y, 0px)",i=":is(.awards-link, .language-link)",u=[".awards-tag",".language-chip"],P=[".je-tag-fit-text",".custom-tag-text",".rating-text"],M=[".rating-tag",".quality-overlay-label",".age-rating-tag",".status-tag"],f=`:is(${e}[data-je-slot="poster"], ${e}[data-je-slot="corner"], .je-tag-host[data-je-layout="minimal"] > .je-tag-slot[data-je-slot="top"])`,y=(r,o="")=>[a(`${r} [data-je-group][data-je-group] > `,b,o),a(`${r} [data-je-group] > ${i} > `,u,o),`${r} .je-tag-more.je-tag-more.je-tag-more${o}`].join(", ");function T(r=""){let o=r?`${r} ${S}`:S;return`
            /* Flush removes the visible edge seam while preserving the chip's
               border-box metrics. Clip only the touching sides of its shadow;
               the inward sides keep the group's original border and shadow.
               The touching sides leave 1px, which the host clips at the card's
               edge: a cut between two pixels would fade the chip's last one. */
            ${y(o)} {
                --je-flush-clip-top: -12px; --je-flush-clip-right: -12px;
                --je-flush-clip-bottom: -12px; --je-flush-clip-left: -12px;
                clip-path: inset(var(--je-flush-clip-top) var(--je-flush-clip-right) var(--je-flush-clip-bottom) var(--je-flush-clip-left));
            }
            /* A genre's name floats beside its chip, inside this clip: only the touching sides may cut. */
            ${o} .genre-overlay-container[data-je-group] > .genre-tag {
                --je-flush-clip-top: -100vw; --je-flush-clip-right: -100vw;
                --je-flush-clip-bottom: -100vw; --je-flush-clip-left: -100vw;
            }
            ${y(`${o}:is([data-je-slot="tl"], [data-je-slot="bl"], [data-je-slot="ml"])`)} {
                border-left-color: transparent !important; --je-flush-clip-left: -1px;
                --je-flush-ring-left: 0px; --je-flush-ring-content: ''; --je-tag-ring-outline: transparent;
                border-top-left-radius: 0; border-bottom-left-radius: 0;
            }
            ${y(`${o}:is([data-je-slot="tr"], [data-je-slot="br"], [data-je-slot="mr"])`)} {
                border-right-color: transparent !important; --je-flush-clip-right: -1px;
                --je-flush-ring-right: 0px; --je-flush-ring-content: ''; --je-tag-ring-outline: transparent;
                border-top-right-radius: 0; border-bottom-right-radius: 0;
            }
            ${y(`${o}[data-je-slot="tc"]`,"[data-je-flush-top]")},
            ${a(`${o}[data-je-slot="tc"] ${i}[data-je-flush-top] > `,u)},
            ${o}:is([data-je-slot="tl"], [data-je-slot="tr"]) > .je-tag-more:only-child { ${O} }
            ${a(`${o}:is([data-je-slot="tl"], [data-je-slot="tr"]):not(.cardScalable:has(.countIndicator, .playedIndicator) > .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"], .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"]) > [data-je-group]:first-child > `,b,":first-child")},
            ${a(`${o}:is([data-je-slot="tl"], [data-je-slot="tr"]):not(.cardScalable:has(.countIndicator, .playedIndicator) > .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"], .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"]) > [data-je-group]:first-child > ${i}:first-child > `,u)} { ${O} }
            ${p} {
                ${a(`${o}:is([data-je-slot="tl"], [data-je-slot="tr"]):not(${d}[data-je-indicator-gap] > [data-je-slot="tr"], .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"]) > [data-je-group]:first-child > `,b,":first-child")},
                ${a(`${o}:is([data-je-slot="tl"], [data-je-slot="tr"]):not(${d}[data-je-indicator-gap] > [data-je-slot="tr"], .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > [data-je-slot="tr"]) > [data-je-group]:first-child > ${i}:first-child > `,u)} { ${O} }
            }
            ${a(`${o}:is([data-je-slot="bl"], [data-je-slot="br"]) > [data-je-group]:first-child > `,b,":last-child")},
            ${a(`${o}:is([data-je-slot="bl"], [data-je-slot="br"]) > [data-je-group]:first-child > ${i}:last-child > `,u)},
            ${y(`${o}[data-je-slot="bc"]`,"[data-je-flush-bottom]")},
            ${a(`${o}[data-je-slot="bc"] ${i}[data-je-flush-bottom] > `,u)},
            ${o}:is([data-je-slot="bl"], [data-je-slot="br"]) > .je-tag-more:only-child {
                border-bottom-color: transparent !important; --je-flush-clip-bottom: -1px;
                --je-flush-ring-bottom: 0px; --je-flush-ring-content: ''; --je-tag-ring-outline: transparent;
                border-bottom-left-radius: 0; border-bottom-right-radius: 0;
            }
            /* Ringed chips keep their inner -1px outline off an edge. At an
               edge, paint the same inner ring with independent border sides;
               the chip's background, box metrics and outer shadow stay intact. */
            ${a(`${o} `,[".rating-tag",".awards-tag",".language-chip"])} { position: relative; }
            ${a(`${o} `,[".rating-tag",".awards-tag",".language-chip"],"::after")} {
                content: var(--je-flush-ring-content, none);
                position: absolute; inset: 0; box-sizing: border-box;
                border-radius: inherit; pointer-events: none;
                border: 1px solid var(--je-tag-ring-color, transparent);
                border-width: var(--je-flush-ring-top, 1px) var(--je-flush-ring-right, 1px) var(--je-flush-ring-bottom, 1px) var(--je-flush-ring-left, 1px);
            }
        `}function D(){let r=Array.from({length:z},(o,I)=>`${$} > :nth-child(${I+1})${n} { grid-row: ${z-I}; }`).join(`
            `);return`
            ${x} {
                display: grid;
                grid-template: minmax(0, 1fr) / minmax(0, 1fr);
                container-type: size;
            }
            ${c} {
                position: static;
                grid-area: 1 / 1;
                min-width: 0; min-height: 0;
            }
            ${c} > [data-je-group] { position: static; }

            /* corners: the inset the four stacks had, as a margin */
            ${c}:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"]) {
                margin: var(--je-edge, 6px);
            }
            .cardScalable:has(.countIndicator, .playedIndicator) > ${x}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"],
            .cardIndicators ~ ${x}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] {
                margin-top: ${j("var(--je-edge, 6px)")};
            }
            ${p} {
                ${d}[data-je-flow]:not([data-je-live])[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"],
                .cardIndicators ~ ${x}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] {
                    margin-top: ${j("var(--je-edge, 6px)")};
                }
            }
            ${$} {
                display: grid;
                grid-template-rows: repeat(${z}, auto);
                grid-template-columns: minmax(0, 1fr);
                align-content: end;
                row-gap: 0;
            }
            ${c}[data-je-slot="bl"] { justify-items: start; }
            ${c}[data-je-slot="br"] { justify-items: end; }
            ${$} > ${n} { margin-top: calc(calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)) + ${g}); }
            ${r}
            /* 90% (85% on phones) of the image, as the corner rules above work out to. */
            ${$} > :is(.quality-overlay-container, .language-overlay-container, .genre-overlay-container)${n} { max-height: 90cqh; }
            @media (max-width: 480px) {
                ${$} > :is(.quality-overlay-container, .genre-overlay-container)${n} { max-height: 85cqh; }
            }

            /* bands: the top band from the top edge, the bottom band from the bottom */
            ${c}[data-je-slot="top"] { align-self: start; }
            ${c}[data-je-slot="bottom"] { align-self: end; }
            /* caption: the small poster stack in its corner */
            ${c}[data-je-slot="poster"] { justify-self: start; align-self: start; margin: 6px; }

            /* A genre icon is positioned to hold its floating name. A resting card shows no name
               (it was there at opacity 0): the icon holds nothing, and the name is left out until
               the pointer brings the card back to the positioned layout. */
            ${x} .genre-tag { position: static; }
            ${x} .genre-tag > .genre-text { display: none; }
            /* The first style pass of a card going live: a name that was not rendered fades in from here. */
            .je-tag-host.je-tag-host[data-je-live="in"] .genre-tag > .genre-text { opacity: 0; }
            /* The same clip (it also trims the chips' shadows at the group's edge) without a scroll container. */
            ${x} :is(.quality-overlay-container, .language-overlay-container)${n} { overflow: clip; }
        `}function U(){let r=`
            /* Positions are physical, as on native posters: "Top left" is top left on a right-to-left page too.
               The host lays out left to right; each chip's text keeps its own direction (first strong letter). */
            .je-tag-host { direction: ltr; }
            ${a(`${e} [data-je-group] > `,E)} { unicode-bidi: plaintext; }
            ${e} {
                position: absolute;
                display: flex;
                gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                box-sizing: border-box;
                pointer-events: none;
                transition: opacity 0.15s ease;
            }
            ${e} > [data-je-group] {
                position: relative;
                flex-shrink: 0;
                top: auto; right: auto; bottom: auto; left: auto;
                /* No margin of its own: only the whole-pixel nudge, which is 0 until the controller sets it. */
                margin: ${g} calc(0px - ${w}) calc(0px - ${g}) ${w};
            }

            /* corners: one stack per corner, first priority at the corner edge */
            ${e}[data-je-slot="tl"], ${e}[data-je-slot="tr"],
            ${e}[data-je-slot="bl"], ${e}[data-je-slot="br"] {
                inset: 6px;
                flex-direction: column;
            }
            ${e}[data-je-slot="tl"] { align-items: flex-start; }
            ${e}[data-je-slot="tr"] { align-items: flex-end; }
            ${e}[data-je-slot="bl"] { flex-direction: column-reverse; align-items: flex-start; }
            ${e}[data-je-slot="br"] { flex-direction: column-reverse; align-items: flex-end; }
            ${e}:is([data-je-slot="tl"], [data-je-slot="bl"]) > [data-je-group] { align-items: flex-start; }
            ${e}:is([data-je-slot="tr"], [data-je-slot="br"]) > [data-je-group] { align-items: flex-end; }
            /* The containers' own width limits were written against the whole card.
               In a slot that 100% is the slot: a corner slot, inset 6px, is the old
               limit (narrow cards clip chips exactly where they always did), and a
               slot sized to its chips must never be 12px narrower than they are. */
            ${e} > :is(.quality-overlay-container, .rating-overlay-container, .age-rating-overlay-container, .status-overlay-container, .logo-overlay-container)${n} {
                max-width: 100%;
            }
            ${L} > :is(.quality-overlay-container, .language-overlay-container, .genre-overlay-container)${n} {
                max-height: calc(90% + 10.8px);
            }
            @media (max-width: 480px) {
                ${L} > :is(.quality-overlay-container, .genre-overlay-container)${n} { max-height: calc(85% + 10.2px); }
            }
            /* Centre anchors only: leave the original four corner rules untouched.
               Measured reserves keep rows between corner stacks and columns
               between the top and bottom stacks, even on episode thumbnails. */
            ${t("corners")}:is([data-je-slot="tc"], [data-je-slot="bc"], [data-je-slot="c"]) {
                left: 50%; transform: translateX(-50%);
                width: max(0px, calc(100% - 2 * var(--je-anchor-reserve, 6px)));
                max-height: calc(100% / 3);
                overflow: hidden;
                flex-direction: row; flex-wrap: wrap;
                justify-content: center; align-items: center; align-content: center;
                gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
            }
            ${t("corners")}[data-je-slot="tc"] { top: var(--je-anchor-top, 6px); }
            ${t("corners")}[data-je-slot="bc"] { bottom: var(--je-anchor-bottom, 6px); }
            ${t("corners")}[data-je-slot="c"] { top: 50%; transform: translate(-50%, -50%); max-width: calc(100% - 12px); }
            ${t("corners")}:is([data-je-slot="tc"], [data-je-slot="bc"], [data-je-slot="c"]) > [data-je-group] { display: contents; }
            ${t("corners")}:is([data-je-slot="ml"], [data-je-slot="mr"]) {
                top: calc(50% + var(--je-anchor-shift, 0px)); transform: translateY(-50%);
                max-height: max(0px, calc(100% - 2 * var(--je-anchor-reserve, 6px)));
                max-width: var(--je-anchor-width, calc(100% - 12px));
                /* Fitting hides excess chips explicitly; hover names must be
                   able to extend from the icon toward the card's centre. */
                flex-direction: column; overflow: visible;
            }
            ${t("corners")}[data-je-slot="ml"] { left: 6px; align-items: flex-start; }
            ${t("corners")}[data-je-slot="mr"] { right: 6px; align-items: flex-end; }
            ${t("corners")}[data-je-slot="ml"] > [data-je-group] { align-items: flex-start; }
            ${t("corners")}[data-je-slot="mr"] > [data-je-group] { align-items: flex-end; }
            ${t("corners")}:is([data-je-slot="ml"], [data-je-slot="mr"]) > [data-je-group] { display: contents; }
            /* Measure intrinsic chip widths before constraining the first label. */
            ${a(`${t("corners")}:is([data-je-slot="tc"], [data-je-slot="bc"], [data-je-slot="ml"], [data-je-slot="mr"], [data-je-slot="c"]) > [data-je-group] > `,F)} { max-width: none; box-sizing: border-box; flex-shrink: 0; }

            ${t("corners")}:is([data-je-slot="ml"], [data-je-slot="mr"]) .genre-text {
                box-sizing: border-box;
                max-width: max(0px, calc(var(--je-anchor-width, 0px) - 100% - 6px));
                overflow: hidden; text-overflow: ellipsis;
            }
            ${t("corners")} > [data-je-group] > [data-je-fit-width] {
                max-width: var(--je-chip-fit-width); min-width: 0;
                overflow: visible;
            }
            /* Truncate only the shrinking label, retaining flex height and
               icon alignment as measured before the constraint was applied. */
            ${a(`${t("corners")} [data-je-fit-width] `,P)},
            ${t("corners")} [data-je-fit-width].awards-tag > span:last-child {
                display: block; min-width: 0;
                overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
            }

            /* A link is transparent to chip sizing and paint: clip the label,
               not the rounded chip or its inward border/ring/shadow. */
            ${t("corners")} > [data-je-group] > ${i}[data-je-fit-width] {
                display: inline-flex; overflow: visible;
            }
            ${a(`${t("corners")} ${i}[data-je-fit-width] > `,u)} {
                max-width: var(--je-chip-fit-width); min-width: 0; box-sizing: border-box;
            }
            ${t("corners")} ${i}[data-je-fit-width] > .awards-tag > span:last-child,
            ${t("corners")} ${i}[data-je-fit-width] > .language-chip > .je-tag-fit-text {
                min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
            }
            /* A stack chip wider than the card keeps its whole box at the slot's
               inset and ellipsizes its label the same way. */
            ${f} > [data-je-group] > [data-je-fit-width],
            ${a(`${f} ${i}[data-je-fit-width] > `,u)} {
                max-width: var(--je-chip-fit-width); min-width: 0; box-sizing: border-box;
            }
            ${f} > [data-je-group] > [data-je-fit-width] { overflow: visible; }
            ${f} > [data-je-group] > ${i}[data-je-fit-width] { display: inline-flex; }
            ${a(`${f} [data-je-fit-width] `,P)},
            ${f} [data-je-fit-width].awards-tag > span:last-child,
            ${f} ${i}[data-je-fit-width] > .awards-tag > span:last-child {
                display: block; min-width: 0;
                overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
            }

            /* Jellyfin's played / unplayed-count indicator sits top-right; a card
               with a group set to top-right moves that stack below it. */
            ${m}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"],
            .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] {
                top: ${j("6px")};
            }
            ${p} {
                ${d}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"],
                .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] {
                    top: ${j("6px")};
                }
            }
            /* Settings saved before layouts (data-je-legacy) keep the original
               web geometry: only a container set to exactly top-right clears the
               indicator, each one sitting at least the offset down or right below
               the container before it, whichever is lower. --je-indicator-before
               is how far down the slot a container would sit without the margin:
               0 for the first, measured by the fitting pass for the others (until
               then they just follow the one before, as they do once measured
               whenever that one already cleared the indicator), ... */
            .je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > [data-je-indicator-gap]:not(:first-child) {
                --je-indicator-before: 9999px;
            }
            ${m}[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > [data-je-indicator-gap],
            .cardIndicators ~ .je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > [data-je-indicator-gap] {
                margin-top: calc(max(0px, ${C} - var(--je-indicator-before, 0px)) + ${g});
            }
            ${p} {
                ${d}[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > [data-je-indicator-gap],
                .cardIndicators ~ .je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > [data-je-indicator-gap] {
                    margin-top: calc(max(0px, ${C} - var(--je-indicator-before, 0px)) + ${g});
                }
            }
            /* ... and on phones the rating, age rating and status containers sit
               4px from the card edges instead of 6px. */
            @media (max-width: 480px) {
                ${h("tl")} { margin-left: calc(-2px + ${w}); }
                ${h("bl")} { margin-left: calc(-2px + ${w}); }
                ${h("tr")} { margin-right: calc(-2px - ${w}); }
                ${h("br")} { margin-right: calc(-2px - ${w}); }
                ${h("tl")}:first-child, ${h("tr")}:first-child { margin-top: calc(-2px + ${g}); }
                ${h("bl")}:first-child, ${h("br")}:first-child { margin-bottom: calc(-2px - ${g}); }
                ${m}[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > ${v}[data-je-indicator-gap],
                .cardIndicators ~ .je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > ${v}[data-je-indicator-gap] {
                    margin-top: calc(max(0px, ${C} - 2px - var(--je-indicator-before, 0px)) + ${g});
                }
                ${p} {
                    ${d}[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > ${v}[data-je-indicator-gap],
                    .cardIndicators ~ .je-tag-host[data-je-legacy] > .je-tag-slot[data-je-slot="tr"] > ${v}[data-je-indicator-gap] {
                        margin-top: calc(max(0px, ${C} - 2px - var(--je-indicator-before, 0px)) + ${g});
                    }
                }
            }

            /* Edge spacing (corners only): the default 6px inset above stays as it
               is; tight (3px) and flush (0px) restate every anchor's offset, the
               corner containers' size limits, the centre budgets' defaults and the
               indicator gap with the card's own inset. */
            .je-tag-host[data-je-layout="corners"][data-je-edge="tight"] { --je-edge: 3px; }
            /* Flush chips touch the card edge: the host clips to the artwork's
               rounded corners (radius measured by the fitting pass), so a chip in a
               corner takes the card's curve and none paints outside the card. */
            .je-tag-host[data-je-layout="corners"][data-je-edge="flush"] {
                --je-edge: 0px;
                overflow: hidden;
                border-radius: var(--je-card-radius, 0px);
            }
            ${l}:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"]) { inset: var(--je-edge); }
            ${l}:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"]) > :is(.quality-overlay-container, .language-overlay-container, .genre-overlay-container)${n} {
                max-height: calc(90% + 1.8 * var(--je-edge));
            }
            @media (max-width: 480px) {
                ${l}:is([data-je-slot="tl"], [data-je-slot="tr"], [data-je-slot="bl"], [data-je-slot="br"]) > :is(.quality-overlay-container, .genre-overlay-container)${n} { max-height: calc(85% + 1.7 * var(--je-edge)); }
            }
            ${l}:is([data-je-slot="tc"], [data-je-slot="bc"], [data-je-slot="c"]) {
                width: max(0px, calc(100% - 2 * var(--je-anchor-reserve, var(--je-edge))));
            }
            ${l}[data-je-slot="tc"] { top: var(--je-anchor-top, var(--je-edge)); }
            ${l}[data-je-slot="bc"] { bottom: var(--je-anchor-bottom, var(--je-edge)); }
            ${l}[data-je-slot="c"] { max-width: calc(100% - 2 * var(--je-edge)); }
            ${l}:is([data-je-slot="ml"], [data-je-slot="mr"]) {
                max-height: max(0px, calc(100% - 2 * var(--je-anchor-reserve, var(--je-edge))));
                max-width: calc(50% - var(--je-edge));
            }
            ${l}[data-je-slot="ml"] { left: var(--je-edge); }
            ${l}[data-je-slot="mr"] { right: var(--je-edge); }
            ${m}[data-je-indicator-gap][data-je-edge] > .je-tag-slot[data-je-slot="tr"],
            .cardIndicators ~ .je-tag-host[data-je-indicator-gap][data-je-edge] > .je-tag-slot[data-je-slot="tr"] {
                top: ${j("var(--je-edge)")};
            }
            ${p} {
                ${d}[data-je-indicator-gap][data-je-edge] > .je-tag-slot[data-je-slot="tr"],
                .cardIndicators ~ .je-tag-host[data-je-indicator-gap][data-je-edge] > .je-tag-slot[data-je-slot="tr"] {
                    top: ${j("var(--je-edge)")};
                }
            }
            /* Large award images (layout/large-awards.ts): first in their corner's slot and as wide as the card, so that
               their sizes are shares of it, and right against its edges whatever inset the tags keep. */
            .je-award-large {
                display: flex; flex-direction: column; flex-shrink: 0;
                box-sizing: border-box; overflow: hidden; pointer-events: none;
                width: calc(100% + 2 * var(--je-edge, 6px));
                margin: 0 calc(0px - var(--je-edge, 6px));
                gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
            }
            .je-award-large[data-je-arrangement="row"] { flex-direction: row; }
            /* Under the tags of the other corners, which stay readable where it reaches them (native posters alike). */
            .je-tag-slot:has(> .je-award-large) { z-index: -1; }
            .je-tag-slot[data-je-slot="tl"] > .je-award-large { margin-top: calc(0px - var(--je-edge, 6px)); border-top-left-radius: var(--je-card-radius, 0px); align-items: flex-start; }
            .je-tag-slot[data-je-slot="tr"] > .je-award-large { margin-top: calc(0px - var(--je-edge, 6px)); border-top-right-radius: var(--je-card-radius, 0px); align-items: flex-end; }
            .je-tag-slot[data-je-slot="bl"] > .je-award-large { margin-bottom: calc(var(--je-award-lift, 0px) - var(--je-edge, 6px)); border-bottom-left-radius: var(--je-card-radius, 0px); align-items: flex-start; flex-direction: column-reverse; }
            .je-tag-slot[data-je-slot="br"] > .je-award-large { margin-bottom: calc(var(--je-award-lift, 0px) - var(--je-edge, 6px)); border-bottom-right-radius: var(--je-card-radius, 0px); align-items: flex-end; flex-direction: column-reverse; }
            .je-tag-slot[data-je-slot="tr"] > .je-award-large[data-je-arrangement="row"] { flex-direction: row-reverse; align-items: flex-start; }
            .je-tag-slot[data-je-slot="bl"] > .je-award-large[data-je-arrangement="row"] { flex-direction: row; align-items: flex-end; }
            .je-tag-slot[data-je-slot="br"] > .je-award-large[data-je-arrangement="row"] { flex-direction: row-reverse; }
            .je-tag-slot > .je-award-large[data-je-lifted] { border-radius: 0; }
            .je-tag-slot > [data-je-group] > [data-je-beyond] { visibility: hidden; }
            .je-award-large-item { display: block; min-width: 0; }
            .je-award-large-item > img { display: block; width: 100%; height: auto; }
            /* An image that would not load: the award's own chip, where the tags begin. */
            .awards-tag.je-award-large-own { margin: var(--je-edge, 6px); }
            /* Below the count or watched mark there is no edge to touch. */
            ${m}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] > .je-award-large,
            .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] > .je-award-large { margin-top: 0; border-radius: 0; }
            ${p} {
                ${d}[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] > .je-award-large,
                .cardIndicators ~ .je-tag-host[data-je-indicator-gap] > .je-tag-slot[data-je-slot="tr"] > .je-award-large { margin-top: 0; border-radius: 0; }
            }
            ${T()}
            ${S}[data-je-slot="tc"] { top: var(--je-anchor-top, 0px); align-items: flex-start; overflow: visible; }
            /* A flush status chip rides above the count and watched badges. */
            .je-tag-host[data-je-layout="corners"][data-je-edge="flush"][data-je-status-top] { z-index: 3; }
            ${S}[data-je-slot="bc"] { bottom: var(--je-anchor-bottom, 0px); align-items: flex-end; overflow: visible; }

            /* Genre names float toward the inside of the card. */
            .je-tag-slot:is([data-je-slot="tl"], [data-je-slot="bl"], [data-je-slot="ml"], [data-je-slot="poster"], [data-je-slot="top"]) .genre-tag .genre-text {
                left: calc(100% + 4px);
                right: auto;
            }
            .je-tag-slot:is([data-je-slot="tr"], [data-je-slot="br"], [data-je-slot="mr"], [data-je-slot="corner"]) .genre-tag .genre-text {
                right: calc(100% + 4px);
                left: auto;
            }

            /* bands: first top group left, the rest right; whole groups wrap
               when long milestone labels and age ratings cannot share a row. */
            ${t("bands")}[data-je-slot="top"] {
                top: 0; left: 0; right: 0;
                padding: 6px 6px 16px;
                flex-direction: row;
                flex-wrap: wrap;
                align-items: flex-start;
                background: linear-gradient(to bottom, rgba(0, 0, 0, 0.62), rgba(0, 0, 0, 0));
            }
            ${t("bands")}[data-je-slot="top"] > [data-je-group] {
                flex-direction: row;
                flex-wrap: wrap;
                justify-content: flex-end;
                align-items: flex-start;
                gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                flex-shrink: 0;
                min-width: 0;
                max-width: 100%;
            }
            ${a(`${t("bands")}[data-je-slot="top"] > [data-je-group] > `,F)} {
                box-sizing: border-box;
                min-width: 0;
                max-width: 100%;
            }
            /* (An auto margin takes one side of a group's whole-pixel nudge, and shares the line's free space in whole
               layout units. A nudged line keeps one auto margin and gets the others as lengths: layout/snap-bands.ts bandNudges.) */
            ${t("bands")}[data-je-slot="top"] > [data-je-group] + [data-je-group] {
                margin-left: var(--je-band-left, auto);
            }
            ${t("bands")}[data-je-slot="top"] > [data-je-group]:first-child {
                justify-content: flex-start;
                margin-right: auto;
            }
            ${m}[data-je-layout="bands"] > .je-tag-slot[data-je-slot="top"] {
                padding-right: ${j("10px")};
            }
            ${p} {
                ${d}[data-je-layout="bands"] > .je-tag-slot[data-je-slot="top"] {
                    padding-right: ${j("10px")};
                }
            }
            /* At most two rows; the fitting pass hides the rest behind "+N", and
               cards under 160px wide get compact labels. */
            ${t("bands")}[data-je-slot="bottom"] {
                bottom: 0; left: 0; right: 0;
                padding: 16px 6px 6px;
                flex-direction: row;
                flex-wrap: wrap;
                align-items: flex-end;
                gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                background: linear-gradient(to top, rgba(0, 0, 0, 0.68), rgba(0, 0, 0, 0));
            }

            /* Flattened slots: chips of every group flow in one row. */
            ${t("bands")}[data-je-slot="bottom"] > [data-je-group],
            ${e}[data-je-slot="hover"] > [data-je-group],
            .je-tag-caption > [data-je-group] {
                display: contents;
            }
            /* Genre names: on the poster they float out on hover unless Hide Tags
               on Hover is on (it fades the poster slots instead); the caption
               strip, which stays readable, shows them on hover either way; the
               summary / minimal reveal shows them inline (below). */
            ${t("bands")}[data-je-slot="top"] > [data-je-group]:not(:first-child) .genre-tag .genre-text,
            ${t("bands")}[data-je-slot="bottom"] .genre-tag .genre-text {
                right: calc(100% + 4px);
                left: auto;
            }
            .je-tag-caption .genre-tag .genre-text {
                left: calc(100% + 4px);
                right: auto;
            }
            body.je-tags-hide-on-hover .je-tag-host > .je-tag-slot:not([data-je-slot="hover"]) .genre-text {
                display: none;
            }
            .je-mtp[data-je-hide-on-hover="true"] .je-mtp-card .je-tag-host > .je-tag-slot:not([data-je-slot="hover"]) .genre-text {
                display: none;
            }

            /* caption: a small poster stack, and a strip below the image */
            ${e}[data-je-slot="poster"] {
                top: 6px; left: 6px;
                max-width: calc(100% - 12px);
                flex-direction: column;
                align-items: flex-start;
            }
            ${e}[data-je-slot="poster"] > [data-je-group] { align-items: flex-start; }
            .je-tag-caption {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                align-content: flex-start;
                gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                box-sizing: content-box;
                /* Fixed two-row budget, reserved before the chips arrive, so every
                   card in a row keeps the same height: the fitting pass hides chips
                   that would wrap to a third row, lowest priority first, behind a
                   "+N" chip. */
                height: calc((40px + 3px * var(--je-tag-gap, 1)) * var(--je-tag-scale, 1));
                margin: 5px 0 1px;
                padding: 0 2px;
                overflow: hidden;
                pointer-events: none;
                container-type: inline-size;
            }
            .je-tag-caption .quality-overlay-label,
            .je-tag-caption .rating-tag,
            .je-tag-caption .age-rating-tag,
            .je-tag-caption .status-tag {
                font-size: calc(clamp(9px, 6.4cqw, 11.5px) * var(--je-tag-scale, 1));
                line-height: 1.15;
                padding: calc(2px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                border-radius: 3px;
                box-shadow: none;
                gap: calc(3px * var(--je-tag-scale, 1));
            }
            /* Language chips size themselves by the viewport (and the phone layout);
               in the strip they take the same box as its other chips, so two rows
               fit its reserved height. */
            html .je-tag-caption .language-chip {
                font-size: calc(clamp(9px, 6.4cqw, 11.5px) * var(--je-tag-scale, 1));
                line-height: 1.15;
                padding: calc(2px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                border-radius: 3px;
                box-shadow: none;
            }
            .je-tag-caption .rating-star-icon { font-size: calc(clamp(9px, 6.8cqw, 12px) * var(--je-tag-scale, 1)) !important; }
            .je-tag-caption .rating-tomato-icon { width: calc(clamp(9px, 6.8cqw, 12px) * var(--je-tag-scale, 1)); height: calc(clamp(9px, 6.8cqw, 12px) * var(--je-tag-scale, 1)); }
            .je-tag-caption .language-flag { width: calc(20px * var(--je-tag-scale, 1)); box-shadow: none; }
            .je-tag-caption .genre-tag { width: calc(20px * var(--je-tag-scale, 1)); height: calc(20px * var(--je-tag-scale, 1)); min-width: calc(20px * var(--je-tag-scale, 1)); box-shadow: none; }
            .je-tag-caption .genre-tag .je-msym-outlined { font-size: calc(13px * var(--je-tag-scale, 1)); }
            /* Awards and logos take the strip's chip box too: a taller chip could never share the
               reserved two rows, so it would end the strip after its first row. */
            html .je-tag-caption .awards-tag {
                --je-award-image-height: 1.15em + 4px * var(--je-tag-scale, 1);
                font-size: calc(clamp(9px, 6.4cqw, 11.5px) * var(--je-tag-scale, 1));
                line-height: 1.15;
                padding: calc(2px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                border-radius: 3px;
                box-shadow: none;
                gap: calc(3px * var(--je-tag-scale, 1));
            }
            html .je-tag-caption .awards-tag-logo { width: 1.15em; height: 1.15em; flex-basis: 1.15em; }
            html .je-tag-caption .awards-tag.je-quality-image-box .je-quality-image-text { height: 1.15em; line-height: 1.15; }
            html .je-tag-caption .je-logo-chip {
                height: calc(clamp(9px, 6.4cqw, 11.5px) * 1.15 * var(--je-tag-scale, 1) + 4px * var(--je-tag-scale, 1));
                font-size: calc(clamp(9px, 6.4cqw, 11.5px) * var(--je-tag-scale, 1));
                padding: calc(1px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                border-radius: 3px;
                box-shadow: none;
            }

            /* "+N": the chips a wrapping slot had no room for. It never takes a
               pointer or focus; the card link's description and the tooltip
               below name them. */
            .je-tag-more {
                display: inline-flex;
                align-items: center;
                flex-shrink: 0;
                box-sizing: border-box;
                padding: calc(2px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                border-radius: 3px;
                border: 1px solid rgba(255, 255, 255, 0.22);
                background: rgba(0, 0, 0, 0.72);
                color: #fff;
                font-size: calc(11px * var(--je-tag-scale, 1));
                font-weight: 700;
                line-height: 1.15;
                white-space: nowrap;
                pointer-events: none;
            }
            .je-tag-caption .je-tag-more {
                font-size: calc(clamp(9px, 6.4cqw, 11.5px) * var(--je-tag-scale, 1));
                background: rgba(255, 255, 255, 0.12);
            }
            /* The names behind a card's "+N" chips, at the top of the image while
               the card is hovered or focused (never interactive). */
            .je-tag-host > .je-tag-more-tip {
                position: absolute;
                top: 6px;
                left: 50%;
                transform: translateX(-50%);
                width: max-content;
                max-width: calc(100% - 12px);
                box-sizing: border-box;
                padding: 3px 7px;
                border-radius: 4px;
                background: rgba(12, 12, 12, 0.88);
                border: 1px solid rgba(255, 255, 255, 0.14);
                color: #fff;
                font-size: calc(11px * var(--je-tag-scale, 1));
                font-weight: 600;
                line-height: 1.25;
                text-align: center;
                overflow-wrap: anywhere;
                pointer-events: none;
                opacity: 0;
                visibility: hidden;
                transition: opacity 0.15s ease, visibility 0.15s;
            }
            ${k} .je-tag-host > .je-tag-more-tip {
                opacity: 1;
                visibility: visible;
            }
            /* Placed clear of the chips when the card is revealed (fitReveal), never seen before that; left out
               when no band across the card is free. */
            :is(.card, .listItem) .je-tag-host > .je-tag-more-tip:not([data-je-tip-fit]) { opacity: 0; visibility: hidden; }
            .je-tag-host > .je-tag-more-tip[data-je-tip-fit="hidden"] { display: none; }
            /* summary: one fact pill; full chips on hover / focus */
            ${e}[data-je-slot="pill"] {
                left: 0; right: 0; bottom: 8px;
                justify-content: center;
            }
            /* One text run, so the ellipsis can apply; facts that would not fit
               are dropped whole by the fitting pass (data-je-overflow). */
            .je-tag-pill {
                display: block;
                min-width: 0;
                max-width: calc(100% - 16px);
                box-sizing: border-box;
                padding: calc(3px * var(--je-tag-scale, 1)) calc(10px * var(--je-tag-scale, 1));
                border-radius: 999px;
                background: rgba(12, 12, 12, 0.8);
                border: 1px solid rgba(255, 255, 255, 0.14);
                box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
                color: #fff;
                font-size: calc(12px * var(--je-tag-scale, 1));
                font-weight: 600;
                line-height: 1.2;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            @supports (container-type: inline-size) {
                html:not(.layout-mobile) .je-tag-pill { font-size: calc(clamp(9px, 6.6cqw, 12.5px) * var(--je-tag-scale, 1)); padding: calc(clamp(2px, 1.6cqw, 3px) * var(--je-tag-scale, 1)) calc(clamp(6px, 5cqw, 10px) * var(--je-tag-scale, 1)); }
            }
            .je-tag-pill-fact { display: inline; }
            .je-tag-pill-glyph { font-family: sans-serif; color: #ffc107; margin-right: 0.2em; }
            .je-tag-pill-sep { opacity: 0.55; padding: 0 0.35em; }
            .je-tag-pill-flag { display: inline; width: 1.45em; height: auto; border-radius: 2px; vertical-align: -0.2em; }
            .je-tag-host [data-je-overflow], .je-tag-caption [data-je-overflow] { display: none !important; }

            /* The reveal keeps to the bottom of the card (two rows of compact
               chips, then "+N"; the fitting pass keeps fewer whole rows when 40%
               of a short card has room for less), clear of the centre play
               button; Jellyfin's overlay buttons stay above it and clickable. */
            ${e}[data-je-slot="hover"] {
                left: 0; right: 0; bottom: 0;
                max-height: 40%;
                overflow: hidden;
                padding: 18px 6px 6px;
                flex-direction: row;
                flex-wrap: wrap;
                align-items: flex-end;
                align-content: flex-end;
                gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                background: linear-gradient(to top, rgba(0, 0, 0, 0.86), rgba(0, 0, 0, 0.55) 62%, rgba(0, 0, 0, 0));
                opacity: 0;
            }
            /* Cards, and list rows (a season's episodes) whose image holds the tags. */
            ${k} .je-tag-host > .je-tag-slot[data-je-slot="hover"] { opacity: 1; }
            /* The summaries give way to the reveal, unless it had no room for a row. */
            ${k} .je-tag-host:not([data-je-reveal-full]) > .je-tag-slot:is([data-je-slot="pill"], [data-je-slot="dots"], [data-je-slot="corner"]) { opacity: 0; }
            /* Hidden linked summaries must not intercept the revealed chips, regardless of their groups. */
            ${k} .je-tag-host:not([data-je-reveal-full]) > .je-tag-slot[data-je-slot="pill"] .je-tag-pill[href] { pointer-events: none; }
            html .je-tag-host > .je-tag-slot[data-je-slot="hover"] .genre-tag {
                width: auto; min-width: 0; height: auto;
                padding: calc(2px * var(--je-tag-scale, 1)) calc(7px * var(--je-tag-scale, 1)) calc(2px * var(--je-tag-scale, 1)) calc(4px * var(--je-tag-scale, 1));
                gap: calc(3px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                border-radius: 999px;
            }
            html .je-tag-host > .je-tag-slot[data-je-slot="hover"] .genre-tag .je-msym-outlined { font-size: calc(1.05em * var(--je-tag-scale, 1)); }
            .je-tag-slot[data-je-slot="hover"] .genre-tag .genre-text {
                position: static;
                opacity: 1;
                transform: none;
                padding: 0;
                background: none;
                font-size: calc(11px * var(--je-tag-scale, 1));
            }

            /* minimal: status top, quality dots, rating corner */
            ${t("minimal")}[data-je-slot="top"] {
                top: 6px; left: 6px;
                max-width: calc(100% - 12px);
                flex-direction: column;
                align-items: flex-start;
            }
            ${e}[data-je-slot="dots"] { left: 7px; bottom: 7px; }
            .je-tag-dots {
                display: flex;
                align-items: center;
                gap: calc(4px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1));
                padding: calc(4px * var(--je-tag-scale, 1)) calc(6px * var(--je-tag-scale, 1));
                border-radius: 999px;
                background: rgba(0, 0, 0, 0.55);
            }
            .je-tag-dot {
                width: calc(8px * var(--je-tag-scale, 1)); height: calc(8px * var(--je-tag-scale, 1));
                border-radius: 50%;
                box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
                background: #546e7a;
            }
            .je-tag-dot[data-je-dot="resolution"] { background: #1e88e5; }
            .je-tag-dot[data-je-dot="range"] { background: #ef6c00; }
            .je-tag-dot[data-je-dot="audio"] { background: #2e7d32; }
            .je-tag-dot[data-je-dot="codec"] { background: #546e7a; }
            /* The fitting pass lifts the stack clear of the dots on narrow cards. */
            ${e}[data-je-slot="corner"] {
                right: 6px; bottom: calc(6px + var(--je-stack-lift, 0px));
                max-width: calc(100% - 12px);
                flex-direction: column-reverse;
                align-items: flex-end;
            }
            ${e}[data-je-slot="corner"] > [data-je-group] { flex-direction: column; align-items: flex-end; gap: calc(2px * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
            ${a('html .je-tag-host > .je-tag-slot[data-je-slot="corner"] ',M)} {
                font-size: calc(11px * var(--je-tag-scale, 1));
                padding: calc(2px * var(--je-tag-scale, 1)) calc(5px * var(--je-tag-scale, 1));
                gap: calc(3px * var(--je-tag-scale, 1));
            }
            html .je-tag-host > .je-tag-slot[data-je-slot="corner"] .rating-star-icon { font-size: calc(11px * var(--je-tag-scale, 1)) !important; }

            /* Hide Tags on Hover: everything but the summary / minimal reveal. */
            ${A} .je-tag-host > .je-tag-slot:not([data-je-slot="hover"]),
            ${A} .je-tag-host:not([data-je-layout="summary"], [data-je-layout="minimal"]) > .je-tag-more-tip,
            ${R} .je-tag-host > .je-tag-slot:not([data-je-slot="hover"]),
            ${R} .je-tag-host:not([data-je-layout="summary"], [data-je-layout="minimal"]) > .je-tag-more-tip {
                opacity: 0 !important;
            }

            ${D()}

            @media (prefers-reduced-motion: reduce) {
                ${e}, .je-tag-host > .je-tag-more-tip { transition: none; }
            }
        `;return s.core.tagLayout?.preserveLegacySizing?.(r)||r}s.core?.tagLayout&&(s.core.tagLayout.buildStyles=U,s.core.tagLayout.buildFlushStyles=T)}N(H());})();
})();
