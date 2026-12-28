import { pressOnce } from '../../core/ui/held-key';
import { isTvBackKey } from '../../core/ui/tv-back';
import { continuesPlayback, followEnd, formatRuntime, inWindow, isPress, pauseImageUrls, renderPauseProgress, windowOpen, worthRetrying } from './pause-view';
import { createPauseExtensions } from './pause-extensions';
import { createPlayerLifetime } from './lifetime';
import { pauseStyles } from './pause-styles';
import { playerHost } from './host';
import { decodeItem, type Item } from './wire';
const { JE, ApiClient, ctx } = playerHost();
const lifetime = createPlayerLifetime(JE, 'pause-screen');
const DOUBLE_CLICK_MS = 500; // Windows' own time for the second press
const MAX_KEPT_IMAGES = 6; // two titles' artwork, so what the overlay shows is never released
JE.initializePauseScreen = function() {
    // Only run if the feature is enabled in the user's settings
    if (!JE.currentSettings.pauseScreenEnabled) {
        JE.pauseScreenInstance?.destroy();
        console.log('🪼 Jellyfin Enhanced: Custom Pause Screen is disabled.');
        return;
    }
      const delayMs = (JE.currentSettings.pauseScreenDelaySeconds ?? 5) * 1000;
      if (JE.pauseScreenInstance?.overlay?.isConnected) {
          JE.pauseScreenInstance.setDelay(delayMs); // changed, or another user's after a user switch
          return;
      }
      JE.pauseScreenInstance?.destroy();
      const nowPlaying = () => ctx.own.nowPlaying;

      class JellyfinPauseScreen {
        generation = 0;
        destroyed = false;
        currentVideo: (HTMLVideoElement) | null = null;
        currentItemId: (string) | null = null;
        readyItemId: (string) | null = null;
        failedItemId: (string) | null = null; // could not be loaded in this pause: shown as an error, asked for again at the next pause
        askAgain = false; // nobody knew what plays when the pause began: asked once more before the screen would come
        syncing = 0;
        pictureMissed = false; // one did not come in time: asked for again at the next pause
        cleanupListeners: (() => void) | null = null;
        imgBlobCache = new Map<string, string>();
        itemCache = new Map<string, { item: Item; domain: string }>();
        fetchAbort: (AbortController) | null = null;
        observer: (import('./host').Subscription) | null = null;
        prevFocused: (Element) | null = null;
        pauseScreenDelayMs = delayMs;
        pauseScreenTimer: (number) | null = null;
        stopEnd: (() => void) | undefined;
        lastUserInteractionAt = performance.now();
        interactionListeners: ({ event: string; listener: EventListener }[]) | null = null;
        _dismissedThisPause = false;
        leaveStep: (() => void) | undefined;
        overlay = document.createElement('div');
        overlayContent = document.createElement('div');
        overlayLogo = document.createElement('img');
        overlayPlot = document.createElement('div');
        overlayDetails = document.createElement('div');
        overlayDisc = document.createElement('img');
        overlayBackdrop = document.createElement('div');
        progressWrap = document.createElement('div');
        progressBar = document.createElement('div');
        progressMeta = document.createElement('div');
        focusStart = document.createElement('div');
        focusEnd = document.createElement('div');
        closeButton = document.createElement('button');
        extensions: ReturnType<typeof createPauseExtensions> | null = null;
        keyboardListener: ((e: KeyboardEvent) => void) | null = null;
        releaseReset: (() => void) | undefined;
        releaseUser: (() => void) | undefined;
        readonly imageRequests = new Set<AbortController>();
        constructor() {
          this.init();
        }

        init() {
          this.releaseReset = lifetime.onReset(() => { if (!this.destroyed && !continuesPlayback(JE, this.currentVideo)) this.clearState(); });
          this.releaseUser = JE.session?.onUserChange('pause-screen', () => {
            if (this.destroyed) return;
            this.clearState();
            for (const url of this.imgBlobCache.values()) URL.revokeObjectURL(url);
            this.imgBlobCache.clear();
            this.itemCache.clear();
          });

          this.injectStyles();
          this.createOverlay();
          this.setupKeyboardAccessibility();
          this.setupVideoObserver();
        }

        /** Whose session it is now: jellyfin-web's store has no token of a user who does not want to be remembered. */
        authorization() {
          return { "Authorization": `MediaBrowser Token="${ApiClient.accessToken()}"` };
        }

        injectStyles() {
          const style = document.createElement("style");
          style.id = "pause-screen-style";
          style.textContent = pauseStyles;
          document.head.appendChild(style);
        }

        createOverlay() {
          // Root overlay
          this.overlay = document.createElement("div");
          this.overlay.id = "pause-screen-overlay";
          this.overlay.setAttribute("role", "dialog");
          this.overlay.setAttribute("aria-hidden", "true");
          this.overlay.setAttribute("aria-modal", "true");

          this.focusStart = document.createElement('div');
          this.focusStart.id = 'pause-screen-focus-start';
          this.focusStart.tabIndex = 0;

          this.focusEnd = document.createElement('div');
          this.focusEnd.id = 'pause-screen-focus-end';
          this.focusEnd.tabIndex = 0;

          // Content wrapper
          this.overlayContent = document.createElement("div");
          this.overlayContent.id = "pause-screen-content";
          this.overlayContent.tabIndex = -1;

          // Backdrop layer
          this.overlayBackdrop = document.createElement("div");
          this.overlayBackdrop.id = "pause-screen-backdrop";

          // UI nodes
          this.overlayLogo = document.createElement("img");
          this.overlayLogo.id = "pause-screen-logo";

          this.overlayDetails = document.createElement("div");
          this.overlayDetails.id = "pause-screen-details";

          this.overlayPlot = document.createElement("div");
          this.overlayPlot.id = "pause-screen-plot";

          this.progressWrap = document.createElement("div");
          this.progressWrap.id = "pause-screen-progress-wrap";
          this.progressBar = document.createElement("div");
          this.progressBar.id = "pause-screen-progress-bar";
          const fill = document.createElement("span");
          this.progressBar.appendChild(fill);
          this.progressMeta = document.createElement("div");
          this.progressMeta.id = "pause-screen-progress-meta";
          this.progressMeta.innerHTML = `
              <span class="progress-time"></span>
              <span class="progress-percentage"></span>
              <span class="progress-ends-at"></span>
          `;
          this.progressWrap.appendChild(this.progressBar);
          this.progressWrap.appendChild(this.progressMeta);

          this.overlayDisc = document.createElement("img");
          this.overlayDisc.id = "pause-screen-disc";

          const closeButton = document.createElement("button");
          closeButton.id = "pause-screen-close-btn";
          closeButton.innerHTML = "&times;";
          closeButton.onclick = () => {
              this.hideOverlay(true);
              this.keepSecondPress();
          };
          this.closeButton = closeButton;

          // Assemble
          this.overlayContent.appendChild(this.overlayBackdrop);
          this.overlayContent.appendChild(this.overlayLogo);
          this.overlayContent.appendChild(this.overlayDetails);
          this.overlayContent.appendChild(this.overlayPlot);
          this.overlayContent.appendChild(this.progressWrap);
          this.overlayContent.appendChild(closeButton);

          this.overlay.appendChild(this.focusStart);
          this.overlay.appendChild(this.overlayContent);
          this.overlay.appendChild(this.overlayDisc);
          this.extensions = createPauseExtensions(this.overlay, this.overlayDisc);
          this.overlay.appendChild(this.focusEnd);

          document.body.appendChild(this.overlay);

          // A click or tap plays on at once: a long press speeds up a playing video only, never a paused one.
          this.overlay.addEventListener('click', event => {
            if (event.target !== this.overlay && event.target !== this.overlayContent) return;
            this.hideOverlay();
            this.resume();
            this.keepSecondPress();
          });

          // Focus trap behavior
          const trap = (e: Event) => {
            if (this.overlay.getAttribute('aria-hidden') === 'false') {
              if (e.target === this.focusStart) this.overlayContent.focus();
              if (e.target === this.focusEnd) this.overlayContent.focus();
            }
          };
          this.focusStart.addEventListener('focus', trap);
          this.focusEnd.addEventListener('focus', trap);
        }

        /**
         * The second press of a double click belongs to the pause screen as the first did. The player behind would pause
         * again and switch fullscreen on or off.
         */
        keepSecondPress() {
          const types = ['pointerdown', 'pointerup', 'pointercancel', 'click', 'dblclick', 'keydown'];
          let ours = false;
          const take = (event: Event) => {
            if (event.type === 'keydown') { end(); return; }
            // However long the second press is held, its double click comes when it is let go: the time counts from there.
            clearTimeout(timer);
            if (event.type === 'pointerdown') ours = true;
            else timer = setTimeout(end, DOUBLE_CLICK_MS);
            if (event.type === 'pointerup' || event.type === 'pointercancel') return;
            // A double click right after the first press is never one of the player's own.
            if (ours || event.type === 'dblclick') event.stopImmediatePropagation();
            if (event.type === 'dblclick') end();
            // Its double click comes in the same task. A later click without a press is one of a key or a script.
            if (event.type === 'click') setTimeout(() => { ours = false; });
          };
          const end = () => { for (const type of types) window.removeEventListener(type, take, true); };
          let timer = setTimeout(end, DOUBLE_CLICK_MS);
          for (const type of types) window.addEventListener(type, take, true);
        }

        /** Plays on. In a SyncPlay group everybody does: the server takes back what one player does by itself. */
        resume() {
          if (!this.currentVideo?.paused || ctx.own.player?.group?.play()) return;
          this.currentVideo.play().catch(err => console.warn("🪼 Jellyfin Enhanced: Play() blocked:", err));
        }

        /**
         * D-pad handling for TV layouts: the arrows stay on the overlay instead of
         * reaching the player behind it, and Back closes only the overlay.
         * @param {KeyboardEvent} e
         * @returns {boolean} True when the event was consumed.
         */
        handleRemoteKey(e: KeyboardEvent) {
          const swallow = () => {
            e.preventDefault();
            e.stopImmediatePropagation();
          };

          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            swallow();
            this.closeButton.focus();
            return true;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            swallow();
            this.overlayContent.focus();
            return true;
          }
          if (isTvBackKey(e)) {
            swallow();
            this.hideOverlay(true);
            return true;
          }
          return false;
        }

        setupKeyboardAccessibility() {
          // Space/Enter resumes when overlay visible; on the cross it closes the overlay only, as a click there does
          this.keyboardListener = (e) => {
            if (inWindow(e.target)) return;
            if (this.overlay.getAttribute('aria-hidden') === 'false') {
              if (JE.core.ui.isTvLayout() && this.handleRemoteKey(e)) return;
              if (this.extensions?.ownsKey(e)) return;
              if (isPress(e)) {
                e.preventDefault();
                e.stopPropagation(); // stop Jellyfin binding
                const dismissed = document.activeElement === this.closeButton;
                this.hideOverlay(dismissed);
                if (!dismissed) this.resume();
              }
              // Keep Tab inside
              if (e.code === 'Tab') {
                // force focus to content if outside
                if (!this.overlay.contains(document.activeElement)) {
                  this.overlayContent.focus();
                  e.preventDefault();
                }
              }
            }
          };
          document.addEventListener('keydown', this.keyboardListener, { capture: true });
        }

        setupVideoObserver() {
          this.observer = JE.helpers.onBodyMutation('pausescreen', () => this.checkForVideoChanges(), { outsideCards: true });
          this.checkForVideoChanges();
        }

        resetPauseScreenTimer() {
          this.lastUserInteractionAt = performance.now();
          this.schedulePauseOverlayDelay();
        }

        /** Another delay: it counts from now, unless the overlay is shown already. */
        setDelay(ms: number) {
          this.pauseScreenDelayMs = ms;
          if (this.overlay.getAttribute('aria-hidden') !== 'false') this.schedulePauseOverlayDelay();
        }

        /** Switched on while a video is paused: nothing says "pause" again, which is what finds out what plays. */
        joinPause() {
          const video = this.currentVideo;
          if (!video?.paused || video.ended) return;
          this.lookUp(video);
        }

        /** Finds out what is paused; the delay counts from then. A server that has just heard of this device again may not know it yet. */
        lookUp(video: HTMLVideoElement) {
          this.askAgain = true;
          void this.syncItem(video).then(itemId => { if ((itemId || !this.currentItemId) && video === this.currentVideo && video.paused) this.schedulePauseOverlayDelay(); });
        }

        nameCross() { this.closeButton.setAttribute('aria-label', JE.t('awards_close')); }

        /** The interface has another language. */
        sayAgain() {
          this.nameCross();
          if (!this.currentItemId || !this.currentVideo) return;
          this.readyItemId = null;
          void this.syncItem(this.currentVideo);
        }

        schedulePauseOverlayDelay() {
          if (this.pauseScreenTimer) {
            clearTimeout(this.pauseScreenTimer);
            this.pauseScreenTimer = null;
          }

          if (!this.currentVideo || !this.currentVideo.paused || this.currentVideo.ended) {
            return;
          }

          // User already dismissed the pause screen for this pause — don't show again
          if (this._dismissedThisPause) {
            return;
          }

          const tryShowWhenIdle = () => {
            const video = this.currentVideo;
            // (Dismissed: whatever was touched while the overlay showed has started the delay again.)
            if (!video || !video.paused || video.ended || this._dismissedThisPause) {
              this.pauseScreenTimer = null;
              return;
            }

            // The user is busy with an open window or menu. The delay starts again once it has closed.
            if (windowOpen()) {
              this.lastUserInteractionAt = performance.now();
              this.pauseScreenTimer = setTimeout(tryShowWhenIdle, 500);
              return;
            }

            const idleFor = performance.now() - this.lastUserInteractionAt;
            if (idleFor >= this.pauseScreenDelayMs) {
              if (this.syncing) {
                this.pauseScreenTimer = setTimeout(tryShowWhenIdle, 250);
                return;
              }
              this.pauseScreenTimer = null;
              const sourceId = nowPlaying().itemIdFromSource(video);
              const shownId = this.readyItemId ?? this.failedItemId;
              if (sourceId && sourceId !== this.readyItemId && sourceId !== this.failedItemId) {
                this.syncItem(video).then(() => this.schedulePauseOverlayDelay());
                return;
              }
              if (!shownId && this.askAgain) {
                this.askAgain = false;
                // The delay is over already, unless somebody has touched something meanwhile.
                this.syncItem(video).then(() => { if (this.pauseScreenTimer === null) tryShowWhenIdle(); });
                return;
              }
              if (shownId && shownId === this.currentItemId) this.showOverlay();
              return;
            }

            const remainingDelay = Math.max(100, this.pauseScreenDelayMs - idleFor);
            this.pauseScreenTimer = setTimeout(tryShowWhenIdle, remainingDelay);
          };

          this.pauseScreenTimer = setTimeout(tryShowWhenIdle, this.pauseScreenDelayMs);
        }

        /** Listen for the interaction that postpones the overlay while there is a video (handleVideoChange to clearState). */
        setupInteractionListeners() {
          if (this.interactionListeners) return;
          // Track last mouse position for movement threshold
          let lastMouseX: number | null = null;
          let lastMouseY: number | null = null;
          const MOUSE_MOVE_THRESHOLD = 15; // pixels - only reset if moved more than this

          const resetTimer = () => this.resetPauseScreenTimer();

          // Events that always reset the timer
          const resetEvents = ['mousedown', 'click', 'touchstart', 'touchmove', 'keydown', 'wheel'];

          this.interactionListeners = resetEvents.map(event => {
            const listener = resetTimer;
            document.addEventListener(event, listener, { passive: true });
            return { event, listener };
          });

          // Handle mousemove based on threshold
          const handleMouseMove: EventListener = (e) => {
            if (!(e instanceof MouseEvent)) return;
            const currentX = e.clientX;
            const currentY = e.clientY;

            if (lastMouseX !== null && lastMouseY !== null) {
              const distanceMoved = Math.sqrt(
                Math.pow(currentX - lastMouseX, 2) + Math.pow(currentY - lastMouseY, 2)
              );
              // Only reset if movement exceeds threshold
              if (distanceMoved > MOUSE_MOVE_THRESHOLD) {
                resetTimer();
              }
            } else {
              // First movement, record position
              lastMouseX = currentX;
              lastMouseY = currentY;
            }

            // Update last position
            lastMouseX = currentX;
            lastMouseY = currentY;
          };

          document.addEventListener('mousemove', handleMouseMove, { passive: true });
          this.interactionListeners.push({ event: 'mousemove', listener: handleMouseMove });
        }

        /** Stop listening for interaction (no video, or teardown). */
        removeInteractionListeners() {
          this.interactionListeners?.forEach(({ event, listener }) => document.removeEventListener(event, listener));
          this.interactionListeners = null;
        }

        checkForVideoChanges() {
          const video = document.querySelector<HTMLVideoElement>(".videoPlayerContainer video");
          if (video && video !== this.currentVideo) {
            this.handleVideoChange(video);
          } else if (!video && this.currentVideo) {
            this.clearState();
          }
        }

        async handleVideoChange(video: HTMLVideoElement) {
          this.clearState();
          this.currentVideo = video;
          this.cleanupListeners = this.attachVideoListeners(video);
          this.lastUserInteractionAt = performance.now();
          this.setupInteractionListeners();

          // Clear item cache on video change so a new item always fetches fresh data
          this.itemCache.clear();

          const np = nowPlaying();
          const itemId = np.itemIdFromSource(video) || np.itemIdFromRoute();
          if (itemId) {
            this.currentItemId = itemId;
            await this.fetchItemInfo(itemId);
          }
        }

        /** Clears the current item and its details after a source change. */
        invalidateIdentity() {
          this.generation++;
          for (const request of this.imageRequests) request.abort();
          this.imageRequests.clear();
          if (this.overlay.getAttribute('aria-hidden') === 'false') this.hideOverlay();
          this.clearDisplayData();
          if (this.pauseScreenTimer) {
            clearTimeout(this.pauseScreenTimer);
            this.pauseScreenTimer = null;
          }
          if (this.fetchAbort) { this.fetchAbort.abort(); this.fetchAbort = null; }
          this.currentItemId = null;
          this.readyItemId = this.failedItemId = null;
        }

        /** Identifies the playing item and loads its details; null when it can't be identified. */
        async syncItem(video: HTMLVideoElement) {
          const source = video.currentSrc;
          const generation = this.generation;
          this.syncing++;
          try {
            const itemId = await nowPlaying().resolveItemId(video);
            if (this.destroyed || generation !== this.generation || video !== this.currentVideo || video.currentSrc !== source) return null;
            if (!itemId) {
              this.invalidateIdentity();
              return null;
            }
            if (itemId !== this.currentItemId || itemId !== this.readyItemId) {
              this.currentItemId = itemId;
              this.readyItemId = null;
              if (this.overlay.getAttribute('aria-hidden') === 'false') this.extensions?.open(itemId); // another title than it opened with
              await this.fetchItemInfo(itemId);
            } else if (this.pictureMissed) {
              const record = this.itemCache.get(itemId);
              if (record) void this.showPictures(record.item, record.domain, itemId);
            }
            return this.readyItemId === itemId ? itemId : null;
          } finally {
            this.syncing--;
          }
        }

        attachVideoListeners(video: HTMLVideoElement) {
          const handlePause = () => {
            if (video === this.currentVideo && !video.ended) {
              this.failedItemId = null;
              this.lookUp(video);
              this.updateProgressStatic();

              // Clear any existing timer
              if (this.pauseScreenTimer) {
                clearTimeout(this.pauseScreenTimer);
                this.pauseScreenTimer = null;
              }

              // Resume colored ratings polling when paused
              const resumeRatingsPolling = ctx.peer('resumeRatingsPolling');
              if (typeof resumeRatingsPolling === 'function') {
                resumeRatingsPolling();
              }

              // New pause event — allow the pause screen to show again
              this._dismissedThisPause = false;
              this.lastUserInteractionAt = performance.now();
              this.resetPauseScreenTimer();
            }
          };

          const handlePlay = () => {
            if (video === this.currentVideo) {
              // Clear the timer if video starts playing
              if (this.pauseScreenTimer) {
                clearTimeout(this.pauseScreenTimer);
                this.pauseScreenTimer = null;
              }
              // Pause colored ratings polling when playing
              const pauseRatingsPolling = ctx.peer('pauseRatingsPolling');
              if (typeof pauseRatingsPolling === 'function') {
                pauseRatingsPolling();
              }
              this.hideOverlay();
            }
          };

          const handleSourceChange = () => {
            if (video === this.currentVideo) this.invalidateIdentity();
          };

          video.addEventListener("pause", handlePause);
          video.addEventListener("play", handlePlay);
          video.addEventListener("loadstart", handleSourceChange);
          video.addEventListener("emptied", handleSourceChange);
          return () => {
            video.removeEventListener("pause", handlePause);
            video.removeEventListener("play", handlePlay);
            video.removeEventListener("loadstart", handleSourceChange);
            video.removeEventListener("emptied", handleSourceChange);
          };
        }

        showOverlay() {
            // Each touch starts the delay again. By then a control of another plugin's section may have the focus.
            if (this.overlay.getAttribute('aria-hidden') === 'false') return;
            this.stopEnd = followEnd(() => this.updateProgressStatic());
            if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                this.overlayDisc.style.animation = 'none';
            } else {
                this.overlayDisc.style.animation = '';
            }
            this.prevFocused = document.activeElement;
            document.documentElement.classList.add('pause-screen-active');
            this.nameCross();
            this.overlay.setAttribute('aria-hidden', 'false');
            this.leaveStep = JE.core?.ui?.windowStep?.(this.overlay, () => this.hideOverlay(true));
            this.overlayContent.focus();
            this.extensions?.open(this.currentItemId);
            }

        hideOverlay(dismissed = false) {
            this.stopEnd?.();
            const restoreFocus = this.overlay.getAttribute('aria-hidden') === 'false' ? this.prevFocused : null;
            this.prevFocused = null;
            document.documentElement.classList.remove('pause-screen-active');
            this.overlay.setAttribute('aria-hidden', 'true');
            this.leaveStep?.();
            if (dismissed) this._dismissedThisPause = true;
            if (restoreFocus instanceof HTMLElement && document.contains(restoreFocus)) { pressOnce(); restoreFocus.focus(); }
            this.extensions?.close();
        }
        clearDisplayData() {
          this.overlayPlot.textContent = "";
          this.overlayDetails.innerHTML = "";
          this.overlayLogo.removeAttribute('src');
          this.overlayDisc.removeAttribute('src');
          this.overlayBackdrop.style.backgroundImage = '';
          // reset progress
          this.setProgress(0, 0);
        }

        async fetchItemInfo(itemId: string) {
            const generation = ++this.generation;
            this.clearDisplayData();
            this.fetchAbort?.abort();
            this.fetchAbort = new AbortController();

            try {
                let record = this.itemCache.get(itemId);
                if (!record) {
                const itemResp = await this.fetchWithRetry(ApiClient.getUrl(`/Items/${itemId}`), {
                    headers: { ...this.authorization(), "Accept": "application/json" },
                    signal: this.fetchAbort.signal
                });
                if (this.destroyed || generation !== this.generation) return;
                if (!itemResp) throw new Error('Empty item response');
                record = { item: itemResp, domain: ApiClient.serverAddress() };
                this.itemCache.set(itemId, record);
                }
                this.displayItemInfo(record.item);
                void this.showPictures(record.item, record.domain, itemId);
                this.readyItemId = itemId;
            } catch (err) {
                if (this.destroyed || generation !== this.generation) return;
                if (!(err instanceof Error && err.name === 'AbortError')) {
                console.error("🪼 Jellyfin Enhanced: Error fetching item info:", err);
                this.failedItemId = itemId;
                this.overlayPlot.textContent = JE.t('pausescreen_fetch_error');
                this.updateProgressStatic();
                }
            }
            }

        async fetchWithRetry(url: string, options: RequestInit, maxRetries = 2) {
          for (let i = 0; i <= maxRetries; i++) {
            let refused = false;
            try {
              const response = await fetch(url, options);
              refused = !response.ok && !worthRetrying(response.status);
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              return decodeItem(await response.json());
            } catch (error) {
              if (refused || i === maxRetries || options.signal?.aborted) throw error;
              const signal = options.signal ?? lifetime.lease().signal;
              await lifetime.sleep(1000 * (i + 1), signal);
              if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
            }
          }
        }

        displayItemInfo(item: Item) {
          // Details
          const year = item.ProductionYear || "";
          const rating = item.OfficialRating || "";
          const runtime = formatRuntime(item.RunTimeTicks);
          this.overlayDetails.replaceChildren();
          for (const [value, isRating] of [[year, false], [rating, true], [runtime, false]]) {
            if (!value) continue;
            const span = document.createElement('span');
            span.textContent = String(value);
            if (isRating) {
              span.className = 'mediaInfoOfficialRating';
              span.setAttribute('rating', String(value));
            }
            this.overlayDetails.appendChild(span);
          }

          this.overlayPlot.textContent = item.Overview || JE.t('pausescreen_no_description');

          this.updateProgressStatic();
        }

        /** The pictures come behind the words, each when it is there. */
        async showPictures(item: Item, domain: string, itemId: string) {
          const generation = this.generation;
          this.pictureMissed = false;
          const fit = (urls: string[]) => urls.map(url => `${url}${url.includes('?') ? '&' : '?'}maxWidth=${Math.round((window.screen.width || 1920) * (window.devicePixelRatio || 1))}`); // preloaded to blob URLs (cached), no wider than the screen
          const show = {
            Logo: (url: string) => { this.overlayLogo.src = url; },
            Disc: (url: string) => { this.overlayDisc.src = url; },
            Backdrop: (url: string) => { this.overlayBackdrop.style.backgroundImage = `url("${url}")`; }
          };
          await Promise.all((['Logo', 'Disc', 'Backdrop'] as const).map(async kind => {
            const url = await this.firstAvailableBlobURL(fit(pauseImageUrls(kind, item, domain, itemId)));
            if (url && !this.destroyed && generation === this.generation) show[kind](url);
          }));
        }

        // ------- Progress UI -------
        updateProgressStatic() {
          const { currentTime = 0, duration = 0, playbackRate } = this.currentVideo ?? {};
          this.setProgress(Number.isFinite(currentTime) ? currentTime : 0, Number.isFinite(duration) ? duration : 0, playbackRate);
        }
        setProgress(current: number, duration: number, speed = 1) {
          renderPauseProgress(this.progressBar, this.progressMeta, current, duration, speed, (key, params) => JE.t(key, params));
        }

        // ------- Image helpers (blob cache, the most recently used kept) -------
        async firstAvailableBlobURL(urls: string[]) {
          const generation = this.generation;
          for (const url of urls) {
            if (this.destroyed || generation !== this.generation) return null;
            if (!url) continue;
            const blobURL = await this.toBlobURL(url);
            if (this.destroyed || generation !== this.generation) return null;
            if (blobURL) return blobURL;
          }
          return null;
        }
        async toBlobURL(url: string, timeoutMs = 5000) {
          const generation = this.generation;
          if (this.destroyed) return null;
          const kept = this.imgBlobCache.get(url);
          if (kept) { this.imgBlobCache.delete(url); this.imgBlobCache.set(url, kept); return kept; }
          const ctl = new AbortController();
          this.imageRequests.add(ctl);
          const t = window.setTimeout(() => ctl.abort(), timeoutMs);
          try {
            const res = await fetch(url, {
              headers: this.authorization(),
              signal: ctl.signal
            });
            if (this.destroyed || generation !== this.generation) return null;
            if (!res.ok) { this.pictureMissed ||= worthRetrying(res.status); return null; }
            const blob = await res.blob();
            if (this.destroyed || generation !== this.generation) return null;
            const obj = URL.createObjectURL(blob);
            this.imgBlobCache.set(url, obj);
            for (const [key, old] of this.imgBlobCache) if (this.imgBlobCache.size > MAX_KEPT_IMAGES) { URL.revokeObjectURL(old); this.imgBlobCache.delete(key); }
            return obj;
          } catch {
            if (generation === this.generation) this.pictureMissed = true;
            return null;
          } finally { clearTimeout(t); this.imageRequests.delete(ctl); }
        }

        clearState() {
          this.generation++;
          for (const request of this.imageRequests) request.abort();
          this.imageRequests.clear();
          this.hideOverlay();
          this.clearDisplayData();

          // Clear pause screen timer
          if (this.pauseScreenTimer) {
            clearTimeout(this.pauseScreenTimer);
            this.pauseScreenTimer = null;
          }

          if (this.cleanupListeners) { this.cleanupListeners(); this.cleanupListeners = null; }
          if (this.fetchAbort) { this.fetchAbort.abort(); this.fetchAbort = null; }
          this.currentItemId = null;
          this.readyItemId = this.failedItemId = null;
          this.currentVideo = null;
          this.removeInteractionListeners();
        }

        destroy() {
          this.destroyed = true;
          if (typeof this.releaseReset === 'function') this.releaseReset();
          if (typeof this.releaseUser === 'function') this.releaseUser();
          if (this.keyboardListener) {
            document.removeEventListener('keydown', this.keyboardListener, { capture: true });
            this.keyboardListener = null;
          }
          if (this.overlay) this.clearState();
          this.extensions?.destroy();
          if (this.observer) { this.observer.unsubscribe(); this.observer = null; }

          // Clean up interaction listeners
          this.removeInteractionListeners();

          // Revoke blob URLs
          for (const url of this.imgBlobCache.values()) URL.revokeObjectURL(url);
          this.imgBlobCache.clear();
          this.itemCache.clear();
          if (this.overlay?.parentNode) this.overlay.parentNode.removeChild(this.overlay);
          const css = document.getElementById("pause-screen-style");
          if (css) css.remove();
        }
      }
      // Boot
      JE.pauseScreenInstance = new JellyfinPauseScreen();
        console.log('🪼 Jellyfin Enhanced: Custom Pause Screen initialized.');
    };
JE.live?.feature({
    name: 'pause-screen', settings: ['pauseScreenEnabled', 'pauseScreenDelaySeconds'], words: true,
    apply({ settings, words }) {
        if (settings.size) {
            JE.initializePauseScreen();
            if (settings.has('pauseScreenEnabled') && JE.currentSettings.pauseScreenEnabled) JE.pauseScreenInstance?.joinPause();
        }
        if (words) JE.pauseScreenInstance?.sayAgain();
    }
});
