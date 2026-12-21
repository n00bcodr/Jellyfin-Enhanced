(() => {
"use strict";
(() => {
  // client/src/features/shared/themer-themes.ts
  var EXTRA_THEMES = {
    // Catppuccin and Evergreen (everviolet) share one variable set
    catppuccin: {
      name: "Catppuccin / Evergreen",
      uniqueIdentifier: "--main-background-transparent",
      variables: {
        panelBg: "--main-background-transparent",
        panelBgFallback: "rgba(30, 30, 46, 0.8)",
        secondaryBg: "--second-background",
        secondaryBgFallback: "rgba(24, 24, 37, 0.9)",
        primaryAccent: "--main-color",
        primaryAccentFallback: "#cba6f7",
        textColor: "--main-text",
        textColorFallback: "#cdd6f4",
        altAccent: "--hover-background-transparent",
        altAccentFallback: "rgba(49, 50, 68, 0.7)",
        blur: null,
        blurFallback: "20px",
        logo: null,
        logoFallback: ""
      }
    },
    // Scyfin and Flow (same author family as Jellyfish, without its marker variable)
    scyfin: {
      name: "Scyfin / Flow",
      uniqueIdentifier: "--primary-accent-color",
      variables: {
        panelBg: ["--tertiary-background-transparent", "--primary-background-color"],
        panelBgFallback: "rgba(35, 35, 35, 0.85)",
        secondaryBg: ["--secondary-background-transparent", "--secondary-background-color"],
        secondaryBgFallback: "rgba(0,0,0,0.6)",
        primaryAccent: "--primary-accent-color",
        primaryAccentFallback: "#00A4DC",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: ["--alt-accent-color", "--secondary-accent-color"],
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: "--blur",
        blurFallback: "10px",
        logo: null,
        logoFallback: ""
      }
    },
    // Finity
    finity: {
      name: "Finity",
      uniqueIdentifier: "--theme-accent-color",
      variables: {
        panelBg: "--theme-background-color",
        panelBgFallback: "rgba(24, 24, 24, 0.95)",
        secondaryBg: "--theme-black-alpha-med",
        secondaryBgFallback: "rgba(0, 0, 0, 0.55)",
        primaryAccent: "--theme-accent-color",
        primaryAccentFallback: "#00a5dc",
        textColor: "--theme-text-color",
        textColorFallback: "#eee",
        altAccent: "--theme-white-alpha-med",
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: null,
        blurFallback: "20px",
        logo: null,
        logoFallback: ""
      }
    },
    // Jamfin (British spelling in its variable names)
    jamfin: {
      name: "Jamfin",
      uniqueIdentifier: "--theme-sidebar-background-colour",
      variables: {
        panelBg: "--theme-sidebar-background-colour",
        panelBgFallback: "rgba(34, 34, 34, 0.95)",
        secondaryBg: "--theme-menu-background-colour",
        secondaryBgFallback: "rgba(58, 58, 58, 0.5)",
        primaryAccent: "--theme-base-colour",
        primaryAccentFallback: "#696969",
        textColor: "--theme-text-colour",
        textColorFallback: "#dbdbdb",
        altAccent: "--theme-menu-shadow-colour",
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: "--theme-blur",
        blurFallback: "16px",
        logo: null,
        logoFallback: ""
      }
    },
    // Abyss
    abyss: {
      name: "Abyss",
      uniqueIdentifier: "--abyss-accent",
      variables: {
        panelBg: "--abyss-glass-tint",
        panelBgFallback: "rgba(42, 42, 42, 0.9)",
        secondaryBg: null,
        secondaryBgFallback: "rgba(0,0,0,0.3)",
        primaryAccent: "--abyss-accent",
        primaryAccentFallback: "rgb(245, 245, 247)",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: null,
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: "--abyss-glass-blur",
        blurFallback: "15px",
        logo: null,
        logoFallback: ""
      }
    },
    // Finimalism (7 to 12)
    finimalism: {
      name: "Finimalism",
      uniqueIdentifier: "--tint",
      variables: {
        panelBg: "--tint",
        panelBgFallback: "rgba(3, 16, 41, 0.9)",
        secondaryBg: "--tint2",
        secondaryBgFallback: "rgba(16, 60, 143, 0.5)",
        primaryAccent: "--accent",
        primaryAccentFallback: "rgb(91, 194, 255)",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: null,
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: "--backdropBlur",
        blurFallback: "20px",
        logo: null,
        logoFallback: ""
      }
    },
    // infinitv
    infinitv: {
      name: "infinitv",
      uniqueIdentifier: "--bgdarkness",
      variables: {
        panelBg: "--bgbar",
        panelBgFallback: "rgba(31, 31, 31, 0.74)",
        secondaryBg: "--bgdark40",
        secondaryBgFallback: "rgba(0, 0, 0, 0.4)",
        primaryAccent: "--accent100",
        primaryAccentFallback: "#00A4DC",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: "--bgwhite10",
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: "--blur",
        blurFallback: "5px",
        logo: null,
        logoFallback: ""
      }
    },
    // JellySkin
    jellyskin: {
      name: "JellySkin",
      uniqueIdentifier: "--accent1-light",
      variables: {
        panelBg: null,
        panelBgFallback: "rgba(0,0,0,0.9)",
        secondaryBg: "--accent1-dark",
        secondaryBgFallback: "rgba(0,0,0,0.3)",
        primaryAccent: "--accent1-light",
        primaryAccentFallback: "#a95bc2",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: "--accent1-light-opacity1",
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: null,
        blurFallback: "20px",
        logo: null,
        logoFallback: ""
      }
    },
    // Ultrachromic, Monochromic and the other CTalvio presets
    ultrachromic: {
      name: "Ultrachromic",
      uniqueIdentifier: "--indicator",
      variables: {
        panelBg: null,
        panelBgFallback: "rgba(0,0,0,0.9)",
        secondaryBg: null,
        secondaryBgFallback: "rgba(0,0,0,0.3)",
        primaryAccent: ["--selection", "--indicator"],
        primaryAccentFallback: "rgb(0, 164, 220)",
        textColor: null,
        textColorFallback: "#FFFFFF",
        altAccent: null,
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: null,
        blurFallback: "20px",
        logo: null,
        logoFallback: ""
      }
    },
    // Glassmorphism (alexyle). Better Jellyfin UI sets the same palette variables.
    glassmorphism: {
      name: "Glassmorphism",
      uniqueIdentifier: "--jf-prim-primary-main",
      variables: {
        panelBg: "--jf-palette-background-transparent",
        panelBgFallback: "rgba(35, 35, 40, 0.8)",
        secondaryBg: "--jf-palette-secondary-main-transparent",
        secondaryBgFallback: "rgba(0, 164, 220, 0.2)",
        primaryAccent: "--jf-palette-primary-main",
        primaryAccentFallback: "rgb(0, 164, 220)",
        textColor: "--jf-palette-text-primary",
        textColorFallback: "#FFFFFF",
        altAccent: "--jf-palette-primary-main-transparent",
        altAccentFallback: "rgba(255,255,255,0.1)",
        blur: null,
        blurFallback: "16px",
        logo: null,
        logoFallback: ""
      }
    }
  };

  // client/src/features/shared/themer.ts
  var names = (value) => value == null ? [] : typeof value === "string" ? [value] : value;
  var hasValue = (rootStyle, name) => {
    const v = rootStyle.getPropertyValue(name).trim();
    return v !== "" && v !== "none";
  };
  function defineTheme(table, key, theme) {
    Object.defineProperty(table, key, { value: theme, enumerable: true, writable: true, configurable: true });
  }
  function createThemer(JE2) {
    const themer = {
      supportedThemes: {
        // Jellyfish Theme
        jellyfish: {
          name: "Jellyfish",
          uniqueIdentifier: "--theme-updated-on",
          variables: {
            panelBg: "--primary-background-transparent",
            panelBgFallback: "rgba(0,0,0,0.95)",
            secondaryBg: "--secondary-background-transparent",
            secondaryBgFallback: "rgba(0,0,0,0.2)",
            primaryAccent: "--primary-accent-color",
            primaryAccentFallback: "#00A4DC",
            textColor: "--text-color",
            textColorFallback: "#FFFFFF",
            altAccent: "--alt-accent-color",
            altAccentFallback: "#ffffff20",
            blur: "--blur",
            blurFallback: "20px",
            logo: "--logo",
            logoFallback: ""
          }
        },
        // ElegantFin Theme (GlassFin, NeutralFin and NetFin keep its variable names, so they land here too)
        elegantfin: {
          name: "ElegantFin",
          uniqueIdentifier: ["--elegantFinFooterText", "--FooterTextGlassFin"],
          variables: {
            panelBg: "--headerColor",
            panelBgFallback: "rgba(30, 40, 54, 0.9)",
            secondaryBg: "--drawerColor",
            secondaryBgFallback: "rgba(30, 40, 54, 0.8)",
            primaryAccent: "--activeColor",
            primaryAccentFallback: "rgb(119, 91, 244)",
            textColor: "--textColor",
            textColorFallback: "#FFFFFF",
            altAccent: "--selectorBackgroundColor",
            altAccentFallback: "rgb(55, 65, 81)",
            blur: "--blurDefault",
            blurFallback: "5px",
            logo: null,
            // ElegantFin doesn't use a separate CSS variable for logo
            logoFallback: ""
          }
        },
        // Zesty Theme
        zesty: {
          name: "Zesty",
          uniqueIdentifier: "--honey-yellow",
          variables: {
            panelBg: "--darkest",
            panelBgFallback: "rgba(24, 24, 24, 0.95)",
            secondaryBg: "--dark",
            secondaryBgFallback: "rgba(32, 32, 32, 0.8)",
            primaryAccent: "--accent",
            primaryAccentFallback: "rgb(78, 116, 247)",
            textColor: "--white",
            textColorFallback: "#F3F2F3",
            altAccent: "--dark-highlight",
            altAccentFallback: "rgba(255,255,255,0.1)",
            blur: "--rounding",
            blurFallback: "12px",
            logo: null,
            // Zesty doesn't use a separate CSS variable for logo
            logoFallback: JE2.cdn.url("zesty", "images/logo/jellyfin-logo-light.png")
          }
        },
        // Default/fallback theme
        default: {
          name: "Default",
          uniqueIdentifier: null,
          // No identifier - this is the fallback
          variables: {
            panelBg: null,
            panelBgFallback: "linear-gradient(135deg, rgba(0,0,0,0.95), rgba(20,20,20,0.95))",
            secondaryBg: null,
            secondaryBgFallback: "rgba(0,0,0,0.2)",
            primaryAccent: "--jf-palette-primary-main",
            // Jellyfin 12's own palette
            primaryAccentFallback: "#00A4DC",
            textColor: null,
            // not the palette's: Jellyfin 12's light schemes make it dark, on JE's dark panels
            textColorFallback: "#FFFFFF",
            altAccent: null,
            altAccentFallback: "rgba(255,255,255,0.1)",
            blur: null,
            blurFallback: "20px",
            logo: null,
            logoFallback: ""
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
        let found = null;
        for (const [themeKey, theme] of Object.entries(this.supportedThemes)) {
          if (names(theme.uniqueIdentifier).some((id) => hasValue(rootStyle, id))) {
            found = { key: themeKey, ...theme };
            break;
          }
        }
        if (!found) found = { key: "default", ...fallback() };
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
        if (!this.activeTheme || Date.now() - this.lastDetectedAt > 1e3) return this.detectActiveTheme();
        return this.activeTheme;
      },
      /**
       * Get a theme variable value with fallback
       * @param {string} variableKey - The key from the theme's variables object
       * @returns {string} The CSS value or fallback value
       */
      getThemeVariable(variableKey) {
        const theme = this.ensureTheme();
        const cssVariables = names(theme.variables[variableKey]);
        const fallbackEntry = theme.variables[variableKey + "Fallback"];
        const fallbackValue = typeof fallbackEntry === "string" ? fallbackEntry : "";
        if (!cssVariables.length) {
          return fallbackValue || "";
        }
        const rootStyle = getComputedStyle(document.documentElement);
        let value = "";
        for (const name of cssVariables) {
          value = rootStyle.getPropertyValue(name).trim();
          if (value) break;
        }
        if (variableKey === "logo" && value) {
          return value.replace(/url\(['"]?(.*?)['"]?\)/i, "$1");
        }
        if (variableKey === "blur" && value) {
          const m = /blur\(\s*([^)]+?)\s*\)/i.exec(value);
          if (m && m[1]) value = m[1];
          if (!/^(-?[\d.]+(px|em|rem|vw|vh)|0)$/i.test(value)) value = "";
        }
        if (value && !/^[\w\s#%.,()/+-]*$/.test(value)) {
          return fallbackValue || "";
        }
        if (value && /^\d+,\s*\d+,\s*\d+$/.test(value)) {
          return `rgb(${value})`;
        }
        return value || fallbackValue || "";
      },
      /**
       * Get all theme variables for the current theme
       * @returns {Object} Object with all theme variable values
       */
      getThemeVariables() {
        const theme = this.ensureTheme();
        const variables = {};
        const variableKeys = Object.keys(theme.variables).filter((key) => !key.endsWith("Fallback"));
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
      registerTheme(themeKey, themeConfig) {
        this.registerThemes({ [themeKey]: themeConfig });
        console.log(`🪼 Jellyfin Enhanced: Registered theme - ${themeConfig.name} (identifier: ${names(themeConfig.uniqueIdentifier).join(", ")})`);
      },
      /** Register several themes at once, ahead of the default one. */
      registerThemes(map) {
        const table = {};
        const nextDefault = Object.prototype.hasOwnProperty.call(map, "default") ? map["default"] : void 0;
        for (const [key, theme] of Object.entries(this.supportedThemes)) if (key !== "default") defineTheme(table, key, theme);
        for (const [key, theme] of Object.entries(map)) if (key !== "default") defineTheme(table, key, theme);
        defineTheme(table, "default", nextDefault || fallback());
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
    if (!defaultTheme) throw new Error("Missing default theme");
    themer.registerThemes(EXTRA_THEMES);
    function fallback() {
      const theme = themer.supportedThemes.default || defaultTheme;
      if (!theme) throw new Error("Missing default theme");
      return theme;
    }
    return themer;
  }

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/themer-entry.ts
  var JE = bridge();
  if (!JE.themer) JE.themer = createThemer(JE);
})();
})();
//# sourceMappingURL=themer.js.map
