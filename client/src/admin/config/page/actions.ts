import type { PageModules } from './modules';
import { isAbortError, requestFailureWithBody } from '../domain/http';
import type { WriteScope } from '../domain/write-scope';
import { asObject } from '../domain/config';
import { postSettings } from './settings-post';
import { asControl, asHtml, asInput, needControl, needHtml } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ActionsDeps = Pick<PageModules, 'context' | 'arrTests' | 'connections' | 'displayCards' | 'mediaTagsTab' | 'probes' | 'serviceStatus' | 'whatsNew'>;

export function createActions(m: ActionsDeps) {
    const { ApiClient, Dashboard, JEAdmin } = m.context;

        /** Ask every client to drop its tag caches on its next load (Overview quick action), in the Media Tags tab's turn. */
        async function jeClearClientTagCaches(): Promise<void> {
            const asked = m.mediaTagsTab.jeWriteOrigin();
            // The question comes before the turn: an open dialog would hold every save of the Media Tags tab.
            const yes = await JEAdmin.confirm("Clear all client caches?\n\nAll clients clear their quality and genre tag caches: open pages at once, others when they are opened.");
            if (yes && asked.isCurrent()) await m.mediaTagsTab.jeRunHeldWrite(jeClearClientTagCachesNow);
        }

        async function jeClearClientTagCachesNow(scope: WriteScope) : Promise<void> {
            scope.throwIfStale();
            Dashboard.showLoadingMsg();
            try {
                // Only this setting, so a change being saved at the same time is not put back.
                const answer = await postSettings(ApiClient, { ClearLocalStorageTimestamp: Date.now() });
                scope.throwIfStale();
                if (answer.kind !== 'saved') throw new Error('the server refused the signal');
                Dashboard.hideLoadingMsg();
                Dashboard.alert({
                    title: 'Success',
                    message: 'Cache clear signal sent. Open pages clear their caches at once, others when they are opened.'
                });
            } catch (e) {
                Dashboard.hideLoadingMsg();
                if (isAbortError(e)) throw e;
                console.error('Failed to set cache clear timestamp:', e);
                Dashboard.alert({
                    title: 'Error',
                    message: 'Failed to set cache clear timestamp. Check server logs for details.'
                });
            }
        }

        async function triggerSeerrScanNow() : Promise<void> {
            const urls = (needControl(document.querySelector('#jellyseerrUrls')).value || '').split('\n').map(u => u.trim()).filter(Boolean);
            const apiKey = (needControl(document.querySelector('#JellyseerrApiKey')).value || '').trim();
            const btn = needControl(document.querySelector('#triggerSeerrScanNowBtn'));
            const status = needHtml(document.querySelector('#triggerSeerrScanNowStatus'));

            if (!urls.length || !apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide at least one Seerr URL and an API key in Seerr Connection Setup.' });
                return;
            }

            btn.disabled = true;
            status.textContent = 'sync';
            status.className = 'material-icons status-check';
            status.setAttribute('aria-hidden', 'true');
            status.style.color = 'var(--primary-accent-color, #00a4dc)';

            let triggered = false;
            let lastError = '';
            for (const url of urls) {
                try {
                    const triggerUrl = ApiClient.getUrl('/JellyfinEnhanced/jellyseerr/trigger-recently-added-scan', { url: url });
                    const res = await ApiClient.ajax({ type: 'POST', url: triggerUrl, dataType: 'json', headers: { 'X-Arr-ApiKey': apiKey } });
                    if (asObject(res).ok) {
                        triggered = true;
                        break;
                    }
                } catch (e) {
                    console.error('Seerr scan trigger failed for ' + url + ':', e);
                    lastError = m.arrTests.connectionErrorMessage(await requestFailureWithBody(e), 'Seerr', url);
                }
            }

            btn.disabled = false;
            status.classList.remove('status-check');

            if (triggered) {
                status.textContent = 'check_circle';
                status.style.color = 'var(--je-good-text)';
                Dashboard.alert({ title: 'Scan Triggered', message: 'Triggered "Jellyfin Recently Added Scan" in Seerr' });
            } else {
                status.textContent = 'error';
                status.style.color = 'var(--je-bad-text)';
                Dashboard.alert({ title: 'Trigger Failed', message: lastError || 'Could not trigger a scan against any provided URL.' });
            }
        }

        /**
         * Quick Action: re-test every external-service connection by proxying
         * clicks to the existing per-service test buttons. Preserves the per-
         * button UX (spinners, toasts, status-card updates) without duplicating
         * logic. Does NOT fabricate a cache — Phase 4 layers a real test cache
         * on top.
         *
         * Services invoked:
         *   - TMDB: one `.testTmdbBtn` click (multiple copies exist across tabs
         *     but any one test updates the shared status card)
         *   - Seerr: `#testJellyseerrBtn` when Seerr is enabled + URL + key set
         *   - Sonarr / Radarr: every `.arr-instance-test` inside the instance
         *     lists that has a URL + API key populated
         *
         * Skipping an unconfigured service is intentional — clicking a test
         * button with empty fields would pop a Dashboard.alert per service,
         * which is noisy for a "one-shot retest" action.
         */
        // The button is off while its tests run, so that a second press does not send them all again; for this long at
        // least, for a double click whose tests were answered between its two presses.
        var RETEST_ALL_MIN_MS = 1000;

        // A test that has not answered after this long no longer keeps the button.
        var RETEST_ALL_MAX_WAIT_MS = 25 * 1000;

        function _setRetestAllButtonLabel(btn: HTMLElement, text: string) : void {
            if (!btn) return;
            var labelEl = asHtml(btn.querySelector('.je-quick-action-title'));
            if (labelEl) labelEl.textContent = text;
        }

        const retestAllConnectionsBtn = asControl(document.getElementById('retestAllConnectionsBtn'));

        /**
         * Quick Action: clear every client's tag caches (the same signal as
         * the Media Tags tab's Server section sends).
         */
        var clearTagCachesQuickBtn = asHtml(document.getElementById('clearTagCachesQuickBtn'));

        /**
         * Syncs the "Clear all client tag caches" quick-action button visibility
         * with the server-mode toggle — it's only relevant when server-side cache
         * is disabled.
         */
        function updateClearTagCachesQuickBtnVisibility() : void {
            if (!clearTagCachesQuickBtn || !m.displayCards._jeMediaTagsConfig) return;
            clearTagCachesQuickBtn.style.display = m.displayCards._jeMediaTagsConfig.TagCacheServerMode !== false ? 'none' : '';
        }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        m.probes.testJellyseerrBtn.addEventListener('click', m.probes.testJellyseerrConnection);

        needHtml(document.querySelector('#triggerSeerrScanNowBtn')).addEventListener('click', triggerSeerrScanNow);

        if (retestAllConnectionsBtn) {
            const retestButton = retestAllConnectionsBtn;
            const retestTitle = retestButton.querySelector('.je-quick-action-title');
            const _retestAllOriginalLabel = retestTitle ? retestTitle.textContent ?? '' : 'Re-test all service connections';

            retestAllConnectionsBtn.addEventListener('click', function() {
                // Invalidate the cache up front so every checklist row flips
                // to "pending" immediately; the individual test handlers will
                // repopulate it as they finish.
                try { m.connections.clearConnectionTestCache(); } catch (e) { /* renderChecklist logs */ }

                // Suppress per-test Dashboard.alert dialogs for the duration
                // of this batch — per-service indicators + the Integration
                // Health rows already communicate results.
                m.connections._jeSuppressTestAlerts = true;
                retestAllConnectionsBtn.disabled = true;
                _setRetestAllButtonLabel(retestAllConnectionsBtn, 'Retesting…');

                // One that runs already (MDBList is looked at as the page opens) is none of these.
                const others = new Set(document.querySelectorAll('.status-check'));
                var tested = 0, running = false;
                /** Test a service that is set up. One whose own test is running is left to it. */
                const press = (test: { disabled: boolean; click(): void }) => { if (test.disabled) running = true; else { test.click(); tested++; } };

                // TMDB — only with a key; one click is enough, pages share the same backing key
                var tmdbBtn = asControl(document.querySelector('.testTmdbBtn'));
                if (tmdbBtn && asControl(document.querySelector('#TMDB_API_KEY'))?.value.trim()) press(tmdbBtn);

                // Seerr — only if enabled with a URL + key (otherwise button
                // would show a "missing info" toast, which is noisy for a
                // batch re-test action).
                var seerrEnabled = asInput(document.querySelector('#jellyseerrEnabled'));
                var seerrUrls = asControl(document.querySelector('#jellyseerrUrls'));
                var seerrKey = asControl(document.querySelector('#JellyseerrApiKey'));
                if (seerrEnabled && seerrEnabled.checked
                    && seerrUrls && seerrUrls.value.trim()
                    && seerrKey && seerrKey.value.trim()
                    && m.probes.testJellyseerrBtn) press(m.probes.testJellyseerrBtn);

                // Sonarr / Radarr — per-instance tests. The per-instance test
                // function itself guards against empty URL/API-key, so we
                // don't need to re-check here; we just skip already-disabled
                // buttons (mid-flight tests).
                var arrBtns = document.querySelectorAll<HTMLButtonElement>('.arr-instance-test');
                arrBtns.forEach(function(btn) {
                    var card = btn.closest('.arr-instance-card');
                    if (!card) return;
                    var urlEl = asControl(card.querySelector('.arr-instance-url'));
                    var keyEl = asControl(card.querySelector('.arr-instance-apikey'));
                    if (!urlEl || !keyEl) return;
                    if (!urlEl.value.trim() || !keyEl.value.trim()) return;
                    press(btn);
                });

                // Always refresh the dashboard dots so the user sees feedback
                // even when no service was re-tested.
                try { m.serviceStatus.updateStatusDashboard(); } catch (e) { /* logged inside */ }

                if (tested === 0) {
                    m.connections._jeSuppressTestAlerts = false;
                    retestButton.disabled = false;
                    _setRetestAllButtonLabel(retestButton, _retestAllOriginalLabel);
                    if (!running) try {
                        Dashboard.alert({
                            title: 'Nothing to re-test',
                            message: 'Enable and configure at least one service (TMDB, Seerr, Sonarr, or Radarr) before running a re-test.'
                        });
                    } catch (e) { /* ignore */ }
                    return;
                }

                // Each test marks its status with `.status-check` as it is pressed and takes the mark away with the answer,
                // good or bad: the button is there again as soon as none of their marks is left.
                const marks = [...document.querySelectorAll('.status-check')].filter(mark => !others.has(mark));
                const batchStartedAt = Date.now();
                const poll = m.context.lifecycle.interval(() => {
                    const elapsed = Date.now() - batchStartedAt;
                    const inFlight = marks.filter(mark => mark.isConnected && mark.classList.contains('status-check')).length;
                    if (elapsed < RETEST_ALL_MIN_MS || (inFlight > 0 && elapsed < RETEST_ALL_MAX_WAIT_MS)) return;
                    if (inFlight > 0) console.warn('[JE] retest-all: giving up on ' + inFlight + ' in-flight test(s) after ' + elapsed + 'ms');
                    clearInterval(poll);
                    m.connections._jeSuppressTestAlerts = false;
                    retestButton.disabled = false;
                    _setRetestAllButtonLabel(retestButton, _retestAllOriginalLabel);
                    m.whatsNew.renderChecklist();
                }, 100);
            });
        }

        if (clearTagCachesQuickBtn) {
            clearTagCachesQuickBtn.addEventListener('click', jeClearClientTagCaches);
        }
    }

    return {
        wire,
        updateClearTagCachesQuickBtnVisibility,
    };
}
