(function(JE) {
    'use strict';

    JE.themer = {
        supportedThemes: {
            // Jellyfish Theme
            jellyfish: {
                name: 'Jellyfish',
                uniqueIdentifier: '--theme-updated-on',
                variables: {
                    panelBg: '--primary-background-transparent',
                    panelBgFallback: 'rgba(0,0,0,0.95)',
                    secondaryBg: '--secondary-background-transparent',
                    secondaryBgFallback: 'rgba(0,0,0,0.2)',
                    primaryAccent: '--primary-accent-color',
                    primaryAccentFallback: '#00A4DC',
                    textColor: '--text-color',
                    textColorFallback: '#FFFFFF',
                    altAccent: '--alt-accent-color',
                    altAccentFallback: '#ffffff20',
                    blur: '--blur',
                    blurFallback: '20px',
                    logo: '--logo',
                    logoFallback: ''
                }
            },

            // ElegantFin Theme (GlassFin, NeutralFin and NetFin keep its variable names, so they land here too)
            elegantfin: {
                name: 'ElegantFin',
                uniqueIdentifier: ['--elegantFinFooterText', '--FooterTextGlassFin'],
                variables: {
                    panelBg: '--headerColor',
                    panelBgFallback: 'rgba(30, 40, 54, 0.9)',
                    secondaryBg: '--drawerColor',
                    secondaryBgFallback: 'rgba(30, 40, 54, 0.8)',
                    primaryAccent: '--activeColor',
                    primaryAccentFallback: 'rgb(119, 91, 244)',
                    textColor: '--textColor',
                    textColorFallback: '#FFFFFF',
                    altAccent: '--selectorBackgroundColor',
                    altAccentFallback: 'rgb(55, 65, 81)',
                    blur: '--blurDefault',
                    blurFallback: '5px',
                    logo: null, // ElegantFin doesn't use a separate CSS variable for logo
                    logoFallback: ''
                }
            },

            // Zesty Theme
            zesty: {
                name: 'Zesty',
                uniqueIdentifier: '--honey-yellow',
                variables: {
                    panelBg: '--darkest',
                    panelBgFallback: 'rgba(24, 24, 24, 0.95)',
                    secondaryBg: '--dark',
                    secondaryBgFallback: 'rgba(32, 32, 32, 0.8)',
                    primaryAccent: '--accent',
                    primaryAccentFallback: 'rgb(78, 116, 247)',
                    textColor: '--white',
                    textColorFallback: '#F3F2F3',
                    altAccent: '--dark-highlight',
                    altAccentFallback: 'rgba(255,255,255,0.1)',
                    blur: '--rounding',
                    blurFallback: '12px',
                    logo: null, // Zesty doesn't use a separate CSS variable for logo
                    logoFallback: JE.cdn.url('zesty', 'images/logo/jellyfin-logo-light.png')
                }
            },

            // Default/fallback theme
            default: {
                name: 'Default',
                uniqueIdentifier: null, // No identifier - this is the fallback
                variables: {
                    panelBg: null,
                    panelBgFallback: 'linear-gradient(135deg, rgba(0,0,0,0.95), rgba(20,20,20,0.95))',
                    secondaryBg: null,
                    secondaryBgFallback: 'rgba(0,0,0,0.2)',
                    primaryAccent: '--jf-palette-primary-main', // Jellyfin 12's own palette; absent on 10.11
                    primaryAccentFallback: '#00A4DC',
                    textColor: null, // not the palette's: Jellyfin 12's light schemes make it dark, on JE's dark panels
                    textColorFallback: '#FFFFFF',
                    altAccent: null,
                    altAccentFallback: 'rgba(255,255,255,0.1)',
                    blur: null,
                    blurFallback: '20px',
                    logo: null,
                    logoFallback: ''
                }
            }
        },

        activeTheme: null,
        lastDetectedAt: 0,

        // Marker variables of the themes in enhanced/themer-themes.js (loaded on demand)
        extraIdentifiers: ['--main-background-transparent', '--primary-accent-color', '--theme-accent-color', '--theme-sidebar-background-colour', '--abyss-accent', '--tint', '--bgdarkness', '--accent1-light', '--indicator', '--jf-prim-primary-main'],
        extraRequested: false,
        extraFailedAt: 0,

        /** Whether a computed style has a usable value for this custom property. */
        hasValue(rootStyle, name) {
            const v = rootStyle.getPropertyValue(name).trim();
            return v !== '' && v !== 'none';
        },

        /**
         * Detect the currently active theme
         * @returns {Object} The detected theme configuration
         */
        detectActiveTheme() {
            const rootStyle = getComputedStyle(document.documentElement);
            let found = null;

            // Check each theme by its unique identifier (one name or a list of names)
            for (const [themeKey, theme] of Object.entries(this.supportedThemes)) {
                const ids = [].concat(theme.uniqueIdentifier || []);
                if (ids.some((id) => this.hasValue(rootStyle, id))) {
                    found = { key: themeKey, ...theme };
                    break;
                }
            }
            // One of the themes that lives in the on-demand file: load it, then look again
            if (!found && !this.extraRequested && Date.now() - this.extraFailedAt > 30000 && this.extraIdentifiers.some((id) => this.hasValue(rootStyle, id))) {
                this.extraRequested = true;
                const loaded = JE.loader?.ensure?.('themer-themes', { pace: 'boot' });
                // The loader never rejects: a failed load shows as the table still missing. Ask again after a pause.
                const done = () => {
                    this.lastDetectedAt = 0;
                    if (!this.supportedThemes.catppuccin) { this.extraRequested = false; this.extraFailedAt = Date.now(); }
                };
                if (loaded && loaded.then) loaded.then(done, done); else done();
            }
            // Default fallback
            if (!found) found = { key: 'default', ...this.supportedThemes.default };

            if (!this.activeTheme || this.activeTheme.key !== found.key) {
                console.log(`🪼 Jellyfin Enhanced: Detected ${found.name} theme`);
            }
            this.activeTheme = found;
            this.lastDetectedAt = Date.now();
            return found;
        },

        /**
         * Skins can be switched at runtime (a theme picker, a CSS injector loading late),
         * so the answer is looked up again when the last one is more than a second old.
         */
        ensureTheme() {
            if (!this.activeTheme || Date.now() - this.lastDetectedAt > 1000) this.detectActiveTheme();
            return this.activeTheme;
        },

        /**
         * Get a theme variable value with fallback
         * @param {string} variableKey - The key from the theme's variables object
         * @returns {string} The CSS value or fallback value
         */
        getThemeVariable(variableKey) {
            const theme = this.ensureTheme();
            const cssVariables = [].concat(theme.variables[variableKey] || []);
            const fallbackValue = theme.variables[variableKey + 'Fallback'];

            if (!cssVariables.length) {
                return fallbackValue || '';
            }

            const rootStyle = getComputedStyle(document.documentElement);
            let value = '';
            for (const name of cssVariables) {
                value = rootStyle.getPropertyValue(name).trim();
                if (value) break;
            }

            // Special handling for logo variable (URL extraction)
            if (variableKey === 'logo' && value) {
                return value.replace(/url\(['"]?(.*?)['"]?\)/i, '$1');
            }

            // Consumers write blur(<value>) themselves, so hand them the length only
            if (variableKey === 'blur' && value) {
                const m = /blur\(\s*([^)]+?)\s*\)/i.exec(value);
                if (m) value = m[1];
                if (!/^(-?[\d.]+(px|em|rem|vw|vh)|0)$/i.test(value)) value = '';
            }

            // Special handling for RGB values that need wrapping
            if (value && /^\d+,\s*\d+,\s*\d+$/.test(value)) {
                return `rgb(${value})`;
            }

            return value || fallbackValue || '';
        },

        /**
         * Get all theme variables for the current theme
         * @returns {Object} Object with all theme variable values
         */
        getThemeVariables() {
            const theme = this.ensureTheme();

            const variables = {};
            const variableKeys = Object.keys(theme.variables).filter(key => !key.endsWith('Fallback'));

            for (const key of variableKeys) {
                variables[key] = this.getThemeVariable(key);
            }

            return variables;
        },

        /** Register several themes at once (the on-demand file), ahead of the default one. */
        registerThemes(map) {
            const { default: fallback, ...rest } = this.supportedThemes;
            this.supportedThemes = { ...rest, ...map, default: fallback };
            this.lastDetectedAt = 0;
        },

        /**
         * Register a new theme (useful for adding themes dynamically)
         * @param {string} themeKey - Unique identifier for the theme
         * @param {Object} themeConfig - Theme configuration object with uniqueIdentifier and variables
         */
        registerTheme(themeKey, themeConfig) {
            this.registerThemes({ [themeKey]: themeConfig });
            console.log(`🪼 Jellyfin Enhanced: Registered theme - ${themeConfig.name} (identifier: ${[].concat(themeConfig.uniqueIdentifier || []).join(', ')})`);
        },

        /**
         * Initialize theme detection (runs once on page load)
         */
        init() {
            this.detectActiveTheme();
        }
    };

})(window.JellyfinEnhanced);