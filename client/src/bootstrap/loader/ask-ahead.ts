/** As long as an answer asked for ahead is good (bootstrap-client.ts gives its own as long). */
const KEEP_MS = 10000;
const FIRST_QUESTION = '/System/Info/Public';

/**
 * Before Jellyfin draws anything it checks the server it knows from last time: it waits 100 ms, asks which server that is, then whether the sign-in
 * still holds, then who that is, each after the answer to the one before. JE knows all three questions as it starts, long before the first. It asks them then, at
 * once, and when Jellyfin asks one of them, of the same address and with the same sign-in, gives it the server's answer, if that is a good one and the
 * sign-in is still the one this browser has saved: another tab may have signed out since. In every other case Jellyfin asks the server itself.
 * @param onlyAddress Jellyfin waits so that another address of this server may answer first, and there is none.
 * @returns The answer to the last one, for JE.
 */
export function askAhead(base: string, userId: string, token: string, onlyAddress: boolean): Promise<Response> {
    const { fetch: ask, setTimeout: wait } = window, since = Date.now();
    const headers = { Accept: 'application/json', Authorization: `MediaBrowser Token="${encodeURIComponent(token)}"` };
    const answers = new Map([FIRST_QUESTION, '/System/Info', `/Users/${userId}`].map(path => [base + path, ask(base + path, { headers })]));
    answers.forEach(answer => { answer.catch(() => { /* Then Jellyfin asks. */ }); });
    const user = answers.get(`${base}/Users/${userId}`)!.then(answer => answer.clone());
    const give: typeof ask = (input, init) => {
        const url = String(input), answer = answers.get(url), asks = (): Promise<Response> => ask.call(window, input, init);
        // Which server this is, more than one part of Jellyfin wants to know, and anybody may.
        const open = url.endsWith(FIRST_QUESTION);
        // A phone that slept meanwhile runs the timer below late.
        if (!answer || Date.now() - since > KEEP_MS || (init?.method ?? 'GET') !== 'GET'
            || !(open || [new Headers(init?.headers).get('Authorization'), localStorage.getItem('jellyfin_credentials')].every(has => has?.includes(token)))) return asks();
        if (!open) answers.delete(url);
        // A proxy may send a web page of its own with success. Jellyfin forgets the sign-in over an answer it cannot read.
        return answer.then(good => (good.ok && good.headers.get('Content-Type')?.includes('json') ? good.clone() : asks()), asks);
    };
    const start = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => {
        if (ms === 100 && String(run).includes(FIRST_QUESTION)) { ms = 0; if (window.setTimeout === start) window.setTimeout = wait; }
        return wait(run, ms, ...rest);
    }) as typeof wait;
    window.fetch = give;
    if (onlyAddress) window.setTimeout = start;
    wait(() => {
        answers.clear();
        if (window.fetch === give) window.fetch = ask;
        if (window.setTimeout === start) window.setTimeout = wait;
    }, KEEP_MS);
    return user;
}
