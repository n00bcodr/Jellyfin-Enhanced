import type { StillSaving } from '../../core/answer-first';
import { installOnce, enqueueWrite, pendingWrites, withTimeout } from './host';
import { lease } from './host';
import { readSaved, saveOnStored } from '../shared/saved-answer';
import { decodeDocument, decodeUsers, onlyHidesMore, record, sameValue, withPlainNames, type HiddenDocument, type HiddenItem } from './model';
import { host, registry, type HiddenHost } from './host';
/**
 * @file Hidden Content — debounced persistence, the bounded retry ladder,
 * and the admin cross-user endpoints.
 * Split from hidden-content.js (code motion; bodies verbatim).
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-save'))return;
    'use strict';
    const internal = registry(JE, 'hiddenContent');

    const { getHiddenData, assertWritable, rebaseOnto, storedList, storedText } = internal;
    function decodeAdded(value: unknown): number {
        const added=record(value).added;
        if (typeof added!=='number' || !Number.isInteger(added) || added<0) throw new Error('Invalid hidden-content mutation response');
        return added;
    }

    let saveTimeout: ReturnType<typeof setTimeout> | null = null;

    /** How long after a change another one counts as part of the same burst. */
    const SAVE_DEBOUNCE_MS = 500;
    let burst: ReturnType<typeof setTimeout> | null = null;
    /** The save in `saveTimeout` is the first of a burst: it starts as soon as the current step is done. */
    let startsNow = false;

    // Bumped on every user switch: a save/retry timer scheduled under the
    // previous user must not fire under the new one — it would serialize the
    // reset (empty) store to the NEW user's file and erase their data.
    let saveGeneration = 0;

    /** Tells the sign-out, which waits for it, that the changes are stored or given up. */
    let over: ReturnType<StillSaving> | undefined;
    /** After each try: nothing is stored behind it, neither another save nor a retry. */
    function ended(generation: number, error?: object) {
        if (generation !== saveGeneration || saveTimeout || pendingRetryHandle != null) return;
        over?.(error);
        over = undefined;
    }

    /**
     * Saves the hidden list. A single change is saved at once, together with everything else changed in the same step
     * (e.g. Unhide All): someone who hides a title and leaves the page has not lost it. Changes that follow within
     * SAVE_DEBOUNCE_MS of the last one share one save when they stop.
     */
    function debouncedSave() {
        over ??= JE.stillSaving?.(callOff);
        const first = !burst;
        if (burst) clearTimeout(burst);
        burst = setTimeout(() => { burst = null; }, SAVE_DEBOUNCE_MS);
        if (saveTimeout) {
            if (startsNow) return; // it has not started yet, so it takes this change along
            clearTimeout(saveTimeout);
        }
        startsNow = first;
        const identity=lease(JE);
        const scheduledGeneration = saveGeneration;
        saveTimeout = setTimeout(async () => {
            saveTimeout = null;
            if (scheduledGeneration !== saveGeneration || !identity.current()) { ended(scheduledGeneration); return; } // user switched since scheduling
            try {
                // Route through directSaveHiddenContent (not JE.saveUserSettings) so a successful save can
                // reconcile against any in-flight retry and a failure can re-enter the retry ladder.
                // JE.saveUserSettings swallows errors, which would leave a pending retry firing later and
                // clobbering server state.
                const sent = await directSaveHiddenContent();
                reconcileAfterSave(sent, scheduledGeneration, identity);
            } catch (e) {
                console.warn('🪼 Jellyfin Enhanced: debouncedSave failed; scheduling background retry', e);
                if (scheduledGeneration === saveGeneration && identity.current() && pendingRetryHandle == null) scheduleFlushRetry(0, scheduledGeneration, e);
            } finally {
                ended(scheduledGeneration);
            }
        }, first ? 0 : SAVE_DEBOUNCE_MS);
    }

    // ── Admin-only cross-user visibility ──
    // The server enforces admin access on these endpoints (IsAdminUser); these helpers fail soft
    // — returning an empty array on a 403 or any transient error — so a non-admin or a hiccup can
    // never throw into the page render path.

    /**
     * Fetches the list of users who have hidden content, for the admin user-filter dropdown.
     * Admin-only server-side. Returns an array on success (possibly empty), or `null` on any
     * error so callers can distinguish a genuine empty list from a transient failure and avoid
     * caching a bad result.
     * @returns {Promise<Array<{userId: string, userName: string, count: number}>|null>}
     */
    async function fetchHiddenContentUsers() {
        const token=lease(JE), api=token.api;
        try {
            const res = await withTimeout(api.ajax({
                type: 'GET',
                url: api.getUrl('/JellyfinEnhanced/admin/hidden-content-users'),
                dataType: 'json'
            }));
            return token.current() ? decodeUsers(res) : null;
        } catch (e) {
            if (e instanceof Object && 'status' in e && e.status === 403) console.warn('🪼 Jellyfin Enhanced: Hidden Content admin user-list denied (not an admin).');
            return null;
        }
    }

    /**
     * Fetches another user's hidden items (admin-only) normalised to the same shape that
     * {@link getAllHiddenItems} produces (camelCase fields plus a `_key`). Returns an array on
     * success (possibly empty), or `null` on any error so callers can show an error state instead
     * of an empty grid. Read-only — callers must not attempt to persist these items.
     * @param {string} targetUserId Jellyfin user ID in N format (no dashes).
     * @returns {Promise<Array<Object>|null>}
     */
    async function fetchUserHiddenItemsForAdmin(targetUserId: string) {
        const token=lease(JE), api=token.api;
        if (!targetUserId) return [];
        try {
            const res = await withTimeout(api.ajax({
                type: 'GET',
                url: api.getUrl(`/JellyfinEnhanced/admin/hidden-content/${targetUserId}`),
                dataType: 'json'
            }));
            // The server returns PascalCase ({ Items, Settings }); reuse the shared converter so the
            // items match locally-loaded ones (toCamelCase is idempotent and recurses into Items).
            if (!token.current()) return null;
            const hc = withPlainNames(decodeDocument(record(res).hiddenContent));
            const items = hc.items;
            return Object.entries(items).map(([key, item]) => ({ ...item, _key: key }));
        } catch (e) {
            if (e instanceof Object && 'status' in e && e.status === 403) console.warn('🪼 Jellyfin Enhanced: Hidden Content admin read denied (not an admin).');
            return null;
        }
    }

    /**
     * Admin-only: unhides items from another user's hidden content (admin editing).
     * Server enforces admin access. Fails soft (returns false) so a denied/transient error never
     * throws into the UI.
     * @param {string} targetUserId Jellyfin user ID in N format (no dashes).
     * @param {string[]} keys Keys (item._key) of the items to unhide for that user.
     * @returns {Promise<boolean>} true on success.
     */
    async function adminUnhideForUser(targetUserId: string, keys: string[]) {
        if (!targetUserId || !Array.isArray(keys) || keys.length === 0) return false;
        const api=lease(JE).api;
        try {
            await withTimeout(api.ajax({
                type: 'POST',
                url: api.getUrl(`/JellyfinEnhanced/admin/hidden-content/${targetUserId}/unhide`),
                data: JSON.stringify(keys),
                contentType: 'application/json'
            }));
            return true;
        } catch (e) {
            if (e instanceof Object && 'status' in e && e.status === 403) console.warn('🪼 Jellyfin Enhanced: Hidden Content admin unhide denied (not an admin).');
            return false;
        }
    }

    /**
     * Admin-only: hides items on behalf of another user (admin adding). Server enforces
     * admin + the HiddenContentAdmin toggle. Fails soft (returns false) so a denied/transient error never throws.
     * @param {string} targetUserId Jellyfin user ID in N format (no dashes).
     * @param {Array<Object>} items Hidden-content item objects to add (same shape as getAllHiddenItems).
     * @returns {Promise<number|false>} Count newly added, or false on failure.
     */
    async function adminHideForUser(targetUserId: string, items: HiddenItem[]) {
        if (!targetUserId || !Array.isArray(items) || items.length === 0) return false;
        const api=lease(JE).api;
        try {
            const res = await withTimeout(api.ajax({
                type: 'POST',
                url: api.getUrl(`/JellyfinEnhanced/admin/hidden-content/${targetUserId}/hide`),
                data: JSON.stringify(items),
                contentType: 'application/json'
            }));
            return decodeAdded(res);
        } catch (e) {
            if (e instanceof Object && 'status' in e && e.status === 403) console.warn('🪼 Jellyfin Enhanced: Hidden Content admin hide denied (not an admin / disabled).');
            return false;
        }
    }

    // Direct bypass of JE.saveUserSettings (which swallows errors) so callers can react to failure.
    // Returns the saved list as the session holds it now, so the caller can compare it to current state and decide
    // whether the success acknowledgement still represents the latest local intent. The lists are compared as objects:
    // every edit makes new ones of what it changes, so what is untouched is one look per entry. Only the request needs
    // the list as text (with 2,000 hidden about 20 ms on a phone).
    // This session's changes are written onto the list as it is stored now, never onto an older copy: it is read again first,
    // unless the server says in a few bytes that it still is the one this session has.
    // A list that changes on and on meanwhile is left to the retries.
    function directSaveHiddenContent() {
        const generation = saveGeneration, asked = lease(JE);
        const save = enqueueWrite(JE, api => saveOnStored(() => saveOnto(api, generation))).catch(async (error: unknown) => { await internal.noteDamage(error, asked); throw error; });
        return JE.live?.wrote(save) ?? save;
    }
    async function saveOnto(api: ReturnType<typeof lease>['api'], generation: number) {
        assertWritable();
        const token = lease(JE), userId = api.getCurrentUserId();
        if (!userId) throw new Error('no current user');
        const held = storedText(), current = held !== null && !!JE.live && await withTimeout(JE.live.unchanged('hiddenContent'));
        const known = current && storedText() === held;
        const read = known ? { body: held, stamp: JE.live?.stamp() } : await withTimeout(readSaved(await withTimeout(api.ajax({
            type: 'GET',
            url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/hidden-content.json?_=${Date.now()}`)
        }))));
        const stored = known ? held : decodeDocument(read.body);
        // Called off while the list was read: what this session holds can be another user's by now.
        if (generation !== saveGeneration) throw new Error('Stale hidden-content write');
        const { merged, saved } = rebaseOnto(stored), before = storedList();
        // Nothing of this session's to write (a change undone before the save ran, say).
        if (sameValue(merged, stored)) return saved();
        const answer = await withTimeout(api.ajax({
            type: 'POST',
            url: api.getUrl(`/JellyfinEnhanced/user-settings/${userId}/hidden-content.json`),
            data: JSON.stringify(merged),
            contentType: 'application/json',
            ...read.stamp && { headers: { 'X-JE-Live': read.stamp } }
        }));
        const { stamp } = await withTimeout(readSaved(answer)), written = saved();
        // (Somebody else can be signed in by now: this was not a save of theirs.)
        if (token.current()) JE.live?.saved({ document: 'hiddenContent', written, stamp, onlyHides: onlyHidesMore(before, written) });
        return written;
    }

    // After a successful save, decide whether the server is caught up.
    // - Match: cancel any pending (non-in-flight) retry — server has the latest.
    // - Mismatch: state moved during the await; schedule another save.
    // The retry-timer body explicitly clears RETRY_INFLIGHT before calling this so a same-state mismatch
    // doesn't leave the sentinel stuck; cancelPendingRetry refuses to clear an in-flight retry from another path.
    // `generation` is the saveGeneration captured BEFORE the POST that
    // produced `sent` — a save spanning a user switch must not
    // reschedule itself under the new user (it would serialize the reset
    // store to the incoming user's file).
    function reconcileAfterSave(sent: HiddenDocument, generation: number, identity:ReturnType<typeof lease>) {
        if (generation !== saveGeneration || !identity.current()) return;
        if (sameValue(sent, getHiddenData())) {
            cancelPendingRetry();
        } else {
            debouncedSave();
        }
    }

    // Bounded background retry of a failed flush. Cancelled on a successful save anywhere else so a
    // server-side auto-clear (PlaybackStart consumer, ItemRemoved hook) isn't overwritten by a stale retry.
    const FLUSH_RETRY_DELAYS_MS = [1000, 5000, 15000];
    const RETRY_INFLIGHT = -1; // sentinel: retry timer fired and POST is in flight (handle no longer cancelable)
    let pendingRetryHandle: ReturnType<typeof setTimeout> | null = null;

    function cancelPendingRetry() {
        // Don't unset RETRY_INFLIGHT — the timer body whose POST is in flight needs to manage its own
        // lifecycle. Clearing it here would let a follow-up debouncedSave failure spawn a parallel ladder.
        if (pendingRetryHandle === RETRY_INFLIGHT) return;
        if (pendingRetryHandle != null) clearTimeout(pendingRetryHandle);
        pendingRetryHandle = null;
    }

    function scheduleFlushRetry(attempt: number, generation: number, error: unknown) {
        if (generation !== saveGeneration) return;
        // What is too large stays so: it is not sent again, only with the next change. A damaged list takes no change at all.
        const tooLarge = Object(error).status === 413, damaged = internal.isDamaged();
        if (attempt >= FLUSH_RETRY_DELAYS_MS.length || tooLarge || damaged) {
            console.error('🪼 Jellyfin Enhanced: hidden-content save not possible; local change may be lost on reload');
            // User-visible toast — the bulk-save endpoint is genuinely down at this point.
            try {
                if (typeof JE?.toast === 'function' && !damaged) { // (That has been said.)
                    JE.toast(JE.t(tooLarge ? 'save_too_large' : 'hidden_content_not_saved_yet'), 5000, { failed: true });
                }
            } catch (_) { /* toast helper unavailable, console.error above is best-effort */ }
            pendingRetryHandle = null;
            ended(generation, Object(error));
            return;
        }
        if (generation !== saveGeneration) return; // save chain belongs to a previous user
        const identity=lease(JE);
        pendingRetryHandle = setTimeout(async () => {
            if (generation !== saveGeneration || !identity.current()) {pendingRetryHandle=null;ended(generation);return;} // user switched since scheduling
            pendingRetryHandle = RETRY_INFLIGHT; // mark in-flight so a concurrent debouncedSave failure doesn't spawn a parallel ladder
            try {
                const sent = await directSaveHiddenContent();
                // Retry succeeded — clear the in-flight sentinel BEFORE reconcile so a state-mismatch
                // reschedule via debouncedSave doesn't leave the sentinel stuck (cancelPendingRetry from
                // other code paths intentionally refuses to clear RETRY_INFLIGHT).
                if (generation === saveGeneration && pendingRetryHandle === RETRY_INFLIGHT) pendingRetryHandle = null;
                reconcileAfterSave(sent, generation, identity);
            } catch (err) {
                console.warn(`🪼 Jellyfin Enhanced: hidden-content save retry ${attempt + 1} failed`, err);
                if(identity.current())scheduleFlushRetry(attempt + 1, generation, err);else pendingRetryHandle=null;
            } finally {
                ended(generation);
            }
        }, FLUSH_RETRY_DELAYS_MS[attempt]);
    }

    // Flush pending debouncedSave so a following server-direct write sees the latest local state.
    // On failure: re-throw so the caller aborts, AND start a bounded background retry so the local mutation isn't lost.
    async function flushPendingSave() {
        if (!saveTimeout) { await pendingWrites(JE); return; }
        clearTimeout(saveTimeout);
        saveTimeout = null;
        const identity=lease(JE), generation = saveGeneration;
        try {
            const sent = await directSaveHiddenContent();
            reconcileAfterSave(sent, generation, identity);
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: flushPendingSave failed; scheduling background retry', e);
            if (identity.current() && pendingRetryHandle == null) scheduleFlushRetry(0, generation, e);
            throw e;
        } finally {
            ended(generation);
        }
    }

    // Cancel pending retries on tab teardown so a stale snapshot can't overwrite server state after navigation.
    // Only pagehide — visibilitychange fires on backgrounded tabs the user may return to within the retry window.
    // Only the document's own (its target is the document): jellyfin-web dispatches a bubbling `pagehide` on each view it
    // leaves, and a back/forward-cache hide (persisted) may be shown again with the retry still due.
    try {
        window.addEventListener('pagehide', event => {
            if ((event.target === window || event.target === document) && !event.persisted) cancelPendingRetry();
        });
    } catch (_) { /* non-browser env, harmless */ }

    // Invalidate every scheduled save/retry on a user switch, and as soon as a
    // sign-out waits no longer (the generation guard in the timer bodies covers
    // the in-flight sentinel this cancellation cannot reach).
    function callOff() {
        saveGeneration++;
        if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
        if (burst) { clearTimeout(burst); burst = null; }
        cancelPendingRetry();
        pendingRetryHandle = null;
        over = undefined;
    }
    host.JellyfinEnhanced.session?.onUserChange('hidden-content-save', callOff);

    Object.assign(internal, {
        debouncedSave,
        flushPendingSave,
        fetchHiddenContentUsers,
        fetchUserHiddenItemsForAdmin,
        adminUnhideForUser,
        adminHideForUser,
    });

})(host.JellyfinEnhanced);
