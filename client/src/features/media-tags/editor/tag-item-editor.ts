import { apiClient, settingsUi, settingsUiLoaded, type TagRuntimeBridge } from '../host';
import type { RenderExtras } from '../pipeline/contract';
import { isRecord, own as tableEntry, record, text, type JsonRecord } from '../pipeline/dto';
import { isMediaType } from '../pipeline/state';
import { normalizeLayout, withShape, type Layout } from '../layout/layout-rules';
import type { LayoutLock } from '../layout/tag-look';
import { stepCap } from '../settings/tag-caps';
import { openEditorDialog, type EditorDialog } from './item-editor-dialog';
import { editorGroups, type Draft } from './item-editor-groups';
import { createLookSaver, type LookChange } from './item-editor-save';
import STYLES from './tag-item-editor.css';

export interface ItemEditorOptions {
    /** Focus returns here on close. */
    opener?: HTMLElement | null;
    /** Replacement row or list heading after a scope move. */
    returnFocus?: () => HTMLElement | null;
    /** Where the dialog goes (default the page; the settings panel, which keeps everything outside it inert, passes itself). */
    host?: HTMLElement;
    /** The item, when the caller has it already. */
    item?: JsonRecord;
    /** Its name, when the caller shows it: the title until the item has been read. */
    name?: string | undefined;
    /** 'server': edit the item's server-wide look only (the admin page), saved through onSave. */
    mode?: 'user' | 'server';
    /** Server mode: the look to start from. */
    look?: unknown;
    /** Server mode: keep the look. */
    onSave?: (look: JsonRecord, target: string) => void;
}
/** What is known of an item: what its look goes by and, for its /tag-data answer, what its tags are drawn with besides that. */
interface ItemData { readonly facts: JsonRecord; readonly extras: RenderExtras | null }
/** Markup this module wrote a moment ago; a missing node is a defect here, not bad data. */
function must<T extends Element>(value: T | null): T {
    if (!value) throw new Error('Item editor markup is incomplete');
    return value;
}
// /js/tags/tag-item-editor.js
//
// The per-item Media Tags editor: a dialog (opened from the item's ⋮ menu by
// tags/tag-item-menu.js, from Edit on the hub's locked items and, in its
// server mode, from the Media Tags admin tab) that shows the item's poster
// with its real tags in a draft look and edits that look: layout, label
// density, each group's place (on/off, the layout's positions, nine anchors
// on Corners) and "Show up to", tag size, gap and edge spacing.
//
// Nothing is kept unless the look is locked: "Keep this look for this item"
// on saves it as the item's lock (core/tag-look.js tagLayoutLocks), off
// removes the lock and the item follows rules and the default again.
// Administrators also get "For everyone", which stores the same document as
// the item's server-wide look (TagLookItemOverrides). For a series, season or
// episode the look can be kept for the item only or for the series and its
// seasons and episodes (one lock on the series, which they inherit).
//
// The sample card is drawn with the tag renderers from the item's tag data, as
// its cards are (or copied from one of them), and given the draft look
// through core/tag-layout.js setPreviewLook, so it uses the real layout code.
//
// Public surface: JE.tagItemEditor { open, close, isOpen }.
export function createItemEditor(JE: TagRuntimeBridge) {

    const logPrefix = '🪼 Jellyfin Enhanced [TagLook]:';
    const LAYOUTS: Layout[] = ['corners', 'bands', 'caption', 'summary', 'minimal'];
    const SCALES = ['smaller', 'default', 'larger', 'largest'];
    const GAPS = ['tight', 'default', 'roomy'];
    const EDGES = ['default', 'tight', 'flush'];
    /** the open editor, with what it edits or still waiting for it */
    let current: EditorDialog | null = null;
    let sequence = 0;
    /** Whether that one still waits. */
    let opening = false;

    const esc = (value: unknown) => JE.escapeHtml(String(value ?? ''));
    const tx = (key: string, params?: Readonly<Record<string, unknown>>) => esc(JE.t(key, params));
    const layoutApi = () => JE.core?.tagLayout || null;
    const lookApi = () => JE.core?.tagLook || null;
    /** The layout vocabulary's translation key for one option. */
    const vocabularyKey = (section: 'type' | 'layout' | 'gap' | 'edge' | 'slot', id: string): string => layoutApi()?.VOCABULARY_KEYS[section][id] ?? '';

    const save = createLookSaver(JE, esc);

    /**
     * The draft as a lock document for the chosen layout.
     * */
    function lookOf(draft: Draft, scope: 'item' | null) {
        return {
            layout: draft.layout,
            density: draft.density,
            slots: { ...draft.slots[draft.layout] },
            caps: Object.keys(draft.caps).length ? { ...draft.caps } : null,
            tagScale: draft.tagScale,
            tagGap: draft.tagGap,
            edge: draft.edge,
            scope,
        };
    }

    /**
     * Where the look a card of the item has now comes from, in words.
     * @param inherited - The lock or item look is its series'.
     * */
    function sourceText(source: {source: string, index: number}, inherited: boolean): string {
        switch (source.source) {
            case 'lock': return JE.t(inherited ? 'tag_item_editor_source_lock_series' : 'tag_item_editor_source_lock');
            case 'override': return JE.t(inherited ? 'tag_item_editor_source_override_series' : 'tag_item_editor_source_override');
            case 'rule': return JE.t('panel_media_tags_preview_source_rule', { n: source.index + 1 });
            case 'shape': return JE.t('tag_item_editor_source_shape');
            default: return JE.t('tag_item_editor_source_default');
        }
    }

    /** Whether a card's tags are the item's. The poster on a title's own page has no id on it: its artwork names the title. */
    function isOf(L: NonNullable<ReturnType<typeof layoutApi>>, host: HTMLElement, id: string): boolean {
        const named = L.cardIdentity(host);
        return named ? named === id : !!host.closest('.cardScalable')?.querySelector<HTMLElement>('.cardImageContainer')?.style.backgroundImage.includes(`/${id}/`);
    }

    /**
     * The tags of one of the item's cards, which are what the user sees. Null when none has any.
     * @param card - The card the editor was opened from, which comes before the others on the page.
     * @param anywhere - If there is no other, one on a page that Jellyfin keeps hidden will do.
     */
    function shownTags(L: NonNullable<ReturnType<typeof layoutApi>>, id: string, card: HTMLElement | null, anywhere: boolean) {
        const all = [...document.querySelectorAll<HTMLElement>('.je-tag-host')], shown = all.filter((el) => !el.closest('.hide'));
        for (const host of [...shown.filter((el) => card?.contains(el)), ...shown, ...anywhere ? all : []]) {
            // Only previews say their shape themselves: this one, and the settings' samples, one of which has a locked item's id.
            if (host.parentElement?.closest('[data-je-shape]') || !isOf(L, host, id)) continue;
            const groups = L.describe(host).map(({ group }) => group); // (In the order they came to it, which is how the tags of one corner stand.)
            if (groups.length) return { host, groups };
        }
        return null;
    }

    /**
     * Draw the item's tags onto the sample card, each enabled renderer from
     * what it draws the item's cards from: the server tag-cache entry, else
     * the /tag-data answer, else the browser's per-tag cache. Without an entry
     * a card of the item on the page comes first.
     * @param target - The sample's render target.
     * @param card - The card the editor was opened from, when it was one.
     * @param data - What is known of the item.
     * @returns Whether any group was drawn, and whether the browser's cache lacks one.
     */
    function drawTags(target: HTMLElement, id: string, card: HTMLElement | null, data: ItemData | null): { drawn: boolean, missing: boolean } {
        const L = layoutApi();
        if (!L) return { drawn: false, missing: false };
        const pipeline = JE.tagPipeline, entry = pipeline?.peekServerEntry?.(id) || null;
        L.ensureHost(target);
        const shown = shownTags(L, id, card, !entry);
        if (entry) L.setCardContext(target, entry, id);
        else if (shown) {
            for (const group of shown.groups) {
                const copy = L.getGroup(shown.host, group)?.cloneNode(true);
                if (copy instanceof HTMLElement) L.commitGroup(target, group, copy);
            }
            return { drawn: true, missing: false };
        }
        /** A tag that came late to the card stands behind the others there. One the card does not have comes last. */
        const place = (name: string): number => {
            const at = shown?.groups.findIndex((group) => group === L.normalizeGroup(name)) ?? -1;
            return at < 0 ? L.GROUPS.length : at;
        };
        let missing = false;
        for (const name of (pipeline?.rendererNames?.() ?? []).sort((a, b) => place(a) - place(b))) {
            const renderer = pipeline?.getRenderer?.(name);
            if (!renderer || !renderer.isEnabled?.()) continue;
            try {
                if (entry) renderer.renderFromServerCache?.(target, entry, id);
                else if (data?.extras) renderer.render(target, data.facts, { ...data.extras, renderTarget: target });
                else if (!renderer.renderFromCache?.(target, id)) missing = true;
            } catch (err) {
                console.warn(`${logPrefix} the item editor's sample could not draw ${name}:`, err);
            }
        }
        return { drawn: [...L.GROUPS].some((group) => L.hasGroup(target, group)), missing };
    }

    /**
     * The item, read once for the editor: its name, type, series and image.
     * */
    async function fetchItem(id: string): Promise<JsonRecord | null> {
        try {
            const item = await apiClient().getItem(apiClient().getCurrentUserId(), id);
            return isRecord(item) ? item : null;
        } catch (err) {
            console.warn(`${logPrefix} could not read item ${id}:`, err);
            return null;
        }
    }

    /** @returns The signed-in user is an administrator. */
    async function isAdministrator(): Promise<boolean> {
        try {
            const user = await apiClient().getCurrentUser();
            return record(record(user).Policy).IsAdministrator === true;
        } catch {
            return false;
        }
    }

    /**
     * The item's data, asked for where the page does not hold it; null when it did not come.
     * @param whole - All that its tags are drawn from, not only what its look goes by.
     */
    async function itemData(id: string, whole = false): Promise<ItemData | null> {
        try {
            const pipeline = JE.tagPipeline, facts = await pipeline?.itemLookFacts?.(id, whole);
            // (Only a /tag-data answer has the item's id in it.)
            return pipeline && facts ? { facts, extras: facts.Id ? await pipeline.itemExtras(facts) : null } : null;
        } catch { return null; }
    }

    /** The name on an item's card: what its picture is called, else its first line. */
    function cardName(card: HTMLElement | null): string | null {
        return text(card?.querySelector('.cardImageContainer[aria-label], .cardContent[aria-label]')?.getAttribute('aria-label'))
            ?? text(card?.querySelector('.cardText')?.textContent?.trim());
    }

    /** Whether the user has watched all of an item, as Jellyfin decides on the played check of its cards. */
    function isWatched(item: JsonRecord): boolean {
        const user = record(item.UserData);
        return !user.UnplayedItemCount && (user.Played === true || Number(user.PlayedPercentage) >= 100);
    }

    /** Whether the card an element is in has tags of its own. (A small list row never gets any.) */
    function hasTags(L: NonNullable<ReturnType<typeof layoutApi>>, el: HTMLElement): boolean {
        return [...el.closest('[data-id], [data-itemid]')?.querySelectorAll<HTMLElement>('.je-tag-host') ?? []].some((host) => [...L.GROUPS].some((group) => L.hasGroup(host, group)));
    }

    /** What the page knows of an item with a card on it: enough to edit its look. Null when the item has to be read first. */
    function itemOnPage(id: string, name: string | null, card: HTMLElement | null, entry: JsonRecord | null): JsonRecord | null {
        const type = text(entry?.Type) ?? text(card?.dataset.type), series = text(entry?.SeriesId);
        return type && name && (series || (type !== 'Season' && type !== 'Episode')) ? { Id: id, Type: type, Name: name, SeriesId: series } : null;
    }

    /**
     * Open the editor for an item. A second open replaces the first. Its window is there at once; the form as soon as the item,
     * its data and the preview's code are, which for a card with tags is before the window is painted.
     * @returns False when the item cannot be edited, or the window was closed before the form was there.
     */
    async function open(itemId: unknown, options: ItemEditorOptions = {}): Promise<boolean> {
        const L = layoutApi();
        const look = lookApi();
        const id = look?.normalizeId(String(itemId || ''));
        if (!L || !look || !id) return false;
        const serverMode = options.mode === 'server';
        const active = document.activeElement;
        const opener = options.opener || (active instanceof HTMLElement ? active : null);
        const isCurrent = look.captureSession();
        const itemCard = opener?.closest?.<HTMLElement>('.card') || document.querySelector<HTMLElement>(`.card[data-id="${id}"]`);
        const serverEntry = JE.tagPipeline?.peekServerEntry?.(id) || null;
        const shownName = options.name ?? cardName(itemCard);
        const known = options.item ?? itemOnPage(id, shownName, itemCard, serverEntry);
        const refuse = (key: string, failed = false): false => { JE.toast?.(JE.t(key), undefined, { failed }); return false; };
        if (known && !isMediaType(known.Type)) return refuse('tag_item_editor_unsupported');
        const titleOf = (name: string): string => JE.t(serverMode ? 'tag_item_editor_title_server' : 'tag_item_editor_title', { name });
        const shapeFor = (kind: unknown): string => (itemCard ? L.shapeOf(itemCard) : (kind === 'Episode' ? 'landscape' : 'portrait'));
        const cardImage = itemCard?.querySelector<HTMLElement>('.cardImageContainer')?.style.backgroundImage ?? '';

        current?.close();
        JE.core.ui?.injectCss?.('je-tag-item-editor', STYLES);
        const uid = `jeTie${++sequence}`;
        const shell = openEditorDialog({
            uid,
            title: titleOf(text(known?.Name) ?? shownName ?? '…'),
            words: {
                close: JE.t('awards_close'), cancel: JE.t('jellyseerr_modal_cancel'), preview: JE.t('common_preview'), toPreview: JE.t('tag_item_editor_show_preview'),
                loading: JE.t('hidden_content_admin_loading'), save: JE.t(serverMode ? 'tag_item_editor_save_server' : 'tag_item_editor_done'),
            },
            badge: serverMode ? JE.t('common_admin') : null,
            shape: shapeFor(known?.Type), image: cardImage,
            host: options.host?.isConnected ? options.host : document.body,
            // Opened from the admin page on a light dashboard: the dialog follows it (admin-tags.css).
            light: !!opener?.closest?.('.je-ta-light'),
            ui: JE.core.ui,
            returnFocus: () => {
                // A list redrawn meanwhile (the hub's locked items) has a new button with the opener's focus key.
                const key = opener?.dataset?.jeFocusKey;
                return options.returnFocus?.() || (opener?.isConnected ? opener
                    : (key ? Array.from(document.querySelectorAll<HTMLElement>('[data-je-focus-key]')).find((el) => el.dataset.jeFocusKey === key) : null));
            },
        });
        current = shell;
        opening = true;
        shell.onClose(() => { if (current === shell) { current = null; opening = false; } });

        const reading = options.item ? Promise.resolve(options.item) : fetchItem(id);
        // The tags of the card it was opened from say what its entry says. Elsewhere one that Spoiler Guard may strip by now is asked for first.
        const held = serverEntry && opener && L.cardIdentity(opener) === id && hasTags(L, opener) ? { facts: serverEntry, extras: null } : null;
        let item: JsonRecord | null, admin: boolean, data: ItemData | null;
        try {
            [item, admin, data] = await Promise.all([known ?? reading, serverMode || isAdministrator(), held ?? itemData(id), settingsUiLoaded(JE)]);
        } catch (err) {
            shell.close();
            throw err;
        }
        // Closed, replaced by another one, or the page was left meanwhile.
        if (shell.isClosed()) return false;
        if (!isCurrent()) { shell.close(); return false; }
        if (!item || !isMediaType(item.Type)) {
            shell.close();
            return item ? refuse('tag_item_editor_unsupported') : refuse('panel_media_tags_load_failed', true);
        }
        opening = false;

        const type = String(item.Type), facts = data?.facts ?? null;
        // The status tag goes by it: the check on the card it was opened from, else what the item says, else another card of it.
        const watched = item.UserData && !opener?.closest?.('.card') ? isWatched(item) : !!itemCard?.querySelector('.playedIndicator');
        /** What its card calls it, until the item itself has been read. */
        let name = String(item.Name || '');
        const seriesId = (type === 'Season' || type === 'Episode') ? look.normalizeId(String(item.SeriesId || '')) : null;
        const hasSeries = type === 'Series' || !!seriesId;
        const seriesTarget = type === 'Series' ? id : seriesId;
        const read = look.read();
        const own = read.locks.get(id) || null;
        const seriesLock = seriesId ? read.locks.get(seriesId) || null : null;
        const ownOverride = read.overrides.get(id) || null;
        const seriesOverride = seriesId ? read.overrides.get(seriesId) || null : null;

        // Where the item's look comes from now, and the look it has.
        const shape = shapeFor(type);
        const context = { ...(facts || {}), Id: id, Type: type, SeriesId: seriesId || facts?.SeriesId, itemId: id, cardType: type, shape };
        const before = L.lookSource(context);
        const base = L.normalizeSettings();
        const conf = L.resolveLayout(context);

        // Start from the look the item keeps (its own, else its series'), else
        // the look its cards have now.
        const usable = (lock: LayoutLock | null) => lock && (lock !== seriesLock || lock.scope !== 'item');
        const baseCap = (group: string): number => tableEntry(base.caps, group) ?? 0;
        const startLock: LayoutLock | null = serverMode ? (options.look ? look.normalizeLock(options.look) : null)
            : (own || (usable(seriesLock) ? seriesLock : null) || ownOverride || (seriesOverride && seriesOverride.scope !== 'item' ? seriesOverride : null));
        // Freeze the fully resolved appearance, including the active shape's
        // fields on a rule/lock/override. An inheritance marker is safe only
        // where the unshaped base resolves to the same value.
        let effective = conf;
        if (serverMode && startLock) {
            const sample = document.createElement('div');
            sample.dataset.jeShape = shape;
            L.setPreviewLook(sample, startLock);
            effective = L.resolveLayout(sample);
            L.setPreviewLook(sample, null);
        }
        const startLayout = effective.layout;
        /** What the stored look says itself: that stays said, also where the editor's own settings say the same today. */
        const said = startLock && withShape(startLock, shape === 'landscape' || shape === 'list' ? startLock.shapes?.[shape] : null);
        const setHere = (key: 'tagScale' | 'tagGap' | 'edge'): string | null => said?.[key] || (effective[key] === base[key] ? null : effective[key]);
        /** A group whose limit is fixed to one. */
        const singleChip = (name: string): boolean => {
            const group = L.normalizeGroup(name);
            return !!group && L.singleChipGroup(group);
        };
        const draft: Draft = {
            layout: startLayout,
            density: effective.density,
            slots: {},
            caps: {
                ...Object.fromEntries(Object.entries(effective.caps).filter(([group, cap]) => cap !== baseCap(group))),
                // (A saved single-chip cap too, which is drawn as one.)
                ...said?.caps,
            },
            tagScale: setHere('tagScale'), tagGap: setHere('tagGap'), edge: setHere('edge'),
        };
        for (const layout of LAYOUTS) draft.slots[layout] = { ...base.profiles[layout] };
        draft.slots[startLayout] = { ...effective.slots };
        // What the look it starts from is for: a series says so itself, a season or an episode follows its series' lock or has its own.
        let scope: 'item'|'series' = (type === 'Series' ? startLock?.scope !== 'item' : !!startLock && startLock === seriesLock) ? 'series' : 'item';
        const keptAt = (target: string | null) => (target ? read.locks.get(target) || null : null);
        // (A stored look need not name every group: the editor shows the others where the settings have them, and stores that.)
        const whole = (look: LayoutLock) => JSON.stringify({ ...look, slots: { ...base.profiles[look.layout], ...look.slots }, lockedAt: 0 });
        const sameLook = (a: LayoutLock, b: LayoutLock) => whole(a) === whole(b);
        /**
         * The look everyone has there, for an administrator (nobody else can change it), when it is the one this window shows.
         * A different one beside a lock of their own is left alone until they switch For everyone on.
         */
        const overrideAt = (target: string | null) => {
            const look = admin && target ? read.overrides.get(target) : null;
            return look && startLock && sameLook(look, startLock) ? look : null;
        };
        const targetOf = (): string => (scope === 'series' && seriesTarget ? seriesTarget : id);
        const scopeField = (): 'item' | null => (type === 'Series' && scope === 'item' ? 'item' : null);
        const startScope = scope, startTarget = targetOf(), wasKept = !!keptAt(startTarget), wasEveryone = !!overrideAt(startTarget);
        /** The switches as somebody pressed them; until then they say what is stored, and Apply to never gives a look to everyone. */
        const pressed: { keep?: boolean; everyone?: boolean } = {};
        const keep = () => pressed.keep ?? (wasKept || !!keptAt(targetOf()));
        const everyone = () => pressed.everyone ?? wasEveryone;

        // ── Markup ──
        const { backdrop, dialog } = shell;
        const typeName = JE.t(vocabularyKey('type', type.toLowerCase()));
        shell.body.innerHTML = `
                <div class="je-tie-side">
                    <div class="je-tie-card" data-je-shape="${esc(shape)}" data-id="${esc(id)}" data-type="${esc(type)}"${watched ? ' data-je-watched' : ''} tabindex="0" aria-label="${tx('panel_media_tags_preview')}: ${esc(name || typeName)}"><div class="cardBox"><div class="je-tie-scalable cardScalable"></div><div class="cardText je-tie-card-title">${esc(name)}</div></div></div>
                    <div><div class="je-tie-view je-tie-pills" role="group" aria-label="${tx('panel_media_tags_preview_view')}">
                        <button type="button" class="je-tie-pill" data-view="rest" aria-pressed="true">${tx('panel_settings_ui_tag_editor_preview_resting')}</button>
                        <button type="button" class="je-tie-pill" data-view="hover" aria-pressed="false">${tx('panel_settings_ui_tag_editor_preview_hover')}</button></div>
                        <p class="je-tie-note" data-tie-hover-note hidden>${tx('panel_media_tags_preview_hover_hidden')}</p>
                        <p class="je-tie-source" data-tie-source></p><p class="je-tie-note" data-tie-note hidden></p></div>
                </div>
                <div class="je-tie-main">
                    ${serverMode ? `<p class="je-tie-box je-tie-keep je-tie-hint" data-everyone>${tx('tag_item_editor_server_hint')}</p>` : `<div class="je-tie-keeps"><div class="je-tie-box je-tie-keep">
                        <label class="je-tie-switch"><input type="checkbox" data-tie-keep aria-describedby="${uid}KeepHint">${tx('tag_item_editor_keep')}</label>
                        <p class="je-tie-hint" id="${uid}KeepHint">${tx('tag_item_editor_keep_hint')}</p></div>
                    ${admin ? `<div class="je-tie-box je-tie-keep" data-everyone>
                        <label class="je-tie-switch"><input type="checkbox" data-tie-everyone aria-describedby="${uid}EveryoneHint">${tx('tag_item_editor_everyone')}<span class="je-tie-chip">${tx('common_admin')}</span></label>
                        <p class="je-tie-hint" id="${uid}EveryoneHint">${tx('tag_item_editor_everyone_hint')}</p></div>` : ''}</div>`}
                    ${hasSeries ? `<fieldset class="je-tie-box"><legend>${tx('tag_item_editor_scope')}</legend><div class="je-tie-scope" role="radiogroup">
                        <label class="je-tie-pill"><input type="radio" name="${uid}Scope" value="item">${tx(type === 'Series' ? 'tag_item_editor_scope_series_only' : 'tag_item_editor_scope_item', { type: typeName })}</label>
                        <label class="je-tie-pill"><input type="radio" name="${uid}Scope" value="series">${tx('tag_item_editor_scope_series')}</label></div></fieldset>` : ''}
                    <fieldset class="je-tie-box" aria-describedby="${uid}LayoutDesc"><legend>${tx('common_layout')}</legend><div class="je-tie-tiles">
                        ${LAYOUTS.map((l) => `<label class="je-tie-tile"><input type="radio" name="${uid}Layout" value="${l}"><span class="je-tie-art" data-layout="${l}" aria-hidden="true"><i></i><i></i><i></i><i></i></span>${tx(vocabularyKey('layout', l))}</label>`).join('')}</div><p class="je-tie-hint je-tie-under" id="${uid}LayoutDesc" aria-live="polite"></p></fieldset>
                    <fieldset class="je-tie-box" aria-describedby="${uid}DensityDesc"><legend>${tx('panel_settings_ui_tag_density')}</legend><div class="je-tie-pills">
                        ${['full', 'compact'].map((d) => `<label class="je-tie-pill"><input type="radio" name="${uid}Density" value="${d}">${tx(`panel_settings_ui_tag_density_${d}`)}</label>`).join('')}</div><p class="je-tie-hint je-tie-under" id="${uid}DensityDesc">${tx('panel_settings_ui_tag_density_desc')}</p></fieldset>
                    <section class="je-tie-box" aria-labelledby="${uid}Groups" aria-describedby="${uid}GroupsHint"><h4 class="je-tie-h" id="${uid}Groups">${tx('tag_item_editor_groups_title')}</h4><p class="je-tie-hint je-tie-groups-hint" id="${uid}GroupsHint">${tx(serverMode ? 'tag_item_editor_groups_hint_server' : 'tag_item_editor_groups_hint')}</p><div data-tie-groups></div></section>
                    <fieldset class="je-tie-box"><legend>${tx('tag_item_editor_spacing')}</legend><div class="je-tie-row3">
                        <label>${tx('tag_scale_label')}<select data-tie-select="tagScale"></select></label>
                        <label>${tx('tag_gap_label')}<select data-tie-select="tagGap"></select></label>
                        <label>${tx('panel_settings_ui_tag_edge')}<select data-tie-select="edge"></select></label></div></fieldset>
                </div>`;
        const target = must(dialog.querySelector<HTMLElement>('.je-tie-scalable'));
        const groupsList = must(dialog.querySelector<HTMLElement>('[data-tie-groups]'));
        const sourceEl = must(dialog.querySelector<HTMLElement>('[data-tie-source]'));
        const noteEl = must(dialog.querySelector<HTMLElement>('[data-tie-note]'));
        const statusEl = must(dialog.querySelector<HTMLElement>('[data-tie-status]'));
        const saveButton = must(dialog.querySelector<HTMLButtonElement>('[data-tie-save]'));
        const keepBox = dialog.querySelector<HTMLInputElement>('[data-tie-keep]');
        const everyoneBox = dialog.querySelector<HTMLInputElement>('[data-tie-everyone]');

        const previewSide = must(dialog.querySelector<HTMLElement>('.je-tie-side'));
        const hoverNote = must(dialog.querySelector<HTMLElement>('[data-tie-hover-note]'));
        const interaction = settingsUi(JE)?.bindTagPreviewInteraction?.([dialog.querySelector('.je-tie-card')], dialog.querySelector('.je-tie-view'), {
            change: active => {
                const hidden = !!JE.currentSettings?.tagsHideOnHover;
                previewSide.dataset.jeHideOnHover = String(hidden);
                hoverNote.hidden = !(active && hidden);
            },
            hides: () => !!JE.currentSettings?.tagsHideOnHover,
        });

        // The poster (the episode's still) under the tags: the card's picture until its own is there.
        const jump = must(dialog.querySelector<HTMLButtonElement>('[data-tie-jump]'));
        const showPoster = (read: JsonRecord | null): void => {
            const tag = record(read?.ImageTags).Primary;
            const poster = tag ? `url("${apiClient().getScaledImageUrl(id, { type: 'Primary', maxHeight: 480, tag: String(tag) })}")` : '';
            const image = [poster, cardImage].filter(Boolean).join(', ');
            target.style.backgroundImage = image;
            must(jump.querySelector<HTMLElement>('.je-tie-jump-thumb')).style.backgroundImage = image;
        };
        showPoster(item);
        if (item !== options.item) void reading.then((read) => {
            if (shell.isClosed() || !read) return;
            showPoster(read);
            name = text(read.Name) ?? name;
            shell.setTitle(titleOf(name || typeName));
            must(dialog.querySelector('.je-tie-card-title')).textContent = name;
            must(dialog.querySelector('.je-tie-card')).setAttribute('aria-label', `${JE.t('panel_media_tags_preview')}: ${name || typeName}`);
        });
        // Phone: once the preview scrolls away, the sticky title row offers a way back to it.
        jump.addEventListener('click', () => {
            dialog.querySelector('.je-tie-side')?.scrollIntoView?.({ block: 'start' });
            dialog.querySelector<HTMLElement>('.je-tie-card')?.focus({ preventScroll: true });
        });
        const sideWatch = typeof IntersectionObserver === 'function'
            ? new IntersectionObserver(([entry]) => { jump.hidden = !!entry?.isIntersecting; }, { root: backdrop, threshold: 0 })
            : null;
        const side = dialog.querySelector('.je-tie-side');
        if (sideWatch && side) sideWatch.observe(side);
        /** Draw the item's tags, or say that it has none. @returns Whether some are still to be asked for. */
        const showTags = (from: ItemData | null): boolean => {
            const { drawn, missing } = drawTags(target, id, opener?.closest?.<HTMLElement>('.card') ?? null, from), more = missing && !!from;
            noteEl.hidden = drawn || more;
            noteEl.textContent = noteEl.hidden ? '' : JE.t('tag_item_editor_no_tags');
            // Nothing to show at rest or on hover: the switch would only look useful.
            dialog.querySelectorAll<HTMLButtonElement>('.je-tie-view button').forEach((b) => { b.disabled = !drawn; });
            return more;
        };
        if (showTags(data)) void itemData(id, true).then((rest) => {
            if (shell.isClosed()) return;
            // All of them from the one answer: what the browser kept can be from before Spoiler Guard covered the item.
            if (rest) L.clearCard(target);
            showTags(rest);
        });
        let presentTimer: ReturnType<typeof setTimeout> | null = null;
        let edited = false;
        const dirty = () => edited || scope !== startScope;
        /** Show the draft on the sample and say what will happen on Save. */
        const present = () => {
            L.setPreviewLook(target, { ...lookOf(draft, scopeField()), locked: keep() });
            // A lock or item look the item does not hold itself is its series'.
            const inherited = (before.source === 'lock' && !own) || (before.source === 'override' && !ownOverride);
            // Without the item's data a rule or series look could not be matched: say so rather than guess.
            const unknown = !facts && (read.rules.length > 0 || !!seriesId);
            if (serverMode) sourceEl.replaceChildren(document.createTextNode(`${JE.t('tag_item_editor_editing')} `), Object.assign(document.createElement('strong'), { textContent: JE.t('tag_item_editor_editing_server') }));
            else sourceEl.replaceChildren(document.createTextNode(`${JE.t('tag_item_editor_now')} `), Object.assign(document.createElement('strong'), { textContent: unknown ? JE.t('tag_item_editor_source_unknown') : sourceText(before, !!inherited) }));
            if (dirty()) sourceEl.append(document.createElement('br'), document.createTextNode(JE.t('tag_item_editor_draft')));
            showStatus();
        };
        /** The footer line: what Save will do with an edit nothing keeps yet. */
        const showStatus = () => {
            const key = saveLabelKey();
            statusEl.textContent = !serverMode && !keep() && plan().mine === 'keep' ? JE.t('tag_item_editor_lock_save_hint') : '';
            saveButton.textContent = JE.t(key);
        };
        /** What Save does, for whom: nothing where nothing was changed. */
        const plan = (): Pick<LookChange, 'mine' | 'everyone'> => {
            const target = targetOf(), change = dirty();
            // Switched off, only the look goes that the switch stood for when the window opened.
            const forAll = everyone() ? (change || !wasEveryone ? 'keep' : null) : wasEveryone && target === startTarget ? 'remove' : null;
            if (keep()) return { mine: change || !wasKept ? 'keep' : null, everyone: forAll };
            // A change outlives both switches: it stays as this user's own look.
            if (keptAt(target) || (target !== id && own)) return { mine: change && forAll === 'remove' ? 'keep' : 'remove', everyone: forAll };
            // An edit with nowhere to go yet: Save locks it for this user (the button says so).
            return { mine: change && !everyone() ? 'keep' : null, everyone: forAll };
        };
        /** @returns Save's label: where the look goes, a removal, or that nothing changes. */
        const saveLabelKey = (): string => {
            if (serverMode) return dirty() ? 'tag_item_editor_save_server' : 'tag_item_editor_done';
            const { mine, everyone: forAll } = plan();
            if (forAll === 'remove') return mine === 'keep' ? 'tag_item_editor_save_mine_only' : 'tag_item_editor_remove_everyone';
            if (mine === 'keep') return !keep() ? 'tag_item_editor_lock_save' : forAll === 'keep' ? 'tag_item_editor_save_both' : 'tag_item_editor_save_mine';
            if (forAll === 'keep') return 'tag_item_editor_save_everyone';
            return mine ? 'elsewhere_settings_save' : 'tag_item_editor_done';
        };
        /** Coalesce bursts of changes (a stepper held down) into one re-present. */
        const schedule = () => {
            if (presentTimer) return;
            presentTimer = setTimeout(() => { presentTimer = null; if (backdrop.isConnected) present(); }, 0);
        };

        /** Mark each chosen option's label, for browsers whose CSS cannot select it by its checked radio. */
        const markChecked = () => {
            if (typeof CSS !== 'undefined' && CSS.supports('selector(:has(*))')) return;
            dialog.querySelectorAll<HTMLElement>('label.je-tie-pill, label.je-tie-tile, label.je-tie-anchor')
                .forEach((label) => label.classList.toggle('je-tie-checked', !!label.querySelector('input:checked')));
        };
        /** After every change of the draft the sample follows. */
        const draftChanged = (look = true) => {
            edited = edited || look;
            markChecked();
            schedule();
        };
        const drawGroups = editorGroups(JE, { esc, vocabularyKey }, {
            list: groupsList, dialog, uid, draft, serverMode, order: base.order || L.DEFAULT_ORDER, baseCap, singleChip, changed: draftChanged,
        });

        /** The chosen layout in words, under the layout tiles. */
        const describeLayout = () => {
            const desc = dialog.querySelector(`#${uid}LayoutDesc`);
            if (desc) desc.textContent = JE.t(`panel_settings_ui_tag_layout_${draft.layout}`);
        };
        /** Put every control in step with the draft. */
        const sync = () => {
            describeLayout();
            dialog.querySelectorAll<HTMLInputElement>(`input[name="${uid}Layout"]`).forEach((r) => { r.checked = r.value === draft.layout; });
            dialog.querySelectorAll<HTMLInputElement>(`input[name="${uid}Density"]`).forEach((r) => { r.checked = r.value === draft.density; });
            dialog.querySelectorAll<HTMLInputElement>(`input[name="${uid}Scope"]`).forEach((r) => { r.checked = r.value === scope; });
            if (keepBox) keepBox.checked = keep();
            if (everyoneBox) everyoneBox.checked = everyone();
            drawGroups();
            markChecked();
        };

        // Size, gap and edge: "Same as default (…)" keeps the user's.
        const selectOptions = {
            tagScale: { values: SCALES, label: (v: string) => L.sizeLabel('scale', v), base: base.tagScale },
            tagGap: { values: GAPS, label: (v: string) => JE.t(vocabularyKey('gap', v)), base: base.tagGap },
            edge: { values: EDGES, label: (v: string) => JE.t(vocabularyKey('edge', v)), base: base.edge },
        };
        for (const key of ['tagScale', 'tagGap', 'edge'] as const) {
            const spec = selectOptions[key];
            const select = must(dialog.querySelector<HTMLSelectElement>(`[data-tie-select="${key}"]`));
            // Inherited: the viewer's own value; for the server-wide look each user keeps theirs.
            select.innerHTML = `<option value="">${serverMode ? tx('tag_item_editor_same_as_user') : tx('tag_item_editor_same_as_default', { value: spec.label(spec.base) })}</option>`
                + spec.values.map((v) => `<option value="${v}">${esc(spec.label(v))}</option>`).join('');
            select.value = draft[key] || '';
            select.addEventListener('change', () => {
                draft[key] = select.value || null;
                draftChanged();
            });
        }

        dialog.addEventListener('change', (e) => {
            const input = e.target;
            if (!(input instanceof HTMLInputElement)) return;
            if (input.name === `${uid}Layout`) {
                draft.layout = normalizeLayout(input.value);
                describeLayout();
                drawGroups();
            } else if (input.name === `${uid}Density`) {
                draft.density = input.value;
            } else if (input.name === `${uid}Scope`) {
                scope = input.value === 'series' ? 'series' : 'item';
                sync();
            } else if (input.matches('[data-tie-keep]')) {
                pressed.keep = input.checked;
            } else if (input.matches('[data-tie-everyone]')) {
                pressed.everyone = input.checked;
            } else {
                return;
            }
            // Where the look is kept, and for what, is not a change of the look.
            draftChanged(!input.matches('[data-tie-keep], [data-tie-everyone], [name$="Scope"]'));
        });

        // ── Closing, saving ──
        shell.onClose(() => {
            if (presentTimer) clearTimeout(presentTimer);
            interaction?.dispose();
            sideWatch?.disconnect();
            L.setPreviewLook(target, null);
            L.clearCard(target);
        });
        saveButton.addEventListener('click', () => {
            if (!isCurrent()) return;
            const targetId = targetOf();
            const chosen = lookOf(draft, scopeField());
            // The caller draws its list first: the focus goes back into it.
            if (serverMode && dirty()) options.onSave?.(chosen, targetId);
            shell.close();
            const { mine, everyone: forAll } = plan(), had = overrideAt(targetId);
            if (serverMode || (!mine && !forAll)) return;
            void save({
                name: name || typeName, target: targetId, look: chosen, mine, everyone: forAll,
                ownLock: targetId !== id && own ? id : null, ownOverride: targetId !== id && ownOverride ? id : null,
                before: had ? { ...had } : null, host: options.host,
            });
        });
        saveButton.disabled = false;

        sync();
        present();
        shell.ready();
        return true;
    }

    /** Close the editor without saving; one still waiting for its item's data never shows its form. */
    function close() {
        current?.close();
    }

    // A user switch closes the editor: its drafts belong to the outgoing user.
    JE.session?.onUserChange?.('tag-item-editor', () => {
        close();
        document.querySelectorAll('.je-tie-toast').forEach((el) => el.remove());
    });

    const api = {
        open,
        close,
        isOpen: (): boolean => !!current,
        /** @returns Whether it still waits for its item's data. */
        isOpening: (): boolean => opening,
        // Exposed for tests.
        stepCap,
    };
    JE.tagItemEditor = api;
    return api;
}
export type ItemEditor = ReturnType<typeof createItemEditor>;
