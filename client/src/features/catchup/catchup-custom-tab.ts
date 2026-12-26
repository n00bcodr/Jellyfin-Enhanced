import { liveFeature } from '../shared/live-feature';
import { watchTabPage } from '../shared/tab-container';
import { catchupHost } from './host';
/**
 * Catch Up tab. Puts <div class="jellyfinenhanced catchup"></div> into a tab panel, either one
 * from the Custom Tabs plugin (CatchUpUseCustomTabs) or one JE makes itself
 * (CatchUpUseNativeTab, see enhanced/native-tabs.js). Both end up as a .tabContent that
 * Jellyfin toggles with .is-active, so the rest of this file treats them the same.
 *
 * watchTabPage mounts it whenever its tab is shown, also after Jellyfin has rebuilt the home page.
 */

(function () {
  'use strict';
  const { ctx: context } = catchupHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;

  liveFeature(JE, {
    name: 'catchup-tab', words: true, config: ['CatchUpEnabled', 'CatchUpUseCustomTabs', 'CatchUpUseNativeTab'],
    enabled: () => !!JE.pluginConfig?.CatchUpEnabled && !!(JE.pluginConfig.CatchUpUseCustomTabs || JE.pluginConfig.CatchUpUseNativeTab),
    start(undo) {
      // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
      if (JE.pluginConfig?.CatchUpUseNativeTab) {
        JE.nativeTabs.register('catchup', JE.t('catchup_title') || 'Catch Up', panel => {
          const marker = document.createElement('div');
          marker.className = 'jellyfinenhanced catchup';
          panel.appendChild(marker);
        }, 'style');
      }

      const style = document.createElement('style');
      style.textContent = [
        '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.catchup) {',
        '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
        '  opacity: 1 !important;',
        '}'
      ].join('\n');
      document.head.appendChild(style);
      undo(() => { style.remove(); });

      // catchup-page.ts, which publishes the page, runs before this module (js/component-groups.json).
      const page = watchTabPage(JE, {
        id: 'catchup-custom-tab', selector: '.jellyfinenhanced.catchup', childId: 'je-catchup-container-tab',
        show: child => { ctx.own.catchUpPage?.renderPage(child); },
        // The deck's keys and the administrators' feed belong to the page while it is on screen.
        hide: () => { ctx.own.catchUp?.deck?.dispose(); }
      });
      undo(page);
      // Another of the two tabs: the page is drawn into whichever is on screen.
      return change => { if (change.words) page.update(true); };
    }
  })();
})();
