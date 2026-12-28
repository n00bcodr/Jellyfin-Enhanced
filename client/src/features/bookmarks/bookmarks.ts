import { bookmarksHost, loadBookmarks, type BookmarkHost } from './host';
import { createLifetime } from './lifetime';
import { liveFeature } from '../shared/live-feature';
import { createBookmarkState } from './state';
import { clearBookmarkMarkers, createMarkerInjection, createMarkers, MARKER_RETRY_MS } from './player-markers';
import { createPlayerDialog } from './player-dialog';
import { playerDurationSeconds, playerVideo, playingItemId } from './player-surface';
import { addsControls, osdElement } from '../shared/osd-playback';
import { createCustomElement } from '../shared/dom';
const { ctx, getApi } = bookmarksHost();
// /js/enhanced/bookmarks/bookmarks.js
// Enhanced bookmarks system with multi-bookmark support, TMDB/TVDB tracking, and visual markers
function install(JE: BookmarkHost) {
  const lifetime = createLifetime(ctx, 'bookmarks');

  if (!JE.pluginConfig?.BookmarksEnabled) {
    console.log('🪼 Jellyfin Enhanced: Bookmarks feature is disabled');
    return;
  }

  const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks:';

  function getCurrentItemData() {
    const itemId = playingItemId();
    if (!itemId) console.debug(`${logPrefix} No item ID found`);
    return itemId ? { itemId } : null;
  }

  const state = createBookmarkState(JE, getApi, getCurrentItemData, lifetime.keep);
  const {addBookmark, updateBookmark, deleteBookmark, deleteAllBookmarks, syncBookmarks, backfillEpisodeMetadata, cleanupOrphanedBookmarks, findBookmarksForItem, fetchItemDetails, formatTimestamp, adjustOffsets} = state;
  lifetime.listen(window, 'je:spoiler-state-changed', state.forgetItemDetails);
  const showBookmarkModal = createPlayerDialog(JE, lifetime, state, getCurrentItemData);
  const createBookmarkMarkers = createMarkers(JE, lifetime);

  /**
   * Update bookmark markers for current video
   * @returns Whether the OSD now shows the playing item's markers (also when it has none).
   */
  async function updateBookmarkMarkersForCurrentVideo(): Promise<boolean> {
    const isCurrent = lifetime.current();
    const video = playerVideo();
    if (!video && playerDurationSeconds(null) === null) return false;
    const itemData = getCurrentItemData();
    if (!itemData) return false;

    const details = await fetchItemDetails(itemData.itemId);
    if (!isCurrent() || getCurrentItemData()?.itemId !== itemData.itemId) return false;
    if (!details) {
      console.log(`${logPrefix} Failed to fetch item details`);
      return false;
    }

    const { bookmarks: bookmarksList } = findBookmarksForItem(
      details.itemId,
      details.tmdbId,
      details.tvdbId,
      details.seasonNumber,
      details.episodeNumber,
      details.mediaType
    );
    if (document.querySelector('.videoPlayerContainer video') !== video) return false;
    return createBookmarkMarkers(video, bookmarksList);
  }
  // One that was added, moved or deleted is on the player's bar in the task of the press, and gone again when that failed.
  lifetime.listen(document, 'je-bookmarks-updated', () => { void updateBookmarkMarkersForCurrentVideo(); });

  // Public API
  ctx.own.bookmarks = {
    add: addBookmark,
    update: updateBookmark,
    delete: deleteBookmark,
    deleteAll: deleteAllBookmarks,
    findForItem: findBookmarksForItem,
    showModal: showBookmarkModal,
    updateMarkers: updateBookmarkMarkersForCurrentVideo,
    formatTimestamp,
    syncBookmarks, itemDetails: fetchItemDetails,
    cleanupOrphaned: cleanupOrphanedBookmarks,
    backfillEpisodeMetadata,
    adjustOffsets
  };

  /**
   * Add bookmark button to the video player OSD
   */
  function addOsdBookmarkButton() {
    // Don't add if already exists (a hidden OSD of an earlier playback can have its own)
    if (osdElement('#jeBookmarkBtn')) return;

    const controlsContainer = osdElement('.videoOsdBottom .buttons.focuscontainer-x');
    if (!controlsContainer) return;

    // Find the native settings button to insert before
    const nativeSettingsButton = controlsContainer.querySelector<HTMLButtonElement>('.btnVideoOsdSettings');
    if (!nativeSettingsButton) return;

    const bookmarkBtn = createCustomElement('button', 'paper-icon-button-light');
    bookmarkBtn.id = 'jeBookmarkBtn';
    bookmarkBtn.classList.add('autoSize', 'paper-icon-button-light');
    bookmarkBtn.title = JE.t('shortcut_BookmarkCurrentTime');
    bookmarkBtn.innerHTML = '<span class="largePaperIconButton material-icons" aria-hidden="true">bookmark_add</span>';

    bookmarkBtn.onclick = (e) => {
      e.stopPropagation();
      showBookmarkModal('add');
    };

    // Insert before the settings button
    nativeSettingsButton.parentElement?.insertBefore(bookmarkBtn, nativeSettingsButton);
    console.log(`${logPrefix} ✓ Added OSD bookmark button`);
  }

  /**
   * Initialize bookmarks system
   */
  ctx.own.initializeBookmarks = (function() {
    let initialized = false;
    let cleanupFunctions: (() => void)[] = [];

    return liveFeature(JE, {
      name: 'bookmarks-player', config: ['BookmarksEnabled'], words: true,
      enabled: () => !!JE.pluginConfig?.BookmarksEnabled,
      start(undo) {
        initialize();
        undo(() => { ctx.own.cleanupBookmarks?.(); });
        return change => {
          const button = change.words && osdElement('#jeBookmarkBtn');
          if (button) button.title = JE.t('shortcut_BookmarkCurrentTime');
        };
      }
    });

    function initialize() {
      // Prevent multiple initializations
      if (initialized) {
        console.log(`${logPrefix} Already initialized, skipping...`);
        return;
      }
      initialized = true;

      console.log(`${logPrefix} Initializing enhanced bookmarks...`);

      // Fire-and-forget: backfill each signed-in user's existing bookmarks with episode metadata, once.
      let backfilled: unknown = null;
      const backfill = () => {
        if (backfilled === JE.userConfig) return;
        backfilled = JE.userConfig;
        // Bookmarks that did not come with the start-up answers are asked for once: their marks belong on the player's bar.
        const there = JE.userConfig?.bookmarkRevision !== null ? Promise.resolve() : loadBookmarks(JE, getApi).then(loaded => {
          if (loaded) document.dispatchEvent(new CustomEvent('je-bookmarks-updated', { detail: { reason: 'elsewhere' } }));
        });
        there.then(backfillEpisodeMetadata).catch(e => console.warn(`${logPrefix} Backfill failed:`, e));
      };
      backfill();
      document.addEventListener('je:user-data-loaded', backfill);
      cleanupFunctions.push(() => document.removeEventListener('je:user-data-loaded', backfill));

      const markers = createMarkerInjection(updateBookmarkMarkersForCurrentVideo, () => retryMarkers());
      const osdObserverId = 'je-bookmarks-osd';

      function debounce<T extends unknown[]>(callback: (...args: T) => void, delay: number) {
        let timer: number | undefined;
        const cancel = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; };
        cleanupFunctions.push(cancel);
        return (...args: T) => {
          cancel();
          const current = lifetime.current();
          timer = window.setTimeout(() => {timer = undefined; if (initialized && current()) callback(...args);}, delay);
        };
      }
      // Debounced OSD injection - prevents rapid re-injection
      const debouncedOsdInjection = debounce(() => {
        if (!JE.isVideoPage() || !osdElement('.videoOsdBottom')) return;
        addOsdBookmarkButton();
        markers.inject();
      }, 200);
      const retryMarkers = debounce(debouncedOsdInjection, MARKER_RETRY_MS);

      const withControls = JE.helpers.onBodyMutation('je-bookmarks-button', records => {
        if (JE.isVideoPage() && addsControls(records)) addOsdBookmarkButton();
      }, { priority: 1, outsideCards: true });
      cleanupFunctions.push(() => withControls.unsubscribe());

      // Managed observer: only watches when on video page
      function ensureOsdObserver() {
        if (!JE.isVideoPage()) {
          JE.helpers.disconnectObserver(osdObserverId);
          return;
        }

        // Create observer that watches for OSD appearance
        JE.helpers.createObserver(
          osdObserverId,
          debouncedOsdInjection,
          document.body,
          { childList: true, subtree: true }
        );
      }

      // Debounced handlers for video events
      const handlePlayingEvent = debounce((e: Event) => {
        if (e.target instanceof HTMLVideoElement && JE.isVideoPage()) {
          debouncedOsdInjection();
        }
      }, 300);

      const handleMetadataEvent = debounce((e: Event) => {
        if (e.target instanceof HTMLVideoElement && JE.isVideoPage()) {
          debouncedOsdInjection();
        }
      }, 300);

      const handleViewShow = () => {
        if (JE.isVideoPage()) {
          markers.reset(); // Reset for new page
          ensureOsdObserver();
          debouncedOsdInjection();
        } else {
          // Clean up when leaving video page
          markers.reset();
          JE.helpers.disconnectObserver(osdObserverId);
        }
      };

      // Register event listeners with cleanup tracking
      document.addEventListener('playing', handlePlayingEvent, true);
      cleanupFunctions.push(() => document.removeEventListener('playing', handlePlayingEvent, true));

      document.addEventListener('loadedmetadata', handleMetadataEvent, true);
      cleanupFunctions.push(() => document.removeEventListener('loadedmetadata', handleMetadataEvent, true));

      document.addEventListener('viewshow', handleViewShow);
      cleanupFunctions.push(() => document.removeEventListener('viewshow', handleViewShow));

      // Initial setup if already on video page
      if (JE.isVideoPage()) {
        ensureOsdObserver();
        debouncedOsdInjection();
      }

      // Store cleanup function globally
      ctx.own.cleanupBookmarks = function() {
        lifetime.cancelPending();
        cleanupFunctions.forEach(fn => fn());
        clearBookmarkMarkers();
        document.querySelectorAll('#jeBookmarkBtn, .je-bm-player-modal-overlay').forEach(el => el.remove());
        cleanupFunctions = [];
        JE.helpers.disconnectObserver(osdObserverId);
        initialized = false;
        console.log(`${logPrefix} Cleaned up`);
      };

      lifetime.keep(ctx.own.cleanupBookmarks);
      console.log(`${logPrefix} ✓ Initialized`);
    }
  })();

}
install(ctx.core);
