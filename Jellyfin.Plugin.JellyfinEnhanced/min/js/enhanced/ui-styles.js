(() => {
"use strict";(()=>{function i(){let e=window;if(!e.JellyfinEnhanced)throw new TypeError("Jellyfin Enhanced must load before the settings panel");return e.JellyfinEnhanced}function r(e){e.injectGlobalStyles=()=>{let o="jellyfin-enhanced-styles";if(document.getElementById(o))return;let n=document.createElement("style");n.id="jellyfin-enhanced-fonts",n.textContent=`@font-face { font-family: 'JE Material Symbols Rounded'; font-weight: 100 700; font-display: block; src: url(${e.cdn.font("materialsymbolsrounded-subset.woff2")}) format('woff2'); }
@font-face { font-family: 'JE Material Symbols Outlined'; src: url(${e.cdn.font("materialsymbolsoutlined-subset.woff2")}) format('woff2'); }
@font-face { font-family: 'Material Symbols Rounded'; font-weight: 100 700; font-display: block; src: url(${e.cdn.font("materialsymbolsrounded.woff2")}) format('woff2'); }
@font-face { font-family: 'Material Symbols Outlined'; src: url(${e.cdn.font("materialsymbolsoutlined.woff2")}) format('woff2'); }`;let t=document.createElement("style");t.id=o,t.innerHTML=`
            @keyframes dice { 0%, 100% { transform: rotate(0deg) scale(1); } 10%, 30%, 50% { transform: rotate(-10deg) scale(1.1); } 20%, 40% { transform: rotate(10deg) scale(1.1); } 60% { transform: rotate(360deg) scale(1); } }
            #randomItemButton { display: inline-flex; align-items: center; justify-content: center; }
            #randomItemButton .je-dice-spin,
            #randomItemButton .je-dice-face { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; }
            #randomItemButton .je-dice-face svg { display: block; }
            button#randomItemButton:not(.loading):hover .je-dice-spin { animation: dice 1.5s; }
            button#randomItemButton.loading .je-dice-spin { animation: dice 0.6s linear infinite; }
            
            @media all and (min-width: 100em) { html.layout-tv .headerTabs.sectionTabs { width: auto; max-width: 55%; } }
            .layout-desktop #enhancedSettingsBtn { display: none !important; }
            
            .mainDetailButtons { flex-wrap: wrap; }
            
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
                font-size: 20px !important; 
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
        `,document.head.append(n,t)}}r(i());})();
})();
