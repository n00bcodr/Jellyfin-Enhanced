import { lease, invalidatePolicy } from './host';
import { installOnce, enqueueWrite, withTimeout } from './host';
import type { HiddenDataSurface, HiddenTitle } from './host';
import { decodeDocument, isGlobalHide, settingsFor, tmdbKey, tmdbKinds, normalizeId, widestScope, sameValue, earliestHiddenAt, aliasMetadata, withChanges, withPlainNames, mergeHomeScope as mergeCwScope, type HiddenDocument, type HiddenItem, type Settings } from './model';
import { host, registry, type HiddenHost } from './host';
import { refusalBody, saysDamaged } from '../shared/damaged-list';
/**
 * @file Hidden Content — data store, lookup sets, and the public data API.
 * Split from hidden-content.js (code motion; bodies verbatim). Owns the
 * hiddenData closure variable and the ID lookup Sets; every other
 * hidden-content-* module reads state through the functions exported here.
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-data'))return;
    'use strict';
    const internal = registry(JE, 'hiddenContent');

    // Late-bound cross-module references (defined in the later-loaded
    // hidden-content-save/dialogs/filter modules).
    const debouncedSave = (...args: Parameters<HiddenDataSurface["debouncedSave"]>) => internal.debouncedSave(...args);
    const showUndoToast = (...args: Parameters<HiddenDataSurface["showUndoToast"]>) => internal.showUndoToast(...args);
    const refreshNativeCardVisibility = (...args: Parameters<HiddenDataSurface["refreshNativeCardVisibility"]>) => internal.refreshNativeCardVisibility(...args);
    const restoreNativeCardsForIds = (...args: Parameters<HiddenDataSurface["restoreNativeCardsForIds"]>) => internal.restoreNativeCardsForIds(...args);

    // ============================================================
    // State
    // ============================================================

    const hiddenIdSet = new Set<string>();
    /** `movie:<id>` and `tv:<id>` of the titles hidden everywhere. */
    const hiddenTmdbIdSet = new Set<string>();
    /** The titles hidden in one row only, by the scope they were hidden with. */
    const hiddenIdsByScope = new Map<string, Set<string>>();
    /** The keys of the entries, by their Jellyfin ID as normalizeId writes it, and by what hiddenTmdbIdSet has of them. Made by entryKeys(). */
    let keysOf: Map<string, string[]> | null = null;
    let hiddenData: HiddenDocument | null = null;
    // The stored list as this session last read or wrote it: what it changed since then is its own.
    let storedCopy: HiddenDocument = {items:{},settings:{}};
    /** The same with its names as they are stored (withPlainNames); null while the server's own spelling of an entry is not known. */
    let asStored: HiddenDocument | null = null;
    let loadValid = true;
    /** The stored list is damaged. What this session knows of it, or the server can still read of it, hides; nothing is saved. */
    let damaged = false;
    /** What JE.userConfig has of the damaged list. While that is there, no other list has come. */
    let refused: unknown = null;
    let dataOwner:ReturnType<typeof lease>|null=null;
    let editSequence=0;
    let policyRevision=0;
    /** The read of a list that was not there when it was needed. */
    let asking: Promise<boolean> | null = null;
    const itemEdits=new Map<string,number>();
    const itemIntents=new Map<string,number>();
    let intentReset=0;
    /** Track actual policy changes; equivalent refreshes preserve Undo applicability. `among`: the entries that can differ. */
    function noteItemChanges(before:HiddenDocument['items'],after:HiddenDocument['items'],forced:string[]=[],scopedMirror=false,among:readonly string[]=[...Object.keys(before),...Object.keys(after)]):void {
        for(const key of new Set([...among,...forced])) {
            if(!forced.includes(key)&&sameValue(before[key],after[key]))continue;
            const version=++editSequence;
            itemEdits.set(key,version);
            if(!scopedMirror)for(const id of [before[key]?.itemId,after[key]?.itemId,key]) {
                if(id)itemIntents.set(normalizeId(id),version);
            }
        }
    }
    /** Bind a scoped operation to this logical item's intent, including no-op unhide and reset. */
    function captureItemIntent(itemId:string):{current():boolean} {
        getHiddenData();
        const id=normalizeId(itemId),version=itemIntents.get(id),reset=intentReset;
        return {current:()=>reset===intentReset&&version===itemIntents.get(id)};
    }

    // ============================================================
    // Internal helpers
    // ============================================================

    /**
     * Canonicalises a Jellyfin item ID for comparison.
     *
     * Item IDs reach this module in two shapes: the server writes GUIDs dashed
     * ("N" vs "D" format) into hidden-content.json, while cards carry them
     * undashed in `data-id`. Comparing the raw strings silently never matches,
     * so every lookup key and every ID read off the DOM goes through here.
     * @param {*} id Raw ID from the store, an API payload, or a DOM attribute.
     * @returns {string} Lowercase, dash-free ID, or '' when there is nothing usable.
     */

    /**
     * Returns the in-memory hidden-content data object, lazily initialised
     * from `JE.userConfig.hiddenContent`.
     * @returns {{ items: Object, settings: Object }}
     */
    function getHiddenData(): HiddenDocument {
        if (!hiddenData) {
            resetFromUserConfig();
        }
        return hiddenData ?? {items:{},settings:{}};
    }

    /**
     * Returns the merged settings object (defaults + user overrides).
     * @returns {Object} Merged settings with boolean flags for every filter surface.
     */
    function assertWritable() { getHiddenData(); if (!loadValid || !dataOwner?.current()) throw new Error("Hidden Content policy unavailable"); }

    /**
     * Whether an edit must be refused because the list is not loaded (it failed to load, or after a user switch the
     * incoming user's list has not loaded yet). When it must, it says so, asks for the list, so that trying again helps, and
     * returns true.
     */
    function refuseEditIfNotLoaded(): boolean {
        getHiddenData();
        if (loadValid && dataOwner?.current()) return false;
        console.warn('🪼 Jellyfin Enhanced: Hidden Content list did not load; change not made so the stored list is kept');
        try {
            JE.toast?.(JE.t(damaged ? 'hidden_content_damaged' : 'hidden_content_not_loaded_retry'), 5000, { failed: true });
        } catch { /* toast helper unavailable; the warning above stands */ }
        void refresh();
        return true;
    }

    /** An edit the user asked for: refused with a message, and thrown, while the list is not loaded. */
    function assertEditable() { refuseEditIfNotLoaded(); assertWritable(); }

    function getSettings() {
        const settings = settingsFor(getHiddenData());
        // Off for everybody: nothing is filtered and no button shown, whatever the user chose.
        return JE.pluginConfig?.HiddenContentEnabled === false ? { ...settings, enabled: false } : settings;
    }

    const tmdbMarks = (item: HiddenItem) => item.tmdbId && isGlobalHide(item) ? tmdbKinds(item.type).map(kind => `${kind}:${item.tmdbId}`) : [];

    function clearSets() { for (const known of [hiddenIdSet, hiddenTmdbIdSet, hiddenIdsByScope]) known.clear(); keysOf = null; }

    /** Whether an ID is hidden everywhere, or in which row, as this entry says. */
    function markHidden(id: string, item: HiddenItem) {
        if (isGlobalHide(item)) { hiddenIdSet.add(id); return; }
        const scope = (item.hideScope ?? '').toLowerCase(), ids = hiddenIdsByScope.get(scope);
        if (ids) ids.add(id); else hiddenIdsByScope.set(scope, new Set([id]));
    }

    function addKey(keys: Map<string, string[]>, key: string, item: HiddenItem) {
        for (const mark of [normalizeId(item.itemId), ...tmdbMarks(item)]) {
            const known = keys.get(mark);
            if (known) known.push(key); else if (mark) keys.set(mark, [key]);
        }
    }

    /** Which entries an ID or a TMDB number has. The whole list is gone through once, when this is first asked: not at the start. */
    function entryKeys(): Map<string, string[]> {
        if (keysOf) return keysOf;
        keysOf = new Map();
        const { items } = getHiddenData();
        for (const key of Object.keys(items)) { const item = items[key]; if (item) addKey(keysOf, key, item); }
        return keysOf;
    }

    /** Takes an entry into the lookups. */
    function enlist(key: string, item: HiddenItem) {
        const id = normalizeId(item.itemId);
        if (id) markHidden(id, item);
        for (const mark of tmdbMarks(item)) hiddenTmdbIdSet.add(mark);
        if (keysOf) addKey(keysOf, key, item);
    }

    /** Takes an entry out of the lookups. What other entries say of the same title stays. */
    function delist(key: string) {
        const { items } = getHiddenData(), keys = entryKeys(), item = items[key];
        if (!item) return;
        const id = normalizeId(item.itemId);
        for (const mark of [id, ...tmdbMarks(item)]) {
            const others = keys.get(mark)?.filter(other => other !== key) ?? [];
            if (others.length) keys.set(mark, others); else { keys.delete(mark); hiddenTmdbIdSet.delete(mark); }
        }
        if (!id) return;
        hiddenIdSet.delete(id);
        for (const ids of hiddenIdsByScope.values()) ids.delete(id);
        for (const other of keys.get(id) ?? []) if (items[other]) markHidden(id, items[other]);
    }

    /** Builds the lookups from the whole list. Only for a list that is another one: a change here goes through applyItems. */
    function rebuildSets() {
        clearSets();
        const { items } = getHiddenData();
        for (const key of Object.keys(items)) { const item = items[key]; if (item) enlist(key, item); }
    }

    /**
     * Puts a change made here in place: `items` is the list with it, `keys` name the entries that differ. Nothing else is
     * looked at: the list can hold thousands, and somebody waits for the press to be answered.
     */
    function applyItems(items: HiddenDocument['items'], keys: Iterable<string>) {
        const data = getHiddenData();
        for (const key of keys) if (data.items[key]) delist(key);
        hiddenData = { ...data, items };
        JE.userConfig = JE.userConfig || {};
        JE.userConfig.hiddenContent = hiddenData;
        for (const key of keys) { const item = items[key]; if (item) enlist(key, item); }
    }

    /** Whether the title with this TMDB number is hidden everywhere; `type` is its media type, as its source names it. */
    function hidesTmdbTitle(tmdbId: unknown, type: unknown) {
        return !!tmdbId && tmdbKinds(type).some(kind => hiddenTmdbIdSet.has(`${kind}:${String(tmdbId)}`));
    }

    /**
     * Checks whether filtering is enabled for a given surface.
     * @param {string} surface One of 'library', 'details', 'discovery', 'search',
     *   'upcoming', 'calendar', 'recommendations', 'requests', 'nextup',
     *   'continuewatching'.
     * @returns {boolean} `true` if hidden items should be filtered on this surface.
     */
    function shouldFilterSurface(surface: string) {
        const settings = getSettings();
        if (!settings.enabled) return false;
        switch (surface) {
            case 'details': return settings.filterLibrary;
            case 'library': return settings.filterLibrary;
            case 'discovery': return settings.filterDiscovery;
            case 'search': return settings.filterSearch;
            case 'upcoming': return settings.filterUpcoming;
            case 'calendar': return settings.filterCalendar;
            case 'recommendations': return settings.filterRecommendations;
            case 'requests': return settings.filterRequests;
            case 'nextup': return settings.filterNextUp;
            case 'continuewatching': return settings.filterContinueWatching;
            default: return true;
        }
    }

    /** The entries with these keys that the list has, each once. */
    function entriesAt(items: HiddenDocument['items'], keys: readonly string[]): [string, HiddenItem][] {
        return [...new Set(keys)].flatMap((key): [string, HiddenItem][] => { const item=items[key]; return item ? [[key,item]] : []; });
    }

    // ============================================================
    // Event emission
    // ============================================================

    /**
     * Dispatches a `je-hidden-content-changed` CustomEvent on `window`.
     * Other modules (e.g. the management page) listen for this to re-render.
     */
    function emitChange() {
        policyRevision++;
        invalidatePolicy(JE);
        try {
            window.dispatchEvent(new CustomEvent('je-hidden-content-changed'));
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Failed to emit hidden-content-changed event', e);
        }
    }

    // Re-fetch from server and replace local cache. Don't call immediately after a server-direct write from THIS tab — use markScopedHidden().
    // It takes its turn among the saves: a read that overlapped one could be older than what that save stored.
    // False when nothing was applied: the read failed, or the list changed meanwhile.
    function refresh(): Promise<boolean> {
        const read = () => enqueueWrite(JE, readAgain).catch(() => false);
        if (loadValid) return read();
        // Whoever misses the list waits for the same answer.
        const mine = asking ??= read().finally(() => { if (asking === mine) asking = null; });
        return mine;
    }
    /** Asks for a list that did not come with the start-up answers: what is hidden must not wait until somebody opens the page. */
    function askIfMissing(): void { if (!loadValid && JE.pluginConfig?.HiddenContentEnabled !== false) void refresh(); }

    /**
     * Whether the server refused because the stored list is damaged. The person is told once: what they hid may show. What is
     * known here goes on hiding, and without that what the server can still read of the list.
     */
    async function noteDamage(refusal: unknown, asked: { current(): boolean }): Promise<boolean> {
        const body = await refusalBody(refusal);
        if (!saysDamaged(body)) return false;
        if (damaged || !asked.current()) return true;
        damaged = true;
        if (!loadValid && body.readable) {
            hiddenData = withPlainNames(decodeDocument(body.readable));
            (JE.userConfig ||= {}).hiddenContent = hiddenData;
            rebuildSets();
        }
        refused = JE.userConfig?.hiddenContent;
        loadValid = false;
        try { JE.toast?.(JE.t('hidden_content_damaged'), 8000, { failed: true }); } catch { /* the page says it as well */ }
        emitChange();
        refreshNativeCardVisibility();
        return true;
    }

    /**
     * The way out of a damaged list: the server goes on with what it can still read of it. False when that did not work. With
     * Hidden Content off nobody reads the list here.
     */
    async function startAnew(): Promise<boolean> {
        try {
            await enqueueWrite(JE, api => withTimeout(api.ajax({
                type: 'POST',
                url: api.getUrl(`/JellyfinEnhanced/user-settings/${api.getCurrentUserId()}/hidden-content.json`),
                data: JSON.stringify({ StartAnew: true }),
                contentType: 'application/json'
            })));
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Could not start the hidden-content list anew', e);
            return false;
        }
        return JE.pluginConfig?.HiddenContentEnabled === false || refresh();
    }
    /** `document` is the list as the server has it now: it becomes this session's, under the changes not saved yet. */
    function takeStored(document: unknown, owner = lease(JE)): void {
        asStored = null; // (Also when it cannot be read.)
        const text = decodeDocument(document), read = withPlainNames(text);
        const next = loadValid && dataOwner?.current() ? withChanges(storedCopy, getHiddenData(), read) : read;
        const changed = !loadValid || !sameValue(hiddenData, next);
        // The same list stays the same object: what was drawn from it is still right.
        if (!changed && hiddenData) { storedCopy = read; asStored = text; dataOwner = owner; return; }
        loadValid = true; damaged = false;
        JE.userConfig = JE.userConfig || {};
        JE.userConfig.hiddenContent = next;
        noteItemChanges(hiddenData?.items??{},next.items);
        hiddenData = next; storedCopy = read; asStored = text; dataOwner=owner;
        rebuildSets();
        emitChange();
        refreshNativeCardVisibility();
    }
    async function readAgain() {
        const before=hiddenData, held=storedCopy; // every change makes a new one
        const revision=policyRevision;
        const requestToken=lease(JE), api=requestToken.api;
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        try {
            const userId = api.getCurrentUserId();
            if (!userId) return false;
            const fresh = await withTimeout(api.ajax({
                type: 'GET',
                url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/hidden-content.json?_=${Date.now()}`),
                dataType: 'json'
            }));
            if (!requestToken.current() || (JE.session && !JE.session.isCurrent(requestEpoch))) return false;
            if (revision!==policyRevision || held!==storedCopy || before!==hiddenData) return false;
            takeStored(fresh, requestToken);
            return true;
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: Failed to refresh hidden-content', e);
            await noteDamage(e, requestToken);
            return false;
        }
    }

    // Client-side mirror of MergeHomeScope in Features/HiddenContent/JeHiddenContentController.cs (scoped home-row hide write).

    // Rank-based widest-scope mirror of server's WiderScope — commutative max function for use in folds.
    // Disjoint rank-2 scopes (continuewatching ⊕ nextup) compose to homesections.

    // Local-cache mirror of a server-side hide write — preserves existing metadata + merges scopes via mergeCwScope.
    // Looks up under hyphenated AND N-format keys (server canonical is hyphenated; some callers pass N-format from data-id).
    // The server wrote the entry, so it is recorded as stored first: a save never sends it as this session's change, and
    // removes it when this session has unhidden the item since the write was sent (then only `storedOnly` is recorded).
    // `written` is the entry the server answered with: it fills in what this session's own entry does not say.
    function markScopedHidden(itemId: string, scope?: string, storedOnly = false, written?: HiddenItem) {
        if (!itemId) return;
        // One time for both copies: a difference between them would count as this session's own change.
        const now = new Date().toISOString();
        recordScopedHidden(itemId, scope, true, now, written);
        if (!storedOnly) recordScopedHidden(itemId, scope, false, now, written);
    }
    function recordScopedHidden(itemId: string, scope: string | undefined, storedOnly: boolean, now: string, written: HiddenItem | undefined) {
        const _scope = (scope || 'continuewatching').toLowerCase();
        const local = getHiddenData(), data = storedOnly ? storedCopy : local;
        const items = (data.items) || {};
        const noHyphen = itemId.replace(/-/g, '');
        const hyphenated = noHyphen.length === 32
            ? `${noHyphen.slice(0, 8)}-${noHyphen.slice(8, 12)}-${noHyphen.slice(12, 16)}-${noHyphen.slice(16, 20)}-${noHyphen.slice(20)}`
            : itemId;
        // Collect every variant present, fold the widest scope across all of them so duplicate keys with
        // disjoint scopes (e.g. nextup + continuewatching = homesections) don't durably narrow on collapse.
        // Uses widestScope (rank-based, commutative) for the fold so result is order-independent;
        // mergeCwScope is asymmetric and biased to existing — wrong choice for a max-fold.
        const variants = [items[itemId], items[hyphenated], items[noHyphen]].filter((item): item is HiddenItem => item !== undefined);
        const widestExisting = variants.reduce((acc, e) => widestScope(acc, e.hideScope || 'global'), '');
        const finalScope = mergeCwScope(widestExisting, _scope);
        const known = written ? [...variants, written] : variants;
        const existing = aliasMetadata(known);
        const altPresent = (hyphenated !== itemId && items[hyphenated]) || (noHyphen !== itemId && items[noHyphen]);
        if (items[itemId] && items[itemId]?.hideScope === finalScope && !altPresent) return;
        // Pick the earliest hiddenAt across variants so re-affirming doesn't reset history.

        const merged = {
            ...existing,
            itemId,
            name: existing?.name || '',
            type: existing?.type || '',
            tmdbId: existing?.tmdbId || '',
            hiddenAt: earliestHiddenAt(known, now),
            posterPath: existing?.posterPath || '',
            seriesId: existing?.seriesId || '',
            seriesName: existing?.seriesName || '',
            seasonNumber: existing?.seasonNumber ?? null,
            episodeNumber: existing?.episodeNumber ?? null,
            hideScope: finalScope,
        };
        const nextItems = { ...items, [itemId]: merged };
        if (hyphenated !== itemId) delete nextItems[hyphenated];
        if (noHyphen !== itemId) delete nextItems[noHyphen];
        if (storedOnly) { storedCopy = { ...data, items: nextItems }; asStored = null; return; }
        const changed = [itemId, hyphenated, noHyphen];
        noteItemChanges(data.items,nextItems,[],true,changed);
        applyItems(nextItems, new Set(changed));
        emitChange();
        // (With the list switched off a look at the cards shows them all, also those taken off a home row.)
        if (getSettings().enabled) refreshNativeCardVisibility();
    }

    // ============================================================
    // Public API
    // ============================================================

    /**
     * Checks if an item is hidden by its Jellyfin ID.
     * @param {string} jellyfinItemId The Jellyfin item ID.
     * @returns {boolean} `true` if the item is hidden.
     */
    function isHidden(jellyfinItemId: unknown) {
        if (!jellyfinItemId) return false;
        const settings = getSettings();
        if (!settings.enabled) return false;
        return hiddenIdSet.has(normalizeId(jellyfinItemId));
    }

    /**
     * Checks if a title is hidden by its TMDB ID.
     * @param {string|number} tmdbId The TMDB ID.
     * @param {string} [mediaType] 'movie' or 'tv'; without it a hidden film or show with that ID matches.
     * @returns {boolean} `true` if the title is hidden.
     */
    function isHiddenByTmdbId(tmdbId: unknown, mediaType?: unknown) {
        return getSettings().enabled && hidesTmdbTitle(tmdbId, mediaType);
    }

    /**
     * Hides an item by adding it to the hidden-content data store.
     * Rebuilds lookup sets, schedules a save, emits a change event,
     * shows an undo toast, and refreshes native card visibility.
     * @param {Object} params Item data to hide.
     * @param {string} [params.itemId] Jellyfin item ID.
     * @param {string} [params.name] Display name.
     * @param {string} [params.type] Item type (Movie, Series, Episode, etc.).
     * @param {string|number} [params.tmdbId] TMDB ID.
     * @param {string} [params.posterPath] TMDB poster path.
     * @param {string} [params.seriesId] Parent series Jellyfin ID.
     * @param {string} [params.seriesName] Parent series name.
     * @param {number|null} [params.seasonNumber] Season number.
     * @param {number|null} [params.episodeNumber] Episode number.
     * @param {string} [params.hideScope] Scope: 'global', 'nextup', 'continuewatching', or 'homesections'.
     */
    function hideItem({ itemId, name, type, tmdbId, posterPath, seriesId, seriesName, seasonNumber, episodeNumber, hideScope }: HiddenItem) {
        assertEditable();
        const data = getHiddenData();
        if(!itemId && !tmdbId)throw new Error('Hidden item needs a Jellyfin or TMDB identity');
        const requestedKey=itemId||tmdbKey(data.items,tmdbId??'',type);
        const id=normalizeId(itemId), known=hiddenIdSet.has(id) || [...hiddenIdsByScope.values()].some(ids=>ids.has(id));
        const aliases=entriesAt(data.items,[requestedKey,...known ? entryKeys().get(id)??[] : []]);
        const key=aliases[0]?.[0]??requestedKey;
        const variants=aliases.map(([,value])=>value);
        const previous=data.items[key];
        const metadata=aliasMetadata(previous?[previous,...variants.filter(item=>item!==previous)]:variants);
        const newItem:HiddenItem={
            ...metadata,
            itemId:previous?.itemId||itemId||'', name:name??metadata.name??'', type:type??metadata.type??'',
            tmdbId:tmdbId!=null?String(tmdbId):metadata.tmdbId??'',
            hiddenAt:earliestHiddenAt(variants), posterPath:posterPath??metadata.posterPath??'',
            seriesId:seriesId??metadata.seriesId??'',seriesName:seriesName??metadata.seriesName??'',
            seasonNumber:seasonNumber!==undefined?seasonNumber:metadata.seasonNumber??null,
            episodeNumber:episodeNumber!==undefined?episodeNumber:metadata.episodeNumber??null,
            hideScope:variants.reduce((scope,item)=>widestScope(scope,item.hideScope||'global'),hideScope||'global')
        };
        const items={...data.items};for(const [alias] of aliases)delete items[alias];items[key]=newItem;
        const affected=[...new Set([...aliases.map(([alias])=>alias),key])];
        noteItemChanges(data.items,items,affected,false,affected);
        const appliedVersions=new Map(affected.map(key=>[key,itemEdits.get(key)]));
        applyItems(items,affected);debouncedSave();emitChange();
        showUndoToast(name||JE.t('hidden_content_item'),key,()=>{
            assertEditable();
            const current=getHiddenData();
            if(affected.some(key=>itemEdits.get(key)!==appliedVersions.get(key)||!sameValue(current.items[key],items[key])))return;
            const restored={...current.items};
            for(const key of affected){if(data.items[key])restored[key]=data.items[key];else delete restored[key];}
            noteItemChanges(current.items,restored,affected,false,affected);
            applyItems(restored,affected);debouncedSave();emitChange();refreshNativeCardVisibility();
        });
        refreshNativeCardVisibility();
    }

    /**
     * Unhides an item by removing it from the hidden-content data store.
     * Restores visibility for the item's native cards.
     * @param {string} itemId The storage key or Jellyfin item ID to unhide. A storage key removes that entry alone (the
     *   list can hold a Continue Watching removal and a hide of the same item, each listed on its own); any other
     *   spelling of an ID removes every entry stored for it.
     * @returns {boolean} Whether an entry was removed.
     */
    function unhideItem(itemId: string) {
        assertEditable();
        const { items } = getHiddenData();
        return removeEntries(items[itemId] ? [itemId] : [...entryKeys().get(normalizeId(itemId)) ?? []], itemId);
    }

    /**
     * Unhides a title where it is hidden everywhere, whichever way it was stored: by its Jellyfin ID, by its TMDB ID, or
     * both. For the buttons that show a title as hidden. Hides limited to a home row stay: they are entries of their own.
     * @returns {boolean} Whether an entry was removed.
     */
    function unhideTitle({ itemId, tmdbId, mediaType }: HiddenTitle) {
        assertEditable();
        const marks=[normalizeId(itemId), ...tmdbId ? tmdbKinds(mediaType).map(kind=>`${kind}:${tmdbId}`) : []], known=entryKeys();
        const keys=entriesAt(getHiddenData().items, marks.flatMap(mark=>known.get(mark) ?? [])).filter(([,item])=>isGlobalHide(item)).map(([key])=>key);
        return removeEntries(keys, itemId || '');
    }

    /** Removes these entries, saves, and shows their cards again. `asked` is the ID the user acted on. */
    function removeEntries(keys: string[], asked: string) {
        const data = getHiddenData();
        const newItems = { ...data.items };
        const idsToRestore = new Set<string>();
        for (const key of keys) {
            const restored=newItems[key]?.itemId;
            if (restored) idsToRestore.add(restored);
            delete newItems[key];
        }

        noteItemChanges(data.items,newItems,asked ? [asked] : [],false,keys);
        applyItems(newItems, keys);
        debouncedSave();
        emitChange();

        if (idsToRestore.size === 0 && asked && !asked.startsWith('tmdb-')) idsToRestore.add(asked);
        // What another entry still hides stays hidden: the refresh below hides those cards again before the next paint.
        restoreNativeCardsForIds(idsToRestore);
        refreshNativeCardVisibility();
        return keys.length > 0;
    }

    /**
     * Merges partial settings into the hidden-content settings.
     * Triggers a save, change event, and native card re-filter.
     * @param {Object} partial Key-value pairs to merge into settings.
     */
    function updateSettings(partial: Partial<Settings>) {
        assertEditable();
        const data = getHiddenData();
        hiddenData = {
            ...data,
            settings: { ...data.settings, ...partial }
        };
        JE.userConfig.hiddenContent = hiddenData;
        debouncedSave();
        emitChange();
        refreshNativeCardVisibility();
    }

    /**
     * Returns all hidden items as an array with `_key` attached.
     * @returns {Array<Object>} Array of hidden item objects.
     */
    function getAllHiddenItems() {
        const data = getHiddenData();
        const items = data.items || {};
        return Object.entries(items).map(([key, item]) => ({ ...item, _key: key }));
    }

    /**
     * Returns the number of hidden items.
     * @returns {number} Count of hidden items.
     */
    function getHiddenCount() {
        const data = getHiddenData();
        return Object.keys(data.items || {}).length;
    }

    /**
     * Filters Jellyseerr discovery/search results, removing hidden items by TMDB ID and media type.
     * @param {Array} results Array of Jellyseerr result objects.
     * @param {string} surface The surface name (e.g. 'discovery', 'search').
     * @returns {Array} Filtered array.
     */
    function filterJellyseerrResults<T extends {id?: unknown; tmdbId?: unknown; mediaType?: unknown}>(results: T[], surface: string) {
        if (!shouldFilterSurface(surface)) return results;
        if (!Array.isArray(results)) return results;
        return results.filter((item) => !hidesTmdbTitle(item.id || item.tmdbId, item.mediaType));
    }

    /**
     * Filters calendar events, removing hidden items by TMDB ID, Jellyfin ID,
     * or normalised name match (for Sonarr events without TMDB IDs).
     * @param {Array} events Array of calendar event objects.
     * @returns {Array} Filtered array.
     */
    function filterCalendarEvents<T extends {tmdbId?: unknown; type?: unknown; itemId?: unknown; title?: string}>(events: T[]) {
        if (!shouldFilterSurface('calendar')) return events;
        if (!Array.isArray(events)) return events;

        // Build a set of normalised hidden-item names for fuzzy matching
        const hiddenNames = new Set<string>();
        const items = (getHiddenData().items) || {};
        for (const key of Object.keys(items)) {
            if ((items[key]?.hideScope || 'global') !== 'global') continue;
            const name = items[key]?.name;
            if (name) {
                const lower = name.toLowerCase();
                hiddenNames.add(lower);
                // Also store without trailing parenthetical qualifier
                // so "Hell's Kitchen (US)" matches "Hell's Kitchen" and vice-versa.
                const stripped = lower.replace(/\s*\([^)]*\)\s*$/, '');
                if (stripped !== lower) hiddenNames.add(stripped);
            }
        }

        return events.filter((event) => {
            if (hidesTmdbTitle(event.tmdbId, event.type)) return false;
            if (event.itemId && hiddenIdSet.has(normalizeId(event.itemId))) return false;
            if (event.title && hiddenNames.has(event.title.toLowerCase())) return false;
            return true;
        });
    }

    /**
     * Filters request items, removing hidden items by TMDB ID or Jellyfin media ID.
     * @param {Array} items Array of request item objects.
     * @returns {Array} Filtered array.
     */
    function filterRequestItems<T extends {tmdbId?: unknown; type?: unknown; jellyfinMediaId?: unknown}>(items: T[]) {
        if (!shouldFilterSurface('requests')) return items;
        if (!Array.isArray(items)) return items;
        return items.filter((item) => {
            if (hidesTmdbTitle(item.tmdbId, item.type)) return false;
            if (item.jellyfinMediaId && hiddenIdSet.has(normalizeId(item.jellyfinMediaId))) return false;
            return true;
        });
    }

    /**
     * Unhides all items, restoring full visibility.  Clears the entire items map.
     */
    function unhideAll() {
        assertEditable();
        const oldHiddenIds = new Set(hiddenIdSet);
        const data = getHiddenData();
        intentReset++;
        noteItemChanges(data.items,{});
        hiddenData = { ...data, items: {} };
        JE.userConfig.hiddenContent = hiddenData;
        rebuildSets();
        debouncedSave();
        emitChange();
        restoreNativeCardsForIds(oldHiddenIds);
        refreshNativeCardVisibility();
    }

    /**
     * Split shim: performs JE.initializeHiddenContent's data reset (formerly
     * the inline `hiddenData = …; rebuildSets();` lines) inside the module
     * that owns the hiddenData closure variable.
     */
    function resetFromUserConfig() {
        policyRevision++; intentReset++; itemIntents.clear();
        // Read again, as when the administrator switches Hidden Content off and on, it is no better than before.
        if (damaged && (JE.userConfig?.hiddenContent ?? refused) === refused) return;
        damaged = false;
        try {
            const text = JE.userConfig?.hiddenContent == null ? { items: {}, settings: {} } : decodeDocument(JE.userConfig.hiddenContent), next = withPlainNames(text);
            // A list that failed to load (null) is unknown, not empty: nothing shows as hidden and edits are refused.
            hiddenData = next; storedCopy = next; asStored = text; dataOwner=lease(JE); itemEdits.clear(); loadValid = JE.userConfig?.hiddenContent != null; rebuildSets();
        } catch (error) { hiddenData ??= {items:{},settings:{}}; loadValid = false; console.warn("Invalid hidden-content policy", error); }
    }

    /**
     * A save writes the whole list, so it starts from `stored`, the list as just read (another device, an
     * administrator or the server may have changed it), and applies only what this session changed. `saved()`,
     * called once that is written, takes the result as this session's list, keeping edits made meanwhile, and returns
     * it as the session holds it unchanged (names read as plain text).
     */
    function rebaseOnto(stored: HiddenDocument) {
        assertWritable();
        const owner=dataOwner, sent=getHiddenData(), merged=withChanges(storedCopy, sent, stored);
        return { merged, saved() {
            const written=withPlainNames(merged);
            if (dataOwner !== owner) return written;
            const local=getHiddenData(), next=withChanges(sent, local, written), changed=!sameValue(local, next);
            if (changed) noteItemChanges(local.items, next.items);
            // The same list stays the same object: what was drawn from it is still up to date.
            storedCopy = !changed && next === written ? local : written; asStored = merged;
            hiddenData = changed ? next : local; JE.userConfig.hiddenContent = hiddenData;
            if (changed) { rebuildSets(); emitChange(); refreshNativeCardVisibility(); }
            return storedCopy;
        } };
    }

    // Hidden-content data is per-user. Clear the local mirror the moment the
    // identity changes (don't read JE.userConfig here — reset handlers run in
    // registration order and the globals may not be wiped yet), then rebuild
    // from the incoming user's config once the re-bootstrap has loaded it.
    JE.session?.onUserChange('hidden-content-data', () => {
        policyRevision++; intentReset++; itemIntents.clear();
        hiddenData = { items: {}, settings: {} }; storedCopy = hiddenData; asStored = null;
        loadValid = false; damaged = false; asking = null; dataOwner=null; itemEdits.clear();
        clearSets();
    });
    document.addEventListener('je:user-data-loaded', () => {
        resetFromUserConfig();
        emitChange();
        // Re-apply the incoming user's policy to whatever is on screen (the
        // filter reset stripped the previous user's hide marks and verdicts).
        refreshNativeCardVisibility();
        askIfMissing();
    });

    Object.assign(internal, {
        assertWritable,
        refuseEditIfNotLoaded,
        captureItemIntent,
        isLoadOk:()=>loadValid,
        isDamaged:()=>damaged,
        guardChangedAt:0,
        noteDamage,
        startAnew,
        askIfMissing,
        hiddenIdSet,
        hiddenIdsByScope,
        normalizeId,
        getHiddenData,
        getSettings,
        rebuildSets,
        shouldFilterSurface,
        emitChange,
        refresh,
        takeStored,
        markScopedHidden,
        isHidden,
        isHiddenByTmdbId,
        hideItem,
        unhideItem,
        unhideTitle,
        updateSettings,
        getAllHiddenItems,
        getHiddenCount,
        filterJellyseerrResults,
        filterCalendarEvents,
        filterRequestItems,
        unhideAll,
        resetFromUserConfig,
        rebaseOnto,
        storedList: () => storedCopy,
        storedText: () => asStored,
    });

})(host.JellyfinEnhanced);
