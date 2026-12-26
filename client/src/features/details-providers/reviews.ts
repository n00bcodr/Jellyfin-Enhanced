/** TMDB, AniList and Jellyfin Enhanced user reviews on item details pages. */
import { api, bridge, currentUserId, detailsContext } from './host';
import type { ReviewsBridge } from './host';
import type { LiveChange, Undo } from '../../core/live';
import { liveFeature } from '../shared/live-feature';
import { answerFirst } from '../../core/answer-first';
import { drawRows, type DrawnRows } from '../shared/keyed-rows';
import { pressedChanges, type PressedChange } from '../shared/pressed-changes';
import { detailsLease, hashItemId, lookupDetailsItem, sessionLease, visibleDetailPage } from './page';
import { lookupSeriesIds, type SeriesIds } from './series-ids';
import { onDetailsDrawn } from '../shared/details-drawn';
import { pathSegment } from './links';
import { bool, decodeDetailsItem, errorShape, field, list, str, type DetailsItem } from './wire';
import {
    averageUserRating, decodeAnilistReviews, decodeTmdbReviews, decodeUserReviews, extractLinks, interpolate,
    memoUntilFailure, outsideReviews, parseMarkdown, relink, renderUserStarRating, reviewDate, sameUser, toPlainText, translationTargets, withReview
} from './review-domain';
import type { ExternalReview, UserReview } from './review-domain';
import { browserCanTranslate, translateInBrowser } from './review-browser-translator';
import { jeAlert, jeConfirm } from './review-dialogs';
import { createReviewForm, type ReviewDraft } from './review-form';
import { focusReviews, holdPlace, placeReviews } from './review-place';
import { REVIEWS_CSS } from './review-styles';

const JE = bridge<ReviewsBridge>('Reviews'), ctx = detailsContext(JE);
type ApiMediaType = 'movie' | 'tv';
interface ReviewTarget { tmdbKey: string; apiMediaType: ApiMediaType }
interface Viewer { id: string; name: string | undefined; isAdmin: boolean }
/** The reviews of one title on one page. */
interface ReviewsSection {
    readonly title: string;
    /** The users' reviews as the server said them last. */
    users: UserReview[];
    draw(): void;
    /** What was written was not saved: the form is there again with it. */
    writeAgain(): void;
}
const REVIEW_PREVIEW_LENGTH = 350;

/** Which reviews there are to show. */
const withTmdb = () => !!(JE.pluginConfig.ShowReviews && JE.pluginConfig.TmdbEnabled);
const withUsers = () => !!JE.pluginConfig.ShowUserReviews;
const withAnilist = () => !!JE.pluginConfig.ShowAnilistReviews;

function initializeReviewsScript(undo: Undo): (change: LiveChange) => void {
    const logPrefix = '🪼 Jellyfin Enhanced: Reviews:';
    let renderedOwners = new WeakMap<Element, { current(): boolean; item: DetailsItem }>();
    let pageLoads = new WeakMap<Element, object>();
    const sections = new WeakMap<Element, ReviewsSection>();
    /** Reviews written, changed and deleted here, and what was written and not saved, by title. */
    const changes = pressedChanges<{ title: string; userId: string; review: UserReview | null }>();
    const unsaved = new Map<string, ReviewDraft>(), /** The last change to each review. */ latest = new Map<string, object>();
    const removeAll = () => {
        changes.clear();
        unsaved.clear();
        latest.clear();
        document.querySelectorAll('.tmdb-reviews-section, .je-avg-user-rating-chip').forEach(section => section.remove());
        renderedOwners = new WeakMap();
        pageLoads = new WeakMap();
    };
    undo(removeAll);
    undo(JE.session?.onUserChange('details-reviews', removeAll));
    const escapeHtml = (value: string) => JE.escapeHtml(value);
    const markdown = (value: string) => parseMarkdown(value, escapeHtml);

    /**
     * Suppress the panel when the item has Spoiler Guard on and the admin
     * strips reviews. Season/Episode pages follow their series. Fails closed:
     * an unknown guard state or a failed check suppresses.
     */
    async function shouldSuppressForSpoilerMode(item: DetailsItem | null, mediaType: string | undefined): Promise<boolean> {
        try {
            if (mediaType !== 'Series' && mediaType !== 'Movie' && mediaType !== 'Season' && mediaType !== 'Episode') return false;
            if (!JE.pluginConfig.SpoilerBlurEnabled) return false;
            // Default-on when the field is missing (older plugin XML).
            if (JE.pluginConfig.SpoilerStripReviews === false) return false;
            // The guard's group can still be arriving. It is on, so without it nothing says the title is unguarded.
            if (!ctx.peer('spoilerBlur')) await JE.loader?.ensure?.(['spoiler-guard']);
            const guard = ctx.peer('spoilerBlur');
            if (!guard) {
                console.warn(`${logPrefix} Spoiler Guard did not load; suppressing reviews fail-closed.`);
                return true;
            }
            if (typeof guard.whenLoaded === 'function') await guard.whenLoaded();
            if (typeof guard.isLoadOk === 'function' && !guard.isLoadOk()) {
                console.warn(`${logPrefix} Spoiler Guard state load failed; suppressing reviews fail-closed.`);
                return true;
            }
            // A user with HideReviews=false has asked to see reviews on guarded items.
            if (typeof guard.getUserPrefs === 'function') {
                const prefs = guard.getUserPrefs() || {};
                if (prefs.HideReviews === false) return false;
            }
            if (mediaType === 'Movie') {
                const inScope = guard.isMovieInScope;
                if (typeof inScope !== 'function') throw new TypeError('Spoiler Guard movie scope unavailable');
                return await inScope.call(guard, item?.Id || '');
            }
            const seriesKey = mediaType === 'Series' ? (item?.Id || '') : (item?.SeriesId || '');
            return !!(guard.isEnabledFor && guard.isEnabledFor(seriesKey));
        } catch (e) {
            console.warn(`${logPrefix} Spoiler Guard check failed; suppressing reviews:`, e);
            return true;
        }
    }

    function removeReviewsSection(page: ParentNode | null): void {
        try {
            const root: ParentNode = page || visibleDetailPage() || document;
            root.querySelector('.tmdb-reviews-section')?.remove();
            root.querySelector('.je-avg-user-rating-chip')?.remove();
        } catch (e) {
            console.warn(`${logPrefix} removeReviewsSection failed:`, e);
        }
    }

    /** TMDB reviews from the core response cache (same key shape as Seerr's helper); null on failure. */
    function fetchReviews(tmdbId: string, mediaType: string): Promise<ExternalReview[] | null> {
        const apiMediaType = mediaType === 'Series' ? 'tv' : 'movie';
        const id = pathSegment(tmdbId);
        const path = `/${apiMediaType}/${id}/reviews?language=en-US&page=1`;
        const url = `${api().getUrl(`/JellyfinEnhanced/tmdb/${apiMediaType}/${id}/reviews`)}?language=en-US&page=1`;
        return JE.core.api.fetch(url, { cacheKey: `tmdb:${path}` })
            .then(decodeTmdbReviews)
            .catch((error: unknown) => {
                console.error(`${logPrefix} Failed to fetch reviews.`, error);
                return null;
            });
    }
    /** The id the AniList metadata provider sets: only an anime has one. */
    const anilistIdOf = (item: DetailsItem | null) => parseInt(item?.ProviderIds?.AniList || item?.ProviderIds?.Anilist || '', 10) || 0;
    function fetchAnilistReviews(anilistId: number): Promise<ExternalReview[] | null> {
        const query = `anilistId=${anilistId}`;
        return JE.core.api.fetch(`${api().getUrl('/JellyfinEnhanced/anilist/reviews')}?${query}`, { cacheKey: `anilist:${query}` })
            .then(decodeAnilistReviews)
            .catch((error: unknown) => {
                console.error(`${logPrefix} Failed to fetch AniList reviews.`, error);
                return null;
            });
    }
    /** The outside services' reviews, each as soon as that service has answered. */
    function fetchExternalReviews(item: DetailsItem | null, tmdbKey: string, mediaType: string): Promise<ExternalReview[] | null>[] {
        if (mediaType !== 'Movie' && mediaType !== 'Series') return [];
        const anilistId = withAnilist() ? anilistIdOf(item) : 0;
        return [
            ...(withTmdb() ? [fetchReviews(tmdbKey.split(':')[0] ?? '', mediaType)] : []),
            ...(anilistId ? [fetchAnilistReviews(anilistId)] : [])
        ];
    }

    /** The composite review key, encoded part by part for a request path. */
    const keyPath = (tmdbKey: string) => tmdbKey.split(':').map(pathSegment).join(':');
    /** All users' reviews for the title; null when they failed to load (a save upserts, so that is not "no review"). */
    function fetchUserReviews(tmdbKey: string, mediaType: ApiMediaType): Promise<UserReview[] | null> {
        // With a change of this title: not the answer to a question that was asked before it (core/api joins equal ones).
        return JE.core.api.plugin(`/reviews/${mediaType}/${keyPath(tmdbKey)}`, changes.list().some(change => change.title === titleOf({ apiMediaType: mediaType, tmdbKey })) ? { skipCache: true } : undefined)
            .then(decodeUserReviews)
            .catch((err: unknown) => {
                console.error(`${logPrefix} Failed to fetch user reviews.`, err);
                return null;
            });
    }
    /** Creates or updates the current user's review. Not idempotent: never retried. */
    async function saveUserReview(tmdbKey: string, mediaType: ApiMediaType, content: string, rating: number | null): Promise<unknown> {
        try {
            return await JE.core.api.plugin(`/reviews/${mediaType}/${keyPath(tmdbKey)}`, { method: 'POST', body: { content, rating: rating || null }, skipRetry: true });
        } catch (e) {
            const shape = errorShape(e);
            throw new Error(shape.responseMessage || shape.message);
        }
    }
    async function deleteUserReview(tmdbKey: string, mediaType: ApiMediaType): Promise<void> {
        await JE.core.api.plugin(`/reviews/${mediaType}/${keyPath(tmdbKey)}`, { method: 'DELETE', skipRetry: true });
    }
    /**
     * Admin moderation of another user's review (server-gated on
     * IsAdministrator). A 404 means there was no matching review to delete.
     */
    async function adminDeleteUserReview(targetUserId: string, tmdbKey: string, mediaType: ApiMediaType): Promise<void> {
        const userIdN = (targetUserId || '').replace(/-/g, '');
        try {
            await JE.core.api.plugin(`/reviews/admin/${pathSegment(userIdN)}/${mediaType}/${keyPath(tmdbKey)}`, { method: 'DELETE', skipRetry: true });
        } catch (e) {
            if (errorShape(e).status === 404) throw new Error('No matching review to delete (it may have already been removed).');
            throw e;
        }
    }

    // Keys already warned about, so a broken i18n system shows once per key and language.
    const tFallbackWarned = new Set<string>();
    /** JE.t with an inline English fallback: the loader prefers remote en.json, so a brand-new key returns its literal name for one release cycle. */
    function tWithFallback(key: string, fallback: string, params?: Record<string, string | number>): string {
        let result: string | null;
        try {
            result = JE.t(key, params);
        } catch (err) {
            console.warn(`${logPrefix} JE.t('${key}') threw, using fallback:`, err);
            result = null;
        }
        if (!result || result === key) {
            if (!tFallbackWarned.has(key)) {
                tFallbackWarned.add(key);
                console.warn(`${logPrefix} Missing translation key '${key}', using inline fallback.`);
            }
            return interpolate(fallback, params);
        }
        return result;
    }

    const toggleHtml = (key: string) => `<span class="tmdb-review-toggle">${JE.t(key)}</span>`;
    function previewHtml(content: string, expanded: boolean): string {
        const long = content.length > REVIEW_PREVIEW_LENGTH;
        return markdown(long && !expanded ? content.substring(0, REVIEW_PREVIEW_LENGTH) : content)
            + (long ? toggleHtml(expanded ? 'reviews_read_less' : 'reviews_read_more') : '');
    }

    function createReviewElement(review: ExternalReview): HTMLDivElement {
        const reviewCard = document.createElement('div');
        reviewCard.className = 'tmdb-review-card';
        const isAnilist = review.source === 'anilist';
        if (isAnilist) reviewCard.classList.add('je-anilist-review-card');
        // Every card keeps its own text for read-more (an author name is not an identity).
        reviewCard.dataset.fullContent = review.content || '';

        const content = review.content || JE.t('reviews_no_text');
        const date = reviewDate(review.created_at);
        const ratingDisplay = review.rating ? `<span class="tmdb-review-rating">${JE.icon(JE.IconName.STAR)} ${review.rating}</span>` : '';
        reviewCard.innerHTML = `
                <div class="tmdb-review-header">
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${escapeHtml(review.author || JE.t('reviews_anonymous'))}</strong>
                        <span class="tmdb-review-date">${escapeHtml(date)}</span>
                    </div>
                    ${ratingDisplay}
                </div>
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>
            `;

        // Source tag with logo; only links to the original review on the expected host.
        const url = review.url || '';
        const sourceUrl = isAnilist ? (/^https:\/\/anilist\.co\//.test(url) ? url : '') : (/^https:\/\/www\.themoviedb\.org\//.test(url) ? url : '');
        const tag: HTMLElement = sourceUrl
            ? JE.helpers.createExternalLink(sourceUrl, { className: 'je-review-source', resetStyle: true })
            : Object.assign(document.createElement('span'), { className: 'je-review-source' });
        const logo = document.createElement('img');
        logo.src = JE.cdn.url('mdblist-logos', isAnilist ? 'anilist.png' : 'tmdb.png');
        logo.alt = '';
        logo.className = 'je-review-source-logo';
        logo.loading = 'lazy';
        tag.append(logo, isAnilist ? 'AniList' : 'TMDB');
        const dateEl = reviewCard.querySelector('.tmdb-review-date');
        if (date) dateEl?.append(Object.assign(document.createElement('span'), { textContent: '·' }));
        dateEl?.append(tag);

        const textElement = reviewCard.querySelector('.tmdb-review-text');
        if (textElement) textElement.innerHTML = previewHtml(content, false);
        attachTranslateButton(reviewCard, review.content || '');
        return reviewCard;
    }

    /** The user's Jellyfin language, as the UI strings use. */
    function getTranslationTargets() {
        let language = '';
        try { language = localStorage.getItem(`${currentUserId()}-language`) || ''; } catch { /* storage unavailable */ }
        return translationTargets(language || document.documentElement.lang || '');
    }
    /** Target languages the configured LibreTranslate offers, asked for once until its settings change; a failure is retried on the next render. */
    const askTranslationLanguages = () => memoUntilFailure(() => JE.core.api.plugin('/translate/languages', { skipRetry: true })
        .then(response => list(field(response, 'languages')).filter((code): code is string => typeof code === 'string')));
    let getTranslationLanguages = askTranslationLanguages();
    /** 429 (with the wait, when given) means rate limited; translation_refused means LibreTranslate refused. */
    function translateFailedMessage(error: unknown): string {
        const shape = errorShape(error);
        if (shape.status === 429 || shape.responseCode === 'translation_rate_limited') {
            const seconds = shape.retryAfterSeconds;
            return seconds !== undefined && seconds > 0
                ? JE.t('reviews_translate_rate_limited_wait', { seconds })
                : JE.t('reviews_translate_rate_limited');
        }
        if (shape.responseCode === 'translation_refused') return JE.t('reviews_translate_refused');
        return JE.t('reviews_translate_failed');
    }

    /**
     * A Translate / Show original toggle under an English review: the
     * browser's translator when available, else the admin's LibreTranslate;
     * absent when neither offers the user's language.
     */
    function attachTranslateButton(card: HTMLElement, original: string): void {
        if (!JE.pluginConfig.ReviewTranslationEnabled || !original.trim()) return;
        const targets = getTranslationTargets();
        if (!targets) return;
        void Promise.all([
            browserCanTranslate(targets.browser),
            JE.pluginConfig.ReviewTranslationServer ? getTranslationLanguages().then(languages => languages.includes(targets.server), (error: unknown) => {
                console.warn(`${logPrefix} Translation languages unavailable; asking again on the next render.`, error); return false;
            }) : false
        ]).then(([browserOk, serverOk]) => {
            if (!browserOk && !serverOk) return;
            const textElement = card.querySelector<HTMLElement>('.tmdb-review-text');
            const parent = textElement?.parentElement;
            if (!textElement || !parent) return;
            const button = document.createElement('span');
            button.className = 'je-review-translate';
            const icon = Object.assign(document.createElement('span'), { className: 'je-msym-rounded', textContent: 'translate' });
            icon.setAttribute('aria-hidden', 'true');
            const label = Object.assign(document.createElement('span'), { className: 'je-review-translate-label' });
            button.append(icon, label);
            const setLabel = (key: string) => { label.textContent = JE.t(key); };
            setLabel('reviews_translate');
            parent.appendChild(button);

            const translateText = async (value: string): Promise<string> => {
                if (browserOk) {
                    try {
                        return await translateInBrowser(value, targets.browser);
                    } catch (e) {
                        if (!serverOk) throw e;
                    }
                }
                const response = await JE.core.api.plugin('/translate', { method: 'POST', body: { text: value, target: targets.server }, skipRetry: true });
                const translated = str(field(response, 'text'));
                if (translated === undefined) throw new Error('Invalid translation response');
                return translated;
            };
            const translate = async () => {
                const links = extractLinks(original);
                const [body, labels] = await Promise.all([
                    translateText(toPlainText(original)),
                    links.length ? translateText(links.map(link => link.label.replace(/\s+/g, ' ')).join('\n')) : ''
                ]);
                return links.length ? relink(body, links, labels.split('\n')) : body;
            };
            const show = (full: string) => {
                textElement.innerHTML = previewHtml(full, textElement.classList.contains('expanded'));
            };

            let busy = false;
            button.addEventListener('click', async () => {
                if (busy) return;
                if (card.dataset.showTranslated === '1') {
                    card.dataset.showTranslated = '0';
                    show(original);
                    setLabel('reviews_translate');
                    return;
                }
                if (card.dataset.translatedContent === undefined) {
                    busy = true;
                    setLabel('reviews_translating');
                    const samePerson = sessionLease(JE.session);
                    try {
                        card.dataset.translatedContent = await translate();
                    } catch (e) {
                        setLabel('reviews_translate');
                        if (samePerson()) JE.toast(translateFailedMessage(e), undefined, { failed: true });
                        return;
                    } finally { busy = false; }
                }
                card.dataset.showTranslated = '1';
                show(card.dataset.translatedContent ?? '');
                setLabel('reviews_show_original');
            });
        });
    }

    /**
     * A user-written review card. Own reviews get edit + delete; others get an
     * admin delete button when the viewer is an admin (the server enforces it).
     */
    function createUserReviewElement(review: UserReview, viewer: Viewer, onEdit: (review: UserReview) => void, onDelete: (review: UserReview) => void): HTMLDivElement {
        const reviewCard = document.createElement('div');
        reviewCard.className = 'tmdb-review-card je-user-review-card';
        const content = review.content || '';
        const date = reviewDate(review.updatedAt) || reviewDate(review.createdAt);
        const ratingDisplay = review.rating
            ? `<span class="tmdb-review-rating je-user-review-rating">${renderUserStarRating(review.rating)}</span>`
            : '';
        const avatarSrc = api().getUrl('/UserImage', { userId: review.userId });
        const isOwn = sameUser(review.userId, viewer.id);
        const showModerationDelete = !isOwn && viewer.isAdmin;
        // tWithFallback: JE.t returns the (truthy) key on a miss.
        const editTitle = tWithFallback('reviews_edit', 'Edit');
        const deleteTitle = tWithFallback('reviews_delete', 'Delete');
        const adminDeleteTitle = tWithFallback('reviews_admin_delete', 'Delete as admin');
        let actionButtons = '';
        if (isOwn) {
            actionButtons = `
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-edit-btn" title="${escapeHtml(editTitle)}"><span class="material-icons" aria-hidden="true">edit</span></button>
                    <button class="je-review-btn je-review-delete-btn" title="${escapeHtml(deleteTitle)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`;
        } else if (showModerationDelete) {
            actionButtons = `
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-delete-btn je-review-admin-delete-btn" title="${escapeHtml(adminDeleteTitle)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`;
        }
        reviewCard.innerHTML = `
                <div class="tmdb-review-header je-user-review-header">
                    <div class="je-user-review-avatar-wrapper">
                        <img class="je-user-avatar" src="${escapeHtml(avatarSrc)}" alt="">
                    </div>
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${escapeHtml(review.userName || JE.t('reviews_user'))}</strong>
                        <span class="tmdb-review-date">${escapeHtml(date)}</span>
                    </div>
                    ${ratingDisplay}
                    ${actionButtons}
                </div>
                ${content.length > 0 ? `
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>` : ''}
            `;
        const avatar = reviewCard.querySelector<HTMLImageElement>('.je-user-avatar');
        if (avatar) avatar.onerror = () => { avatar.style.display = 'none'; };
        const textElement = reviewCard.querySelector('.tmdb-review-text');
        if (textElement) textElement.innerHTML = previewHtml(content, false);
        // Store full content for toggling
        reviewCard.dataset.fullContent = content;
        if (isOwn) {
            reviewCard.querySelector('.je-review-edit-btn')?.addEventListener('click', () => onEdit(review));
            reviewCard.querySelector('.je-review-delete-btn')?.addEventListener('click', () => onDelete(review));
        } else if (showModerationDelete) {
            reviewCard.querySelector('.je-review-admin-delete-btn')?.addEventListener('click', () => onDelete(review));
        }
        return reviewCard;
    }

    function insertAverageChip(contextPage: Element, userReviews: UserReview[]): void {
        const average = averageUserRating(userReviews);
        contextPage.querySelector('.je-avg-user-rating-chip')?.remove();
        if (!average) return;
        const chip = document.createElement('div');
        chip.className = 'mediaInfoCriticRating mediaInfoItem je-avg-user-rating-chip';
        chip.title = tWithFallback('reviews_avg_rating_tooltip', 'Average rating from {count} user(s)', { count: average.count });
        chip.innerHTML = `<span class="je-msym-rounded starIcon" aria-hidden="true" style="color:#e91e8c;">person_heart</span>${escapeHtml(average.display)}`;
        // After the critic or star rating, else at the end of the info items.
        const anchor = contextPage.querySelector('.mediaInfoCriticRating') || contextPage.querySelector('.starRatingContainer');
        if (anchor?.parentNode) anchor.parentNode.insertBefore(chip, anchor.nextSibling);
        else contextPage.querySelector('.mediaInfoItems')?.appendChild(chip);
    }

    const reviewsTitle = (count: number | string) => `${JE.t('reviews_title', { count })} <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>`;
    /** The closed section with its title alone, until the reviews are there: as high as the one that takes its place. */
    function showTitle(contextPage: Element): void {
        removeReviewsSection(contextPage);
        placeReviews(contextPage, Object.assign(document.createElement('details'), { className: 'detailSection tmdb-reviews-section', innerHTML: `<summary class="sectionTitle focusable">${reviewsTitle('…')}</summary>` }), logPrefix);
    }
    const titleOf = ({ apiMediaType, tmdbKey }: ReviewTarget) => `${apiMediaType}:${tmdbKey}`;
    const sectionsOf = (title: string) => [...document.querySelectorAll('.tmdb-reviews-section')].map(element => sections.get(element)).filter(section => section?.title === title);
    /** Puts `review` in place of the one of that user (null: takes theirs away) wherever the title is shown, and sends it. `isLast`: it was not changed again since. */
    function changeReview(target: ReviewTarget, userId: string, review: UserReview | null, send: () => Promise<unknown>, failed: (error: unknown, isLast: boolean) => string | null): void {
        const title = titleOf(target), key = `review:${title}:${userId}`, press = {};
        latest.set(key, press);
        const draw = () => { for (const section of sectionsOf(title)) section?.draw(); };
        let made: PressedChange | null = null;
        answerFirst(JE).press({
            key,
            show() {
                made = changes.add({ title, userId, review });
                draw();
                return () => { made?.drop(); draw(); };
            },
            send,
            done() {
                made?.agreed();
                for (const section of sectionsOf(title)) if (section) section.users = withReview(section.users, userId, review);
                dropTagRating(target);
            },
            failed: error => failed(error, latest.get(key) === press)
        });
    }
    /** The rating on the title's posters is read again. */
    function dropTagRating({ tmdbKey }: ReviewTarget): void {
        const invalidateTags = ctx.peer('invalidateUserReviewTagCache');
        if (typeof invalidateTags === 'function') invalidateTags(tmdbKey);
    }
    /** `outside` takes the outside services' reviews as they come; `arrivals`: when it has. */
    function addReviewsToPage(outside: ReturnType<typeof outsideReviews>, arrivals: readonly Promise<void>[], fetched: UserReview[] | null, contextPage: Element, target: ReviewTarget, viewer: Viewer): void {
        const userReviewsFailed = fetched === null; // failed: never offer to write
        const { tmdbKey, apiMediaType } = target, title = titleOf(target);
        const shownUsers = () => changes.list().reduce((users, change) => change.title === title ? withReview(users, change.userId, change.review) : users, section.users);
        const ownReview = () => shownUsers().find(review => sameUser(review.userId, viewer.id));
        const sameSession = sessionLease(JE.session);
        let drawn: DrawnRows | undefined;
        // Always built, even with zero reviews, so users can add their own.
        const reviewsSection = document.createElement('details');
        reviewsSection.className = 'detailSection tmdb-reviews-section';
        const owner = detailsLease(JE.session, hashItemId() || '', contextPage);
        const current = () => reviewsSection.isConnected && owner.current();
        if (JE.currentSettings?.reviewsExpandedByDefault) reviewsSection.setAttribute('open', '');

        const summary = document.createElement('summary');
        summary.className = 'sectionTitle focusable'; // `focusable`: where Jellyfin's TV remote stops, besides links and buttons
        reviewsSection.appendChild(summary);

        // "Write a Review" button bar
        const actionBar = document.createElement('div');
        actionBar.className = 'je-review-action-bar';
        if (userReviewsFailed) actionBar.appendChild(Object.assign(document.createElement('div'), { className: 'je-review-unavailable',
            textContent: tWithFallback('reviews_user_unavailable', "User reviews couldn't be loaded. Leave this page and open it again to try once more.") }));
        const writeBtn = document.createElement('button');
        writeBtn.className = 'je-review-btn je-review-write-btn';
        writeBtn.textContent = JE.t('reviews_add');
        reviewsSection.appendChild(actionBar);

        // Inline form placeholder (hidden until opened)
        const formPlaceholder = document.createElement('div');
        formPlaceholder.className = 'je-review-form-placeholder';
        reviewsSection.appendChild(formPlaceholder);

        const swipeContainer = document.createElement('div');
        swipeContainer.className = 'tmdb-review-swipe-container';

        const openForm = (failed = false) => {
            if (!current()) return;
            const own = ownReview();
            const form = createReviewForm(JE, { start: unsaved.get(title) ?? own ?? null, adding: !own, unsaved: failed }, draft => {
                if (current()) save(draft);
            }, () => { const focusAgain = holdPlace(reviewsSection); unsaved.delete(title); formPlaceholder.replaceChildren(); focusAgain(); });
            formPlaceholder.replaceChildren(form);
            // Open the details section so the form is visible
            reviewsSection.setAttribute('open', '');
            // (After a refusal only from the buttons the press left it on: this form has taken their place. The page may have been scrolled on.)
            if (!failed || reviewsSection.contains(document.activeElement?.closest('.je-review-edit-btn, .je-review-write-btn') ?? null)) form.querySelector<HTMLElement>(failed ? '.je-review-submit-btn' : '.je-review-textarea')?.focus({ preventScroll: failed });
        };
        const save = (draft: ReviewDraft) => {
            const own = ownReview(), now = new Date().toISOString(), focusAgain = holdPlace(reviewsSection);
            unsaved.delete(title);
            formPlaceholder.replaceChildren();
            changeReview(target, viewer.id, { userId: viewer.id, userName: own?.userName ?? viewer.name, ...draft, createdAt: own?.createdAt ?? now, updatedAt: now },
                () => saveUserReview(tmdbKey, apiMediaType, draft.content, draft.rating),
                (error, isLast) => {
                    console.warn(`${logPrefix} Review not saved:`, error);
                    // Written anew by now: that one is sent next.
                    if (!isLast) return null;
                    unsaved.set(title, draft);
                    for (const shown of sectionsOf(title)) shown?.writeAgain();
                    return JE.t('reviews_form_error_save');
                });
            focusAgain();
        };
        const deleteReview = async (review: UserReview) => {
            if (!current()) return;
            const isOwn = sameUser(review.userId, viewer.id);
            const userName = review.userName || JE.t('reviews_user');
            const heading = isOwn
                ? tWithFallback('reviews_delete_title', 'Delete review')
                : tWithFallback('reviews_admin_delete_title', 'Delete review (admin)');
            const body = isOwn
                ? tWithFallback('reviews_delete_confirm', 'Delete your review for this item?')
                : tWithFallback('reviews_admin_delete_confirm', 'Delete this review by {user}? This cannot be undone.', { user: userName });
            if (!(await jeConfirm(logPrefix, body, heading)) || !current()) return;
            changeReview(target, review.userId, null,
                () => isOwn ? deleteUserReview(tmdbKey, apiMediaType) : adminDeleteUserReview(review.userId, tmdbKey, apiMediaType),
                error => {
                    // A 403/404/500 must not leave the admin believing the content was moderated.
                    console.error(`${logPrefix} Delete failed`, error);
                    const errTitle = tWithFallback('reviews_delete_error_title', 'Delete failed');
                    const errBody = tWithFallback('reviews_delete_error_body', 'Could not delete the review: {err}', { err: errorShape(error).message || 'Unknown error' });
                    jeAlert(logPrefix, errBody, errTitle, () => { if (document.activeElement === document.body) focusReviews(contextPage.querySelector('.tmdb-reviews-section')); });
                    // Re-fetch so the actual current state shows.
                    if (current()) void refreshReviews(contextPage);
                    return null;
                });
            if (current() && isOwn) writeBtn.focus({ preventScroll: true });
        };

        const section: ReviewsSection = {
            title, users: fetched ?? [],
            /** User reviews first (distinct border colour), then the outside services' in the order they came. A card that says the same stays. */
            draw() {
                const users = shownUsers(), focusAgain = holdPlace(reviewsSection);
                // (Put in again where it is, the button would lose the focus.)
                const canWrite = withUsers() && !userReviewsFailed && !ownReview(), others = outside.count();
                if (!canWrite) writeBtn.remove(); else if (!writeBtn.parentNode) actionBar.append(writeBtn);
                const count = reviewsTitle(others === null ? '…' : users.length + Number(others));
                if (summary.dataset.count !== count) summary.innerHTML = summary.dataset.count = count;
                drawn = drawRows(swipeContainer, [
                    ...users.map(review => ({ key: `user ${JSON.stringify(review)}`, make: () => createUserReviewElement(review, viewer, () => openForm(), deleteReview) })),
                    ...outside.shown().map((review, i) => ({ key: `outside ${i}`, make: () => createReviewElement(review) }))
                ], drawn);
                focusAgain();
                // Average user rating next to the TMDB/RT rating chips
                if (reviewsSection.isConnected) insertAverageChip(contextPage, users);
            },
            writeAgain() { if (!formPlaceholder.firstChild) openForm(true); }
        };
        sections.set(reviewsSection, section);
        section.draw();
        for (const arrival of arrivals) void arrival.then(() => {
            // (On a page that is hidden, too: it comes back as it is.)
            if (sameSession() && reviewsSection.isConnected) section.draw();
        });
        reviewsSection.appendChild(swipeContainer);

        writeBtn.addEventListener('click', () => {
            if (formPlaceholder.querySelector('.je-review-form')) formPlaceholder.replaceChildren();
            else openForm();
        });

        // Read-more toggle; a translated review expands to its translation.
        swipeContainer.addEventListener('click', event => {
            const toggle = event.target;
            if (!(toggle instanceof Element) || !toggle.classList.contains('tmdb-review-toggle')) return;
            const textElement = toggle.parentElement;
            const card = textElement?.closest<HTMLElement>('.tmdb-review-card');
            if (!textElement || !card) return;
            const full = (card.dataset.showTranslated === '1' ? card.dataset.translatedContent : card.dataset.fullContent) || '';
            const expanded = textElement.classList.toggle('expanded');
            textElement.innerHTML = expanded
                ? markdown(full) + toggleHtml('reviews_read_less')
                : markdown(full.substring(0, REVIEW_PREVIEW_LENGTH)) + toggleHtml('reviews_read_more');
        });

        // Persist the expand/collapse choice for future pages
        reviewsSection.addEventListener('toggle', () => {
            if (!current()) return;
            try {
                const settings = JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
                if (settings.reviewsExpandedByDefault !== reviewsSection.open) {
                    settings.reviewsExpandedByDefault = reviewsSection.open;
                    if (typeof JE.saveUserSettings === 'function') JE.saveUserSettings('settings.json', settings);
                }
            } catch (err) {
                console.error(`${logPrefix} Failed to persist reviews expanded state`, err);
            }
        });

        placeReviews(contextPage, reviewsSection, logPrefix);
        insertAverageChip(contextPage, shownUsers());
    }

    /** The review key for the item: title for Movie/Series, series + season/episode otherwise. */
    async function resolveTarget(item: DetailsItem | null, mediaType: string | undefined, seriesLookup: (seriesId: string) => Promise<SeriesIds | null>): Promise<ReviewTarget | null> {
        if (!item) return null;
        if (mediaType === 'Movie' || mediaType === 'Series') {
            const tmdbId = item.ProviderIds.Tmdb;
            return tmdbId ? { tmdbKey: tmdbId, apiMediaType: mediaType === 'Movie' ? 'movie' : 'tv' } : null;
        }
        if (mediaType !== 'Season' && mediaType !== 'Episode') return null;
        // The show's TMDB id lives on the parent Series.
        let seriesTmdbId = item.SeriesProviderIds.Tmdb;
        if (!seriesTmdbId && item.SeriesId) {
            try { seriesTmdbId = (await seriesLookup(item.SeriesId))?.ProviderIds.Tmdb; } catch { /* no series */ }
        }
        if (!seriesTmdbId || item.IndexNumber == null) return null;
        if (mediaType === 'Season') return { tmdbKey: `${seriesTmdbId}:s${item.IndexNumber}`, apiMediaType: 'tv' };
        if (item.ParentIndexNumber == null) return null;
        return { tmdbKey: `${seriesTmdbId}:s${item.ParentIndexNumber}:e${item.IndexNumber}`, apiMediaType: 'tv' };
    }

    /**
     * The viewer resolved fresh on every render, so an in-session login switch
     * cannot show admin controls to a non-admin (the server blocks it anyway).
     */
    async function fetchViewer(): Promise<Viewer> {
        const client = api();
        let user: unknown = null;
        try { user = client.getCurrentUser ? await client.getCurrentUser() : null; } catch { user = null; }
        return {
            id: str(field(user, 'Id')) || client.getCurrentUserId() || '',
            name: str(field(user, 'Name')),
            isAdmin: bool(field(field(user, 'Policy'), 'IsAdministrator')) === true
        };
    }

    /**
     * Loads and renders the item's reviews into `page`. Applied only while the
     * same item's page is still the visible one for the same session. `again`: what is there stays until this is known,
     * the outside services' reviews included when it is 'whole'.
     */
    async function loadInto(page: Element, seriesLookup: (userId: string, seriesId: string, itemId: string) => Promise<SeriesIds | null>, again: 'users' | 'whole' | false = false): Promise<void> {
        const itemId = hashItemId();
        const userId = currentUserId();
        if (!itemId || !userId) return;
        const lease = detailsLease(JE.session, itemId, page);
        const request = {};
        pageLoads.set(page, request);
        const current = () => lease.current() && pageLoads.get(page) === request;
        const item = await lookupDetailsItem(JE.helpers, itemId, true, userId);
        // A superseded visit stops before any review request.
        if (!current()) return;
        const mediaType = item?.Type;
        // Missing metadata cannot establish the policy for retained private text.
        if (!item || !mediaType) {
            removeReviewsSection(page);
            renderedOwners.delete(page);
            return;
        }
        if (await shouldSuppressForSpoilerMode(item, mediaType)) {
            if (current()) { removeReviewsSection(page); renderedOwners.delete(page); }
            return;
        }
        if (!current()) return;
        if (!again && renderedOwners.get(page)?.current() && page.querySelector('.tmdb-reviews-section')) return;
        const target = await resolveTarget(item, mediaType, seriesId => seriesLookup(userId, seriesId, itemId));
        if (!target || !mediaType || !current()) return;
        // TMDB and AniList reviews are movie/series only, and can take their time: they join the section, whose place they do not change.
        const services = fetchExternalReviews(item, target.tmdbKey, mediaType), outside = outsideReviews(services.length);
        const arrivals = services.map(service => service.then(reviews => { outside.take(reviews); }));
        if (!again) showTitle(page);
        const known = changes.asking();
        const [userReviews, viewer] = await Promise.all([
            withUsers() ? fetchUserReviews(target.tmdbKey, target.apiMediaType) : Promise.resolve([]),
            fetchViewer(),
            ...(again === 'whole' ? arrivals : [])
        ]);
        // Whoever began to write meanwhile goes on.
        if (!current() || (again && page.querySelector('.je-review-form'))) return;
        if (userReviews) known(change => change.title !== titleOf(target));
        addReviewsToPage(outside, arrivals, userReviews, page, target, viewer);
        // Reviews that could not be read are asked for again when the page is shown again.
        if (userReviews) renderedOwners.set(page, { current: lease.current, item }); else renderedOwners.delete(page);
        dropTagRating(target);
    }

    /** Re-fetches and re-renders after a mutation (series looked up directly, as before). */
    async function refreshReviews(contextPage: Element, again: 'users' | 'whole' = 'users'): Promise<void> {
        try {
            await loadInto(visibleDetailPage() || contextPage, async (userId, seriesId) => decodeDetailsItem(await api().getItem(userId, seriesId)), again);
        } catch (err) {
            console.error(`${logPrefix} Failed to refresh reviews:`, err);
        }
    }
    async function processPage(visiblePage: Element | null): Promise<void> {
        if (!visiblePage) return;
        if (!renderedOwners.get(visiblePage)?.current()) {
            removeReviewsSection(visiblePage);
            renderedOwners.delete(visiblePage);
        }
        try {
            await loadInto(visiblePage, (userId, seriesId, itemId) => lookupSeriesIds(JE.helpers, itemId, seriesId, userId));
        } catch (error) {
            console.error(`${logPrefix} Error processing page:`, error);
        }
    }
    /** Pages Jellyfin keeps hidden are filled again when they are shown. Returns the one on screen. */
    function clearHiddenPages(): HTMLElement | null {
        const page = visibleDetailPage();
        for (const block of document.querySelectorAll('.tmdb-reviews-section, .je-avg-user-rating-chip')) if (!page?.contains(block)) block.remove();
        return page;
    }
    /**
     * A guard or a reveal choice changed. Reviews on their way were asked for under the old one, and what is on the page
     * goes at once when it is guarded now. Else the page is read again, which leaves reviews already there as they are.
     */
    async function applyGuardChange(): Promise<void> {
        const page = clearHiddenPages();
        if (!page) return;
        const shown = renderedOwners.get(page);
        if (shown?.current() && await shouldSuppressForSpoilerMode(shown.item, shown.item.Type) && renderedOwners.get(page) === shown) {
            removeReviewsSection(page);
            renderedOwners.delete(page);
        } else await processPage(visibleDetailPage());
    }
    const guardChanges = new AbortController();
    undo(() => { guardChanges.abort(); });
    window.addEventListener('je:spoiler-state-changed', () => {
        pageLoads = new WeakMap();
        // The event comes with the server's answer; a task later the guard has recorded the change.
        setTimeout(() => { if (!guardChanges.signal.aborted) void applyGuardChange(); }, 0);
    }, { signal: guardChanges.signal });
    function injectCss(): void {
        const styleId = 'tmdb-reviews-enhanced-styles';
        if (document.getElementById(styleId)) return;
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = REVIEWS_CSS;
        document.head.appendChild(style);
        undo(() => { style.remove(); });
    }

    injectCss();
    undo(onDetailsDrawn(JE.helpers, page => { void processPage(page); }));

    return ({ config, settings, answers, words }) => {
        // Somebody who opens or closes the reviews chooses it for every page, on each of their devices.
        if (settings.has('reviewsExpandedByDefault')) for (const section of document.querySelectorAll<HTMLDetailsElement>('.tmdb-reviews-section')) section.open = !!JE.currentSettings?.reviewsExpandedByDefault;
        if (!config.size && !answers && !words) return;
        getTranslationLanguages = askTranslationLanguages();
        if (words) tFallbackWarned.clear();
        const page = clearHiddenPages();
        if (page) void refreshReviews(page, 'whole');
    };
}

JE.initializeReviewsScript = liveFeature(JE, {
    name: 'reviews',
    config: ['ShowReviews', 'ShowUserReviews', 'ShowAnilistReviews', 'ReviewTranslation*'],
    settings: ['reviewsExpandedByDefault'], answers: true, words: true,
    enabled: () => withTmdb() || withUsers() || withAnilist(),
    // A review is being written.
    busy: () => !!document.querySelector('.je-review-form'),
    start: initializeReviewsScript
});
