import { liveFeature } from '../shared/live-feature';
import { watchTabPage } from '../shared/tab-container';
import { installOnce } from './host';
import { host } from './host';
/**
 * Hidden Content Custom Tab
 * Creates <div class="jellyfinenhanced hidden-content"></div>, either inside a
 * tab panel managed by the external Custom Tabs plugin
 * (HiddenContentUseCustomTabs), or inside a panel JE creates itself via the
 * shared native-tabs registry (HiddenContentUseNativeTab, see
 * enhanced/native-tabs.js) -- no external plugin needed for the latter. The
 * rest of this file doesn't care which one created the wrapping panel.
 *
 * watchTabPage mounts it whenever its tab is shown, also after Jellyfin has
 * rebuilt the home page.
 */

(function () {
  'use strict';

  // Its page and JE.hiddenContent run before this module (js/component-groups.json).
  const JE = host.JellyfinEnhanced;
  if (!installOnce(JE, 'hidden-content-custom-tab')) return;

  liveFeature(JE, {
    name: 'hidden-content-tab', config: ['HiddenContentEnabled', 'HiddenContentUseCustomTabs', 'HiddenContentUseNativeTab'],
    enabled: () => !!JE.pluginConfig?.HiddenContentEnabled && !!(JE.pluginConfig.HiddenContentUseCustomTabs || JE.pluginConfig.HiddenContentUseNativeTab),
    start(undo) {
      // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
      if (JE.pluginConfig?.HiddenContentUseNativeTab) {
        JE.nativeTabs.register('hidden-content', JE.t('hidden_content_manage_title') || 'Hidden Content', function (panel) {
          var marker = document.createElement('div');
          marker.className = 'jellyfinenhanced hidden-content';
          panel.appendChild(marker);
        }, 'remove_red_eye');
      }

      var style = document.createElement('style');
      style.textContent = [
        '.jellyfinenhanced.hidden-content {',
        '  padding: 12px 3vw;',
        '}',
        '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.hidden-content) {',
        '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
        '  opacity: 1 !important;',
        '}'
      ].join('\n');
      document.head.appendChild(style);
      undo(() => { style.remove(); });
      undo(watchTabPage(JE, {
        id: 'hidden-content-custom-tab', selector: '.jellyfinenhanced.hidden-content', childId: 'je-hidden-content-container-tab',
        show: child => { JE.hiddenContentPage?.renderForCustomTab?.(child); },
      }));
      // Another of the two tabs: the page is drawn into whichever is on screen.
      return () => undefined;
    }
  })();
})();
