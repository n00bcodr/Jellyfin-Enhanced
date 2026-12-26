/**
 * @file Global CSS injected once for plugin features (JE.injectGlobalStyles).
 * Strict TypeScript replacement of the module split from ui.js (same markup, ids and behaviour).
 */
import { panelHost, type PanelBridge } from './host';

function installUiStyles(JE: Pick<PanelBridge, 'cdn' | 'injectGlobalStyles'>): void {

    /**
     * Injects custom CSS for plugin features.
     */
    JE.injectGlobalStyles = () => {
        const styleId = 'jellyfin-enhanced-styles';
        if (document.getElementById(styleId)) return;
        // The icon fonts, in a sheet of their own. When a phone is turned or a window crosses the width of a rule below, the
        // browser reads that whole sheet anew: with fonts in it, it takes them for others and lays out the whole page.
        // (Said here: what is in the texts below is downloaded by every browser.)
        // - The two bundled Material Symbols faces JE's own icons use (subsets built by scripts/material-symbols/subset.py,
        //   ~5 KB each), declared once here for every module that uses them under JE-private family names; a declaration
        //   costs nothing until a rule references the family. JE's icon elements carry the JE-private classes
        //   .je-msym-rounded / .je-msym-outlined, never Google's .material-symbols-* classes: themes and other plugins style those,
        //   and JE's rules must not reach their icons (the subsets lack them) nor theirs reach JE's.
        // - The icons' box: an icon is a word that the font draws as one square glyph. Until the font is there, and when it
        //   cannot be fetched, the word stays inside that square. (clip, not hidden: the icon keeps its place on the line.)
        // - The full fonts under the public family names, for themes and custom CSS that rely on JE providing them (e.g.
        //   Jellyfish points .material-icons at 'Material Symbols Rounded'). They must not be the subsets: a theme's own
        //   declaration of the same family loses to JE's later one, and every icon outside the subset would then render as
        //   its ligature name. JE's own icons never use these names, so users without such a theme never download them.
        // - Google's standard classes on the full fonts, for icons from themes, other plugins and custom HTML that rely on
        //   JE providing them. :where() keeps the specificity at zero so any theme or plugin rule on these classes wins; the
        //   full font downloads only if such an element is on the page.
        const fonts = document.createElement('style');
        fonts.id = 'jellyfin-enhanced-fonts';
        fonts.textContent = `@font-face { font-family: 'JE Material Symbols Rounded'; font-weight: 100 700; font-display: block; src: url(${JE.cdn.font('materialsymbolsrounded-subset.woff2')}) format('woff2'); }
@font-face { font-family: 'JE Material Symbols Outlined'; src: url(${JE.cdn.font('materialsymbolsoutlined-subset.woff2')}) format('woff2'); }
@font-face { font-family: 'Material Symbols Rounded'; font-weight: 100 700; font-display: block; src: url(${JE.cdn.font('materialsymbolsrounded.woff2')}) format('woff2'); }
@font-face { font-family: 'Material Symbols Outlined'; src: url(${JE.cdn.font('materialsymbolsoutlined.woff2')}) format('woff2'); }`;
        const style = document.createElement('style');
        style.id = styleId;
        style.innerHTML = `
            @keyframes dice { 0%, 100% { transform: rotate(0deg) scale(1); } 10%, 30%, 50% { transform: rotate(-10deg) scale(1.1); } 20%, 40% { transform: rotate(10deg) scale(1.1); } 60% { transform: rotate(360deg) scale(1); } }
            #randomItemButton { display: inline-flex; align-items: center; justify-content: center; }
            #randomItemButton .je-dice-spin,
            #randomItemButton .je-dice-face { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; }
            #randomItemButton .je-dice-face svg { display: block; }
            button#randomItemButton:not(.loading):hover .je-dice-spin { animation: dice 1.5s; }
            button#randomItemButton.loading .je-dice-spin { animation: dice 0.6s linear infinite; }
            ${'' /* From 100em the TV layout centres the tab strip as a 55%-wide box over the random button; shrink it to its tabs. */}
            @media all and (min-width: 100em) { html.layout-tv .headerTabs.sectionTabs { width: auto; max-width: 55%; } }
            .layout-desktop #enhancedSettingsBtn { display: none !important; }
            ${'' /* With JE's buttons a title's row is wider than a phone, which cut off its first and last (Resume, More). */}
            .mainDetailButtons { flex-wrap: wrap; }
            ${'' /* Remove menu items render like native action-sheet items; only dim them while the removal is in flight. */}
            .actionSheetMenuItem[data-id="remove-continue-watching"]:disabled,
            .actionSheetMenuItem[data-id="je-multiselect-remove"]:disabled { opacity: 0.6; cursor: default; }
            @keyframes longPressGlow { from { box-shadow: 0 0 5px 2px var(--primary-accent-color, #fff); } to { box-shadow: 0 0 8px 15px transparent; } }
            .headerUserButton.long-press-active { animation: longPressGlow 750ms ease-out; }
            .je-msym-rounded, .je-msym-outlined, .je-userreview-icon,
            .je-release-date-icon, .custom-tag-icon, .je-mth-chip-glyph {
              width: 1em;
              overflow: clip;
            }
            :where(.material-symbols-rounded),
            :where(.material-symbols-outlined) {
              font-weight: normal;
              font-style: normal;
              font-size: 24px;
              line-height: 1;
              letter-spacing: normal;
              text-transform: none;
              display: inline-block;
              white-space: nowrap;
              word-wrap: normal;
              direction: ltr;
              -webkit-font-feature-settings: 'liga';
              font-feature-settings: 'liga';
              -webkit-font-smoothing: antialiased;
            }
            :where(.material-symbols-rounded) { font-family: 'Material Symbols Rounded'; }
            :where(.material-symbols-outlined) { font-family: 'Material Symbols Outlined'; }
            .mediaInfoItem-fileSize .material-icons,
            .mediaInfoItem-watchProgress .material-icons,
            .mediaInfoItem-audioLanguage .material-icons {
              font-family: 'JE Material Symbols Rounded' !important;
              line-height: 1;
              letter-spacing: normal;
              text-transform: none;
              display: inline-block;
              white-space: nowrap;
              word-wrap: normal;
              direction: ltr;
              -webkit-font-feature-settings: 'liga';
              -moz-font-feature-settings: 'liga';
              font-feature-settings: 'liga';
              -webkit-font-smoothing: antialiased;
            }
            .jellyseerr-issue-radio-group {
              display: flex;
              justify-content: center;
              flex-wrap: wrap;
              gap: 12px;
              margin-top: 12px;
            }
            .jellyseerr-radio-label {
                display: inline-flex;
                align-items: center;
                gap: 8px;
                cursor: pointer;
                position: relative;
            }
            .jellyseerr-radio-input {
                position: absolute;
                opacity: 0;
                width: 1px;
                height: 1px;
                margin: 0;
                padding: 0;
                clip: rect(0 0 0 0);
                border: 0;
            }
            .jellyseerr-radio-option {
                padding: 8px 12px;
                border-radius: 6px;
                border: 2px solid rgba(255,255,255,0.2);
                background-color: rgba(255,255,255,0.05);
                transition: all 0.2s ease;
                user-select: none;
                font-weight: 500;
                display: inline-flex;
                align-items: center;
                gap: 8px;
            }
            .jellyseerr-radio-option > svg {
                width: 20px;
                height: 20px;
                flex: 0 0 auto;
            }
            .jellyseerr-radio-option > .material-icons {
                font-size: 20px !important; ${'' /* beats the icon helper's inline 1em */}
            }
            .jellyseerr-radio-input:checked + .jellyseerr-radio-option {
                border-color: var(--primary-accent-color, #1e88e5);
                background-color: var(--primary-accent-color, #1e88e5);
                color: white;
            }
            .jellyseerr-radio-input:focus + .jellyseerr-radio-option {
                box-shadow: 0 0 0 4px rgba(30,136,229,0.12);
                outline: none;
            }
            .jellyseerr-radio-input:hover + .jellyseerr-radio-option {
                border-color: var(--primary-accent-color, #1e88e5);
                background-color: rgba(30,136,229,0.1);
            }
            .jellyseerr-issue-textarea {
              max-width: 96%;
              box-sizing: border-box;
            }
        `;
        document.head.append(fonts, style);
    };
}

installUiStyles(panelHost());
