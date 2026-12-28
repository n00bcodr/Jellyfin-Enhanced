/** `JE.live`: keeps an open page what a fresh one would be (docs/rewrite/live.md). The pieces are wired to the browser here. */
import type { BootstrapResponse } from '../../contracts/generated';
import { createLiveFeatures } from '../../core/live';
import { liveChannel, onSocket, socketOpen, type LiveChannel } from '../../host/live-host';
import { onHostLanguage } from '../../host/language-host';
import { client, optionalClient, read, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import type { BootstrapClient } from './bootstrap-client';
import type { ConfigLoader } from './config-loader';
import type { ComponentGroupsRuntime } from './group-triggers';
import { currentUserId, type IdentityScope } from './identity';
import { createKeptAnswers } from './kept-answers';
import { keptFor } from './kept-note';
import { isRecord } from './keys';
import { createLiveUpdate, type WordsChange } from './live-update';
import { readStamp } from './live-stamp';
import { createLiveWatch } from './live-watch';
import { after, browserPage, createPageUpdate, pageInUse, UNKNOWN_BUILD, visible } from './page-update';
import { getScriptVersion, isDevMode, useOtherAddresses } from './script-tag';
import { buildUserConfigFromBootstrap } from './user-config';

/** How often a feature that was busy is asked again, besides at every page change. */
const BUSY_MS = 3000;

export interface LiveLoaderDependencies {
    JE: LoaderNamespace; contracts: BootstrapClient; config: ConfigLoader; groups: ComponentGroupsRuntime; identity: IdentityScope;
    updateWords(change: WordsChange): Promise<boolean>;
}

export function createLiveLoader({ JE, contracts, config, groups, identity, updateWords }: LiveLoaderDependencies) {
    const features = createLiveFeatures((name, error) => { console.error(`🪼 Jellyfin Enhanced: ${name} could not take over a change:`, error); });
    let saves = 0, saving = 0;
    let settled: (() => void)[] = [];
    let started = false;
    /** Whose answer this page started with. */
    let answeredFor = '';
    let channel: LiveChannel | null = null;
    let busy: (() => void) | null = null;
    const listening = new AbortController();

    const kept = createKeptAnswers(JE);
    const update = createLiveUpdate({
        JE, features, updateWords, kept,
        applyConfig: config.applyAnswer,
        readDocuments: answer => buildUserConfigFromBootstrap(answer.UserSettings),
        startNew: groups.takeOver
    });
    const page = createPageUpdate(browserPage(leaving => saving > 0 || pageInUse(leaving), () => { listening.abort(); }));
    const otherBuild = (build: string): void => { if (!isDevMode()) page.otherBuild(build); };
    const session = (): string => {
        const api = optionalClient();
        const user = api ? currentUserId(api) : null;
        return api && user ? `${api.getUrl('/')}|${user}` : '';
    };

    /** Features that were busy are asked again until none is. */
    function askAgain(): void {
        features.retry();
        busy?.();
        busy = features.waiting() ? after(BUSY_MS, askAgain) : null;
    }

    const ask = (path: string, dataType: 'json' | 'text'): Promise<unknown> => read(`${path}?_=${Date.now()}`, undefined, dataType);
    const notKnown = (error: unknown): null => { if (isRecord(error) && error.status === 404) return null; throw error; };
    async function look(): Promise<unknown> {
        const stamp = () => ask('/JellyfinEnhanced/live', 'text').catch(notKnown);
        const said = await stamp();
        if (said !== null) return said;
        // While Jellyfin starts again a proxy may answer in its place that there is nothing here. Only once Jellyfin itself
        // answers does that mean that it has gone back to a version that knows nothing of this, or runs without the plugin.
        const info = await ask('/System/Info/Public', 'json');
        if (!isRecord(info) || typeof info.Version !== 'string') throw new Error('No answer from Jellyfin');
        const again = await stamp();
        if (again === null) {
            useOtherAddresses();
            otherBuild(UNKNOWN_BUILD);
        }
        return again;
    }

    const watch = createLiveWatch({
        now: () => Date.now(), random: Math.random, after, visible, connected: socketOpen, session, look,
        relay: message => { channel?.send(message); }
    }, {
        otherBuild,
        async refresh() {
            for (;;) {
                if (saving) await new Promise<void>(resolve => { settled.push(resolve); });
                // What was heard of was a save of this page, which shows it already.
                if (!watch.behind()) return watch.shown();
                const api = client(), user = currentUserId(api), key = identity.key(api), before = saves;
                if (!user) return null;
                const answer = await contracts.fetchBootstrap(user);
                if (key !== identity.key(client())) return null;
                // An answer from before a save that is stored by now, or on its way, would take that change back.
                if (saves !== before) continue;
                // (What the start was answered in advance and nobody took yet is from before, too.)
                contracts.clearPrefetched();
                keptFor(JE.live!, answer.Live.Kept);
                // Before anybody takes the answer over: a change heard of before an update can be fetched after it.
                const build = readStamp(answer.Live.Stamp)?.build;
                if (build && build !== String(getScriptVersion())) otherBuild(build);
                await update.take(answer);
                askAgain();
                // The user's settings, which this page has, could not be read this time: it is asked again.
                return !answer.UserSettings.SettingsRevision && JE.userConfig.settingsRevision ? null : answer.Live.Stamp;
            }
        }
    });

    JE.live = {
        feature: features.feature,
        switched: features.switched,
        wrote(save) {
            saves++;
            saving++;
            const done = (): void => {
                saves++;
                if (--saving) return;
                const waiting = settled;
                settled = [];
                for (const resolve of waiting) resolve();
            };
            save.then(done, done);
            return save;
        },
        async unchanged(document) {
            if (watch.behind() || !update.has(document)) return false;
            const whose = session(), said = await ask('/JellyfinEnhanced/live', 'text').catch(() => null);
            if (whose !== session()) return false;
            watch.learn(said);
            return watch.shows(said);
        },
        stamp: watch.shown,
        saved({ document, written, stamp, onlyHides }) {
            if (!watch.own(stamp)) return;
            contracts.clearPrefetched();
            update.wrote(document, written);
            if (document === 'hiddenContent') kept.hidden(written, onlyHides);
        },
        savedSettings(stamp) {
            const alone = watch.own(stamp);
            if (alone) contracts.clearPrefetched();
            return alone;
        },
        changed: settings => update.changed(settings).then(askAgain),
        seen: watch.carried,
        redrawDetails: kept.redrawDetails,
        kept: { owner: '', since: 0 }
    };

    return {
        /** Ends as the page goes: nothing is asked for any more. */
        signal: listening.signal,
        awaited: kept.awaited,
        /** The answer this page starts with is there, before anything of it is used. */
        answered(answer: BootstrapResponse): void {
            answeredFor = session();
            kept.started(answer);
        },
        /** As soon as Jellyfin's client is there: what its socket and the other tabs say from now on counts. (Again with each try to start.) */
        listen(): void {
            channel ??= liveChannel(watch.relayed);
            onSocket(message => { watch.learn(message); }, watch.reconnected);
        },
        /** The page has started with this answer (null: without one). Meanwhile another user can have come: then it is not theirs. */
        start(first: BootstrapResponse | null): void {
            if (started) return;
            started = true;
            const answer = answeredFor === session() ? first : null;
            update.remember(answer);
            onHostLanguage(() => { void JE.live?.changed(new Set(['displayLanguage'])); });
            const save = JE.saveUserSettings;
            JE.saveUserSettings = (...args) => JE.live?.wrote(save.apply(JE, args)) ?? save.apply(JE, args);
            document.addEventListener('visibilitychange', () => {
                page.visibilityChanged();
                if (visible()) watch.occasion();
            }, { signal: listening.signal });
            window.addEventListener('online', watch.reconnected, { signal: listening.signal });
            JE.core.navigation?.onNavigate?.(() => {
                page.navigated();
                kept.left();
                onSocket(message => { watch.learn(message); }, watch.reconnected);
                watch.occasion();
                if (busy) askAgain();
            });
            watch.start(answer?.Live.Stamp ?? null, String(getScriptVersion()));
        },
        leaving: update.leaving,
        /** Whether the server is known to run another build than this page: a script asked for now would have the page load itself again at once. */
        outdated: page.due,
        async arrived(answer: BootstrapResponse | null): Promise<void> {
            watch.switched(answer?.Live.Stamp ?? null);
            await update.arrived(answer);
            askAgain();
        }
    };
}
export type LiveLoader = ReturnType<typeof createLiveLoader>;
