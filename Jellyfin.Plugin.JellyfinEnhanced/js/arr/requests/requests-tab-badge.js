// /js/arr/requests/requests-tab-badge.js
// Badge on the Requests tab of the Home page. It shows one of two numbers, each with its own setting:
// - to people who can approve: how many requests wait for approval (#1181);
// - to everyone else: how many of their own requests changed status since they last opened the
//   page (#1182). Opening the page clears it.
// The server says which of them a user has, so the rest stops being asked for. Works for the native tab and the Custom Tabs one alike: both
// mount a `.jellyfinenhanced.requests` placeholder inside their panel, and the tab button is the
// one that shares the panel's data-index.
(function () {
  'use strict';

  const JE = window.JellyfinEnhanced;
  const cfg = JE?.pluginConfig;
  if (!cfg?.DownloadsPageEnabled || (!cfg.DownloadsTabBadgeEnabled && !cfg.DownloadsStatusBadgeEnabled)) return;
  if (!cfg.DownloadsUseNativeTab && !cfg.DownloadsUseCustomTabs) return;

  const BADGE_CLASS = 'je-requests-tab-badge';
  const ACCENT_CLASS = 'je-requests-tab-accent';
  const STYLE_ID = 'je-requests-tab-badge-css';
  const LINK_ID = 'je-native-tab-link-requests';
  const logPrefix = '🪼 Jellyfin Enhanced: [requests-tab-badge]';

  /** Accent the stylesheet was last written for. */
  let stylesFor = null;
  /**
   * The two counts, the first that applies wins. `allowed` is false once the server said this one is
   * not for this user (nothing more to fetch), true once it said it is, null before that. `count` is
   * the last known number. `unknown` counts consecutive answers that said neither.
   */
  const pending = {
    path: '/arr/requests/pending-count', answer: 'canApprove', accent: cfg.DownloadsTabBadgeAccent,
    label: 'requests_pending_badge_label', fallback: ['{count} pending request', '{count} pending requests'],
    enabled: () => !!cfg.DownloadsTabBadgeEnabled, allowed: null, count: null, unknown: 0,
  };
  const updates = {
    path: '/arr/requests/status-changes', answer: 'tracked', accent: cfg.DownloadsStatusBadgeAccent,
    label: 'requests_updates_badge_label', fallback: ['{count} request update', '{count} request updates'],
    // The user's own switch, read each time: it can change while the page is open.
    enabled: () => !!cfg.DownloadsStatusBadgeEnabled && JE.currentSettings?.requestsStatusBadgeEnabled !== false,
    allowed: null, count: null, unknown: 0,
  };
  let timer = null;
  let inFlight = false;
  /** How often to recount: the page's own poll interval. */
  const pollMs = Math.min(300, Math.max(15, Number(cfg.DownloadsPollIntervalSeconds) || 30)) * 1000;
  /** The Requests page showed its list and the server has not confirmed it yet. */
  let seenQueued = false;
  /** When an unconfirmed visit is given up: sent much later it would clear changes made since, never shown. */
  let seenExpires = 0;
  /** It showed its list again while a recount was running. */
  let shownMeanwhile = false;
  /** Bumped on sign-out or user change so a late reply is dropped. */
  let epoch = 0;

  /** @returns {boolean} Whether the current URL is the Home page. */
  function isOnHome() {
    const hash = window.location.hash;
    return hash === '' || hash === '#/home' || hash === '#/home.html'
      || hash.indexOf('#/home?') !== -1 || hash.indexOf('#/home.html?') !== -1
      || hash.indexOf('#/home#') === 0 || hash.indexOf('#/home.html#') === 0;
  }

  /** @returns {boolean} Whether a Requests entry is on screen: the Home tab strip, or the header link that stays on every page. */
  function isShown() {
    return isOnHome() || !!document.getElementById(LINK_ID);
  }

  /** Adds the badge CSS once; colours follow the theme accent. */
  function injectStyles() {
    const accent = JE.themer?.getThemeVariables?.()?.primaryAccent || '#00a4dc';
    if (accent === stylesFor && document.getElementById(STYLE_ID)) return;
    stylesFor = accent;
    JE.core.ui.injectCss(STYLE_ID, `
      .emby-tab-button.${ACCENT_CLASS} .emby-button-foreground, #${LINK_ID}.${ACCENT_CLASS} { color: ${accent}; }
      .emby-tab-button.je-requests-tab-badged { position: relative; }
      .${BADGE_CLASS} {
        display: inline-flex; align-items: center; justify-content: center;
        min-width: 1.35em; height: 1.35em; padding: 0 0.4em; margin-inline-start: 0.5em;
        border-radius: 0.7em; box-sizing: border-box;
        background: ${accent}; color: #fff; font-size: 0.75em; font-weight: 600; line-height: 1;
      }
      .${BADGE_CLASS}.je-requests-tab-badge-link {
        position: absolute; top: 0; right: 0; margin: 0; font-size: 0.65em; pointer-events: none;
      }
      /* The header link is a round button that clips its corners, so sit the badge inside the circle. */
      #${LINK_ID} > .${BADGE_CLASS}.je-requests-tab-badge-link { top: 6px; right: 6px; }
      #${LINK_ID} { position: relative; }
      .je-launcher-icon:has(.je-requests-tab-badge-link) { position: relative; }
      /* Link folded into the header's More menu: mark the More button too, so the count is not hidden. */
      .je-header-actions-host:has(#${LINK_ID}.je-header-overflowed .${BADGE_CLASS}) #je-header-launcher { position: relative; }
      .je-header-actions-host:has(#${LINK_ID}.je-header-overflowed .${BADGE_CLASS}) #je-header-launcher::after {
        content: ''; position: absolute; top: 8px; right: 8px; width: 0.6em; height: 0.6em;
        border-radius: 50%; background: ${accent};
      }
    `);
  }

  /** @returns {HTMLElement[]} Every element that should carry the badge right now. */
  function findTargets() {
    const targets = [];
    document.querySelectorAll('.jellyfinenhanced.requests').forEach(function (marker) {
      const panel = marker.closest('.tabContent');
      const index = panel?.getAttribute('data-index');
      if (index == null) return;
      document.querySelectorAll('.emby-tabs-slider .emby-tab-button[data-index="' + index + '"]').forEach(function (btn) {
        if (!targets.includes(btn)) targets.push(btn);
      });
    });
    const link = document.getElementById(LINK_ID);
    if (link) targets.push(link);
    return targets;
  }

  /** @returns {boolean} Whether a count is on and the server has not ruled it out for this user. */
  const applies = (source) => source.enabled() && source.allowed !== false;

  /** @returns {object|null} The count to show: approvers keep the pending one, also at zero. */
  function shownSource() {
    if (applies(pending) && pending.allowed) return pending;
    return applies(updates) && updates.allowed ? updates : null;
  }

  /** Draws, updates or removes the badge on every target for the current count. */
  function paint() {
    const source = shownSource();
    const count = source?.count;
    const show = typeof count === 'number' && count > 0;
    const text = count > 99 ? '99+' : String(count);
    const targets = findTargets();

    // Only our own two homes: the More menu draws its own copy of the link's badge.
    document.querySelectorAll('.emby-tabs-slider .' + BADGE_CLASS + ', #' + LINK_ID + ' .' + BADGE_CLASS).forEach(function (el) {
      if (!show || !targets.some(function (t) { return t.contains(el); })) el.remove();
    });
    document.querySelectorAll('.' + ACCENT_CLASS).forEach(function (el) {
      if (!show || !source.accent || !targets.includes(el)) el.classList.remove(ACCENT_CLASS);
    });
    if (!show) return;

    injectStyles();
    targets.forEach(function (target) {
      const isLink = target.id === LINK_ID;
      let badge = target.querySelector('.' + BADGE_CLASS);
      if (!badge) {
        badge = document.createElement('span');
        badge.className = BADGE_CLASS + (isLink ? ' je-requests-tab-badge-link' : '');
        (isLink ? target : (target.querySelector('.emby-button-foreground') || target)).appendChild(badge);
      }
      const label = (count === 1
        ? (JE.t?.(source.label + '_one') || source.fallback[0])
        : (JE.t?.(source.label) || source.fallback[1])).replace('{count}', () => String(count));
      if (badge.textContent !== text) badge.textContent = text;
      badge.setAttribute('aria-label', label);
      badge.title = label;
      if (!isLink) target.classList.add('je-requests-tab-badged');
      if (source.accent) target.classList.add(ACCENT_CLASS);
    });
  }

  /**
   * Asks the server for one count and keeps the answer. A failed call throws; one without a number
   * leaves the count as it was.
   * @param {object} source - `pending` or `updates`.
   * @param {boolean} [seen] - Tell the server the user has seen their requests instead of only asking.
   * @returns {Promise<boolean>} Whether the server settled it: with a number, or by ruling this count out.
   */
  async function ask(source, seen) {
    const mine = epoch;
    const data = await JE.core.api.plugin(source.path + (seen ? '/seen' : ''), seen ? { method: 'POST', skipRetry: true } : { skipRetry: true });
    if (mine !== epoch) return false;
    const answer = data?.[source.answer];
    if (answer === null || answer === undefined) {
      // Not answered (Seerr user lookup failed or not linked): try a few more times, then stop. Someone
      // who had an answer before is linked, so that is an outage: keep asking.
      if (source.allowed !== true && ++source.unknown >= 3) source.allowed = false;
      return source.allowed === false;
    }
    source.unknown = 0;
    source.allowed = answer === true;
    if (!source.allowed) source.count = null;
    else if (typeof data.count === 'number') source.count = data.count;
    return !source.allowed || typeof data.count === 'number';
  }

  /** Runs ask() and turns a failed call into "not settled". */
  async function tryAsk(source, seen) {
    try {
      return await ask(source, seen);
    } catch (err) {
      console.debug(logPrefix + ' count unavailable:', err?.message || err);
      return false;
    }
  }

  /** Recounts what applies to this user and repaints. A failed or empty answer leaves the badge as it was. */
  async function refresh() {
    if (inFlight || document.hidden || !(seenQueued || isShown())) return;
    const mine = epoch;
    inFlight = true;
    if (Date.now() > seenExpires) seenQueued = false;
    const seen = seenQueued;
    shownMeanwhile = false;
    if (applies(pending)) await tryAsk(pending);
    if (mine === epoch) {
      // A visit is recorded whichever count is shown and even while the user has theirs switched off, so
      // that turning it on later does not bring back what they have already looked at.
      const record = seen && !!cfg.DownloadsStatusBadgeEnabled && updates.allowed !== false;
      let recorded = true;
      if (record) recorded = await tryAsk(updates, true);
      else if (!pending.allowed && applies(updates)) await tryAsk(updates);
      // Not confirmed: stays owed, and the next recount tries again.
      if (mine === epoch && seen) seenQueued = !recorded || shownMeanwhile;
    }
    if (mine !== epoch) return;
    inFlight = false;
    paint();
    if (!applies(pending) && !applies(updates)) stop();
    if (shownMeanwhile) refresh();
  }

  /**
   * The Requests page has just loaded its list: recount and, if it is on screen, count the user's own
   * changes as seen.
   * @param {CustomEvent} event - Carries `detail.shown`.
   */
  function onRequestsChanged(event) {
    if (event.detail?.shown) {
      seenQueued = true;
      seenExpires = Date.now() + pollMs * 1.5;
      shownMeanwhile = inFlight;
    }
    refresh();
  }

  /** The user turned their own count on or off: show or hide it at once. */
  function settingChanged() {
    paint();
    onNavigate();
    refresh();
  }

  /** Stops the periodic recount. */
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  /** Starts the periodic recount at the page's own poll interval, and counts once now. */
  function start() {
    // Already running: the tab watcher calls this on every Home mutation, and must not recount each time.
    if (timer || (!applies(pending) && !applies(updates))) return;
    refresh();
    timer = setInterval(refresh, pollMs);
  }

  /** Starts or stops the recount as the user enters or leaves the Home page. */
  function onNavigate() {
    if (isShown()) start(); else stop();
  }

  // jellyfin-web navigates with pushState, which fires no hashchange: the shared navigation owner sees both.
  JE.core.navigation.onNavigate(onNavigate);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  document.addEventListener('je:requests-changed', onRequestsChanged);
  document.addEventListener('je:user-data-loaded', function () {
    // A different person may be signed in now: their permission is their own.
    epoch++;
    inFlight = false;
    seenQueued = false;
    shownMeanwhile = false;
    [pending, updates].forEach(function (source) { source.allowed = null; source.count = null; source.unknown = 0; });
    paint();
    onNavigate();
  });

  // Tab buttons are rebuilt on SPA navigation and by Custom Tabs; draw again whenever they appear.
  JE.helpers.observeTabContainers('requests-tab-badge', '.jellyfinenhanced.requests', function () {
    if (isShown()) paint();
    onNavigate();
  });

  onNavigate();

  JE.requestsTabBadge = { refresh: refresh, settingChanged: settingChanged };
})();
