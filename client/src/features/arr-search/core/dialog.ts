import { pressOnce } from '../../../core/ui/held-key';
import { isTvBackKey } from '../../../core/ui/tv-back';
import { focusKeeper } from '../../shared/focus-keeper';
import { LOG, type ArrSearchContext } from '../host';
import type { DialogHandle, DialogOptions, Tone } from '../types';
import { findPluginPageLink, openPage } from '../../shared/standalone-page';
import dialogCss from './dialog.css';
import { focusHome, wrapTab } from './dialog-focus';
import { watchHistory } from './dialog-history';
import { createTvPicker } from './dialog-tv-picker';
import { button, el, icon, nextId } from './dom';
import type { Gates } from './gates';
import type { Reports } from './report';

const STATUS_ICONS: Readonly<Record<Tone, string>> = { info: 'info', success: 'check_circle', warning: 'warning', error: 'error' };

/** The dialog's frame: title and subtitle, close button, body, status line and footer. */
function buildFrame(JE: ArrSearchContext['core'], options: DialogOptions) {
    const title = el('h2', 'je-as-title');
    title.id = nextId('je-as-title');
    if (options.icon) title.append(icon(options.icon));
    title.append(el('span', 'je-as-title-text', options.title));
    const subtitle = el('div', 'je-as-subtitle');
    subtitle.setAttribute('aria-live', 'polite');
    const titles = el('div', 'je-as-titles');
    titles.append(title, subtitle);
    const closeButton = button({ text: '', icon: 'close', ariaLabel: JE.t('arr_search_close'), className: 'je-as-x' });
    const head = el('header', 'je-as-head');
    head.append(titles, closeButton);
    const body = el('div', 'je-as-body');
    const status = el('div', 'je-as-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const foot = el('footer', 'je-as-foot');

    const dialog = el('div', ['je-as-dialog focuscontainer', options.className ?? ''].filter(Boolean).join(' '));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.tabIndex = -1;
    // JE's keyboard shortcuts leave the keys typed in here alone.
    dialog.setAttribute('data-je-own-keys', '');
    dialog.append(head, body, status, foot);
    const backdrop = el('div', 'je-as-backdrop');
    backdrop.append(dialog);
    return { backdrop, dialog, subtitle, closeButton, body, status, foot };
}

/** The theme's accent, with dark text on a pale one and white on a dark one. */
function applyAccent(dialog: HTMLElement, accent: string | undefined): void {
    if (!accent) return;
    dialog.style.setProperty('--je-as-accent', accent);
    const probe = el('span');
    probe.style.color = accent;
    document.body.append(probe);
    const [red, green, blue] = (getComputedStyle(probe).color.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    probe.remove();
    if (red === undefined || green === undefined || blue === undefined) return;
    const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    dialog.style.setProperty('--je-as-on-accent', luminance > 0.55 ? '#10151a' : '#fff');
}

/**
 * The shell both dialogs render into. It closes on its button, the backdrop, Escape or a remote's Back, the browser's
 * Back, a navigation away, a user switch and once its feature is switched off; only one is open at a time.
 */
export function createDialogs(ctx: ArrSearchContext, gates: Gates, toastText: Reports['toast']) {
    const JE = ctx.core;
    const open = new Map<DialogHandle, () => boolean>();
    const closeAll = (): void => { for (const handle of [...open.keys()]) void handle.close(); };

    function openDialog(options: DialogOptions): DialogHandle {
        closeAll();
        const ui = JE.core.ui;
        ui?.injectCss?.('je-arr-search', dialogCss);
        const epoch = gates.epoch();
        const { opener } = options;
        const restoreTvFocus = ui?.rememberFocus?.();
        const { backdrop, dialog, subtitle, closeButton, body, status, foot } = buildFrame(JE, options);
        applyAccent(dialog, JE.themer?.getThemeVariables?.().primaryAccent);
        const picker = createTvPicker(JE, dialog);
        const closeCallbacks: (() => void)[] = [];
        /** The links to the Downloads page that are out while there is none, by what holds their place. */
        const out = new Map<Comment, Element>();
        let closing: Promise<void> | null = null;

        function finish(takeBack: boolean): Promise<void> {
            if (closing) return closing;
            open.delete(handle);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('focusin', onFocusIn, true);
            drawn.disconnect();
            picker.dispose();
            // Set before the callbacks run: a callback that asks finds the dialog closed.
            closing = history.dispose(takeBack);
            backdrop.remove();
            for (const callback of closeCallbacks) {
                try { callback(); } catch (error) { console.warn(LOG, 'close callback failed:', error); }
            }
            pressOnce();
            if (opener?.isConnected) opener.focus(); else restoreTvFocus?.();
            return closing;
        }
        function onKey(event: KeyboardEvent): void {
            const { target } = event;
            if (!(target instanceof Node) || !(dialog.contains(target) || target === document.body || target === document.documentElement)) return;
            if (isTvBackKey(event)) {
                event.preventDefault();
                event.stopPropagation();
                ui?.swallowTvBack?.();
                if (picker.isOpen()) picker.close(); else void handle.close();
            } else if (event.key === 'Tab') wrapTab(event, dialog);
        }
        let focused: HTMLElement | null = null;
        const focus = focusKeeper(() => {
            focused?.focus();
            if (!backdrop.contains(document.activeElement)) focusHome(JE, dialog, body);
        });
        /**
         * Focus that leaves comes back to where it was: jellyfin-web's closing item menu hands it to its own button, and the
         * press that opened the menu's row must not find a switch under it. A toast may have it.
         */
        function onFocusIn(event: FocusEvent): void {
            const { target } = event;
            if (!(target instanceof HTMLElement)) return;
            // From the dialog itself a remote reaches nothing, so that is no place to come back to.
            if (backdrop.contains(target)) { focused = target === dialog ? null : target; return; }
            if (!target.closest('.jellyfin-enhanced-toast')) focus.take();
        }

        /** What had a remote's focus can go with what is drawn anew, or there was nothing but the spinner: then it is on what is here now. */
        const drawn = new MutationObserver(() => {
            const active = document.activeElement;
            if ((active !== dialog && active !== document.body) || !ui?.isTvLayout?.() || body.querySelector(':scope > * > .je-as-spinner')) return;
            pressOnce();
            focusHome(JE, dialog, body);
        });

        const handle: DialogHandle = {
            backdrop, dialog, body, foot, status, epoch,
            isActive: () => !closing && gates.isCurrent(epoch),
            setSubtitle(text) { if (!closing) subtitle.textContent = text; },
            setStatus(text, { tone = 'info', action = null } = {}) {
                if (closing) return;
                status.className = `je-as-status je-as-status-${tone}`;
                status.replaceChildren(icon(STATUS_ICONS[tone]), el('span', 'je-as-status-text', text));
                if (action) {
                    status.append(button({
                        text: action.label, className: `je-as-status-action ${action.className ?? ''}`.trim(), onClick: () => { if (handle.isActive()) action.onClick(); },
                        ...(action.icon ? { icon: action.icon } : {}),
                    }));
                }
            },
            clearStatus() { if (!closing) { status.className = 'je-as-status'; status.replaceChildren(); } },
            followDownloads() {
                if (gates.downloadsAvailable()) {
                    for (const [place, link] of out) place.replaceWith(link);
                    out.clear();
                } else for (const link of dialog.querySelectorAll('.je-as-to-downloads')) {
                    if (link === document.activeElement) dialog.focus();
                    const place = document.createComment('');
                    out.set(place, link);
                    link.replaceWith(place);
                }
            },
            close: () => finish(true),
            onClose(callback) { if (closing) callback(); else closeCallbacks.push(callback); },
        };
        const history = watchHistory(nextId('je-as-dlg'), () => { void finish(false); });
        open.set(handle, options.allowed ?? gates.searchEnabled);
        closeButton.addEventListener('click', () => { void handle.close(); });
        backdrop.addEventListener('click', event => { if (event.target === backdrop) void handle.close(); });
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocusIn, true);
        document.body.append(backdrop);
        // What is in here gets the focus as it is drawn: a key held a moment too long presses none of it.
        pressOnce();
        focusHome(JE, dialog, body);
        drawn.observe(dialog, { childList: true, subtree: true });
        return handle;
    }

    /** Close the dialog with its history entry, then open the Downloads page as the link in the menu does: by that link where Plugin Pages has the page. */
    async function openDownloads(handle: DialogHandle | null): Promise<void> {
        const epoch = handle ? handle.epoch : gates.epoch();
        await handle?.close();
        if (!gates.isCurrent(epoch)) return;
        const link = JE.pluginConfig?.DownloadsUsePluginPages ? findPluginPageLink('DownloadsPage') : null;
        if (link) link.click();
        else await openPage({ ...JE, toast: text => toastText(text, 'error', { fallback: true }) }, 'requests-page', () => ctx.peer('downloadsPage')?.showPage ?? null);
    }

    JE.session?.onUserChange('arr-search-core', closeAll);
    JE.live?.feature({
        name: 'arr-search-dialogs', config: ['ArrSearchEnabled', 'ArrSearchManageEnabled', 'DownloadsPageEnabled', 'ShowDownloadsInRequests'],
        apply() {
            for (const [handle, allowed] of [...open]) {
                if (!allowed()) void handle.close(); else handle.followDownloads();
            }
        }
    });
    return { openDialog, closeAll, openDownloads };
}
export type Dialogs = ReturnType<typeof createDialogs>;
