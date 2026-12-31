import { calendarHost } from './host';
import calendarPageCss from './calendar-page.css';
// /js/arr/calendar/calendar-page-styles.js
// Calendar Page — CSS and theme-color injection (split from calendar-page.js).
// Owns the single injection site for the feature's styles; all former call
// sites route through P.injectStyles, deduped by style id via JE.core.ui.injectCss.
(function () {
  "use strict";

  const { JE, P } = calendarHost();

  // CSS Styles
  const CSS_STYLES = calendarPageCss;

  // Inject CSS styles into page. `opened` is false while JE starts and nobody has opened the page: the theme is not
  // read then, because reading it makes the browser style the whole page there and then.
  function injectStyles(opened = true) {
    if (!document.getElementById("je-calendar-styles")) JE.core.ui.injectCss("je-calendar-styles", CSS_STYLES);
    if (opened && !document.getElementById("je-calendar-theme-colors")) injectThemeColors();
  }

  // Inject dynamic theme colors
  function injectThemeColors() {
    const themeVars = JE.themer?.getThemeVariables() || {};
    const primaryAccent = themeVars.primaryAccent || '#00a4dc';

    JE.core.ui.injectCss("je-calendar-theme-colors", `
      .je-calendar-view-btn.active {
        background: ${primaryAccent} !important;
        border-color: ${primaryAccent} !important;
      }
      .je-calendar-legend-item.active {
        border-color: ${primaryAccent} !important;
      }
      .je-calendar-day.je-calendar-today {
        border-color: var(--je-gray) !important;
        box-shadow: none;
      }
      .je-calendar-day.je-calendar-today .je-calendar-day-number,
      .je-calendar-day.je-calendar-today .je-calendar-day-name {
        color: ${primaryAccent} !important;
        /* Towards the theme's text, or it cannot be read on a light theme. */
        color: color-mix(in srgb, ${primaryAccent} 60%, currentColor) !important;
        opacity: 1;
      }
      @media (forced-colors: active) {
        .je-calendar-view-btn.active, .je-calendar-mode-btn.active, .je-calendar-filter-btn.active,
        .je-calendar-filter-invert.active, .je-calendar-legend-item.active { forced-color-adjust: none; background: Highlight !important; color: HighlightText; }
        .je-calendar-legend-item.active > * { color: inherit !important; }
      }
    `);
  }

  P.injectStyles = injectStyles;
})();
