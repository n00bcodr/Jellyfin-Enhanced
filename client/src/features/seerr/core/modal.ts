import type { SeerrCoreHost } from '../host-core';
import type { ModalInstance, ModalOptions, SeerrModalFacade } from './contract';
import { decodeAdvancedData, isRecord } from './decode';
import type { AdvancedPreset, AdvancedRequestData, AdvancedServer, RequestableUser, RootFolder } from './types';
import { UNREAD_SERVER, YOURSELF, autoApproveNotice, buildTagPicker, buildUserPicker, byAccount, chosenServer, readAdvancedOptions, requester, samePerson, userLabel, whichServer } from './advanced-options';
import { isAnimeMedia, serverDefaults } from './anime-defaults';
import { firstInstall } from './runtime';
import { pressOnce } from '../../../core/ui/held-key';
import { isTvBackKey } from '../../../core/ui/tv-back';
import { escapeHtml } from '../../../core/ui/escape-html';
import { isSafeTmdbImagePath, tmdbImage } from '../../../core/tmdb-image';

const LOG = '🪼 Jellyfin Enhanced: Jellyseerr Modal:';
const FOCUSABLE_TRAP = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
const FOCUSABLE_FIRST = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]';

function formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i] ?? 'Bytes'}`;
}
/** A Root Folder option: "{name} ({free space})" when Seerr reports the free space. */
function formatFolderLabel(name: string, folder: RootFolder): string {
    return typeof folder.freeSpace === 'number' ? `${name} (${formatBytes(folder.freeSpace)})` : name;
}

/** What a dialog takes over from the one that stood in for it. */
interface Handover { token: string; openedUrl: string; restoreFocus: (() => void) | null; keyed: boolean }
/** A step in the browser's history: its own event, or what a page of JE's at its own address tells, as it keeps that to itself (standalone-page.ts). */
const STEPS = ['popstate', 'je:popstate'] as const;
const LOADING_ROWS = '<div class="jellyseerr-modal-loading"></div>'.repeat(4);

/** The request modal shell shared by every Seerr request and issue dialog. */
export function installModal(host: SeerrCoreHost): void {
    const { JE, document, window } = host;
    if (!firstInstall(JE, 'modal')) return;
    const historyKey = 'jeSeerrModal';
    let nextModal = 0;
    /** How each open `loading` dialog gives its place to the one it stood in for. */
    const handOvers = new WeakMap<HTMLElement, () => Handover | null>();
    const retiredEntries = new Map<string, string>();
    const historyToken = (): string | null => {
        const state: unknown = window.history.state;
        return isRecord(state) && typeof state[historyKey] === 'string' ? state[historyKey] : null;
    };
    // A parent may be disposed while a nested dialog owns the current entry.
    // Returning to that retired entry should finish returning to the host page.
    for (const step of STEPS) window.addEventListener(step, () => {
        const token = historyToken();
        if (token && retiredEntries.get(token) === window.location.href) {
            retiredEntries.delete(token);
            window.history.back();
        }
    });

    /** The dialogs on the page; each belongs to the account that opened it. */
    const openDialogs = new Map<HTMLElement, { leave(): void; close(): void }>();
    JE.session?.onUserChange('jellyseerr-modal', () => {
        for (const { leave } of [...openDialogs.values()]) leave();
        // One still in its exit animation goes now as well.
        for (const closing of Array.from(document.querySelectorAll('.jellyseerr-season-modal'))) closing.remove();
    });

    /** What the server options of a dialog were filled in from. */
    const filled = new WeakMap<HTMLElement, { kind: 'movie' | 'tv'; is4k: boolean | undefined; isAnime: boolean; data: AdvancedRequestData; stop: AbortController; yourself?: () => void }>();
    /** How often another Seerr was saved, and how often it had been as each dialog was asked for: its first lists can be from the Seerr before. */
    let saves = 0;
    const askedFor = new WeakMap<HTMLElement, number>();
    /** The last lookup of each dialog: only its answer counts. */
    const lookups = new WeakMap<HTMLElement, object>();
    /** The request is not for `name` any more: this account may not request for others in the Seerr of now, unless the `key` of another reason is given. */
    const sayYourself = (name: string, key = 'jellyseerr_request_as_not_allowed') => { JE.toast?.(JE.t(key, { name: escapeHtml(name) }), 8000, { failed: true }); };
    const NOT_FOUND = 'jellyseerr_request_as_yourself';
    /**
     * What this account may not choose in the Seerr of now leaves a request window: the server would take no notice of it, or
     * not take the request. The window opened by what it might in the Seerr before. (The setting changes no window that is open.)
     */
    function dropForbidden(modalElement: HTMLElement, kind: 'movie' | 'tv'): void {
        const api = JE.jellyseerrAPI, options = modalElement.querySelector('.jellyseerr-advanced-options');
        const gone = JE.pluginConfig?.JellyseerrShowAdvanced && api?.shouldShowAdvanced() === false ? options
            : api?.canSetRequestUser?.() === false ? modalElement.querySelector(`#${kind}-user`)?.closest('.jellyseerr-form-row') : null;
        if (!gone) return;
        const { requestedFor } = requester(modalElement, kind), focused = gone.contains(document.activeElement);
        gone.remove();
        if (focused) modalElement.querySelector<HTMLElement>(gone === options ? '.jellyseerr-modal-button-secondary' : `#${kind}-server`)?.focus(); // (Cancel: a press meant for them must not send the request.)
        if (requestedFor) sayYourself(requestedFor.name);
    }
    /**
     * Another Seerr has other servers and other people. When they are the same as before nothing is touched. A choice stays
     * while its server does, and "Request as" with somebody who is known there too; else it is yourself, as it is where this
     * account may not use that list. A request sent meanwhile is for the same person all the same: the server looks them up
     * as it sends it (RequestedFor), and the choice of a server goes to no other Seerr (UserStatus.seerr).
     */
    async function refill(modalElement: HTMLElement, kind: 'movie' | 'tv'): Promise<void> {
        const lookup = {};
        lookups.set(modalElement, lookup);
        const answer = await JE.jellyseerrAPI?.fetchAdvancedRequestData(kind).catch(() => null);
        const from = filled.get(modalElement);
        if (lookups.get(modalElement) !== lookup || !from || !openDialogs.has(modalElement)) return;
        dropForbidden(modalElement, kind);
        const { requestedFor } = requester(modalElement, kind);
        if (!answer) {
            if (!requestedFor) return;
            from.yourself?.();
            sayYourself(requestedFor.name, NOT_FOUND);
            return;
        }
        // Your own number there is not read again yet.
        const data = { ...answer, currentUserId: answer.currentUserId ?? byAccount(host.apiClient()?.getCurrentUserId?.(), answer.users)?.id ?? null };
        if (JSON.stringify(data) === JSON.stringify(from.data)) return;
        const chosen = readAdvancedOptions(modalElement, kind);
        const kept = chosen ? { ...chosen, server: chosenServer(modalElement, kind) } : requester(modalElement, kind);
        populateAdvancedOptions(modalElement, data, kind, from.is4k, kept, { isAnime: from.isAnime });
    }
    // An open dialog keeps what was typed and chosen in it. Only Seerr going off closes it.
    JE.live?.feature({
        name: 'seerr-dialogs', answers: true, config: ['JellyseerrEnabled', 'JellyseerrShowQuotaInfo'],
        apply(change) {
            const { JellyseerrEnabled, JellyseerrShowQuotaInfo } = JE.pluginConfig ?? {};
            if (change.answers) saves++;
            for (const [modalElement, { close }] of [...openDialogs].reverse()) {
                if (JellyseerrEnabled === false) close();
                else if (change.answers) {
                    const from = filled.get(modalElement);
                    if (from) void refill(modalElement, from.kind);
                }
                if (JellyseerrShowQuotaInfo === false) modalElement.querySelector('.jellyseerr-quota-chip')?.remove();
            }
        }
    });

    /**
     * Jellyfin's own select list on a TV closes through history.back(), which
     * would close this dialog too. On the TV layout a select opens an
     * in-dialog list instead, and Back closes that list only.
     */
    function enableTvSelectPicker(modalElement: HTMLElement, bodyEl: HTMLElement): () => void {
        let picker: HTMLElement | null = null;
        let owner: HTMLSelectElement | null = null;
        const closePicker = (restoreFocus = true) => {
            if (!picker) return;
            document.removeEventListener('keydown', onPickerKey, true);
            picker.remove();
            picker = null;
            if (restoreFocus) { pressOnce(); owner?.focus(); }
            owner = null;
        };
        function onPickerKey(event: KeyboardEvent): void {
            if (!isTvBackKey(event)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            JE.core?.ui?.swallowTvBack?.();
            closePicker();
        }
        const openPicker = (select: HTMLSelectElement) => {
            closePicker();
            owner = select;
            const list = document.createElement('div');
            list.className = 'jellyseerr-tv-picker';
            list.setAttribute('role', 'listbox');
            for (const option of Array.from(select.options)) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'jellyseerr-tv-picker-option focusable';
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', String(option.value === select.value));
                item.textContent = option.textContent;
                item.addEventListener('click', () => {
                    select.value = option.value;
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                    closePicker();
                });
                list.appendChild(item);
            }
            picker = list;
            select.insertAdjacentElement('afterend', list);
            document.addEventListener('keydown', onPickerKey, true);
            const selected = list.querySelector('[aria-selected="true"]') || list.firstElementChild;
            pressOnce(); // The key that opened the list must not choose from it.
            if (selected instanceof HTMLElement) selected.focus();
        };
        const intercept = (event: Event) => {
            const select = event.target instanceof Element ? event.target.closest('select') : null;
            if (!select || !bodyEl.contains(select)) return;
            if (event.type === 'keydown' && (!(event instanceof KeyboardEvent) || event.key !== 'Enter')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.type !== 'mousedown') openPicker(select);
        };
        for (const type of ['mousedown', 'click', 'keydown']) modalElement.addEventListener(type, intercept, true);
        return () => {
            document.removeEventListener('keydown', onPickerKey, true);
            for (const type of ['mousedown', 'click', 'keydown']) modalElement.removeEventListener(type, intercept, true);
            closePicker(false);
        };
    }

    function create(options: ModalOptions): ModalInstance {
        const { title, subtitle, bodyHtml, backdropPath, backdropUrl, onSave, onClose, buttonText, loading = false } = options;
        const modalElement = document.createElement('div');
        askedFor.set(modalElement, saves);
        // focuscontainer: Jellyfin's remote navigation stays inside it.
        modalElement.className = 'jellyseerr-season-modal focuscontainer';
        modalElement.setAttribute('role', 'dialog');
        modalElement.setAttribute('aria-modal', 'true');
        modalElement.setAttribute('aria-labelledby', 'jellyseerr-modal-title');
        modalElement.setAttribute('tabindex', '-1');
        let backdropImage: string;
        // CSS, not HTML: an entity such as &amp; would reach the request. Percent-encode only what could end the string.
        if (backdropUrl) backdropImage = `url('${backdropUrl.replace(/['"\\\s]/g, c => c === "'" ? '%27' : encodeURIComponent(c))}')`;
        else if (isSafeTmdbImagePath(backdropPath)) backdropImage = `url('${tmdbImage('w1280', backdropPath)}')`;
        else backdropImage = 'linear-gradient(45deg, #3b82f6, #8b5cf6)';

        const contentEl = document.createElement('div');
        contentEl.className = 'jellyseerr-season-content';
        contentEl.setAttribute('role', 'document');
        const headerEl = document.createElement('div');
        headerEl.className = 'jellyseerr-season-header';
        headerEl.style.cssText = `background-image: ${backdropImage}; background-size: cover; background-position: center;`;
        const titleEl = document.createElement('div');
        titleEl.id = 'jellyseerr-modal-title';
        titleEl.className = 'jellyseerr-season-title';
        titleEl.textContent = title;
        const subtitleEl = document.createElement('div');
        subtitleEl.className = 'jellyseerr-season-subtitle';
        subtitleEl.textContent = subtitle;
        headerEl.append(titleEl, subtitleEl);
        const bodyEl = document.createElement('div');
        bodyEl.className = 'jellyseerr-modal-body';
        bodyEl.style.cssText = 'padding: 24px; max-height: calc(80vh - 200px); overflow-y: auto;';
        // Body markup is built by this group's callers, which escape every value they interpolate.
        bodyEl.innerHTML = loading ? LOADING_ROWS : bodyHtml;
        if (loading) modalElement.setAttribute('aria-busy', 'true');
        const footerEl = document.createElement('div');
        footerEl.className = 'jellyseerr-modal-footer';
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'jellyseerr-modal-button jellyseerr-modal-button-secondary';
        cancelBtn.setAttribute('aria-label', JE.t('jellyseerr_modal_cancel'));
        cancelBtn.textContent = JE.t('jellyseerr_modal_cancel');
        const primaryBtn = document.createElement('button');
        primaryBtn.className = 'jellyseerr-modal-button jellyseerr-modal-button-primary';
        const primaryLabel = buttonText || JE.t('jellyseerr_modal_request');
        primaryBtn.setAttribute('aria-label', primaryLabel);
        primaryBtn.textContent = primaryLabel;
        primaryBtn.disabled = loading;
        footerEl.append(cancelBtn);
        if (onSave) footerEl.append(primaryBtn);
        contentEl.append(headerEl, bodyEl, footerEl);
        modalElement.appendChild(contentEl);

        const handleKeydown = (event: KeyboardEvent) => {
            if (!ownsHistory()) return;
            // Escape or a TV remote's Back; default-prevented so Jellyfin skips it.
            if (isTvBackKey(event)) {
                event.preventDefault();
                event.stopPropagation();
                JE.core?.ui?.swallowTvBack?.();
                close();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(modalElement.querySelectorAll<HTMLElement>(FOCUSABLE_TRAP));
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (!first || !last) return;
            if (event.shiftKey) {
                if (document.activeElement === first || document.activeElement === modalElement) {
                    event.preventDefault();
                    last.focus();
                }
            } else if (document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        const disposePicker = JE.core?.ui?.isTvLayout?.() ? enableTvSelectPicker(modalElement, bodyEl) : () => {};

        let isClosing = false;
        let shown = false;
        let restoreFocus: (() => void) | null = null;
        let token = String(Date.now()) + ':' + String(++nextModal);
        let openedUrl = '';
        const ownsHistory = () => shown && historyToken() === token && window.location.href === openedUrl;
        const dismiss = (restoreHistory: boolean) => {
            if (isClosing) return;
            isClosing = true;
            openDialogs.delete(modalElement);
            disposePicker();
            if (typeof onClose === 'function') {
                try { onClose(); } catch (error) { console.error(LOG + ' onClose handler failed:', error); }
            }
            for (const step of STEPS) window.removeEventListener(step, onHistoryChange);
            document.removeEventListener('keydown', handleKeydown);
            modalElement.classList.remove('show');
            modalElement.setAttribute('aria-hidden', 'true');
            if (!document.querySelector('.jellyseerr-season-modal:not([aria-hidden="true"])')) {
                document.body.classList.remove('jellyseerr-modal-is-open');
            }
            restoreFocus?.();
            window.setTimeout(() => modalElement.remove(), 300);
            // onClose can synchronously navigate or show a replacement modal.
            // Decide only after those callbacks, against the current owned entry.
            if (restoreHistory && shown) {
                if (ownsHistory()) window.history.back();
                else retiredEntries.set(token, openedUrl);
            }
        };
        const close = () => dismiss(true);
        /** Another user signed in. The sign-in navigates by itself, so the dialog's history entry is retired, not gone back from. */
        const leave = () => {
            retiredEntries.set(token, openedUrl);
            dismiss(false);
        };
        const onHistoryChange = (event: Event) => {
            // Closing a child returns to this still-open parent. Read the event
            // snapshot too: another listener can change history during dispatch.
            const state: unknown = 'state' in event ? event.state : null;
            if (!isRecord(state) || state[historyKey] !== token || !ownsHistory()) dismiss(false);
        };
        /** Leaves the page at once, with no exit and no step back: the dialog this one stood in for takes its place. */
        const handOver = (): Handover | null => {
            if (!shown || isClosing) return null;
            isClosing = true;
            openDialogs.delete(modalElement);
            disposePicker();
            for (const step of STEPS) window.removeEventListener(step, onHistoryChange);
            document.removeEventListener('keydown', handleKeydown);
            const keyed = document.activeElement === document.body || modalElement.contains(document.activeElement);
            modalElement.remove();
            return { token, openedUrl, restoreFocus, keyed };
        };
        if (loading) handOvers.set(modalElement, handOver);
        const focusFirst = () => {
            const first = loading ? null : modalElement.querySelector(FOCUSABLE_FIRST);
            // (A dialog still loading has only Cancel to give: an OK held down on the remote would close it.)
            if (first instanceof HTMLElement) first.focus();
            else modalElement.focus();
        };
        const show = (standIn?: ModalInstance) => {
            if (shown || isClosing) return;
            const place = standIn ? handOvers.get(standIn.modalElement)?.() : null;
            if (standIn) askedFor.set(modalElement, askedFor.get(standIn.modalElement) ?? saves);
            shown = true;
            openDialogs.set(modalElement, { leave, close });
            if (place) {
                ({ token, openedUrl, restoreFocus } = place);
                modalElement.classList.add('show');
                document.body.appendChild(modalElement);
                for (const step of STEPS) window.addEventListener(step, onHistoryChange);
                document.addEventListener('keydown', handleKeydown);
                if (place.keyed) focusFirst();
                return;
            }
            // The key that opened it must not press its first control.
            pressOnce();
            openedUrl = window.location.href;
            // A Request button disabled by its successful request: its card's poster, or More Info's Close.
            restoreFocus = JE.core?.ui?.rememberFocus?.(opener => opener.closest('.jellyseerr-card')?.querySelector('.jellyseerr-poster-image')
                ?? opener.closest('.je-more-info-modal')?.querySelector('.modal-close')) ?? null;
            // A dialog still in its exit animation goes now, so this one owns its ids and labels.
            for (const closing of Array.from(document.querySelectorAll('.jellyseerr-season-modal[aria-hidden="true"]'))) closing.remove();
            document.body.appendChild(modalElement);
            document.body.classList.add('jellyseerr-modal-is-open');
            const previous: unknown = window.history.state;
            window.history.pushState({ ...(isRecord(previous) ? previous : {}), [historyKey]: token }, '', openedUrl);
            for (const step of STEPS) window.addEventListener(step, onHistoryChange);
            document.addEventListener('keydown', handleKeydown);
            window.setTimeout(() => {
                if (isClosing || !modalElement.isConnected) return;
                modalElement.classList.add('show');
                focusFirst();
            }, 10);
        };
        cancelBtn.addEventListener('click', close);
        modalElement.addEventListener('click', event => { if (event.target === modalElement) close(); });
        primaryBtn.addEventListener('click', () => { void onSave?.(modalElement, primaryBtn, close); });
        return { modalElement, show, close };
    }

    function createAdvancedOptionsHTML(idPrefix: string, { showUser = false, isAnime = false }: { showUser?: boolean; isAnime?: boolean } = {}): string {
        const id = escapeHtml(idPrefix);
        return `
            <div class="jellyseerr-advanced-options">
                <h3>${JE.t('jellyseerr_advanced_options')}</h3>
                <div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-server">${JE.t('jellyseerr_server_select')}</label>
                        <select is="emby-select" id="${id}-server" class="emby-select"></select>
                    </div>
                </div>
                <div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-quality">${JE.t('jellyseerr_quality_select')}</label>
                        <select is="emby-select" id="${id}-quality" class="emby-select"></select>
                    </div>
                    <div class="jellyseerr-form-group">
                        <label for="${id}-folder">${JE.t('jellyseerr_folder_select')}</label>
                        <select is="emby-select" id="${id}-folder" class="emby-select"></select>
                    </div>
                </div>
                <div class="jellyseerr-form-row jellyseerr-tags-group" id="${id}-tags-group" hidden>
                    <div class="jellyseerr-form-group">
                        <label>${JE.t('jellyseerr_tags_select')}</label>
                        <div class="jellyseerr-tag-list" id="${id}-tags" role="group"></div>
                    </div>
                </div>
                ${showUser ? `<div class="jellyseerr-form-row">
                    <div class="jellyseerr-form-group">
                        <label for="${id}-user">${JE.t('jellyseerr_request_as')}</label>
                        <select is="emby-select" id="${id}-user" class="emby-select"></select>
                    </div>
                </div>` : ''}
                ${isAnime ? `<p class="jellyseerr-anime-notice">${escapeHtml(JE.t('jellyseerr_anime_series_notice'))}</p>` : ''}
            </div>
        `;
    }

    /**
     * Fills the server / quality / folder selects, the Tags field and, when the form has one, the "Request as" list.
     * With `is4k` given, only the servers of that mode are listed and only a default server of that mode is
     * preselected (Seerr flags one regular and one 4K default). `preset` (an existing request's values) is chosen
     * instead of the server defaults, for the server first shown; choosing another server shows that server's defaults.
     * With `isAnime` those defaults are Sonarr's anime ones (anime-defaults.ts). Without a `value` (Seerr's options could not be
     * read) the request goes to Seerr's own defaults, and still to who it is for: the people are looked for by themselves.
     */
    function populateAdvancedOptions(modalElement: HTMLElement, value: unknown, idPrefix: string, is4k?: boolean, former?: AdvancedPreset | null,
        { isAnime = false }: { isAnime?: boolean } = {}): void {
        const data: AdvancedRequestData = value === null ? { ...decodeAdvancedData(value), moreUsers: true } : decodeAdvancedData(value);
        const there = !former || !('server' in former) || (!!former.server && former.server === whichServer(data, former.serverId));
        const preset: AdvancedPreset | null | undefined = there ? former : { userId: former.userId, requestedFor: former.requestedFor };
        // The prefix becomes part of element ids (createAdvancedOptionsHTML): only a plain token.
        if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) return;
        filled.get(modalElement)?.stop.abort();
        const stop = new AbortController();
        if (idPrefix === 'movie' || idPrefix === 'tv') {
            const first = !filled.has(modalElement);
            filled.set(modalElement, { kind: idPrefix, is4k, isAnime, data, stop });
            dropForbidden(modalElement, idPrefix);
            if (first && askedFor.get(modalElement) !== saves) void refill(modalElement, idPrefix);
            if (!modalElement.querySelector('.jellyseerr-advanced-options')) {
                if (preset?.requestedFor && openDialogs.has(modalElement)) sayYourself(preset.requestedFor.name);
                return;
            }
        }
        let attempts = 0;
        const maxAttempts = 50; // emby-select upgrades asynchronously; give it 5 s
        const fill = () => {
            const find = (suffix: string) => {
                const element = modalElement.querySelector(`#${idPrefix}-${suffix}`);
                return element instanceof HTMLSelectElement ? element : null;
            };
            const serverSelect = find('server');
            const qualitySelect = find('quality');
            const folderSelect = find('folder');
            if (!serverSelect || !qualitySelect || !folderSelect) {
                attempts++;
                if (attempts > maxAttempts) {
                    window.clearInterval(interval);
                    console.error(`${LOG} Could not find advanced options elements in modal after ${maxAttempts} attempts.`);
                }
                return;
            }
            window.clearInterval(interval);
            serverSelect.innerHTML = `<option value=""${value === null ? ` data-${UNREAD_SERVER}="true"` : ''}>${JE.t('jellyseerr_server_placeholder')}</option>`;
            qualitySelect.innerHTML = `<option value="">${JE.t('jellyseerr_quality_placeholder')}</option>`;
            folderSelect.innerHTML = `<option value="">${JE.t('jellyseerr_folder_placeholder')}</option>`;
            // Seerr only honours a server whose 4K mode matches the request (any other one falls back to the
            // default and drops the profile, folder and tags picked here), so list only those; with none for
            // this mode, the whole list as before (upstream 616ed621). Seerr's own order (e.g. 4K first) is not
            // meaningful: list by name.
            const modeServers = is4k === undefined ? data.servers : data.servers.filter(server => !!server.is4k === !!is4k);
            const sorted = [...(modeServers.length ? modeServers : data.servers)].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            for (const server of sorted) {
                const option = document.createElement('option');
                option.value = String(server.id);
                option.dataset.which = whichServer(data, server.id) ?? '';
                option.dataset.seerr = data.seerr ?? '';
                option.textContent = server.name || `${JE.t('common_server')} ${server.id}`;
                const chosen = preset?.serverId !== undefined ? server.id === preset.serverId
                    : !!server.isDefault && (is4k === undefined || !!server.is4k === !!is4k);
                if (chosen) option.selected = true;
                // (An existing request keeps its own profile, folder and tags: they belong to its own server only, and to the default one when it names none.)
                const own = !preset || filled.has(modalElement) || (preset.serverId === undefined
                    ? chosen || (preset.profileId === undefined && !preset.rootFolder && !preset.tags?.length) : preset.serverId === server.id);
                if (server.unread && own) option.dataset[UNREAD_SERVER] = 'true';
                serverSelect.appendChild(option);
            }
            const userSelect = find('user');
            if (userSelect) {
                const from = filled.get(modalElement);
                let meant: Pick<AdvancedPreset, 'userId' | 'requestedFor'> | null | undefined = preset;
                /** The people of the options, in their order. `awaited` is one of them: who is meant, while nobody can tell yet that they are not there. */
                let people: RequestableUser[] = [], awaited: RequestableUser | undefined, showPeople: ReturnType<typeof buildUserPicker> | undefined, said = '';
                /** Adds those of `users` who are not in the list yet; when that is the `whole` list, who is meant and not in it is given up. */
                const list = (users: readonly RequestableUser[], whole: boolean, text = said) => {
                    const before = people[userSelect.selectedIndex], former = awaited, { userId, requestedFor } = meant ?? {};
                    const there = people.filter(user => user !== former), ids = new Set(there.map(user => user.id));
                    const all = [...there, ...users.filter(user => !ids.has(user.id))];
                    const known = from && requestedFor ? samePerson(requestedFor, userId, all) : all.find(user => user.id === userId);
                    // The number the page has for you can be from a former Seerr.
                    const you = byAccount(host.apiClient()?.getCurrentUserId?.(), all) ?? all.find(user => user.id === data.currentUserId && !user.jellyfinUserId);
                    // Without a Jellyfin account they are who has their number and name: where somebody has only one of them, they are not there.
                    const gone = from && requestedFor && !requestedFor.jellyfinUserId && all.some(user => user.id === userId || (!user.jellyfinUserId && userLabel(user) === requestedFor.name));
                    // By what is known of them they can be requested for: the server looks them up as it sends the request (RequestedFor).
                    awaited = known || whole || gone || !requestedFor || userId === undefined ? undefined
                        : former ?? { id: userId, displayName: requestedFor.name, jellyfinUserId: requestedFor.jellyfinUserId };
                    // At the head of the list, and there they stay when they are found: no row changes under the hand.
                    const first = awaited ?? (former && known), next = first ? [first, ...all.filter(user => user !== first)] : all;
                    if (!showPeople || (former && !first)) {
                        userSelect.textContent = '';
                        people = [];
                        showPeople = buildUserPicker(document, JE, host.apiClient(), userSelect);
                    }
                    next.forEach((user, at) => {
                        if (user === people[at]) return;
                        // (Thousands of them: a look for one that is not there yet counts them all again.)
                        const option = (people[at] && userSelect.options[at]) || userSelect.appendChild(document.createElement('option'));
                        option.value = String(user.id);
                        option.textContent = userLabel(user);
                        // Only where a request is made: the Approve dialog names the person of a request that is there already.
                        if (from) option.dataset.account = user.jellyfinUserId ?? '';
                        if (from) option.dataset.seerr = (user === awaited ? requestedFor?.seerr : data.seerr) ?? '';
                        if (user === you && from) option.dataset[YOURSELF] = 'true';
                    });
                    people = next;
                    // A choice made by hand stays. A select falls back to its first option: never let that pass for a choice of someone else.
                    // (A request that is there already is not yours: without who it is for nobody is chosen, and it stays with them.)
                    const chosen = before && before !== former ? before : first ?? known ?? (from || userId === undefined ? you : undefined);
                    userSelect.selectedIndex = chosen ? people.indexOf(chosen) : -1;
                    showPeople(people, said = text);
                    if (!requestedFor || known || awaited || before !== former || !openDialogs.has(modalElement)) return;
                    if (from) { meant = null; sayYourself(requestedFor.name, NOT_FOUND); }
                    else JE.toast?.(JE.t('jellyseerr_err_request_as_unknown'), 8000, { failed: true });
                };
                if (from) from.yourself = () => { meant = null; userSelect.selectedIndex = -1; list([], false); };
                list(data.users, !data.moreUsers, data.moreUsers ? JE.t('discovery_filter_loading') : '');
                if (data.moreUsers) void JE.jellyseerrAPI?.fetchRequestableUsers?.().then(({ users, whole }) => {
                    if (!stop.signal.aborted && userSelect.isConnected && openDialogs.has(modalElement)) list(users, whole, whole ? '' : JE.t('jellyseerr_request_as_incomplete'));
                }, () => undefined); // (Somebody else is signed in.)
            } else if (preset?.requestedFor && filled.has(modalElement) && openDialogs.has(modalElement)) sayYourself(preset.requestedFor.name);
            const tagsGroup = modalElement.querySelector(`#${idPrefix}-tags-group`);
            const tagsBox = modalElement.querySelector(`#${idPrefix}-tags`);
            const renderTags = (server: AdvancedServer | undefined, selected: readonly number[]) => {
                if (!(tagsGroup instanceof HTMLElement) || !(tagsBox instanceof HTMLElement)) return;
                const tags = server?.tags ?? [];
                tagsGroup.hidden = tags.length === 0;
                buildTagPicker(document, JE, tagsBox, tags, selected);
            };
            // The preset applies to the server it was read for, the first one shown.
            let usePreset = !!preset;
            const updateServerDependentOptions = () => {
                const selected = data.servers.find(server => String(server.id) === serverSelect.value);
                qualitySelect.innerHTML = `<option value="">${JE.t('jellyseerr_quality_placeholder')}</option>`;
                folderSelect.innerHTML = `<option value="">${JE.t('jellyseerr_folder_placeholder')}</option>`;
                const fromPreset = usePreset ? preset : undefined;
                usePreset = false;
                const defaults = selected && serverDefaults(selected, isAnime);
                renderTags(selected, fromPreset?.tags ?? defaults?.tags ?? []);
                if (!selected || !defaults) return;
                if (selected.unread) {
                    if (openDialogs.has(modalElement)) JE.toast?.(JE.t('jellyseerr_err_load_server_options'), 3000, { failed: true });
                    return;
                }
                for (const profile of selected.qualityProfiles) {
                    const option = document.createElement('option');
                    option.value = String(profile.id);
                    option.textContent = profile.name || `${JE.t('jellyseerr_quality_select')} ${profile.id}`;
                    if (profile.id === (fromPreset?.profileId ?? defaults.profileId)) option.selected = true;
                    qualitySelect.appendChild(option);
                }
                for (const [place, folder] of selected.rootFolders.entries()) {
                    const option = document.createElement('option');
                    option.value = folder.path;
                    // Somebody who does not read the names of folders is given "#7" for a path: the number the server knows it by.
                    option.textContent = formatFolderLabel(/^#\d+$/.test(folder.path) ? `${JE.t('jellyseerr_folder_select')} ${place + 1}` : folder.path, folder);
                    if (folder.path === (fromPreset?.rootFolder || defaults.rootFolder)) option.selected = true;
                    folderSelect.appendChild(option);
                }
            };
            serverSelect.addEventListener('change', updateServerDependentOptions, { signal: stop.signal });
            updateServerDependentOptions();
        };
        const interval = window.setInterval(fill, 100);
        fill();
    }

    const modal: SeerrModalFacade = {
        create, createAdvancedOptionsHTML, populateAdvancedOptions, readAdvancedOptions, isAnimeMedia,
        sayOwnRequest: name => { sayYourself(name, JE.pluginConfig?.JellyseerrShowAdvanced ? 'jellyseerr_request_as_not_allowed' : 'jellyseerr_request_as_off'); },
        autoApproveNoticeHTML: (mediaType, is4k) => autoApproveNotice(JE, escapeHtml, mediaType, is4k),
        ensureLoaded: () => Promise.resolve()
    };
    JE.jellyseerrModal = modal;
}
