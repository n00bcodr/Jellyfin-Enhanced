import {readFeed, readSessions} from './model';
import type {ActivityItem, Entry, Stream} from './model';
import { activityHost } from './host';
import { currentLease, record } from '../shared/wire';
import { pageHeader, emptyStateHtml, errorStateHtml } from '../shared/page-chrome';
import { FEED_LIMIT, PAGE_SIZE, addExpander, pagedSection, paintSection, streamMeta } from './activity-feed-sections';
// /js/extras/activity-page.js
// Core Activity Feed renderer: three sections -- Active Streams (live, reuses
// GET /JellyfinEnhanced/active-streams/sessions), Watch History (threshold-
// gated "Watched" entries from GET /JellyfinEnhanced/activity, distinguishing
// started-vs-finished), and Reviews (Reviewed + Favorited entries merged).
// Exposes JE.activityPage = { injectStyles, renderForCustomTab } so any host
// container -- the native Home tab, a Custom Tabs panel, or the Plugin Pages
// standalone page -- can mount the same rendering logic. See
// activity-custom-tab.js for the container-finding/mounting side.

(function () {
    'use strict';
  const { ctx: context, getApi, Emby } = activityHost();
  if (!context) return;
  const ctx = context, JE = ctx.core;
  const ApiClient = () => {const apiCandidate=getApi();if (!apiCandidate) throw Error("Jellyfin API unavailable"); return apiCandidate;};

    if (!JE?.pluginConfig?.ActivityFeedEnabled) {
        return;
    }

    const LOG = '🪼 Jellyfin Enhanced: Activity Feed:';
    const ACTIVE_STREAMS_POLL_MS = 15000;

    const translate=(key: string, fallback: string)=>{const value=JE.t(key);return value && value!==key?value:fallback;};

    // ── Theme-aware accent color ────────────────────────────────────────────
    const getAccentColor = () => {
        try {
            return JE?.themer?.getThemeVariables?.()?.primaryAccent || '#00a4dc';
        } catch (_) {
            return '#00a4dc';
        }
    };

    const applyThemeVars = () => {
        document.documentElement.style.setProperty('--je-activity-accent', getAccentColor());
    };

    // ── Navigation ───────────────────────────────────────────────────────────
    // Same pattern used across the plugin (active-streams.js, requests-page,
    // random-button): prefer Emby.Page.showItem so it navigates within the
    // SPA instead of triggering an app-link/deep-link handler, falling back
    // to a plain hash change if that API isn't available.
    function navigateToItem(itemId: string) {
        if (!itemId) return;
        try {
            if (typeof Emby !== 'undefined' && Emby.Page?.showItem) {
                Emby.Page.showItem(itemId);
                return;
            }
        } catch (_) { /* fall through to hash */ }
        window.location.hash = `#!/details?id=${itemId}`;
    }

    // ── CSS ──────────────────────────────────────────────────────────────────
    const injectStyles = () => {
        if (document.getElementById('je-activity-feed-styles')) return;
        const style = document.createElement('style');
        style.id = 'je-activity-feed-styles';
        style.textContent = `
.je-activity-feed { width: 100%; box-sizing: border-box; padding: 20px 3vw 48px; }
.je-activity-section { margin-bottom: 32px; }
.je-activity-section-header {
  display: flex; align-items: center; gap: 10px;
  font-size: 20px; font-weight: 700; color: rgba(255,255,255,0.95);
  padding: 0 6px 10px; border-bottom: 2px solid rgba(255,255,255,0.12);
  margin-bottom: 4px;
}
.je-activity-section-header .material-icons { font-size: 22px; opacity: 0.85; }
.je-activity-row {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 6px;
  border-bottom: 1px solid rgba(255,255,255,0.08);
}
.je-activity-avatar {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; object-fit: cover;
  background: rgba(255,255,255,0.08);
}
.je-activity-icon {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,0.08);
  font-size: 24px;
}
.je-activity-icon.je-activity-watched { color: var(--je-activity-accent, #00a4dc); }
.je-activity-icon.je-activity-watching { color: var(--je-activity-accent, #00a4dc); opacity: 0.8; }
.je-activity-icon.je-activity-favorited { color: #e0457b; }
.je-activity-icon.je-activity-reviewed { color: #f2b01e; }
.je-activity-body { flex: 1 1 auto; min-width: 0; }
.je-activity-line { font-size: 17px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(255,255,255,0.92); }
.je-activity-user { font-weight: 700; }
.je-activity-item-name { font-weight: 700; color: inherit; text-decoration: none; cursor: pointer; }
.je-activity-item-name:hover { text-decoration: underline; }
.je-activity-time { font-size: 13px; opacity: 0.65; margin-top: 4px; }
.je-activity-content {
  font-size: 15px; opacity: 0.85; margin-top: 6px; line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.je-activity-rating { margin-top: 4px; display: inline-flex; align-items: center; gap: 0.5em; }
.je-activity-rating-star { position: relative; display: inline-block; width: 15px; height: 15px; color: rgba(255,255,255,0.28); }
.je-activity-rating-star svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
.je-activity-rating-star-fill { color: #f2b01e; }
.je-activity-progress {
  margin-top: 6px; height: 4px; border-radius: 2px;
  background: rgba(255,255,255,0.12); overflow: hidden; max-width: 320px;
}
.je-activity-progress-fill { height: 100%; background: var(--je-activity-accent, #00a4dc); }
.je-activity-thumb {
  border-radius: 4px; object-fit: cover;
  flex-shrink: 0; background: rgba(255,255,255,0.08); cursor: pointer;
}
.je-activity-thumb.je-thumb-landscape { width: 120px; height: 68px; }
.je-activity-thumb.je-thumb-portrait { width: 56px; height: 84px; }
.je-activity-content.je-expanded { display: block; -webkit-line-clamp: unset; overflow: visible; }
.je-activity-toggle {
  background: none; border: 0; padding: 2px 0; margin-top: 2px; cursor: pointer;
  color: var(--je-activity-accent, #00a4dc); font: inherit; font-size: 13px;
}
.je-activity-toggle:hover, .je-activity-toggle:focus-visible { text-decoration: underline; }
.je-activity-meta { font-size: 13px; opacity: 0.65; margin-top: 4px; }
.je-activity-actions { display: flex; align-items: center; gap: 8px; min-width: 0; }
.je-activity-filter, .je-activity-type-filter {
  background: color-mix(in srgb, currentColor 8%, transparent); color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px;
  padding: 6px 10px; font: inherit; font-size: 14px; min-width: 0; max-width: 100%;
}
.je-activity-filter[hidden] { display: none; }
.je-activity-filter option, .je-activity-type-filter option { color: #000; }
.je-activity-day {
  font-size: 13px; font-weight: 600; letter-spacing: 0.02em; opacity: 0.65;
  padding: 14px 6px 4px;
}
.je-activity-more { display: flex; justify-content: center; padding: 14px 0 0; }
.je-activity-more button {
  background: none; color: inherit; font: inherit; cursor: pointer; padding: 6px 18px; border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
}
.je-activity-more button:hover, .je-activity-more button:focus-visible { background: color-mix(in srgb, currentColor 10%, transparent); }
@media (min-width: 900px) {
  .je-activity-row { padding: 16px 10px; }
}
@media (max-width: 600px) {
  .je-activity-feed { padding: 14px 0px 32px; }
  .je-activity-feed .je-page-topbar { padding: 0 8px; }
  .je-activity-section { margin-bottom: 22px; }
  .je-activity-section-header { font-size: 17px; padding: 0 2px 8px; }
  .je-activity-row { padding: 10px 2px; gap: 10px; }
  .je-activity-avatar, .je-activity-icon { width: 40px; height: 40px; font-size: 20px; }
  .je-activity-thumb.je-thumb-landscape { width: 92px; height: 52px; }
  .je-activity-thumb.je-thumb-portrait { width: 46px; height: 69px; }
  .je-activity-line { font-size: 15px; white-space: normal; }
  .je-activity-content { font-size: 14px; }
}
`;
        document.head.appendChild(style);
    };

    // ── Helpers ──────────────────────────────────────────────────────────────
    const VERB_ICON: Record<string, string> = { Watched: 'play_circle', Favorited: 'favorite', Reviewed: 'rate_review' };
    const VERB_KEY: Record<string, string> = { Watched: 'activity_verb_watched', Favorited: 'activity_verb_favorited', Reviewed: 'activity_verb_reviewed' };

    // Matches reviews.js's own copy and JE.icons.LUCIDE.star in icons.js.
    const STAR_POLYGON = '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';
    function starIconHtml(fillFraction: number) {
        const pct = Math.round(Math.max(0, Math.min(1, fillFraction)) * 100);
        return `<span class="je-activity-rating-star" aria-hidden="true">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
            <svg class="je-activity-rating-star-fill" style="clip-path: inset(0 ${100 - pct}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
        </span>`;
    }

    /** "Series Name - S1:E3 - Episode Title" for episodes, plain Name otherwise. */
    function getItemDisplayName(item: ActivityItem) {
        if (item.SeriesName && item.SeasonNumber != null && item.EpisodeNumber != null) {
            return `${item.SeriesName} - S${item.SeasonNumber}:E${item.EpisodeNumber} - ${item.Name}`;
        }
        return item.SeriesName || item.Name;
    }

    // Compact abbreviations (5m, 2h, 3d, 1w, 4mo, 1y) rather than full unit
    // words -- cross-language-understandable at a glance (same convention as
    // most social feeds), so only the "{time} ago" / "just now" wrapper needs
    // translating, not every unit word in every language.
    function relativeTime(ms: number) {
        const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
        if (diffSec < 60) return JE.t('activity_time_just_now') || 'just now';
        const units: [string, number][] = [
            ['y', 31536000], ['mo', 2592000], ['w', 604800],
            ['d', 86400], ['h', 3600], ['m', 60]
        ];
        for (const [abbr, secs] of units) {
            const n = Math.floor(diffSec / secs);
            if (n >= 1) {
                const tpl = JE.t('activity_time_ago') || '{time} ago';
                return tpl.replace('{time}', `${n}${abbr}`);
            }
        }
        return JE.t('activity_time_just_now') || 'just now';
    }

    // Avatar image if the user has one, otherwise a generic person icon.
    function buildAvatarElement(userId: string, hasPrimaryImage: boolean | undefined) {
        if (!hasPrimaryImage) {
            const icon = document.createElement('div');
            icon.className = 'je-activity-icon je-activity-avatar-icon';
            icon.innerHTML = '<i class="material-icons">person</i>';
            return icon;
        }
        const avatar = document.createElement('img');
        avatar.className = 'je-activity-avatar';
        avatar.alt = '';
        avatar.src = ApiClient().getUrl(`Users/${userId}/Images/Primary`) + '?height=72&quality=80';
        avatar.onerror = () => { avatar.replaceWith(buildAvatarElement(userId, false)); };
        return avatar;
    }

    /** Reviews section row: Reviewed (rating + snippet) or Favorited. */
    function renderRow(entry: Entry) {
        const row = document.createElement('div');
        row.className = 'je-activity-row';

        row.appendChild(buildAvatarElement(entry.UserId, entry.UserHasPrimaryImage));

        const body = document.createElement('div');
        body.className = 'je-activity-body';

        const line = document.createElement('div');
        line.className = 'je-activity-line';
        const verbText = JE.t(VERB_KEY[entry.ActivityType] || '') || entry.ActivityType.toLowerCase();
        line.innerHTML = `<span class="je-activity-user"></span> ${verbText} <a href="#" class="je-activity-item-name"></a>`;
        line.querySelector('.je-activity-user')!.textContent = entry.UserName;
        const nameLink = line.querySelector('.je-activity-item-name')!;
        nameLink.textContent = getItemDisplayName(entry.Item);
        nameLink.addEventListener('click', (e) => { e.preventDefault(); navigateToItem(entry.Item.Id); });
        body.appendChild(line);

        const time = document.createElement('div');
        time.className = 'je-activity-time';
        time.textContent = relativeTime(entry.Timestamp);
        body.appendChild(time);

        if (entry.ActivityType === 'Reviewed') {
            if (entry.Rating) {
                const rating = document.createElement('div');
                rating.className = 'je-activity-rating';
                rating.innerHTML = Array.from({ length: 5 }, (_, index) =>
                    starIconHtml(Math.max(0, Math.min(1, (entry.Rating || 0) - index)))
                ).join('');
                body.appendChild(rating);
            }
            if (entry.Content) {
                const content = document.createElement('div');
                content.className = 'je-activity-content';
                content.textContent = entry.Content;
                body.appendChild(content);
                addExpander(content, body, translate);
            }
        }

        row.appendChild(body);
        row.appendChild(buildItemVisual(entry.Item, entry.ActivityType));
        return row;
    }

    /** Watch History section row: "watched" (partial) vs "completed watching", plus a highest-ever progress bar. */
    function renderWatchRow(entry: Entry) {
        const row = document.createElement('div');
        row.className = 'je-activity-row';

        row.appendChild(buildAvatarElement(entry.UserId, entry.UserHasPrimaryImage));

        const body = document.createElement('div');
        body.className = 'je-activity-body';

        const line = document.createElement('div');
        line.className = 'je-activity-line';
        const verbKey = entry.Completed ? 'activity_verb_completed_watching' : 'activity_verb_watched';
        const verbFallback = entry.Completed ? 'completed watching' : 'watched';
        const verbText = JE.t(verbKey) || verbFallback;
        line.innerHTML = `<span class="je-activity-user"></span> ${verbText} <a href="#" class="je-activity-item-name"></a>`;
        line.querySelector('.je-activity-user')!.textContent = entry.UserName;
        const nameLink = line.querySelector('.je-activity-item-name')!;
        nameLink.textContent = getItemDisplayName(entry.Item);
        nameLink.addEventListener('click', (e) => { e.preventDefault(); navigateToItem(entry.Item.Id); });
        body.appendChild(line);

        const time = document.createElement('div');
        time.className = 'je-activity-time';
        time.textContent = relativeTime(entry.Timestamp);
        body.appendChild(time);

        // A completed watch is fully done -- a full-width bar would be pure
        // noise. Only show progress for a still-partial watch.
        if (!entry.Completed) {
            const pct = Math.round(Math.min(1, entry.Progress || 0) * 100);
            const bar = document.createElement('div');
            bar.className = 'je-activity-progress';
            const fill = document.createElement('div');
            fill.className = 'je-activity-progress-fill';
            fill.style.width = `${pct}%`;
            bar.appendChild(fill);
            body.appendChild(bar);
        }

        row.appendChild(body);
        row.appendChild(buildItemVisual(entry.Item, entry.Completed ? 'Watched' : 'Watching'));
        return row;
    }

    /**
     * Thumbnail if the item (or its series) has one, otherwise a
     * type-colored icon badge. Both link to the item. For episodes, prefers
     * the series' own Thumb/Primary over the episode's - an episode's own
     * Primary is often just an arbitrary auto-extracted video frame, not a
     * designed image.
     */
    function buildItemVisual(item: ActivityItem, activityType: string) {
        let posterId, imageType;
        if (item.HasThumbImage) {
            posterId = item.Id; imageType = 'Thumb';
        } else if (item.SeriesHasThumbImage) {
            posterId = item.SeriesId; imageType = 'Thumb';
        } else if (item.SeriesHasPrimaryImage) {
            posterId = item.SeriesId; imageType = 'Primary';
        } else if (item.HasPrimaryImage) {
            posterId = item.Id; imageType = 'Primary';
        }

        if (posterId) {
            const thumb = document.createElement('img');
            thumb.className = `je-activity-thumb ${imageType === 'Thumb' ? 'je-thumb-landscape' : 'je-thumb-portrait'}`;
            thumb.src = ApiClient().getImageUrl(posterId, { type: imageType || 'Primary', width: imageType === 'Thumb' ? 120 : 56, quality: 80 });
            thumb.alt = '';
            thumb.addEventListener('click', () => { navigateToItem(item.Id); });
            return thumb;
        }
        const icon = document.createElement('div');
        icon.className = `je-activity-icon je-activity-${activityType.toLowerCase()}`;
        icon.style.cursor = 'pointer';
        icon.innerHTML = `<i class="material-icons">${VERB_ICON[activityType] || 'play_circle'}</i>`;
        icon.addEventListener('click', () => { navigateToItem(item.Id); });
        return icon;
    }

    /** Active Streams section row -- live now-playing session. */
    function renderSessionRow(session: Stream) {
        const item = session.NowPlayingItem;
        const ps = session.PlayState || {};

        const row = document.createElement('div');
        row.className = 'je-activity-row';

        row.appendChild(buildAvatarElement(session.UserId, session.UserHasPrimaryImage));

        const body = document.createElement('div');
        body.className = 'je-activity-body';

        const line = document.createElement('div');
        line.className = 'je-activity-line';
        const stateText = ps.IsPaused
            ? (JE.t('activity_verb_active_paused') || 'paused watching')
            : (JE.t('activity_verb_active_watching') || 'is watching');
        line.innerHTML = `<span class="je-activity-user"></span> ${stateText} <a href="#" class="je-activity-item-name"></a>`;
        line.querySelector('.je-activity-user')!.textContent = session.UserName;
        const nameLink = line.querySelector('.je-activity-item-name')!;
        nameLink.textContent = getItemDisplayName(item);
        nameLink.addEventListener('click', (e) => { e.preventDefault(); navigateToItem(item.Id); });
        body.appendChild(line);

        const dur = item.RunTimeTicks || 0;
        const pos = ps.PositionTicks || 0;

        // How it is playing, on what, and how long is left (upstream c930a60b).
        const meta = document.createElement('div');
        meta.className = 'je-activity-meta';
        meta.textContent = streamMeta(session, translate);
        body.appendChild(meta);

        if (dur > 0) {
            const bar = document.createElement('div');
            bar.className = 'je-activity-progress';
            const fill = document.createElement('div');
            fill.className = 'je-activity-progress-fill';
            fill.style.width = `${Math.min(100, (pos / dur) * 100).toFixed(1)}%`;
            bar.appendChild(fill);
            body.appendChild(bar);
        }

        row.appendChild(body);

        // Prefer a Thumb image (own, then inherited from season/series) since
        // it matches the landscape row layout; fall back to the series
        // poster over the episode's own Primary (same convention as the
        // Active Streams header widget), then the item's own Primary.
        let posterId, posterTag, posterType;
        if (item.ImageTags?.Thumb) {
            posterId = item.Id; posterTag = item.ImageTags.Thumb; posterType = 'Thumb';
        } else if (item.ParentThumbImageTag && item.ParentThumbItemId) {
            posterId = item.ParentThumbItemId; posterTag = item.ParentThumbImageTag; posterType = 'Thumb';
        } else if (item.SeriesPrimaryImageTag && item.SeriesId) {
            posterId = item.SeriesId; posterTag = item.SeriesPrimaryImageTag; posterType = 'Primary';
        } else if (item.ImageTags?.Primary) {
            posterId = item.Id; posterTag = item.ImageTags.Primary; posterType = 'Primary';
        }
        if (posterTag && posterId) {
            const thumb = document.createElement('img');
            thumb.className = `je-activity-thumb ${posterType === 'Thumb' ? 'je-thumb-landscape' : 'je-thumb-portrait'}`;
            thumb.src = ApiClient().getImageUrl(posterId, { type: posterType || 'Primary', tag: posterTag, width: posterType === 'Thumb' ? 120 : 56, quality: 80 });
            thumb.alt = '';
            thumb.addEventListener('click', () => { navigateToItem(item.Id); });
            row.appendChild(thumb);
        } else {
            const icon = document.createElement('div');
            icon.className = 'je-activity-icon je-activity-watched';
            icon.style.cursor = 'pointer';
            icon.innerHTML = `<i class="material-icons">${ps.IsPaused ? 'pause_circle' : 'play_circle'}</i>`;
            icon.addEventListener('click', () => { navigateToItem(item.Id); });
            row.appendChild(icon);
        }

        return row;
    }

    /** Creates a titled section (header + body) and appends it to parent. Returns the body element to fill. */
    function renderSection(parent: HTMLElement, title: string, icon: string) {
        const section = document.createElement('div');
        section.className = 'je-activity-section';

        const header = document.createElement('div');
        header.className = 'je-activity-section-header';
        header.innerHTML = `<i class="material-icons">${icon}</i><span></span>`;
        header.querySelector('span')!.textContent = title;
        section.appendChild(header);

        const body = document.createElement('div');
        body.className = 'je-activity-section-body';
        body.innerHTML = JE.core.ui.skeletonGridHtml(2, { minWidth: '100%', height: '3.5em' });
        section.appendChild(body);

        parent.appendChild(section);
        return { section, body };
    }

    /** Replaces a section body with one row per item, or the empty message. */
    function fillRows<T>(body: HTMLElement, items: T[], rowFn: (item: T) => HTMLElement, emptyText: string) {
        body.textContent = '';
        if (!items || items.length === 0) {
            body.innerHTML = emptyStateHtml(emptyText);
            return;
        }
        for (const item of items) body.appendChild(rowFn(item));
    }

    let activeStreamsPollTimer: ReturnType<typeof setInterval> | null = null;
    let pollGeneration = 0;
    let streamsRequest = 0;
    let activeContainer: HTMLElement | undefined;
    let activeIdentity: () => boolean = () => true;
    let removeRouteListener: (() => void) | undefined;
    let disconnectObserver: MutationObserver | undefined;
    ctx.own.activityPage?.stopPolling();
    JE.session?.onUserChange('activity-page',stopActiveStreamsPolling);
    function stopActiveStreamsPolling() {
        // Invalidate pending initial loads too: they must not restart a poller
        // after the user leaves this tab or a newer render replaces it.
        pollGeneration++;
        activeContainer?.replaceChildren();activeContainer=undefined;
        removeRouteListener?.();removeRouteListener=undefined;
        disconnectObserver?.disconnect();disconnectObserver=undefined;
        if (activeStreamsPollTimer) {
            clearInterval(activeStreamsPollTimer);
            activeStreamsPollTimer = null;
        }
    }

    async function refreshActiveStreams(section: HTMLElement, body: HTMLElement, generation: number) {
        const request=++streamsRequest;
        try {
            const sessions = readSessions(await JE.core.api.plugin('/active-streams/sessions',{skipCache:true}));
            if (generation !== pollGeneration || request!==streamsRequest || !section.isConnected || !activeIdentity()) return;
            const active = (sessions || []).filter(s => s.NowPlayingItem);
            fillRows(body, active, renderSessionRow, JE.t('active_streams_none') || 'No Active Streams');
        } catch (e) {
            if (generation !== pollGeneration || request!==streamsRequest || !section.isConnected || !activeIdentity()) return;
            if(!record(e) || (e.status!==403 && e.status!==404 && e.status!==401)) {
              body.innerHTML=errorStateHtml(translate("activity_error","Failed to load recent activity."));return;
            }
            // Feature disabled or this viewer isn't allowed to see it -- drop
            // the whole section rather than show an error for something that
            // isn't actually broken.
            if(activeStreamsPollTimer){clearInterval(activeStreamsPollTimer);activeStreamsPollTimer=null;}
            section.remove();
        }
    }

    /**
     * Renders the feed into the given host element (a native tab panel, a
     * Custom Tabs panel, or the Plugin Pages standalone page's container --
     * all equally valid mount points, this doesn't care which).
     * @param {HTMLElement} host
     */
    // The header adds jeTab=activity to an existing numeric native-tab URL.
    // This selects the same mounted feed; other route/tab changes still retire it.
    function activityRoute(hash: string): string {
        const normalized = hash.replace(/^#!/, '#');
        const question = normalized.indexOf('?');
        if (question < 0) return normalized;
        const path = normalized.slice(0, question);
        if (path !== '#/home' && path !== '#/home.html') return normalized;
        const params = new URLSearchParams(normalized.slice(question + 1));
        const tab = params.get('tab');
        if (tab === null || !/^\d+$/.test(tab) || !Number.isSafeInteger(Number(tab))) return normalized;
        params.set('tab', String(Number(tab)));
        if (params.get('jeTab') === 'activity') params.delete('jeTab');
        params.sort();
        return path + '?' + params.toString();
    }

    async function renderForCustomTab(host: HTMLElement) {
        applyThemeVars();
        stopActiveStreamsPolling();
        const generation = pollGeneration;
        activeIdentity=currentLease(JE.session,getApi);
        const identity=activeIdentity;
        host.textContent = '';
        const container = document.createElement('div');
        container.className = 'je-activity-feed';
        host.appendChild(container);
        activeContainer=container;
        const route=activityRoute(window.location.hash);
        const onRoute=()=>{if(activityRoute(window.location.hash)!==route && generation===pollGeneration)stopActiveStreamsPolling();};
        window.addEventListener("hashchange",onRoute);removeRouteListener=()=>window.removeEventListener("hashchange",onRoute);
        const current=()=>activityRoute(window.location.hash)===route && generation===pollGeneration && container.isConnected && identity();
        disconnectObserver=new MutationObserver(()=>{if(!container.isConnected && generation===pollGeneration)stopActiveStreamsPolling();});
        disconnectObserver.observe(document.body,{childList:true,subtree:true});

        const config = JE.pluginConfig || {};

        // Top bar: title + manual refresh (re-fetches every section in place, no full page reload). The refresh
        // button's busy state is the shared header's (upstream c930a60b).
        const header = pageHeader({
            title: translate('activity_title', 'Activity'),
            refreshLabel: translate('common_refresh', 'Refresh'),
            onRefresh: () => loadAll(),
        });
        container.appendChild(header.el);
        // Beside the refresh button: upstream's user picker, shown only when more than one person appears in the
        // feed, and this tree's activity type filter.
        const userSelect = document.createElement('select');
        userSelect.className = 'je-activity-filter';
        userSelect.hidden = true;
        userSelect.setAttribute('aria-label', translate('activity_all_users', 'All users'));
        const filters=document.createElement('select');filters.className='je-activity-type-filter';filters.setAttribute('aria-label',translate('activity_filter','Activity type'));
        for(const [value,label] of [['',translate('activity_filter_all','All activity')],['Watched',translate('activity_section_watch_history','Watch history')],['Reviewed',translate('panel_settings_spoiler_guard_override_reviews','Reviews')],['Favorited',translate('activity_filter_favorites','Favorites')]]) {const option=document.createElement('option');option.value=value||'';option.textContent=label||'';filters.append(option);}
        const actions = document.createElement('div');
        actions.className = 'je-activity-actions';
        actions.append(userSelect, filters, header.refreshBtn);
        header.el.appendChild(actions);
        let userFilter = '';
        let feed: Entry[]=[];let feedRequest=0;let feedError=false;


        // Each section is only created (header included) when its admin
        // toggle is on -- an empty section with a heading and nothing under
        // it is worse than no section at all.
        let activeSection: ReturnType<typeof renderSection> | null = null;
        if (config.ActiveStreamsEnabled && config.ActivityFeedShowActiveStreams) {
            activeSection = renderSection(
                container, JE.t('activity_section_active_streams') || 'Active Streams', 'cast');
        }

        let watch: ReturnType<typeof renderSection> | null = null;
        if (config.ActivityFeedShowWatched) {
            watch = renderSection(container, JE.t('activity_section_watch_history') || 'Watch History', 'history');
        }

        let reviews: ReturnType<typeof renderSection> | null = null;
        if (config.ActivityFeedShowFavorited || config.ActivityFeedShowReviewed) {
            reviews = renderSection(
                container, JE.t('panel_settings_spoiler_guard_override_reviews') || 'Reviews', 'rate_review');
        }

        const emptyText = translate('activity_empty', 'No recent activity yet.');
        const watchRows = watch ? pagedSection<Entry>(watch.body, renderWatchRow) : null;
        const reviewRows = reviews ? pagedSection<Entry>(reviews.body, renderRow) : null;

        /** Fills the user picker from the feed; hides it when there is nobody to choose between. */
        function syncUserFilter() {
            const users = new Map<string, string>();
            for (const entry of feed) if (!users.has(entry.UserId)) users.set(entry.UserId, entry.UserName);
            if (userFilter && !users.has(userFilter)) userFilter = '';
            userSelect.textContent = '';
            userSelect.appendChild(new Option(translate('activity_all_users', 'All users'), ''));
            [...users].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => userSelect.appendChild(new Option(name, id)));
            userSelect.value = userFilter;
            userSelect.hidden = users.size < 2;
        }

        /** Repaints the history and review sections from the loaded feed for the chosen user and type. */
        function paintFeed() {
          const selected=filters.value;
          const mine=feed.filter(i=>!userFilter || i.UserId===userFilter);
          if(watch && watchRows){watch.section.hidden=!!selected && selected!=='Watched';watchRows.items=mine.filter(i=>i.ActivityType==='Watched');paintSection(watchRows,emptyText,translate);}
          if(reviews && reviewRows){reviews.section.hidden=selected==='Watched';reviewRows.items=mine.filter(i=>(i.ActivityType==='Reviewed'||i.ActivityType==='Favorited')&&(!selected||i.ActivityType===selected)).sort((a,b)=>b.Timestamp-a.Timestamp);paintSection(reviewRows,emptyText,translate);}
        }
        /** A filter change starts each section from its first page again. A failed load keeps its error. */
        function repaintFromStart() {
          if(!current() || feedError)return;
          if(watchRows)watchRows.shown=PAGE_SIZE;
          if(reviewRows)reviewRows.shown=PAGE_SIZE;
          paintFeed();
        }
        userSelect.addEventListener('change',()=>{userFilter=userSelect.value;repaintFromStart();});
        filters.onchange=repaintFromStart;
        async function loadAll() {
            if(!current())return false;
            const request=++feedRequest;let succeeded=true;
            const tasks = [];
            if (activeSection) {
                tasks.push(refreshActiveStreams(activeSection.section, activeSection.body, generation));
            }

            if (watch || reviews) {
                tasks.push((async () => {
                    try {
                        const data = await JE.core.api.plugin(`/activity?limit=${FEED_LIMIT}`,{skipCache:true});
                        const items = readFeed(data);

                        if(!current() || request!==feedRequest)return;
                        feedError=false;feed=items;syncUserFilter();paintFeed();
                    } catch (e) {
                        if(!current() || request!==feedRequest)return;
                        succeeded=false;feedError=true;
                        console.warn(`${LOG} Failed to load activity feed`, e);
                        const errorHtml = errorStateHtml(translate('activity_error', 'Failed to load recent activity.'));
                        if (watch) watch.body.innerHTML = errorHtml;
                        if (reviews) reviews.body.innerHTML = errorHtml;
                    }
                })());
            }

            await Promise.all(tasks);
            return succeeded && current() && request===feedRequest;
        }

        await loadAll();

        if (!current()) return;
        if (activeSection?.section.isConnected) {
            activeStreamsPollTimer = setInterval(() => {
                if (generation !== pollGeneration) return;
                if (!container.isConnected || !identity()) { stopActiveStreamsPolling(); return; }
                if (document.visibilityState === 'hidden') return;
                if (activeSection) refreshActiveStreams(activeSection.section, activeSection.body, generation);
            }, ACTIVE_STREAMS_POLL_MS);
        }
    }

    ctx.own.activityPage = {
        injectStyles,
        renderForCustomTab,
        stopPolling: stopActiveStreamsPolling
    };

})();
