import type { LiveChange, Undo } from '../../core/live';
import { liveFeature } from '../shared/live-feature';
import type { DownloadsContext, DownloadsHost, DownloadsWindow } from './host';
import { createBadgeCounts } from './pending-count';
import { REQUESTS_CHANGED, WAITING_CHANGED, type RequestsChangedDetail, type WaitingStep } from './requests-changed';
import { badgeHasPlace, createBadgeView } from './tab-badge-view';

/**
 * The badge on the Requests tab: pending approvals for approvers and own request status updates for everyone else.
 * Runs without the Requests page, which loads only when it is opened.
 */
export function install({ JE, ctx, host }: { JE: DownloadsHost; ctx: DownloadsContext; host: DownloadsWindow }): void {
  if (ctx.own.requestsTabBadge) return;
  liveFeature(JE, {
    name: 'requests-tab-badge', answers: true, words: true,
    config: [
      'DownloadsPageEnabled',
      'DownloadsTabBadgeEnabled', 'DownloadsTabBadgeAccent',
      'DownloadsStatusBadgeEnabled', 'DownloadsStatusBadgeAccent',
      'DownloadsUseNativeTab', 'DownloadsUseCustomTabs',
      'DownloadsPollIntervalSeconds',
    ],
    settings: ['requestsStatusBadgeEnabled'],
    enabled: () => {
      const config = JE.pluginConfig;
      return !!(config?.DownloadsPageEnabled
        && (config.DownloadsTabBadgeEnabled || config.DownloadsStatusBadgeEnabled)
        && (config.DownloadsUseNativeTab || config.DownloadsUseCustomTabs));
    },
    start: undo => start(JE, ctx, host, undo),
  })();
}

function start(JE: DownloadsHost, ctx: DownloadsContext, host: DownloadsWindow, undo: Undo): (change: LiveChange) => void {
  const view = createBadgeView(JE);
  const draw = (): void => view.draw(counts.current());
  const counts = createBadgeCounts(JE, host, badgeHasPlace, draw);

  /** Counts only while something shows the count, and draws it where it belongs now. */
  function update(): void {
    if (badgeHasPlace()) counts.start();
    else counts.stop();
    draw();
  }

  function forgetUser(): void {
    counts.forget();
    draw();
  }

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const lifecycle = JE.core.lifecycle?.register('requests-tab-badge-count');
  lifecycle?.track(lifetime);
  undo(() => { lifecycle?.untrack(lifetime); lifetime.abort(); });
  // At once, before the next account's credentials are in place; its own count starts when its data is there.
  const unsubscribe = [JE.session?.onUserChange('requests-tab-badge', forgetUser), JE.core.navigation.onNavigate(update)];
  signal.addEventListener('abort', () => {
    unsubscribe.forEach(end => { if (typeof end === 'function') end(); });
    Object.assign(ctx.own, { requestsTabBadge: undefined });
    counts.dispose();
    forgetUser();
  }, { once: true });
  document.addEventListener('je:user-data-loaded', () => {
    forgetUser();
    counts.begin();
    update();
  }, { signal });
  document.addEventListener('visibilitychange', () => counts.poll(), { signal });
  document.addEventListener(REQUESTS_CHANGED, event => {
    void counts.requestsChanged((event as CustomEvent<RequestsChangedDetail | null>).detail?.shown);
  }, { signal });
  document.addEventListener(WAITING_CHANGED, event => counts.decision((event as CustomEvent<WaitingStep>).detail), { signal });
  // Jellyfin and Custom Tabs build the tabs anew, and the header link comes and goes with the layout.
  undo(JE.helpers.observeTabContainers('requests-tab-badge', '.jellyfinenhanced.requests', () => { if (!signal.aborted) update(); }));

  ctx.own.requestsTabBadge = {
    refresh: () => counts.recount(),
    settingChanged: () => counts.applyChange({ settingChanged: true }),
  };
  update();
  return change => {
    // Account switch: onUserChange already cleared state and je:user-data-loaded starts the new user once.
    if (change.user) return;
    counts.applyChange({
      pendingSwitched: change.config.has('DownloadsTabBadgeEnabled'),
      updatesSwitched: change.config.has('DownloadsStatusBadgeEnabled'),
      intervalChanged: change.config.has('DownloadsPollIntervalSeconds'),
      answersChanged: change.answers,
      settingChanged: change.settings.has('requestsStatusBadgeEnabled'),
    });
  };
}
