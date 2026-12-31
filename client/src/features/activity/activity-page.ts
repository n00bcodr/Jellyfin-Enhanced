import {readFeed, readSessions} from './model';
import type {ActivityItem, Entry, Stream} from './model';
import { activityHost } from './host';
import { currentLease, record } from '../shared/wire';
import { headStart } from '../shared/head-start';
import { notUpdatedLine, outlasts } from '../shared/last-shown';
import { drawRows, setText, type DrawnRows, type KeyedRow } from '../shared/keyed-rows';
import { pageHeader, refreshButton, emptyStateHtml, errorStateHtml } from '../shared/page-chrome';
import { FEED_LIMIT, addExpander, fromStart, pagedSection, paintSection, streamMeta, type RowPainter } from './activity-feed-sections';
// /js/extras/activity-page.js
// Core Activity Feed renderer: three sections -- Active Streams (live, reuses
// GET /JellyfinEnhanced/active-streams/sessions), Watch History (threshold-
// gated "Watched" entries from GET /JellyfinEnhanced/activity, distinguishing
// started-vs-finished), and Reviews (Reviewed + Favorited entries merged).
// Exposes JE.activityPage = { injectStyles, prepare, renderForCustomTab, stopPolling } so any host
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
:root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
.je-activity-feed { width: 100%; box-sizing: border-box; padding: 12px 3vw 48px; }
.je-activity-section { margin-bottom: 32px; }
.je-activity-section-header {
  display: flex; align-items: center; gap: 10px;
  font-size: 20px; font-weight: 700; color: rgba(var(--je-ink) / 0.95);
  padding: 0 6px 10px; border-bottom: 2px solid rgba(var(--je-ink) / 0.12);
  margin-bottom: 4px;
}
.je-activity-section-header .material-icons { font-size: 22px; opacity: 0.85; }
.je-activity-row {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 6px;
  border-bottom: 1px solid rgba(var(--je-ink) / 0.08);
}
.je-activity-avatar {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; object-fit: cover;
  background: rgba(var(--je-ink) / 0.08);
}
.je-activity-icon {
  width: 48px; height: 48px; border-radius: 50%;
  flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(var(--je-ink) / 0.08);
  font-size: 24px;
}
.je-activity-icon.je-activity-watched { color: var(--je-activity-accent, #00a4dc); }
.je-activity-icon.je-activity-watching { color: var(--je-activity-accent, #00a4dc); opacity: 0.8; }
.je-activity-icon.je-activity-favorited { color: #e0457b; }
.je-activity-icon.je-activity-reviewed { color: #f2b01e; }
.je-activity-body { flex: 1 1 auto; min-width: 0; }
/* (The padding, taken back by the margin, is room for the ring of the link: what is outside of it is cut off.) */
.je-activity-line { font-size: 17px; line-height: 1.4; padding: 4px; margin: -4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(var(--je-ink) / 0.92); }
.je-activity-user { font-weight: 700; }
.je-activity-item-name { font-weight: 700; color: inherit; text-decoration: none; cursor: pointer; }
.je-activity-item-name:hover { text-decoration: underline; }
.je-activity-item-name:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.je-activity-time { font-size: 13px; opacity: 0.65; margin-top: 4px; }
.je-activity-content {
  font-size: 15px; opacity: 0.85; margin-top: 6px; line-height: 1.4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.je-activity-rating { margin-top: 4px; display: inline-flex; align-items: center; gap: 0.5em; }
.je-activity-rating-star { position: relative; display: inline-block; width: 15px; height: 15px; color: rgba(var(--je-ink) / 0.28); }
.je-activity-rating-star svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
.je-activity-rating-star-fill { color: #f2b01e; }
.je-activity-progress {
  margin-top: 6px; height: 4px; border-radius: 2px;
  background: rgba(var(--je-ink) / 0.12); overflow: hidden; max-width: 320px;
}
.je-activity-progress-fill { height: 100%; background: var(--je-activity-accent, #00a4dc); forced-color-adjust: none; }
.je-activity-thumb {
  border-radius: 4px; object-fit: cover;
  flex-shrink: 0; background: rgba(var(--je-ink) / 0.08); cursor: pointer;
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
.je-activity-filter, .je-activity-type-filter {
  background: color-mix(in srgb, currentColor 8%, transparent); color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 6px;
  padding: 6px 10px; font: inherit; font-size: 14px; min-width: 0; max-width: 100%;
}
.je-activity-filter[hidden], .je-activity-type-filter[hidden] { display: none; }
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
  .je-activity-feed { padding: 12px 3.3vw 32px; }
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
            icon.innerHTML = '<i class="material-icons" aria-hidden="true">person</i>';
            return icon;
        }
        const avatar = document.createElement('img');
        avatar.className = 'je-activity-avatar';
        avatar.alt = '';
        avatar.decoding = 'async';
        avatar.src = ApiClient().getUrl('UserImage', { userId });
        avatar.onerror = () => { avatar.replaceWith(buildAvatarElement(userId, false)); };
        return avatar;
    }

    /** Whose row it is. The server knows no name for an account that is deleted. */
    const userNameOf = (entry: Entry) => entry.UserName || translate('reviews_user', 'User');
    // Deleted accounts have no name: their rows all say the same, so the picker has one entry for them together.
    const personOf = (entry: Entry) => entry.UserName ? entry.UserId : 'deleted';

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
        line.querySelector('.je-activity-user')!.textContent = userNameOf(entry);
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
        line.querySelector('.je-activity-user')!.textContent = userNameOf(entry);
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
            thumb.decoding = 'async';
            thumb.addEventListener('click', () => { navigateToItem(item.Id); });
            return thumb;
        }
        const icon = document.createElement('div');
        icon.className = `je-activity-icon je-activity-${activityType.toLowerCase()}`;
        icon.style.cursor = 'pointer';
        icon.innerHTML = `<i class="material-icons" aria-hidden="true">${VERB_ICON[activityType] || 'play_circle'}</i>`;
        icon.addEventListener('click', () => { navigateToItem(item.Id); });
        return icon;
    }

    /** The age of a drawn row, which grows while the entry stays the same. */
    const touchTime = (row: HTMLElement, entry: Entry): void => { setText(row.querySelector('.je-activity-time'), relativeTime(entry.Timestamp)); };
    const reviewPainter: RowPainter<Entry> = { make: renderRow, touch: touchTime };
    const watchPainter: RowPainter<Entry> = { make: renderWatchRow, touch: touchTime };

    /** How far a live stream is: the only parts of its row that change while it plays. */
    function touchSessionRow(row: HTMLElement, session: Stream) {
        setText(row.querySelector('.je-activity-meta'), streamMeta(session, translate));
        const fill = row.querySelector<HTMLElement>('.je-activity-progress-fill');
        const width = streamProgress(session);
        if (fill && fill.style.width !== width) fill.style.width = width;
    }
    const streamProgress = (session: Stream): string =>
        // As the browser writes it back ("25%", not "25.0%"), so a paused stream's bar compares equal.
        `${Number(Math.min(100, ((session.PlayState.PositionTicks || 0) / (session.NowPlayingItem.RunTimeTicks || 1)) * 100).toFixed(1))}%`;
    /** Everything a live stream's row shows except how far it is (touchSessionRow). */
    const streamKey = (session: Stream): string => JSON.stringify({ ...session, PlayState: { ...session.PlayState, PositionTicks: null } });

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

        // How it is playing, on what, and how long is left (upstream c930a60b).
        const meta = document.createElement('div');
        meta.className = 'je-activity-meta';
        body.appendChild(meta);

        if (item.RunTimeTicks) {
            const bar = document.createElement('div');
            bar.className = 'je-activity-progress';
            const fill = document.createElement('div');
            fill.className = 'je-activity-progress-fill';
            bar.appendChild(fill);
            body.appendChild(bar);
        }

        row.appendChild(body);
        touchSessionRow(row, session);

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
            thumb.decoding = 'async';
            thumb.addEventListener('click', () => { navigateToItem(item.Id); });
            row.appendChild(thumb);
        } else {
            const icon = document.createElement('div');
            icon.className = 'je-activity-icon je-activity-watched';
            icon.style.cursor = 'pointer';
            icon.innerHTML = `<i class="material-icons" aria-hidden="true">${ps.IsPaused ? 'pause_circle' : 'play_circle'}</i>`;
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
        header.innerHTML = `<i class="material-icons" aria-hidden="true">${icon}</i><span></span>`;
        header.querySelector('span')!.textContent = title;
        section.appendChild(header);

        const body = document.createElement('div');
        body.className = 'je-activity-section-body';
        body.innerHTML = JE.core.ui.skeletonGridHtml(2, { minWidth: '100%', height: '3.5em' });
        section.appendChild(body);

        parent.appendChild(section);
        return { section, body };
    }

    // What the page shows, asked for when the user is about to open it.
    const readFeedNow = () => JE.core.api.plugin(`/activity?limit=${FEED_LIMIT}`, { skipCache: true });
    const readStreamsNow = () => JE.core.api.plugin('/active-streams/sessions', { skipCache: true });
    const lease = () => currentLease(JE.session, getApi);
    const feedAhead = headStart(lease, readFeedNow);
    const streamsAhead = headStart(lease, readStreamsNow);
    const showsStreams = () => !!(JE.pluginConfig?.ActiveStreamsEnabled && JE.pluginConfig.ActivityFeedShowActiveStreams);
    /** People's reviews: the server has none to give while they cannot be written. */
    const showsReviews = () => !!(JE.pluginConfig?.ActivityFeedShowReviewed && JE.pluginConfig.ShowUserReviews);
    const showsFeed = () => !!(JE.pluginConfig?.ActivityFeedShowWatched || JE.pluginConfig?.ActivityFeedShowFavorited || showsReviews());
    function prepare() {
        if (showsFeed()) feedAhead.start();
        if (showsStreams()) streamsAhead.start();
    }

    let activeStreamsPollTimer: ReturnType<typeof setInterval> | null = null;
    /** Changes whenever the page is shown or left: answers asked for before then draw nothing. */
    let pollGeneration = 0;
    let streamsRequest = 0;
    /** The mounted page. `enter`: it is shown again; `current`: it still is; `streams`: reads its active streams, if it shows any. */
    interface MountedPage { container: HTMLElement; chosen(): { user: string; type: string }; enter(): void; current(): boolean; load(): Promise<unknown>; streams(): (() => void) | undefined }
    let mounted: MountedPage | undefined;
    let removeRouteListener: (() => void) | undefined;
    ctx.own.activityPage?.stopPolling();
    JE.session?.onUserChange('activity-page', unmount);
    /** The page is no longer on screen: nothing polls or draws until it is shown again. What it drew stays. */
    function stopActiveStreamsPolling() {
        pollGeneration++;
        removeRouteListener?.();removeRouteListener=undefined;
        if (activeStreamsPollTimer) {
            clearInterval(activeStreamsPollTimer);
            activeStreamsPollTimer = null;
        }
    }
    /** Ends the page and empties it: another host takes over, or another user signed in. */
    function unmount() {
        stopActiveStreamsPolling();
        mounted?.container.replaceChildren();mounted=undefined;
    }

    /**
     * Renders the feed into the given host element (a native tab panel, a
     * Custom Tabs panel, or the Plugin Pages standalone page's container --
     * all equally valid mount points, this doesn't care which).
     * @param {HTMLElement} host
     * @param again Shown by watchTabPage, which also says when it is left; true when the host still holds what an
     *   earlier visit drew. Without it leaving the address it was opened at ends the page and empties it.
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

    async function renderForCustomTab(host: HTMLElement, again?: boolean) {
        applyThemeVars();
        let page = again && mounted?.container.parentElement === host ? mounted : undefined;
        if (page) { stopActiveStreamsPolling(); page.enter(); } else page = mounted = mount(host, again);
        const visit = pollGeneration;
        await page.load();
        // Left meanwhile. Opened again, the page is current, but polling is for that visit to start.
        const refreshStreams = visit === pollGeneration && page.current() ? page.streams() : undefined;
        if (refreshStreams) activeStreamsPollTimer = setInterval(() => { if (document.visibilityState !== 'hidden') refreshStreams(); }, ACTIVE_STREAMS_POLL_MS);
    }

    function mount(host: HTMLElement, again: boolean | undefined): MountedPage {
        // Drawn anew over itself (another section, other words): the person and type chosen stay.
        const chosen = mounted?.chosen();
        unmount();
        let generation = pollGeneration;
        const identity = currentLease(JE.session, getApi);
        host.textContent = '';
        const container = document.createElement('div');
        container.className = 'je-activity-feed';
        host.appendChild(container);
        if (again === undefined) {
            const route = activityRoute(window.location.hash);
            const onRoute = () => { if (activityRoute(window.location.hash) !== route && generation === pollGeneration) unmount(); };
            window.addEventListener('hashchange', onRoute);
            removeRouteListener = () => window.removeEventListener('hashchange', onRoute);
        }
        const current = () => generation === pollGeneration && container.isConnected && identity();

        const config = JE.pluginConfig || {};

        // Reads every section again in place (no full page reload).
        const refresh = refreshButton(translate('common_refresh', 'Refresh'), () => loadAll());
        const notUpdated = notUpdatedLine();
        container.appendChild(notUpdated.line);
        /** What could not be read again: said once for the page. */
        const away = new Set<'feed' | 'streams'>();
        const saidAt: { feed?: number; streams?: number } = {};
        function sayAway(): void {
            notUpdated.say(away.size ? translate('activity_error', 'Failed to load recent activity.') : null);
        }
        function answered(part: 'feed' | 'streams'): void { saidAt[part] = Date.now(); if (away.delete(part)) sayAway(); }
        /** Whether what a part shows stays although it could not be read again. */
        function stays(part: 'feed' | 'streams', error: unknown): boolean {
            const stay = outlasts(JE.live?.kept, error, saidAt[part] ?? 0);
            if (stay) away.add(part); else { away.delete(part); saidAt[part] = 0; }
            sayAway();
            return stay;
        }
        // Beside the refresh button: upstream's user picker, shown only when more than one person appears in the
        // feed, and this tree's activity type filter.
        const userSelect = document.createElement('select');
        userSelect.className = 'je-activity-filter';
        userSelect.hidden = true;
        userSelect.setAttribute('aria-label', translate('activity_all_users', 'All users'));
        const filters=document.createElement('select');filters.className='je-activity-type-filter';filters.setAttribute('aria-label',translate('activity_filter','Activity type'));
        const shows: Record<string, unknown> = { '': true, Watched: config.ActivityFeedShowWatched, Reviewed: showsReviews(), Favorited: config.ActivityFeedShowFavorited };
        for(const [value='',label=''] of [['',translate('activity_filter_all','All activity')],['Watched',translate('activity_section_watch_history','Watch history')],['Reviewed',translate('panel_settings_spoiler_guard_override_reviews','Reviews')],['Favorited',translate('activity_filter_favorites','Favorites')]]) {if(!shows[value])continue;const option=document.createElement('option');option.value=value;option.textContent=label;filters.append(option);}
        // Nothing to choose with a single type besides "All activity".
        filters.hidden = filters.options.length < 3;
        container.prepend(pageHeader({ title: translate('activity_title', 'Activity'), icon: 'history' }, userSelect, filters, refresh));
        /** The person last chosen, who waits while nothing of theirs is in the feed, and the type: while its section is switched off. */
        let userFilter = chosen?.user ?? '';
        let typeFilter = chosen?.type ?? '';
        if (shows[typeFilter]) filters.value = typeFilter;
        let feed: Entry[]=[];let feedRequest=0;let feedError=false;


        // Each section is only created (header included) when its admin
        // toggle is on -- an empty section with a heading and nothing under
        // it is worse than no section at all.
        let activeSection: ReturnType<typeof renderSection> | null = null;
        if (showsStreams()) {
            activeSection = renderSection(
                container, JE.t('activity_section_active_streams') || 'Active Streams', 'cast');
        }

        let watch: ReturnType<typeof renderSection> | null = null;
        if (config.ActivityFeedShowWatched) {
            watch = renderSection(container, JE.t('activity_section_watch_history') || 'Watch History', 'history');
        }

        let reviews: ReturnType<typeof renderSection> | null = null;
        if (config.ActivityFeedShowFavorited || showsReviews()) {
            reviews = renderSection(
                container, JE.t('panel_settings_spoiler_guard_override_reviews') || 'Reviews', 'rate_review');
        }

        const emptyText = translate('activity_empty', 'No recent activity yet.');
        const watchRows = watch ? pagedSection<Entry>(watch.body, watchPainter) : null;
        const reviewRows = reviews ? pagedSection<Entry>(reviews.body, reviewPainter) : null;

        /** Fills the user picker from the feed; hides it when there is nobody to choose between. */
        let listedUsers = '';
        function syncUserFilter() {
            const users = new Map<string, string>();
            for (const entry of feed) if (!users.has(personOf(entry))) users.set(personOf(entry), userNameOf(entry));
            const listed = JSON.stringify([...users].sort());
            if (listed === listedUsers) return;
            listedUsers = listed;
            userSelect.textContent = '';
            userSelect.appendChild(new Option(translate('activity_all_users', 'All users'), ''));
            [...users].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, name]) => userSelect.appendChild(new Option(name, id)));
            userSelect.value = users.has(userFilter) ? userFilter : '';
            userSelect.hidden = users.size < 2;
        }

        /** Repaints the history and review sections from the loaded feed for the chosen user and type. */
        function paintFeed() {
          const selected=filters.value, person=userSelect.value;
          const mine=feed.filter(i=>!person || personOf(i)===person);
          let room=window.innerHeight;
          if(watch && watchRows){watch.section.hidden=!!selected && selected!=='Watched';watchRows.items=mine.filter(i=>i.ActivityType==='Watched');const left=paintSection(watchRows,emptyText,translate,room);if(!watch.section.hidden)room=left;}
          if(reviews && reviewRows){reviews.section.hidden=selected==='Watched';reviewRows.items=mine.filter(i=>(i.ActivityType==='Reviewed'||i.ActivityType==='Favorited')&&(!selected||i.ActivityType===selected)).sort((a,b)=>b.Timestamp-a.Timestamp);paintSection(reviewRows,emptyText,translate,room);}
        }
        /** A filter change starts each section from its first page again. A failed load keeps its error. */
        function repaintFromStart() {
          if(!current() || feedError)return;
          if(watchRows)fromStart(watchRows);
          if(reviewRows)fromStart(reviewRows);
          paintFeed();
        }
        userSelect.addEventListener('change',()=>{userFilter=userSelect.value;repaintFromStart();});
        filters.onchange=()=>{typeFilter=filters.value;repaintFromStart();};
        let streamRows: DrawnRows = new Map();
        /** What stands in place of the streams, as their only row: the next poll that says the same touches nothing. */
        const notice = (html: string): KeyedRow => ({ key: html, make: () => {
            const row = document.createElement('div');
            row.innerHTML = html;
            return row;
        } });
        async function refreshActiveStreams(section: HTMLElement, body: HTMLElement, read = readStreamsNow) {
            const request = ++streamsRequest;
            const obsolete = () => !current() || request !== streamsRequest;
            try {
                const active = readSessions(await read()).filter(s => s.NowPlayingItem);
                if (obsolete()) return;
                answered('streams');
                if (!section.isConnected) notUpdated.line.after(section);
                streamRows = drawRows(body, active.length ? active.map(stream => ({
                    key: streamKey(stream), make: () => renderSessionRow(stream), touch: row => { touchSessionRow(row, stream); },
                })) : [notice(emptyStateHtml(JE.t('active_streams_none') || 'No Active Streams'))], streamRows);
            } catch (e) {
                if (obsolete() || stays('streams', e)) return;
                if (!record(e) || (e.status !== 403 && e.status !== 404 && e.status !== 401)) {
                    streamRows = drawRows(body, [notice(errorStateHtml(translate('activity_error', 'Failed to load recent activity.')))], streamRows);
                    return;
                }
                // Feature disabled or this viewer isn't allowed to see it -- drop
                // the whole section rather than show an error for something that
                // isn't actually broken. The next visit asks again.
                if (activeStreamsPollTimer) { clearInterval(activeStreamsPollTimer); activeStreamsPollTimer = null; }
                section.remove();
            }
        }
        /** `opening`: the page is being shown, so what was asked for ahead of time will do. */
        async function loadAll(opening = false) {
            if(!current())return false;
            const request=++feedRequest;let succeeded=true;
            const tasks = [];
            if (activeSection && (opening || activeSection.section.isConnected)) {
                tasks.push(refreshActiveStreams(activeSection.section, activeSection.body, opening ? streamsAhead.take : readStreamsNow));
            }

            if (watch || reviews) {
                tasks.push((async () => {
                    try {
                        const data = await (opening ? feedAhead.take() : readFeedNow());
                        const items = readFeed(data);

                        if(!current() || request!==feedRequest)return;
                        answered('feed');
                        feedError=false;feed=items;syncUserFilter();paintFeed();
                    } catch (e) {
                        if(!current() || request!==feedRequest)return;
                        succeeded=false;
                        console.warn(`${LOG} Failed to load activity feed`, e);
                        if(stays('feed', e))return;
                        feedError=true;
                        if(feed.length){feed=[];syncUserFilter();}
                        const errorHtml = errorStateHtml(translate('activity_error', 'Failed to load recent activity.'), translate('discovery_retry', 'Try again'));
                        for (const section of [watch, reviews]) {
                            if (!section) continue;
                            section.body.innerHTML = errorHtml;
                            section.body.querySelector('button')?.addEventListener('click', () => refresh.click());
                        }
                    }
                })());
            }

            await Promise.all(tasks);
            return succeeded && current() && request===feedRequest;
        }

        return { container, current, chosen: () => ({ user: userFilter, type: typeFilter }), load: () => loadAll(true), enter() { generation = pollGeneration; }, streams() {
            const shown = activeSection;
            if (!shown?.section.isConnected) return undefined;
            return () => {
                if (current()) void refreshActiveStreams(shown.section, shown.body);
                else stopActiveStreamsPolling();
            };
        } };
    }

    ctx.own.activityPage = {
        injectStyles,
        prepare,
        renderForCustomTab,
        pause: stopActiveStreamsPolling,
        stopPolling: unmount
    };

})();
