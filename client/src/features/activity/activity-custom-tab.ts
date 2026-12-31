import { liveFeature } from '../shared/live-feature';
import { watchTabPage } from '../shared/tab-container';
import { activityHost } from './host';
/**
 * Activity Feed Custom Tab
 * Creates <div class="jellyfinenhanced activity"></div>, either inside a tab
 * panel managed by the external Custom Tabs plugin (ActivityFeedUseCustomTabs),
 * or inside a panel JE creates itself via the shared native-tabs registry
 * (ActivityFeedUseNativeTab, see enhanced/native-tabs.js) -- no external
 * plugin needed for the latter. The rest of this file doesn't care which one
 * created the wrapping panel, since both end up as a `.tabContent` with
 * `.is-active` toggled by Jellyfin's own tab-switching logic.
 *
 * watchTabPage mounts it whenever its tab is shown, also after Jellyfin has
 * rebuilt the home page.
 */

(function () {
  'use strict';
  const { ctx: context } = activityHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;

  liveFeature(JE, {
    name: 'activity-tab', answers: true, words: true,
    config: ['ActivityFeedEnabled', 'ActivityFeedUseCustomTabs', 'ActivityFeedUseNativeTab', 'ActivityFeedShowActiveStreams', 'ActivityFeedShowWatched', 'ActivityFeedShowFavorited', 'ActivityFeedShowReviewed', 'ShowUserReviews', 'ActiveStreamsEnabled'],
    enabled: () => !!JE.pluginConfig?.ActivityFeedEnabled && !!(JE.pluginConfig.ActivityFeedUseCustomTabs || JE.pluginConfig.ActivityFeedUseNativeTab),
    start(undo) {
      // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
      if (JE.pluginConfig?.ActivityFeedUseNativeTab) {
        JE.nativeTabs.register('activity', JE.t('activity_title') || 'Activity', function (panel) {
          const marker = document.createElement('div');
          marker.className = 'jellyfinenhanced activity';
          panel.appendChild(marker);
        }, 'history');
      }

      const style = document.createElement('style');
      style.textContent = [
        '.backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.activity) {',
        '  background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important;',
        '  opacity: 1 !important;',
        '}'
      ].join('\n');
      document.head.appendChild(style);
      undo(() => { style.remove(); });

      // activity-page.ts, which publishes the page, runs before this module (js/component-groups.json).
      let onScreen = false;
      const page = watchTabPage(JE, {
        id: 'activity-custom-tab', selector: '.jellyfinenhanced.activity', childId: 'je-activity-container-tab',
        show: (child, again) => {
          onScreen = true;
          ctx.own.activityPage?.injectStyles();
          ctx.own.activityPage?.renderForCustomTab(child, again);
        },
        hide: () => { onScreen = false; ctx.own.activityPage?.pause(); },
      });
      undo(page);
      // The names and reviews of a guarded title open with the viewer's watched mark and close with it.
      const marked = () => { page.update(!onScreen); };
      window.addEventListener('je:spoiler-watched-changed', marked);
      undo(() => { window.removeEventListener('je:spoiler-watched-changed', marked); });
      // Other sections or words: the page is drawn anew. Only other answers: its rows are brought up to date.
      return change => { page.update(change.config.size > 0 || change.words); };
    }
  })();
})();
