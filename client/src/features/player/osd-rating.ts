import { playerHost } from './host';
import { decodeItems } from './wire';
import { createPlayerLifetime } from './lifetime';
import { liveFeature } from '../shared/live-feature';
import { osdElement, osdItemId as getCurrentItemId } from '../shared/osd-playback';
const { JE, ApiClient } = playerHost();
const lifetime = createPlayerLifetime(JE, 'osd-rating');
const logPrefix = '🪼 Jellyfin Enhanced: OSD Rating:';
  const CONTAINER_ID = 'je-osd-rating-container';
  const STYLE_ID = 'je-osd-rating-style';
  // Hot cache (per session) so each item is fetched once
  type Rating = { tmdb: string | null; critic: number | null };
  const ratingCache = new Map<string, Rating>();
  const pendingRatings = new Map<string, Promise<Rating | null>>();
  /** Item id -> when a rating that could not be read may be asked for again (updateOsdRating runs on every page change). */
  const retryAt = new Map<string, number>();
  const RETRY_AFTER_MS = 30000;

  // Ratings are the signed-in user's own — drop them on a user switch.
  JE.session?.onUserChange('osd-rating', () => {
    ratingCache.clear();
    pendingRatings.clear();
    retryAt.clear();
  });
  let scheduledUpdate: number | null = null;

  function isEnabled() {
    // Controlled by server config; default true unless explicitly disabled
    return JE.pluginConfig?.ShowRatingInPlayer !== false;
  }

  function normalizeCriticPercent(raw: unknown) {
    if (raw === null || raw === undefined) return null;
    const num = Number(raw);
    if (!Number.isFinite(num)) return null;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  function createTomatoIcon(isRotten: boolean) {
    const span = document.createElement('span');
    span.className = `je-tomato ${isRotten ? 'rotten' : 'fresh'}`;
    return span;
  }

  /** @returns Null when the ratings could not be read, which is not the same as an item without a rating. */
  async function fetchItemRatings(userId: string, itemId: string): Promise<Rating | null> {
    try {
      const result = await ApiClient.ajax({
        type: 'GET',
        url: ApiClient.getUrl('/Items', { userId, Ids: itemId, Fields: 'CommunityRating,CriticRating,Type' }),
        dataType: 'json'
      });
      const item = decodeItems(result)[0];
      if (!item) return { tmdb: null, critic: null };

      let sourceItem = item;
      if ((item.Type === 'Season' || item.Type === 'Episode') && item.SeriesId && !item.CommunityRating && !item.CriticRating) {
        try {
          const seriesResult = await ApiClient.ajax({
            type: 'GET',
            url: ApiClient.getUrl('/Items', { userId, Ids: item.SeriesId, Fields: 'CommunityRating,CriticRating,Type' }),
            dataType: 'json'
          });
          sourceItem = decodeItems(seriesResult)[0] || item;
        } catch (e) {
          console.warn(`${logPrefix} Failed to fetch series rating for ${item.Type}`, e);
          return null;
        }
      }

      const tmdb = sourceItem.CommunityRating != null ? Number(sourceItem.CommunityRating).toFixed(1) : null;
      const critic = normalizeCriticPercent(sourceItem.CriticRating);

      return { tmdb, critic };
    } catch (e) {
      console.warn(`${logPrefix} Failed to fetch rating for ${itemId}`, e);
      return null;
    }
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${CONTAINER_ID} { display: inline-flex; align-items: center; gap: 6px; margin-left: 10px; vertical-align: middle; }
      #${CONTAINER_ID} .je-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 4px; font-weight: 600; line-height: 1; }
      #${CONTAINER_ID} .je-chip.tmdb { color: #ffc107; }
      #${CONTAINER_ID} .je-chip.critic { color: #ffffff; }
      #${CONTAINER_ID} .je-star { font-family: 'Material Icons'; font-size: 16px; color: #ffc107; line-height: 1; }
      #${CONTAINER_ID} .je-text { font-size: 14px; color: inherit; font-weight: 600; line-height: 1; }
      #${CONTAINER_ID} .je-tomato { width: 16px; height: 16px; flex-shrink: 0; background-size: contain; background-repeat: no-repeat; background-position: center; display: inline-block; }
      #${CONTAINER_ID} .je-tomato.fresh { background-image: url(assets/img/fresh.svg); }
      #${CONTAINER_ID} .je-tomato.rotten { background-image: url(assets/img/rotten.svg); }
    `;
    document.head.appendChild(style);
  }

  function injectRating(osdRoot: HTMLElement, rating: Rating, itemId: string) {
    // Switched off while the answer was on its way: it leaves nothing.
    if (!osdRoot || !isEnabled() || (!rating.tmdb && rating.critic === null)) return;
    ensureStyles();

    const osdTimeContainer = osdRoot.querySelector<HTMLElement>('.osdTimeText');
    if (!osdTimeContainer) return;

    osdRoot.querySelectorAll<HTMLElement>(`#${CONTAINER_ID}`).forEach(el => el.remove());

    const container = document.createElement('span');
    container.id = CONTAINER_ID;
    container.dataset.itemId = itemId;

    if (rating.critic !== null) {
      const criticChip = document.createElement('span');
      criticChip.className = 'je-chip critic';
      criticChip.appendChild(createTomatoIcon(rating.critic < 60));

      const criticText = document.createElement('span');
      criticText.className = 'je-text';
      criticText.textContent = `${rating.critic}%`;

      criticChip.appendChild(criticText);
      container.appendChild(criticChip);
    }

    if (rating.tmdb) {
      const tmdbChip = document.createElement('span');
      tmdbChip.className = 'je-chip tmdb';

      const star = document.createElement('span');
      star.className = 'je-star';
      star.textContent = 'star';

      const text = document.createElement('span');
      text.className = 'je-text';
      text.textContent = rating.tmdb;

      tmdbChip.appendChild(star);
      tmdbChip.appendChild(text);
      container.appendChild(tmdbChip);
    }

    if (container.children.length === 0) return;
    osdTimeContainer.insertAdjacentElement('beforebegin', container);
  }

  async function updateOsdRating() {
    const lease = lifetime.lease();
    if (!isEnabled()) {
      console.debug(`${logPrefix} Skipped - feature disabled`);
      return;
    }
    if (!JE.isVideoPage()) {
      return;
    }
    const osdRoot = osdElement('.videoOsdBottom');
    if (!osdRoot) return;

    follow(osdRoot.querySelector('.btnUserRating'));

    const userId = ApiClient.getCurrentUserId?.();
    const itemId = getCurrentItemId();
    const existing = osdRoot.querySelector<HTMLElement>(`#${CONTAINER_ID}`);
    // What plays now has no rating button (a channel): the rating of what played before goes.
    if (!itemId) existing?.remove();
    if (!userId || !itemId) return;

    // Skip re-injection only if the container already shows the correct item
    if (existing && existing.dataset.itemId === itemId) return;

    // Remove stale container from previous episode before injecting new one
    if (existing) existing.remove();

    // Serve from cache if available (including null-rating to avoid refetch loops)
    if (ratingCache.has(itemId)) {
      const cached = ratingCache.get(itemId);
      if (cached && (cached.tmdb || cached.critic !== null)) injectRating(osdRoot, cached, itemId);
      return;
    }

    if ((retryAt.get(itemId) ?? 0) > performance.now()) return;

    // Reuse in-flight fetch
    if (pendingRatings.has(itemId)) {
      const rating = await pendingRatings.get(itemId);
      if (lease.current() && getCurrentItemId() === itemId && osdRoot.isConnected && rating && (rating.tmdb || rating.critic !== null)) injectRating(osdRoot, rating, itemId);
      return;
    }

    const promise = (async () => {
      const rating = await fetchItemRatings(userId, itemId);
      if (lease.current()) {
        if (rating) ratingCache.set(itemId, rating);
        else {
          retryAt.set(itemId, performance.now() + RETRY_AFTER_MS);
          lifetime.timeout(scheduleUpdate, RETRY_AFTER_MS); // a video that just plays changes nothing on the page
        }
      }
      return rating;
    })();

    pendingRatings.set(itemId, promise);

    try {
      const rating = await promise;
      if (lease.current() && getCurrentItemId() === itemId && osdRoot.isConnected && rating && (rating.tmdb || rating.critic !== null)) injectRating(osdRoot, rating, itemId);
    } finally {
      if (pendingRatings.get(itemId) === promise) pendingRatings.delete(itemId);
    }
  }

  let followed: { button: Element; observer: MutationObserver } | null = null;
  /** The next episode comes into the same controls: Jellyfin changes the id on their rating button and adds nothing to the page. */
  function follow(button: Element | null) {
    if (followed?.button === (button ?? undefined)) return;
    followed?.observer.disconnect();
    followed = null;
    if (!button) return;
    const observer = new MutationObserver(() => { void updateOsdRating(); });
    observer.observe(button, { attributes: true, attributeFilter: ['data-id'] });
    followed = { button, observer };
  }

  function scheduleUpdate() {
    if (scheduledUpdate) return;
    scheduledUpdate = lifetime.timeout(() => {
      scheduledUpdate = null;
      if (JE.isVideoPage()) updateOsdRating();
    }, 200);
  }

  function observeOsd() {
    // The player container does not exist yet when this runs, so a dedicated
    // observer always ended up on document.body. Subscribe to the shared body
    // observer instead and ignore batches off the video page.
    return JE.helpers.onBodyMutation('osd-rating', () => {
      if (!JE.isVideoPage()) return;
      void updateOsdRating(); // before the controls are painted, so that the rating does not push them aside later
      scheduleUpdate(); // and once more: the item's id reaches the controls without a node being added
    }, { priority: 1, outsideCards: true });
  }

  function removeRatings() {
    document.querySelectorAll(`#${CONTAINER_ID}`).forEach(el => el.remove());
  }

  JE.initializeOsdRating = liveFeature(JE, {
    name: 'osd-rating', config: ['ShowRatingInPlayer'], enabled: isEnabled,
    start(undo) {
      const observer = observeOsd();
      undo(() => { observer.unsubscribe(); });
      undo(() => { document.getElementById(STYLE_ID)?.remove(); });
      undo(() => { follow(null); });
      undo(removeRatings);
      if (JE.isVideoPage()) void updateOsdRating(); // switched on under controls that are there already
    }
  });

lifetime.onReset(() => {
    ratingCache.clear(); pendingRatings.clear(); retryAt.clear(); scheduledUpdate = null;
    follow(null);
    removeRatings();
});
