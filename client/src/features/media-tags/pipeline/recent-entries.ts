import { isRecord, type JsonRecord } from './dto';
import { logPrefix, type PipelineFns, type PipelineState } from './state';
import type { TagRuntimeBridge } from './tag-pipeline';

// ── Tags of the last visit ─────────────────────────────────────────
//
// The entries of the cards seen last, so the next page load draws them with the posters and asks for them behind that.
// In localStorage because it answers at once: IndexedDB takes longer than the server while a page starts. One record,
// of the signed-in user on this server, written and read by this module only, with at most RECENT_MAX entries. It is
// read back within RECENT_MAX_AGE_MS, by the same user on the same server, under the same entry schema, admin clear
// stamp and Spoiler Guard strip (the page-load bootstrap says which one is in force): anything else means it was
// allowed under rules that no longer hold, and it is deleted. An entry whose strip can change without that (`confirm`)
// is never kept. Deleted when the user signs out or changes, and when they change Spoiler Guard.

const KEY = 'JellyfinEnhanced-recentTags';
/** The server's entry schema (TagCacheService.CurrentCacheSchemaVersion) the kept entries were written with. */
const ENTRY_SCHEMA = 55;
/** Home's rows and the first screens of a library; about 300 KB of the 5 MB a site may keep. */
const RECENT_MAX = 120;
const RECENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Averages of more reviewed items than this are not kept: the first answer brings them. */
const RECENT_MAX_REVIEWS = 2000;
/** Written once nothing changed for this long, and when the page is left. */
const SAVE_DELAY_MS = 2000;

const isEntry = (value: unknown): value is [string, JsonRecord] => Array.isArray(value) && typeof value[0] === 'string' && isRecord(value[1]);
const isAverage = (value: unknown): value is [string, number] => Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'number';

/**
 * The entries kept from one page load to the next.
 * @param s - The pipeline's shared mutable state (state.ts).
 * @param JE - The tag runtime bridge.
 * @param deps - The other pipeline modules' functions, filled in by createTagPipeline before any of them runs.
 */
export function createRecentEntries(s: PipelineState, JE: TagRuntimeBridge, deps: PipelineFns) {
    /** Entries to keep, oldest first. */
    const recent = new Map<string, JsonRecord>();
    /** `${serverId}:${userId}` whose entries these are; null while nobody's may be kept. */
    let scope: string | null = null;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;

    /** What a kept record must say to be used now. Without a known strip nothing kept may be drawn, or is written. */
    const terms = () => ({ scope, schema: ENTRY_SCHEMA, strip: s.tagStripRevision, stamp: Number(JE.pluginConfig?.ClearLocalStorageTimestamp || 0) });

    /** An entry kept from an earlier visit. */
    const recentEntry = (id: string): JsonRecord | null => recent.get(id) ?? null;

    /** Read this user's entries from the last visit, if there are any that may be used. */
    function loadRecent(): void {
        if (!deps.entriesServed()) {
            dropRecent();
            return;
        }
        const userId = JE.session?.getUserId() || (deps.hasApiClient() ? deps.apiClient().getCurrentUserId() : null);
        if (!userId) return;
        scope = `${JE.session?.getServerId() || ''}:${userId}`;
        // (The older stores beside it, artwork colours and direct-play answers, drop what other users left there.)
        if (JE.tagCacheStore?.available()) JE.tagCacheStore.clearOtherScopes(scope).catch(() => { /* The store said so itself. */ });
        try {
            const text = localStorage.getItem(KEY);
            if (!text) return;
            const kept: unknown = JSON.parse(text);
            const usable = isRecord(kept) && s.tagStripRevision !== null && Object.entries(terms()).every(([name, value]) => kept[name] === value)
                && Date.now() - Number(kept.savedAt) < RECENT_MAX_AGE_MS && Array.isArray(kept.entries);
            if (!usable) {
                localStorage.removeItem(KEY);
                return;
            }
            for (const [id, entry] of (kept.entries as unknown[]).filter(isEntry)) recent.set(id, entry);
            if (typeof kept.reviewRevision === 'string' && Array.isArray(kept.reviews) && s.reviewRatingsRequestedAt === 0) {
                s.reviewRatings = new Map(kept.reviews.filter(isAverage));
                s.reviewRevision = kept.reviewRevision;
            }
        } catch (err) {
            console.warn(`${logPrefix} Could not read the tags of the last visit:`, err);
        }
    }

    /**
     * Keep the entries these items' cards are drawn from; one that is gone, or guarded, is not kept any longer.
     * @param news - Some of them are not what was kept.
     */
    function keepRecent(ids: readonly string[], news: boolean): void {
        for (const id of ids) {
            const known = s.held.get(id);
            recent.delete(id);
            if (known?.entry && !known.confirm) recent.set(id, known.entry);
        }
        for (const id of recent.keys()) {
            if (recent.size <= RECENT_MAX) break;
            recent.delete(id);
        }
        if (!news || !scope) return;
        stopSaving();
        saveTimer = setTimeout(() => { void deps.idleYield().then(saveRecent); }, SAVE_DELAY_MS);
        document.addEventListener('visibilitychange', saveWhenHidden);
    }

    function saveWhenHidden(): void {
        if (document.visibilityState === 'hidden') saveRecent();
    }

    function stopSaving(): void {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
        document.removeEventListener('visibilitychange', saveWhenHidden);
    }

    function deleteKept(): void {
        try { localStorage.removeItem(KEY); } catch { /* Not allowed: then nothing was kept either. */ }
    }

    function saveRecent(): void {
        // Written already, or dropped, while this waited for an idle moment.
        if (!saveTimer) return;
        stopSaving();
        if (!scope || s.tagStripRevision === null) return;
        const reviews = s.reviewRatings && s.reviewRatings.size <= RECENT_MAX_REVIEWS ? [...s.reviewRatings] : null;
        try {
            localStorage.setItem(KEY, JSON.stringify({ ...terms(), savedAt: Date.now(), entries: [...recent], reviews, reviewRevision: reviews ? s.reviewRevision : null }));
        } catch (err) {
            // Full, or not allowed: the next page load asks for everything.
            deleteKept();
            console.warn(`${logPrefix} Could not keep the tags of this visit:`, err);
        }
    }

    /**
     * Forget the kept entries, here and in the browser.
     * @param signedOut - Their user is gone: keep nothing until loadRecent opens the next one's.
     */
    function dropRecent(signedOut = false): void {
        stopSaving();
        recent.clear();
        deleteKept();
        if (signedOut) scope = null;
    }

    return { recentEntry, loadRecent, keepRecent, dropRecent };
}
