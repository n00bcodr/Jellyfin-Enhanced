import { liveFeature } from '../shared/live-feature';
import { createPageEntry } from '../shared/standalone-page';
import { calendarHost } from './host';
import { calendarStandalone } from './standalone';
// /js/arr/calendar/calendar-page-entry.js
// The Calendar page's CSS, its sidebar link and its address: from stage 6 while the page is behind its own address, and
// with the page's modules in every delivery. Using the link or the address loads the page and shows it.
(function () {
  'use strict';

  const { JE, P } = calendarHost();
  const page = calendarStandalone(JE);
  const start = liveFeature(JE, {
    name: 'calendar-address', config: ['CalendarPageEnabled', 'CalendarUseCustomTabs', 'CalendarUseNativeTab', 'CalendarUsePluginPages'],
    ...createPageEntry(JE, page, () => JE.calendarPage?.showPage)
  });

  P.initializeEntry = () => {
    if (!page.enabled()) return;
    P.injectStyles(false);
    start();
  };
})();
