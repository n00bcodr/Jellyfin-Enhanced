import type { PageModules } from './modules';
import { asObject } from '../domain/config';
import { requestFailureWithBody } from '../domain/http';
import { testedWith } from './connections';
import { asHtml, closestTo, needControl, needHtml, release } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ProbesDeps = Pick<PageModules, 'context' | 'arrTests' | 'connections' | 'gatedHelp'>;

export function createProbes(m: ProbesDeps) {
    const { ApiClient, Dashboard } = m.context;

            const testJellyseerrBtn = needControl(document.getElementById('testJellyseerrBtn'));

            const jellyseerrStatusIndicator = needHtml(document.getElementById('jellyseerrStatusIndicator'));

            const tmdbStatusIndicator = asHtml(document.getElementById('tmdbStatusIndicator'));

        const marks = new Map<HTMLElement | null, () => boolean>();
        /** What a test runs with, and whether the boxes still hold that: if not, the mark and the words beside them are cleared. */
        function testOf(service: Parameters<typeof testedWith>[0], mark: HTMLElement | null, words: HTMLElement | null = null) {
            const made = testedWith(service);
            const stillTested = (): boolean => {
                if (marks.get(mark) !== stillTested) return false; // Cleared before, or they belong to a later test.
                if (testedWith(service) === made) return true;
                marks.delete(mark);
                if (mark) mark.textContent = '';
                if (words) words.textContent = '\u00a0';
                return false;
            };
            marks.set(mark, stillTested);
            return { made, stillTested };
        }
        /** A box can get another value without an event too: by Discard, or by a key stored in another tab. */
        function clearOldMarks(): void { for (const stillTested of marks.values()) stillTested(); }

        async function testJellyseerrConnection() : Promise<void> {
            const urls = (needControl(document.querySelector('#jellyseerrUrls')).value || '').split('\n').map(u => u.trim()).filter(Boolean);
            const apiKey = (needControl(document.querySelector('#JellyseerrApiKey')).value || '').trim();

            if (!urls.length || !apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide at least one Seerr URL and an API key to test the connection.' });
                return;
            }

            const _testToken = m.connections.beginConnectionTest();
            const { made, stillTested } = testOf('seerr', jellyseerrStatusIndicator);
            testJellyseerrBtn.disabled = true;
            jellyseerrStatusIndicator.textContent = 'sync';
            jellyseerrStatusIndicator.classList.add('status-check');
            jellyseerrStatusIndicator.style.color = 'var(--primary-accent-color, #00a4dc)';

            let validated = false;
            let lastError = '';
            for (const url of urls) {
                try {
                    const validationUrl = ApiClient.getUrl(`/JellyfinEnhanced/jellyseerr/validate`, {
                        url: url
                    });

                    const res = await ApiClient.ajax({ type: 'GET', url: validationUrl, dataType: 'json', headers: { 'X-Arr-ApiKey': apiKey } });

                    if (asObject(res).ok) {
                        validated = true;
                        break;
                    }
                } catch (e) {
                    console.error(`Seerr validation failed for ${url}:`, e);
                    lastError = m.arrTests.connectionErrorMessage(await requestFailureWithBody(e), 'Seerr', url);
                }
            }

            release(testJellyseerrBtn);
            jellyseerrStatusIndicator.classList.remove('status-check');
            if (!stillTested()) return;

            if (validated) {
                jellyseerrStatusIndicator.textContent = 'check_circle';
                jellyseerrStatusIndicator.style.color = 'var(--je-good-text)';
                try { m.connections.setConnectionTestResult('seerr', made, 'ok', 'Connected', _testToken); } catch (e) { /* cache is best-effort */ }
                m.connections.jeTestAlert({ title: 'Success', message: 'Successfully connected to Seerr!' });
            } else {
                jellyseerrStatusIndicator.textContent = 'error';
                jellyseerrStatusIndicator.style.color = 'var(--je-bad-text)';
                try { m.connections.setConnectionTestResult('seerr', made, 'error', (lastError && lastError.length < 80) ? lastError : 'Connection failed', _testToken); } catch (e) { /* cache is best-effort */ }
                m.connections.jeTestAlert({ title: 'Connection Failed', message: lastError || 'Could not connect to any provided URL.' });
            }
        }

        async function runTmdbTest(event: Event): Promise<void> {
            const apiKey = (needControl(document.querySelector('#TMDB_API_KEY')).value || '').trim();

            if (!apiKey) {
                Dashboard.alert({ title: 'Missing Information', message: 'Please provide a TMDB API key to test the connection.' });
                return;
            }

            const _testToken = m.connections.beginConnectionTest();

            // Determine which status indicator to update based on button context
            const button = closestTo(event, 'button');
            const statusIndicator = asHtml(button?.parentElement?.querySelector('.material-icons') ?? null) ?? needHtml(tmdbStatusIndicator);

            // Disable all test buttons during the test
            const allTestButtons = document.querySelectorAll<HTMLButtonElement>('.testTmdbBtn');
            allTestButtons.forEach(btn => btn.disabled = true);

            statusIndicator.textContent = 'sync';
            statusIndicator.classList.add('status-check');
            statusIndicator.style.color = 'var(--primary-accent-color, #00a4dc)';
            const { made, stillTested } = testOf('tmdb', statusIndicator);

            try {
                // The key goes in a header, out of the logged request line.
                await ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/tmdb/validate'), headers: { 'X-Arr-ApiKey': apiKey } });
                if (!stillTested()) return;

                statusIndicator.textContent = 'check_circle';
                statusIndicator.style.color = 'var(--je-good-text)';
                try { m.connections.setConnectionTestResult('tmdb', made, 'ok', 'API key valid', _testToken); } catch (err) { /* cache is best-effort */ }
                m.connections.jeTestAlert({ title: 'Success', message: 'Successfully connected to TMDB!' });

            } catch (e) {
                console.error('TMDB validation failed:', e);
                const failure = await requestFailureWithBody(e);
                if (!stillTested()) return;
                const status = failure.status;
                // The server says when something else answered in TMDB's place: the key may be fine.
                const answered = failure.body?.code === 'NotTmdb' && typeof failure.body.message === 'string' ? failure.body.message : '';
                const troubled = failure.body?.code === 'TmdbError';
                var errorMessage: string;
                if (status === 401) {
                    errorMessage = 'The API key is invalid. Check that you copied it correctly.';
                } else if (answered) {
                    errorMessage = answered + ' Check the proxy or network of the server; the key was not tested.';
                } else if (troubled) {
                    errorMessage = 'TMDB, or something in front of it, answered with error ' + status + '. Try again later; the key was not tested.';
                } else if (status === 500 || status === 0 || !status) {
                    errorMessage = 'Could not reach TMDB servers. Check your network connection.';
                } else {
                    errorMessage = 'Connection failed (error ' + status + '). Check the key and your network.';
                }

                statusIndicator.textContent = 'error';
                statusIndicator.style.color = 'var(--je-bad-text)';
                try {
                    var shortDetail = status === 401 ? 'API key rejected'
                        : answered ? 'Something else answered'
                        : troubled ? 'TMDB error ' + status
                        : (status === 500 || status === 0 || !status) ? 'Unreachable'
                        : 'Error ' + status;
                    m.connections.setConnectionTestResult('tmdb', made, 'error', shortDetail, _testToken);
                } catch (err) { /* cache is best-effort */ }
                m.connections.jeTestAlert({ title: 'Connection Failed', message: errorMessage });
            } finally {
                allTestButtons.forEach(btn => btn.disabled = false);
                if (statusIndicator) {
                    statusIndicator.classList.remove('status-check');
                }
            }
        }

    /** The dependency gates read the result, so they refresh after every test. */
    async function testTmdbConnection(event: Event): Promise<void> {
        await runTmdbTest(event);
        m.gatedHelp.updateAllDependencies();
    }

    return {
        clearOldMarks,
        testJellyseerrBtn,
        testJellyseerrConnection,
        testOf,
        testTmdbConnection,
    };
}
