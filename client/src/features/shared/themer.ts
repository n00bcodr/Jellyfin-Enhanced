import type { Theme, Themer, ThemeBridge } from './host';
import { EXTRA_THEMES } from './themer-themes';

/** One name or a list of names, as a list. */
const names = (value: string | readonly string[] | null | undefined): readonly string[] => value == null ? [] : typeof value === 'string' ? [value] : value;
/** Whether a computed style has a usable value for this custom property. */
const hasValue = (rootStyle: CSSStyleDeclaration, name: string) => { const v = rootStyle.getPropertyValue(name).trim(); return v !== '' && v !== 'none'; };
/** Own keys only: a theme key such as `__proto__` is data, never the table's prototype. */
function defineTheme(table: Record<string, Theme>, key: string, theme: Theme) {
    Object.defineProperty(table, key, {value: theme, enumerable: true, writable: true, configurable: true});
}
export function createThemer(JE: ThemeBridge) {


    const themer: Themer = {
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
                    primaryAccent: '--jf-palette-primary-main', // Jellyfin 12's own palette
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

        /**
         * Detect the currently active theme
         * @returns {Object} The detected theme configuration
         */
        detectActiveTheme() {
            const rootStyle = getComputedStyle(document.documentElement);
            let found: (Theme & {key: string}) | null = null;

            // Check each theme by its unique identifier (one name or a list of names)
            for (const [themeKey, theme] of Object.entries(this.supportedThemes)) {
                if (names(theme.uniqueIdentifier).some((id) => hasValue(rootStyle, id))) {
                    found = { key: themeKey, ...theme };
                    break;
                }
            }
            // Default fallback
            if (!found) found = { key: 'default', ...fallback() };

            if (!this.activeTheme || this.activeTheme.key !== found.key) {
                console.log(`🪼 Jellyfin Enhanced: Detected ${found.name} theme`);
            }
            this.activeTheme = found;
            this.lastDetectedAt = Date.now();
            return found;
        },

        /**
         * Skins can be switched at runtime (a theme picker, a CSS injector loading late), so the answer is looked up
         * again when the last one is more than a second old.
         */
        ensureTheme() {
            if (!this.activeTheme || Date.now() - this.lastDetectedAt > 1000) return this.detectActiveTheme();
            return this.activeTheme;
        },

        /**
         * Get a theme variable value with fallback
         * @param {string} variableKey - The key from the theme's variables object
         * @returns {string} The CSS value or fallback value
         */
        getThemeVariable(variableKey: string) {
            const theme = this.ensureTheme();
            const cssVariables = names(theme.variables[variableKey]);
            const fallbackEntry = theme.variables[variableKey + 'Fallback'];
            const fallbackValue = typeof fallbackEntry === 'string' ? fallbackEntry : '';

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
                if (m && m[1]) value = m[1];
                if (!/^(-?[\d.]+(px|em|rem|vw|vh)|0)$/i.test(value)) value = '';
            }

            // A theme's stylesheet sets these, and they go into HTML: a <style> element, style attributes and handlers.
            // Only a plain value fits all of them (no quote, `<`, `&`, `\`, `;`, `:`, `!`, `*`, brace or bracket).
            if (value && !/^[\w\s#%.,()/+-]*$/.test(value)) {
                return fallbackValue || '';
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

            const variables: Record<string, string> = {};
            const variableKeys = Object.keys(theme.variables).filter(key => !key.endsWith('Fallback'));

            for (const key of variableKeys) {
                variables[key] = this.getThemeVariable(key);
            }

            return variables;
        },

        /**
         * Register a new theme (useful for adding themes dynamically)
         * @param {string} themeKey - Unique identifier for the theme
         * @param {Object} themeConfig - Theme configuration object with uniqueIdentifier and variables
         */
        registerTheme(themeKey: string, themeConfig: Theme) {
            this.registerThemes({ [themeKey]: themeConfig });
            console.log(`🪼 Jellyfin Enhanced: Registered theme - ${themeConfig.name} (identifier: ${names(themeConfig.uniqueIdentifier).join(', ')})`);
        },

        /** Register several themes at once, ahead of the default one. */
        registerThemes(map: Record<string, Theme>) {
            const table: Record<string, Theme> = {};
            // A registered `default` replaces the fallback; it stays last either way.
            const nextDefault = Object.prototype.hasOwnProperty.call(map, 'default') ? map['default'] : undefined;
            for (const [key, theme] of Object.entries(this.supportedThemes)) if (key !== 'default') defineTheme(table, key, theme);
            for (const [key, theme] of Object.entries(map)) if (key !== 'default') defineTheme(table, key, theme);
            defineTheme(table, 'default', nextDefault || fallback());
            this.supportedThemes = table;
            this.lastDetectedAt = 0;
        },

        /**
         * Initialize theme detection (runs once on page load)
         */
        init() {
            this.detectActiveTheme();
        }
    };


const defaultTheme = themer.supportedThemes.default;
if (!defaultTheme) throw new Error('Missing default theme');
// The extra community themes (upstream 40984c1e's on-demand themer-themes group), after these and before the default.
themer.registerThemes(EXTRA_THEMES);
function fallback(): Theme { const theme = themer.supportedThemes.default || defaultTheme; if (!theme) throw new Error('Missing default theme'); return theme; }
return themer;
}
