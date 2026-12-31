import type { PageModules } from './modules';
import type { AlertOptions, ChecklistRowState, ConnectionStatus, ConnectionTestResult } from './types';
import { asControl } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ConnectionsDeps = Pick<PageModules, 'context' | 'misc' | 'whatsNew'>;

const TESTED = { tmdb: ['TMDB_API_KEY'], seerr: ['jellyseerrUrls', 'JellyseerrApiKey'], mdblist: ['mdblistApiKey'] } as const;
/** What a test of the service runs with: what its boxes hold now. */
export const testedWith = (service: keyof typeof TESTED): string => TESTED[service]
    .map(id => (asControl(document.getElementById(id))?.value ?? '').split('\n').map(line => line.trim()).filter(Boolean).join('\n')).join('\n\n');

export function createConnections(m: ConnectionsDeps) {
    const { Dashboard } = m.context;

        // A result outlives the visit in this browser, which others may use too: it is kept without what the service answered,
        // and of the service's address and key only a short fingerprint each, which very many share: it tells the instances
        // and another key apart, and nobody gets an address or a key back from it.
        const PERSISTED_TEST = 'je_conn_test_';
        function fingerprint(text: string) : string {
            let print = 0x811c9dc5;
            for (let i = 0; i < text.length; i++) print = Math.imul(print ^ text.charCodeAt(i), 0x01000193);
            return (print >>> 20).toString(36);
        }
        function persistedTestKey(key: string) : string {
            const colon = key.indexOf(':');
            if (colon < 0) return PERSISTED_TEST + key;
            return `${PERSISTED_TEST}${key.slice(0, colon)}#${fingerprint(key.slice(colon + 1))}`;
        }
        function persistTestResult(key: string, status: ConnectionStatus, at: number, of?: string) : void {
            try { localStorage.setItem(persistedTestKey(key), JSON.stringify({ status, at, of })); } catch { /* persistence is best-effort */ }
        }
        /** Results an older version kept with both: they stay, without them. */
        (function forgetAddresses() : void {
            try {
                for (const stored of Object.keys(localStorage)) {
                    if (!stored.startsWith(PERSISTED_TEST)) continue;
                    const raw = localStorage.getItem(stored) || '';
                    if (!stored.includes(':') && !raw.includes('"detail"')) continue;
                    localStorage.removeItem(stored);
                    let result: Partial<ConnectionTestResult> | null = null;
                    try { result = JSON.parse(raw); } catch { /* not a result: it goes */ }
                    if (result?.status && typeof result.at === 'number') persistTestResult(stored.slice(PERSISTED_TEST.length), result.status, result.at);
                }
            } catch { /* no storage: nothing was kept */ }
        })();

        // ==============================================================
        // Connection-test cache + Integration Health checklist (phase 4).
        // The checklist on Overview is a live health view of every
        // integration the admin has turned on. It renders rows purely
        // from (live config) + (cached test results), so it doesn't
        // hammer external services on every render. TTL keeps results
        // fresh without forcing probes on every click. The "Re-test all"
        // Quick Action clears the cache and re-invokes every test.
        // ==============================================================
        var CONNECTION_TEST_CACHE_TTL_MS = 5 * 60 * 1000;

        var _jeConnectionTestCache = new Map<string, ConnectionTestResult>();

        // Generation counter for the cache. Every clear bumps it; any
        // write that was captured (via beginConnectionTest) at a prior
        // generation is dropped. Closes the race where a user clicks a
        // per-service Test button, then clicks Re-test-all, then the
        // original click's async result resolves and writes a stale
        // ok/error over the fresh result. See design review H2.
        var _jeCacheGeneration = 0;

        /**
         * Capture the current cache generation. Tests call this at START
         * and pass the returned token to setConnectionTestResult. A token
         * older than the current generation means the cache was cleared
         * mid-test and this write is stale — it gets dropped.
         */
        function beginConnectionTest() : number {
            return _jeCacheGeneration;
        }

        // When true, per-service tests skip their own Dashboard.alert
        // success/failure dialog. The Re-test-all Quick Action sets this
        // for the duration of a batch and shows a single aggregate dialog
        // at the end, instead of stacking 8+ modal prompts the admin has
        // to dismiss one by one.
        var _jeSuppressTestAlerts = false;

        /**
         * Dashboard.alert that respects the batch-mode suppression flag.
         * Use inside any per-service test function where a Dashboard.alert
         * is part of the individual-test UX but would spam the admin when
         * the test fires as part of a batch re-test.
         */
        function jeTestAlert(opts: AlertOptions) : void {
            if (_jeSuppressTestAlerts) return;
            try { Dashboard.alert(opts); } catch (e) {
                console.warn('[JE] Dashboard.alert threw:', e);
            }
        }

        /**
         * Write a test result into the cache and refresh the checklist.
         * Safe to call multiple times; last write wins within the same
         * generation. Cache-refresh is guarded against exceptions so a
         * bug in renderChecklist can't cascade and break the actual
         * test flow.
         * @param {string} key  e.g. 'tmdb', 'seerr', 'sonarr:<normalizedUrl>'
         * @param {string} tested What it was tested with: the result counts for this and nothing else.
         * @param {'ok'|'error'} status
         * @param {string} detail short human message shown in the row
         * @param {number} [token] optional generation token from
         *   beginConnectionTest; stale tokens are silently dropped.
         */
        function setConnectionTestResult(key: string, tested: string, status: ConnectionStatus, detail: string, token?: number) : void {
            if (token !== undefined && token !== _jeCacheGeneration) {
                // Stale write from a test that was issued before the last
                // cache clear. Drop it so a fresher (in-flight) test's
                // result isn't overwritten by a stale ok/error.
                return;
            }
            var now = Date.now();
            const of = fingerprint(tested);
            _jeConnectionTestCache.set(key, {
                status: status,
                detail: detail || '',
                at: now,
                of
            });
            // Also persist to localStorage so the checklist can show "Last
            // tested <date>" after a page reload, instead of falling back
            // to "Configured — not yet verified" as if nothing was ever
            // checked. Wrapped in try/catch because localStorage is
            // best-effort (private mode, quota, disabled storage, etc.).
            persistTestResult(key, status, now, of);
            try { m.whatsNew.renderChecklist(); } catch (e) {
                console.warn('[JE] renderChecklist threw after setConnectionTestResult:', e);
            }
        }

        /**
         * Read a previously-persisted test result for a connection key.
         * Returns null if no record, malformed JSON, or storage unavailable.
         * Unlike the in-memory cache there is NO TTL — the persisted entry
         * is meant to outlive page reloads so the admin always sees the
         * date of the most recent verification, however long ago it was.
         */
        function getPersistedTestResult(key: string) : ConnectionTestResult | null {
            var storageKey = persistedTestKey(key);
            try {
                var raw = localStorage.getItem(storageKey);
                if (!raw) return null;
                var rec = JSON.parse(raw);
                if (!rec || typeof rec.at !== 'number' || typeof rec.status !== 'string') {
                    // Self-heal: drop the bad entry so subsequent renders don't keep
                    // re-parsing it and so the row falls cleanly back to "not tested".
                    try { localStorage.removeItem(storageKey); } catch (e) {}
                    return null;
                }
                return { status: rec.status, detail: '', at: rec.at, of: rec.of };
            } catch (e) {
                // Parse error → treat as corrupt and remove.
                try { localStorage.removeItem(storageKey); } catch (rmErr) {}
                return null;
            }
        }

        /**
         * Format a timestamp for the checklist's "Last tested" line:
         *   - same day  → "Last tested 3:45 PM"
         *   - other day → "Last tested Apr 20, 2026"
         */
        function formatLastTested(ts: number) : string {
            var d = new Date(ts);
            var now = new Date();
            if (d.toDateString() === now.toDateString()) {
                return 'Last tested ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            }
            return 'Last tested ' + m.misc.formatDateDMY(d);
        }

        /**
         * Build a checklist row from cached / persisted test data.
         *  - Fresh in-memory hit  → row reflects the live status + detail
         *  - Persisted-only hit   → row keeps the last known state but
         *    swaps the detail line for "Last tested <date>"
         *  - No data, or about something else than `tested`, what the
         *    boxes hold now (a box also changes without an event: Discard,
         *    a key stored in another tab) → row stays 'pending' with the
         *    supplied fallback text
         */
        function checklistRowState(cacheKey: string, tested: string, fallbackDetail: string) : ChecklistRowState {
            const of = fingerprint(tested);
            var live = getConnectionTestResult(cacheKey);
            if (live?.of === of) return { state: live.status, detail: live.detail };
            var persisted = getPersistedTestResult(cacheKey);
            // An older version did not keep what it was about, and showed it all the same, except for TMDB.
            if (persisted && (persisted.of === undefined ? cacheKey !== 'tmdb' : persisted.of === of)) return { state: persisted.status, detail: formatLastTested(persisted.at) };
            return { state: 'pending', detail: fallbackDetail };
        }

        /**
         * Read a test result from the cache. Returns null on miss OR on
         * expiry — callers render the row as "pending" in that case.
         */
        function getConnectionTestResult(key: string) : ConnectionTestResult | null {
            var entry = _jeConnectionTestCache.get(key);
            if (!entry) return null;
            if (Date.now() - entry.at > CONNECTION_TEST_CACHE_TTL_MS) {
                _jeConnectionTestCache.delete(key);
                return null;
            }
            return entry;
        }

        /**
         * Drop every cached result. Used by the Re-test-all Quick Action
         * so rows immediately show "pending" while tests fire.
         */
        function clearConnectionTestCache() : void {
            _jeConnectionTestCache.clear();
            _jeCacheGeneration++;
            // Also drop persisted entries; otherwise checklistRowState falls back
            // to the "Last tested <date>" line and rows stay green/red instead of
            // showing pending while the new tests fire.
            try {
                var doomed = [];
                for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && k.indexOf(PERSISTED_TEST) === 0) doomed.push(k);
                }
                doomed.forEach(function(k) { localStorage.removeItem(k); });
            } catch (e) { /* private mode / quota — best-effort */ }
            try { m.whatsNew.renderChecklist(); } catch (e) {
                console.warn('[JE] renderChecklist threw after clearConnectionTestCache:', e);
            }
        }

        /**
         * Drop the persisted "Last tested <date>" entry for a given service when
         * the inputs that produced that test result change (new TMDB key, new Seerr
         * URL, etc.) — otherwise the checklist would keep claiming the old key
         * worked. Wired up in the load/change handlers for the relevant inputs.
         */
        function invalidatePersistedTest(key: string) : void {
            try { localStorage.removeItem(persistedTestKey(key)); } catch (e) {}
            // Clear in-memory copy too so the row immediately drops to pending.
            _jeConnectionTestCache.delete(key);
            try { m.whatsNew.renderChecklist(); } catch (e) {}
        }

        /**
         * Normalize an arr-instance URL into a cache key fragment.
         * Trim, lowercase, strip trailing slashes so minor differences
         * don't fork the cache.
         */
        function _jeNormalizeArrUrl(url: string) : string {
            return (url || '').trim().toLowerCase().replace(/\/+$/, '');
        }

    return {
        _jeNormalizeArrUrl,
        get _jeSuppressTestAlerts() { return _jeSuppressTestAlerts; },
        set _jeSuppressTestAlerts(value) { _jeSuppressTestAlerts = value; },
        beginConnectionTest,
        checklistRowState,
        clearConnectionTestCache,
        invalidatePersistedTest,
        jeTestAlert,
        setConnectionTestResult,
    };
}
