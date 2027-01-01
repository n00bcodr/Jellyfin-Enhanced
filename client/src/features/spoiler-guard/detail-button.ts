import { own, whenListReady } from './ownership';
import { spoilerHost } from './host';
import { answerFirst } from '../../core/answer-first';
import { pressOnce } from '../../core/ui/held-key';
import { createCustomElement } from '../shared/dom';
import { shieldPage, unshield, type PageShield } from './shield';
const { JE, internal } = spoilerHost();
const owner = own(JE, 'detail-button', true);
    const logPrefix = '🪼 Jellyfin Enhanced [SpoilerGuard]:';

    function nameButton(button: HTMLButtonElement, enabled: boolean) {
        const label = JE.t(enabled ? 'spoiler_blur_button_on' : 'spoiler_blur_button_off');
        button.title = label;
        button.setAttribute('aria-label', label);
    }

    function renderButton(button: HTMLButtonElement, enabled: boolean) {
        nameButton(button, enabled);
        button.classList.toggle('je-spoiler-blur-on', enabled);
        button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
        button.replaceChildren();
        const content = document.createElement('div');
        content.className = 'detailButton-content';
        const icon = document.createElement('span');
        icon.className = 'material-icons detailButton-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = enabled ? 'blur_on' : 'blur_off';
        content.appendChild(icon);
        button.appendChild(content);
    }

    function placeButton(button: HTMLButtonElement, container: Element) {
        const moreButton = container.querySelector('.btnMoreCommands');
        if (moreButton) {
            if (button.nextElementSibling !== moreButton) container.insertBefore(button, moreButton);
        } else if (button.parentNode !== container) {
            container.appendChild(button);
        }
    }

    /** Every button of this title on the page, which can have been drawn anew since the press. `busy`: asked to go off. */
    function show(itemId: string, kind: string, enabled: boolean, busy = false) {
        for (const button of document.querySelectorAll<HTMLButtonElement>('.je-spoiler-blur-btn')) {
            if (button.getAttribute('data-je-item-id') !== itemId || button.getAttribute('data-je-spoiler-kind') !== kind) continue;
            if ((button.getAttribute('data-je-spoiler-state') === 'on') !== enabled) {
                button.setAttribute('data-je-spoiler-state', enabled ? 'on' : 'off');
                renderButton(button, enabled);
            }
            if (busy) button.setAttribute('aria-busy', 'true');
            else button.removeAttribute('aria-busy');
        }
    }

    /** All enabled messages are mode-neutral, because images may be hidden or blurred; each kind has its own for translators. */
    function say(kind: string, enabled: boolean) {
        const text = kind === 'movie' ? (enabled ? 'spoiler_blur_enabled_movie_toast' : 'spoiler_blur_disabled_movie_toast')
            : kind === 'collection' ? (enabled ? 'spoiler_blur_enabled_collection_toast' : 'spoiler_blur_disabled_collection_toast')
                : enabled ? 'spoiler_blur_enabled_toast' : 'spoiler_blur_disabled_toast';
        JE.toast?.(JE.t(text));
    }
    const requests: Readonly<Record<string, readonly [on: (id: string, name: string) => Promise<void>, off: (id: string) => Promise<void>]>> = {
        movie: [(id, name) => internal.enableForMovie(id, name), id => internal.disableForMovie(id)],
        collection: [(id, name) => internal.enableForCollection(id, name), id => internal.disableForCollection(id)],
        series: [id => internal.enableForSeries(id), id => internal.disableForSeries(id)]
    };

    /** The cover of the open page, from the last press that switched the guard on, and the title (its `guardKey`) it is for. */
    let cover: { readonly key: string; readonly shield: PageShield } | null = null;

    /** On at once, with what it hides; off once the server has it, as only then nothing is guarded that should be. */
    function change(itemId: string, kind: string, page: Element, enable: boolean) {
        const [on, off] = requests[kind] ?? requests.series!;
        const key = internal.guardKey(kind, itemId), now = () => { show(itemId, kind, internal.isEnabledForKind(kind, itemId)); };
        const name = page.querySelector('h1.itemName-name, h1.itemName, .itemName, h2.itemName-name')?.textContent?.trim() || '';
        const answers = answerFirst(JE), uncovered = enable && !internal.isEnabledForKind(kind, itemId);
        // Jellyfin uses the page again for the next title, whose cover is not this one's.
        const isHere = () => (page.querySelector('.je-spoiler-blur-btn')?.getAttribute('data-je-item-id') ?? itemId) === itemId;
        const uncover = () => {
            // (An answer that comes late leaves the cover of the title that is open by then.)
            if (cover?.key === key) { cover.shield.end(); cover = null; }
            if (isHere()) unshield(page);
        };
        answers.press({
            key, state: enable, own: true,
            show() {
                if (uncovered) {
                    cover?.shield.end();
                    const mine = shieldPage(page, JE, internal.getUserPrefs(), kind);
                    cover = { key, shield: mine };
                    owner.track(() => { mine.end(); unshield(page); });
                }
                show(itemId, kind, true, !enable);
                return () => {
                    // (A refused 'off' leaves it guarded, and covered until the page is drawn.)
                    if (enable) uncover();
                    now();
                };
            },
            send: () => enable ? on(itemId, name) : off(itemId),
            done() {
                if (enable && cover?.key === key && isHere()) cover.shield.saved();
                // Pressed again meanwhile: what is on screen is that.
                if (answers.unconfirmed(key) !== undefined) return;
                // On and off again before the page was drawn anew: it is not drawn for that, and nothing has to be covered.
                if (!enable) uncover();
                now();
                say(kind, enable);
            },
            failed(error) {
                console.error(`${logPrefix} toggle failed:`, error);
                return JE.t('spoiler_blur_error_toast');
            }
        });
    }

    let asking = false;
    function onToggle(itemId: string, kind: string, page: Element) {
        if (asking || !internal.isLoadOk()) return;
        const sent = JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, itemId));
        if (!(sent ?? internal.isEnabledForKind(kind, itemId))) {
            change(itemId, kind, page, true);
            return;
        }
        const token = owner.lease();
        asking = true;
        internal.confirmDisableSpoiler().then(function(proceed) {
            if (proceed && token.current()) change(itemId, kind, page, false);
        }).catch(function(err) {
            if (token.current()) console.warn(`${logPrefix} disable confirmation failed:`, err);
        }).finally(() => { asking = false; });
    }

    /** The list may still name a title that has just arrived as pending: shows its guard once the list is current. */
    function showWhenCurrent(itemId: string, kind: string) {
        const token = owner.lease();
        void internal.whenLoaded().then(() => {
            if (!token.current() || !internal.isLoadOk() || JE.core?.answerFirst?.unconfirmed(internal.guardKey(kind, itemId)) !== undefined) return;
            show(itemId, kind, internal.isEnabledForKind(kind, itemId));
        });
    }

    let stopWaiting: (() => void) | null = null;
    internal.addSpoilerBlurButton = function(itemId, visiblePage, itemType, versionIds) {
        if (JE.pluginConfig?.SpoilerBlurEnabled !== true || !itemId || !visiblePage) return;
        if (itemType && itemType !== 'Series' && itemType !== 'Movie' && itemType !== 'BoxSet') return;
        stopWaiting?.();
        stopWaiting = null;
        if (!internal.isStateLoaded() || !internal.isLoadOk()) {
            if (!visiblePage.isConnected || visiblePage.classList.contains('hide')) return;
            const startHash = window.location.hash, versions = versionIds ? [...versionIds] : undefined;
            stopWaiting = whenListReady(JE, internal, owner,
                () => visiblePage.isConnected && !visiblePage.classList.contains('hide') && window.location.hash === startHash,
                () => internal.addSpoilerBlurButton(itemId, visiblePage, itemType, versions));
            return;
        }
        if (internal.getUserPrefs().Enabled === false) {
            visiblePage.querySelector('.je-spoiler-blur-btn')?.remove();
            return;
        }
        const kind = internal.kindOf(itemType);
        if (kind === 'movie' && versionIds?.length) internal.noteMovieVersions([itemId, ...versionIds]);
        const container = ['.detailButtons', '.itemActionsBottom', '.mainDetailButtons', '.detailButtonsContainer']
            .map(selector => visiblePage.querySelector(selector)).find(Boolean);
        if (!container) return;

        const enabled = internal.isEnabledForKind(kind, itemId);
        const state = enabled ? 'on' : 'off';
        let button = visiblePage.querySelector<HTMLButtonElement>('.je-spoiler-blur-btn');
        if (!button) {
            button = createCustomElement('button', 'emby-button');
            button.classList.add('button-flat', 'detailButton', 'emby-button', 'je-spoiler-blur-btn');
            button.type = 'button';
            placeButton(button, container);
            const targetButton = button;
            owner.track(() => targetButton.remove());
            owner.listen(button, 'click', function(event) {
                event.preventDefault();
                event.stopPropagation();
                pressOnce();
                const liveId = targetButton.getAttribute('data-je-item-id') || '';
                const liveKind = targetButton.getAttribute('data-je-spoiler-kind') || 'series';
                const livePage = targetButton.closest('#itemDetailPage:not(.hide)') || visiblePage;
                onToggle(liveId, liveKind, livePage);
            });
            button.setAttribute('data-je-item-id', itemId);
            button.setAttribute('data-je-spoiler-kind', kind);
            button.setAttribute('data-je-spoiler-state', state);
            renderButton(button, enabled);
            showWhenCurrent(itemId, kind);
            return;
        }

        placeButton(button, container);
        const previousId = button.getAttribute('data-je-item-id');
        const previousKind = button.getAttribute('data-je-spoiler-kind');
        button.setAttribute('data-je-item-id', itemId);
        button.setAttribute('data-je-spoiler-kind', kind);
        if (button.getAttribute('data-je-spoiler-state') !== state || previousId !== itemId || previousKind !== kind) {
            button.setAttribute('data-je-spoiler-state', state);
            button.removeAttribute('aria-busy');
            renderButton(button, enabled);
        }
        if (previousId !== itemId || previousKind !== kind) showWhenCurrent(itemId, kind);
    };

    JE.live?.feature({
        name: 'spoiler-guard-button', words: true,
        apply() { for (const button of document.querySelectorAll<HTMLButtonElement>('.je-spoiler-blur-btn')) nameButton(button, button.getAttribute('data-je-spoiler-state') === 'on'); }
    });
