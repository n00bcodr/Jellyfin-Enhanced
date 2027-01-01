import { answerFirst } from '../../core/answer-first';
import { pressOnce } from '../../core/ui/held-key';
import { isIdle, setIdle } from '../shared/idle-control';
import { shield, unshield } from './shield';
import { decodeSeerr } from './wire';
import { own, whenListReady } from './ownership';
import { spoilerHost } from './host';
const { JE, internal } = spoilerHost();
// Not tied to the page: the window can stay open while the address behind it changes. A change of user ends it.
const owner = own(JE, 'seerr-toggle', false);
    const logPrefix = '🪼 Jellyfin Enhanced [SpoilerGuard]:';
    /** The button made last, of the one window there is: it can have been filled anew since a press. */
    let latest: { readonly key: string; readonly button: HTMLElement; refresh(): void } | null = null;
    let stopWaiting: (() => void) | null = null;
    const kindOf = (mediaType: string): string => mediaType === 'tv' ? 'series' : 'movie';

    internal.buildSeerrToggle = function(raw, mediaType, onClose) {
        const data = decodeSeerr(raw);
        const token = owner.lease();
        if (JE.pluginConfig?.SpoilerBlurEnabled !== true || internal.getUserPrefs().Enabled === false) return null;
        if (mediaType !== 'tv' && mediaType !== 'movie') return null;
        const tmdbId = data?.id;
        if (!tmdbId) return null;

        const jellyfinMediaId = data?.mediaInfo?.jellyfinMediaId || null;
        const displayName = data?.title || data?.name || '';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'je-spoiler-pending-btn';
        button.dataset.jeTmdbId = String(tmdbId);
        button.dataset.jeMediaType = mediaType;

        const icon = document.createElement('span');
        icon.className = 'material-icons';
        icon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        button.appendChild(icon);
        button.appendChild(label);

        // Only the collection can switch this guard off, so here it's a status, not a control.
        const inherited = data?.jeSpoilerGuardInherited === true;

        // The server's verdict also covers what ids alone can't: a title guarded through
        // a collection, or one whose Seerr id doesn't match this library. It holds until it is switched off here.
        let guarded = data?.jeSpoilerGuard === true;
        function isEnabled() {
            return guarded || internal.isTmdbEnabled(mediaType, tmdbId, jellyfinMediaId);
        }
        const key = internal.guardKey('tmdb', internal.pendingKey(mediaType, tmdbId));
        /** What was pressed last and is not saved yet. */
        const pressed = () => JE.core?.answerFirst?.unconfirmed(key);

        function refresh() {
            if (!token.current()) { button.disabled = true; return; }
            const enabled = isEnabled();
            // "Pending" only fits a title that hasn't arrived yet.
            const waits = internal.isTmdbPending(mediaType, tmdbId) || (pressed() === true && !guarded && !jellyfinMediaId);
            const onLabel = waits ? 'spoiler_blur_pending_button_on' : 'spoiler_blur_button_on';
            const text = JE.t(enabled ? onLabel : 'spoiler_blur_pending_button_off');
            button.classList.toggle('je-spoiler-pending-on', enabled);
            button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
            // A locale without the hint yet gets the key back, so it keeps the label.
            const hint = JE.t('spoiler_blur_inherited_hint');
            button.title = inherited && hint !== 'spoiler_blur_inherited_hint' ? hint : text;
            const off = inherited || (internal.isStateLoaded() && !internal.isLoadOk());
            // Pressed before that was known, it keeps the focus.
            setIdle(button, off && button === document.activeElement);
            button.disabled = off && !isIdle(button);
            // Asked to go off: on until the server has it.
            if (pressed() === false) button.setAttribute('aria-busy', 'true');
            else button.removeAttribute('aria-busy');
            icon.textContent = enabled ? 'blur_on' : 'blur_off';
            label.textContent = text;
        }

        const epoch = JE.session ? JE.session.getEpoch() : 0;
        const sameUser = () => token.current() && (!JE.session || JE.session.isCurrent(epoch));
        const inWindow = () => {
            const modal = button.closest('.je-more-info-modal');
            return sameUser() && button.isConnected && modal?.isConnected === true && !('_isClosing' in modal && modal._isClosing === true);
        };
        stopWaiting?.();
        refresh();
        const stop = stopWaiting = whenListReady(JE, internal, owner, inWindow, refresh, refresh);
        onClose?.(stop);
        const say = (name: string, failed = false) => { JE.toast?.(JE.t(name), undefined, { failed }); };

        /** The window is filled anew as soon as the server has a change (JE.live), so nothing here asks for it. */
        function change(enable: boolean) {
            const answers = answerFirst(JE), content = button.closest('.modal-content'), uncovered = enable && !isEnabled();
            const failed = (error: unknown): string | null => {
                if (!sameUser()) return null;
                console.warn(`${logPrefix} Seerr toggle failed:`, error);
                return JE.t('spoiler_blur_pending_error_toast');
            };
            const here = () => latest?.key === key ? latest : null;
            const refreshAll = () => { refresh(); here()?.refresh(); };
            const drawn = () => {
                refresh();
                return () => {
                    // (A refused 'off' leaves it guarded, and covered until the window is filled.)
                    if (enable) for (const part of [content, here()?.button.closest('.modal-content')]) if (part) unshield(part);
                    refreshAll();
                };
            };
            if (enable) answers.press({
                key, state: true, own: true, failed,
                show() {
                    if (content && uncovered) shield(content, JE, internal.getUserPrefs(), kindOf(mediaType));
                    return drawn();
                },
                send: () => internal.enableForTmdb(mediaType, tmdbId, displayName),
                done(result) {
                    refreshAll();
                    if (sameUser() && pressed() === undefined) say(result?.promoted === 'pending' ? 'spoiler_blur_pending_enabled_toast' : 'spoiler_blur_enabled_toast');
                }
            });
            else answers.press({
                key, state: false, own: true, failed, show: drawn,
                async send() {
                    const result = await internal.disableForTmdb(mediaType, tmdbId);
                    // The server's list reaches what a TMDB id can't: an item without one, and a title held twice, where that
                    // id leads to one copy. Whoever closes the window has said yes to all of them; another user has not.
                    const outcomes = await Promise.allSettled((data?.jeSpoilerGuardItems || []).map(id => {
                        if (!sameUser()) throw new Error('Another user is signed in');
                        return mediaType === 'tv' ? internal.disableForSeries(id) : internal.disableForMovie(id);
                    }));
                    if (result?.removed === false && !outcomes.some(outcome => outcome.status === 'fulfilled')) throw new Error('The server took no guard off');
                    const whole = outcomes.every(outcome => outcome.status === 'fulfilled');
                    // A collection can guard the film still, and only the server knows which films one holds.
                    const copies = whole && mediaType === 'movie' ? new Set([...(data?.jeSpoilerGuardItems || []), ...(jellyfinMediaId ? [jellyfinMediaId] : [])]) : [];
                    const still = await Promise.all([...copies].map(id => internal.isMovieInScope(id).catch(() => null)));
                    return still.includes(true) ? 'collection' : whole && !still.includes(null) ? 'free' : 'unknown';
                },
                done(left) {
                    guarded = left !== 'free';
                    // The window draws its buttons anew from the same answer.
                    if (!guarded) (raw as { jeSpoilerGuard?: boolean }).jeSpoilerGuard = false;
                    refreshAll();
                    if (sameUser() && pressed() === undefined) say(left === 'free' ? 'spoiler_blur_pending_disabled_toast' : left === 'collection' ? 'spoiler_blur_inherited_hint' : 'spoiler_blur_pending_error_toast', left === 'unknown');
                }
            });
        }

        let asking = false;
        function press() {
            if (button.disabled || isIdle(button) || asking || !internal.isLoadOk()) return;
            if (!(pressed() ?? isEnabled())) { change(true); return; }
            asking = true;
            internal.confirmDisableSpoiler().then(yes => { if (yes && inWindow()) change(false); })
                .catch((error: unknown) => { if (sameUser()) console.warn(`${logPrefix} Seerr toggle failed:`, error); })
                .finally(() => { asking = false; });
        }
        button.addEventListener('click', function(event) {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled || isIdle(button) || !token.current()) return;
            pressOnce();
            if (internal.isStateLoaded()) { press(); return; }
            // Which way it goes is known with the list.
            setIdle(button, true);
            void internal.whenLoaded().then(() => {
                refresh();
                if (inWindow()) press();
            });
        });
        latest = { key, button, refresh };
        return button;
    };

    internal.appendSeerrToggle = function(mount, raw, mediaType, onClose) {
        if (!mount) return;
        try {
            const button = internal.buildSeerrToggle(raw, mediaType, onClose);
            if (!button) return;
            mount.appendChild(button);
            // Drawn from an answer that hides nothing of this title (a film that was watched): there is nothing to cover.
            const content = mount.closest('.modal-content'), data = decodeSeerr(raw);
            if (!content || data?.jeSpoilerGuard === true) return;
            const sent = JE.core?.answerFirst?.unconfirmed(internal.guardKey('tmdb', internal.pendingKey(mediaType, data?.id)));
            if (sent === undefined) unshield(content);
            // Filled from an answer of before a press that is not saved yet.
            else if (sent === true) shield(content, JE, internal.getUserPrefs(), kindOf(mediaType));
        } catch (e) {
            console.warn(`${logPrefix} Seerr toggle render failed:`, e);
        }
    };
