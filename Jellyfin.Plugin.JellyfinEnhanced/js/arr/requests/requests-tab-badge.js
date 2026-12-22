// /js/arr/requests/requests-tab-badge.js
// Badge on the Requests tab of the Home page: how many requests wait for approval (#1181).
// Shown only to people who can approve. The server answers canApprove, so everyone else stops
// asking after the first reply. Works for the native tab and the Custom Tabs one alike: both
// mount a `.jellyfinenhanced.requests` placeholder inside their panel, and the tab button is the
// one that shares the panel's data-index.
(function () {
  'use strict';

  const JE = window.JellyfinEnhanced;
  const cfg = JE?.pluginConfig;
  if (!cfg?.DownloadsPageEnabled || !cfg.DownloadsTabBadgeEnabled) return;
  if (!cfg.DownloadsUseNativeTab && !cfg.DownloadsUseCustomTabs) return;

  const BADGE_CLASS = 'je-requests-tab-badge';
  const ACCENT_CLASS = 'je-requests-tab-accent';
  const STYLE_ID = 'je-requests-tab-badge-css';
  const LINK_ID = 'je-native-tab-link-requests';
  const logPrefix = '🪼 Jellyfin Enhanced: [requests-tab-badge]';

  /** Accent the stylesheet was last written for. */
  let stylesFor = null;
  /** Pending count last shown, or null when unknown or not applicable. */
  let count = null;
  /** False once the server said this user cannot approve: nothing more to fetch. */
  let allowed = true;
  let timer = null;
  let inFlight = false;
  /** Consecutive answers that did not say whether this user can approve. */
  let unknownAnswers = 0;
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

  /** Draws, updates or removes the badge on every target for the current count. */
  function paint() {
    const show = allowed && typeof count === 'number' && count > 0;
    const text = count > 99 ? '99+' : String(count);
    const targets = findTargets();

    // Only our own two homes: the More menu draws its own copy of the link's badge.
    document.querySelectorAll('.emby-tabs-slider .' + BADGE_CLASS + ', #' + LINK_ID + ' .' + BADGE_CLASS).forEach(function (el) {
      if (!show || !targets.some(function (t) { return t.contains(el); })) el.remove();
    });
    document.querySelectorAll('.' + ACCENT_CLASS).forEach(function (el) {
      if (!show || !cfg.DownloadsTabBadgeAccent || !targets.includes(el)) el.classList.remove(ACCENT_CLASS);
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
        ? (JE.t?.('requests_pending_badge_label_one') || '{count} pending request')
        : (JE.t?.('requests_pending_badge_label') || '{count} pending requests')).replace('{count}', () => String(count));
      if (badge.textContent !== text) badge.textContent = text;
      badge.setAttribute('aria-label', label);
      badge.title = label;
      if (!isLink) target.classList.add('je-requests-tab-badged');
      if (cfg.DownloadsTabBadgeAccent) target.classList.add(ACCENT_CLASS);
    });
  }

  /** Asks the server for the pending count and repaints. A failed or empty answer leaves the badge as it was. */
  async function refresh() {
    if (!allowed || inFlight || !isShown() || document.hidden) return;
    const mine = epoch;
    inFlight = true;
    try {
      const data = await JE.core.api.plugin('/arr/requests/pending-count', { skipRetry: true });
      if (mine !== epoch) return;
      if (data?.canApprove === null || data?.canApprove === undefined) {
        // Not answered yet (Seerr user lookup failed or not linked): try a few more times, then stop.
        if (++unknownAnswers >= 3) { allowed = false; stop(); }
      } else if (data.canApprove !== true) {
        allowed = false;
        count = null;
        stop();
      } else if (typeof data.count === 'number') {
        unknownAnswers = 0;
        count = data.count;
      }
      paint();
    } catch (err) {
      console.debug(logPrefix + ' count unavailable:', err?.message || err);
    } finally {
      inFlight = false;
    }
  }

  /** Stops the periodic recount. */
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  /** Starts the periodic recount at the page's own poll interval, and counts once now. */
  function start() {
    // Already running: the tab watcher calls this on every Home mutation, and must not recount each time.
    if (!allowed || timer) return;
    refresh();
    const seconds = Math.min(300, Math.max(15, Number(cfg.DownloadsPollIntervalSeconds) || 30));
    timer = setInterval(refresh, seconds * 1000);
  }

  /** Starts or stops the recount as the user enters or leaves the Home page. */
  function onNavigate() {
    if (isShown()) start(); else stop();
  }

  // jellyfin-web navigates with pushState, which fires no hashchange: the shared navigation owner sees both.
  JE.core.navigation.onNavigate(onNavigate);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  document.addEventListener('je:requests-changed', refresh);
  document.addEventListener('je:user-data-loaded', function () {
    // A different person may be signed in now: their permission is their own.
    epoch++;
    inFlight = false;
    unknownAnswers = 0;
    allowed = true;
    count = null;
    paint();
    onNavigate();
  });

  // Tab buttons are rebuilt on SPA navigation and by Custom Tabs; draw again whenever they appear.
  JE.helpers.observeTabContainers('requests-tab-badge', '.jellyfinenhanced.requests', function () {
    if (isShown()) paint();
    onNavigate();
  });

  onNavigate();

  JE.requestsTabBadge = { refresh: refresh };
})();
