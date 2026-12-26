import type { Dependencies } from "./types";

import { runtime } from './runtime';
import downloadsCss from './downloads.css';
export function install(deps: Dependencies) {
  const {JE, P} = deps;
  const life = runtime(deps);
  if(life.installed.has('styles'))return;
  life.installed.add('styles');

  



  // CSS Styles - minimal styling to fit Jellyfin's theme
  const CSS_STYLES = downloadsCss;

  /**
   * Inject CSS styles
   * @param opened - False while JE starts and nobody has opened the page: the theme is not read then. Reading it makes
   *   the browser style the whole page there and then.
   */
  function injectStyles(opened = true) {
    if (!document.getElementById("je-downloads-styles")) JE.core.ui.injectCss("je-downloads-styles", CSS_STYLES);
    if (opened && !document.getElementById("je-downloads-theme-colors")) injectThemeColors();
  }

  /**
   * Inject dynamic theme colors
   */
  function injectThemeColors() {
    const themeVars = JE.themer?.getThemeVariables() || {};
    const primaryAccent = themeVars.primaryAccent || '#00a4dc';

    JE.core.ui.injectCss("je-downloads-theme-colors", `
      .je-requests-tab.emby-button.active,
      .je-issues-tab.emby-button.active,
      .je-downloads-tab.emby-button.active {
        background: ${primaryAccent} !important;
        border-color: ${primaryAccent} !important;
      }
      .je-request-watch-btn {
        background: ${primaryAccent} !important;
      }
    `);
  }

  P.injectStyles = injectStyles;

}
