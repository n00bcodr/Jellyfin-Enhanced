import { calendarHost } from './host';
import { invalidate } from './lifetime';
import { liveFeature } from '../shared/live-feature';
import { watchTabPage } from '../shared/tab-container';

(function () {
 const {JE, ctx} = calendarHost();
 liveFeature(JE, {
  name: 'calendar-tab', config: ['CalendarPageEnabled', 'CalendarUseCustomTabs', 'CalendarUseNativeTab'],
  enabled: () => !!JE.pluginConfig?.CalendarPageEnabled && !!(JE.pluginConfig.CalendarUseCustomTabs || JE.pluginConfig.CalendarUseNativeTab),
  start(undo) {
   const lifecycle = JE.core.lifecycle.register('arr-calendar-custom-owner');
   undo(lifecycle);
   // The loader takes the tab away again (bootstrap/loader/group-triggers.ts).
   if (JE.pluginConfig?.CalendarUseNativeTab) JE.nativeTabs?.register('calendar',JE.t('calendar_title') || 'Calendar',panel => {
    const marker = document.createElement('div'); marker.className = 'jellyfinenhanced calendar'; panel.appendChild(marker);
   },'calendar_month');
   const style = document.createElement('style');
   style.textContent = `.jellyfinenhanced.calendar {padding: 12px 3vw;}
 .backgroundContainer.withBackdrop:has(~ div #indexPage .tabContent.is-active .jellyfinenhanced.calendar) {background: rgba(var(--jf-palette-common-backgroundChannel, 0 0 0) / 0.7) !important; opacity: 1 !important;}`;
   document.head.appendChild(style);
   lifecycle.track(() => { style.remove(); });
   // calendar-page-init.ts, which publishes the page, runs before this module (js/component-groups.json).
   lifecycle.track(watchTabPage(JE,{
    id: 'arr-calendar-custom-tab', selector: '.jellyfinenhanced.calendar', childId: 'je-calendar-container-tab',
    show: (child,again) => { JE.calendarPage?.renderForCustomTab(child,again); },
    hide: () => {
     // Its pending reads draw nothing any more.
     invalidate(ctx);
     const state = ctx.own.calendarPage?.state;
     if (state) state._customTabContainer = null;
    },
   }).teardown);
   // Another of the two tabs: the page is drawn into whichever is on screen.
   return () => undefined;
  },
 })();
})();
