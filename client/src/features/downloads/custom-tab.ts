import { liveFeature } from '../shared/live-feature';
import { watchTabPage } from '../shared/tab-container';
import type { Dependencies } from "./types";
import { runtime } from './runtime';
export function install(deps: Dependencies) {
  const {JE, ctx} = deps;
  const life = runtime(deps);
  if(life.installed.has('custom-tab'))return;
  life.installed.add('custom-tab');

  liveFeature(JE, {
    name: 'requests-tab', config: ['DownloadsPageEnabled', 'DownloadsUseCustomTabs', 'DownloadsUseNativeTab'],
    enabled: () => !!JE.pluginConfig?.DownloadsPageEnabled && !!(JE.pluginConfig.DownloadsUseCustomTabs || JE.pluginConfig.DownloadsUseNativeTab),
    start(undo) {
      // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
      if (JE.pluginConfig?.DownloadsUseNativeTab) {
        JE.nativeTabs.register('requests', JE.t('requests_requests') || 'Requests', function (panel) {
          var marker = document.createElement('div');
          marker.className = 'jellyfinenhanced requests';
          panel.appendChild(marker);
        }, 'download');
      }

      var style = document.createElement('style');
      style.textContent = [
        '.jellyfinenhanced.requests {',
        '  padding: 12px 3vw;',
        '}',
        '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.requests) {',
        '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
        '  opacity: 1 !important;',
        '}'
      ].join('\n');
      document.head.appendChild(style);
      undo(() => { style.remove(); });

      // init.ts, which publishes the page, runs before this module (js/component-groups.json).
      const watch = watchTabPage(JE, {
        id: 'arr-requests-custom-tab', selector: '.jellyfinenhanced.requests', childId: 'je-downloads-container-tab',
        show: child => { ctx.own.downloadsPage.renderForCustomTab?.(child); },
        hide: () => {
          ctx.own.downloadsPage.stopPolling?.();
          if (ctx.own.downloadsPage._state) ctx.own.downloadsPage._state._customTabMode = false;
        },
      });
      undo(watch);
      life.cleanup(watch.teardown);
      // Another of the two tabs: the page is drawn into whichever is on screen.
      return () => undefined;
    },
  })();
}
