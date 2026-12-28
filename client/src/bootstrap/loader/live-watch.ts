/** How an open page learns that something changed, without asking again and again (docs/rewrite/live.md). */
import { isNewer, isNext, readStamp, stampText, type Stamp } from './live-stamp';

/** Between two looks nobody asked for (a page change, a tab shown). With a socket that reaches the page, far less often. */
const LOOK_PAUSE_MS = 10_000;
const LOOK_PAUSE_CONNECTED_MS = 5 * 60_000;
/** The look of a page shown to somebody that no socket reaches. */
const SLOW_LOOK_MS = 60_000;
/** Pages hear of an administrator's change at the same moment: they ask spread over this time. */
const SPREAD_MS = 1500;
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;

/** The browser and Jellyfin's client, as this needs them; tests bring their own. */
export interface LiveSurroundings {
    now(): number;
    random(): number;
    /** Runs `callback` after `ms`; returns what cancels it. */
    after(ms: number, callback: () => void): () => void;
    visible(): boolean;
    /** Whether the socket Jellyfin keeps to its server is open. */
    connected(): boolean;
    /** Who is signed in here, and where; '' for nobody. */
    session(): string;
    /** Ask the server for this user's stamp. */
    look(): Promise<unknown>;
    /** Tell the other tabs of this browser. */
    relay(message: { session: string; stamp: string }): void;
}

export interface LiveTarget {
    /** Fetch and take over what is there now. Resolves with the stamp of what the page shows then; null: not this time. */
    refresh(): Promise<string | null>;
    /** The server runs another build than this page. */
    otherBuild(build: string): void;
}

export function createLiveWatch(around: LiveSurroundings, target: LiveTarget) {
    /** What the page shows; null until it has started. */
    let shown: Stamp | null = null;
    /** The newest stamp heard of. */
    let latest: Stamp | null = null;
    let latestText = '';
    /** Whose it is: the counts of two users say nothing about each other. */
    let latestFor = '';
    let lastHeard = -Infinity;
    let lookDue = false;
    let looking = false;
    let refreshing = false;
    let failures = 0;
    let cancelRefresh: (() => void) | null = null;
    let lookedFor = '';
    let slowLook: (() => void) | null = null;
    let lookAgain: (() => void) | null = null;
    let looksFailed = 0;

    const retryPause = (failed: number): number => Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** failed);
    const behind = (): boolean => !!shown && !!latest && (isNewer(latest.config, shown.config) || isNewer(latest.user, shown.user));

    function plan(ms: number): void {
        // A burst of changes does not put off the refresh that is already on its way.
        if (cancelRefresh && ms > 0) return;
        cancelRefresh?.();
        cancelRefresh = around.after(ms, () => { cancelRefresh = null; void refresh(); });
    }

    async function refresh(): Promise<void> {
        if (!behind()) return;
        // It can be the one of the user before, whose end says nothing about this one.
        if (refreshing) { plan(RETRY_MS); return; }
        refreshing = true;
        const session = around.session(), heard = latest;
        const done = await target.refresh().catch(() => null);
        refreshing = false;
        if (session !== around.session()) return; // The switch takes over everything itself.
        const now = readStamp(done);
        if (now) {
            shown = now;
            failures = 0;
            // The server's own answer ends the matter. What was heard before can have been meant for somebody else:
            // Jellyfin's session of this device keeps the user before for a moment.
            if (latest === heard) { latest = now; latestText = done ?? ''; latestFor = session; }
        }
        else failures++;
        if (behind()) plan(now ? 0 : retryPause(failures - 1));
    }

    /** A stamp straight from the server, or from a tab that has it from there. */
    function learn(text: unknown, relayed = false): void {
        const stamp = readStamp(text);
        if (!stamp || typeof text !== 'string') return;
        lastHeard = around.now();
        const session = around.session();
        if (latest && !isNewer(stamp.config, latest.config) && latestFor === session && !isNewer(stamp.user, latest.user) && stamp.build === latest.build) return;
        latest = stamp;
        latestText = text;
        latestFor = session;
        if (!relayed) around.relay({ session, stamp: text });
        if (!shown) return;
        if (stamp.build !== shown.build) target.otherBuild(stamp.build);
        // The user's own change is waited for by nobody else; an administrator's by everybody at once.
        if (behind()) plan(isNewer(stamp.user, shown.user) ? 0 : around.random() * SPREAD_MS);
    }

    async function look(): Promise<void> {
        if (!shown || looking || !around.session()) { lookDue = true; return; }
        looking = true;
        lookDue = false;
        lastHeard = around.now();
        lookAgain?.();
        lookAgain = null;
        try {
            learn(await around.look());
            looksFailed = 0;
        } catch {
            // Jellyfin takes connections before it answers: the page that hurried to look after a restart would not hear of it.
            lookAgain = around.after(retryPause(looksFailed++), () => { void look(); });
        } finally { looking = false; }
        // What gave a reason to look meanwhile can be newer than this answer.
        if (lookDue) void look();
    }

    /** Something happened that is a good moment to look; not each time. */
    function occasion(): void {
        if (around.now() - lastHeard >= (around.connected() ? LOOK_PAUSE_CONNECTED_MS : LOOK_PAUSE_MS)) void look();
    }

    function keepLooking(): void {
        slowLook = around.after(SLOW_LOOK_MS, () => {
            if (around.visible() && !around.connected()) void look();
            keepLooking();
        });
    }

    return {
        /** The page shows what the answer with this stamp said (null: it had to start without one). */
        start(stamp: string | null, build: string): void {
            const now = readStamp(stamp);
            shown = { config: now?.config ?? '', user: now?.user ?? '', build };
            if (!latest) { latest = now; latestFor = around.session(); }
            if (latest && latest.build !== build) target.otherBuild(latest.build);
            if (behind()) plan(0);
            else if (lookDue || !now) void look();
            if (!slowLook) keepLooking();
        },
        /** A user switch has put everything in place that this stamp stands for. */
        switched(stamp: string | null): void {
            const now = readStamp(stamp);
            if (!shown) return;
            shown = { build: shown.build, config: now?.config ?? '', user: now?.user ?? '' };
            const heard = latest, session = around.session(), own = latestFor === session;
            latest = now;
            latestFor = session;
            failures = 0;
            if (!now) { void look(); return; }
            // What changed while the switch was loading is not in its answer. The user part counts for that user only.
            if (heard) latest = {
                build: heard.build, config: isNewer(heard.config, now.config) ? heard.config : now.config,
                user: own && isNewer(heard.user, now.user) ? heard.user : now.user
            };
            if (behind()) plan(0);
        },
        learn: (stamp: unknown): void => { learn(stamp); },
        /** From another tab: the configuration is everybody's, the rest only the same user's. */
        relayed(message: { session: string; stamp: string }): void {
            if (message.session === around.session()) learn(message.stamp, true);
            else if (shown) occasion();
        },
        /** What an answer carried can be an old one from the browser's cache, so it is only a reason to look. */
        carried(text: string | null): void {
            const stamp = readStamp(text);
            if (!text || !stamp || !shown || text === lookedFor || text === latestText) return;
            if (stamp.build === shown.build && !isNewer(stamp.config, latest?.config ?? shown.config) && !isNewer(stamp.user, latest?.user ?? shown.user)) {
                lastHeard = around.now();
                return;
            }
            lookedFor = text;
            void look();
        },
        /**
         * What the answer to a save of this page carried; the page shows what that wrote. When it is the only change of the
         * user's own data since, the page is up to date with it. Else it is news as any other.
         */
        own(text: string | null): boolean {
            const stamp = readStamp(text);
            if (!shown || !stamp || !text || stamp.build !== shown.build || !isNext(stamp.user, shown.user)) { learn(text); return false; }
            shown = { ...shown, user: stamp.user };
            learn(text);
            if (!behind()) { cancelRefresh?.(); cancelRefresh = null; }
            return true;
        },
        /** Whether the page shows the user's own data as this stamp has it. */
        shows: (text: unknown): boolean => { const stamp = readStamp(text); return !!shown && !!stamp && !behind() && stamp.user === shown.user; },
        /** The stamp of what the page shows. */
        shown: (): string | null => shown && stampText(shown),
        /** The connection is back: what was said meanwhile was not heard. The first one, as the page starts, is no news. */
        reconnected: (): void => { if (shown) void look(); },
        occasion,
        /** Whether something newer is known than what the page shows. */
        behind,
        stop(): void { cancelRefresh?.(); slowLook?.(); lookAgain?.(); slowLook = null; cancelRefresh = null; lookAgain = null; }
    };
}
