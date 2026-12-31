import type { BootstrapResponse } from '../../contracts/generated';
import {
    client, forgetHostUser, read, readBootstrapValidator, type BootstrapValidator, type LoaderClient, type LoaderNamespace
} from '../../host/bootstrap-pages-host';
import { currentUserId, hostAdministrator, sameUser, type IdentityScope } from './identity';
import { scriptRan } from './script-loader';
import { addressOf } from './script-tag';

/**
 * How old a start-up answer may be when it is used: the bootstrap's own parts, and the bootstrap asked for before the
 * sign-in. When the host takes longer to sign in (its server was away, the user stopped at the server list), JE asks again.
 */
const STARTUP_ANSWER_MAX_AGE_MS = 10000;

interface PrefetchedAnswers { userId: string; identity: string; receivedAt: number; parts: Record<string, unknown> }

/** All bootstrap request state. plugin.js is one entry, so exactly one instance exists. */
export function createBootstrapClient(JE: LoaderNamespace, identity: IdentityScope) {
    let contractPromise: Promise<BootstrapValidator> | null = null;
    let prefetched: PrefetchedAnswers | null = null;
    // In-flight/settled request shared by the early check and initialize(), so a
    // page load that is already signed in issues one request.
    let bootstrapPromise: Promise<BootstrapResponse> | null = null;
    /** The session and the user it was asked for. */
    let bootstrapFor = '';
    // The request made for the stored session as the loader starts; the first getBootstrap() takes or drops it.
    let early: { key: string; startedAt: number; answer: Promise<BootstrapResponse> } | null = null;

    /** The validator must load before any bootstrap data reaches the legacy globals. */
    function loadBootstrapContract(api: LoaderClient = client()): Promise<BootstrapValidator> {
        return contractPromise ??= scriptRan(api.getUrl(addressOf('contracts/bootstrap.js')), () => !!readBootstrapValidator()).then(() => {
            const contract = readBootstrapValidator();
            if (contract) return contract;
            contractPromise = null;
            throw new Error('Bootstrap validator unavailable');
        });
    }

    /** Validate against the host's own identity and administrator policy, for this exact session. */
    async function fetchBootstrap(expectedUserId: string): Promise<BootstrapResponse> {
        const api = client();
        const started = identity.key(api);
        const bootstrap = await requestBootstrap(api, expectedUserId);
        if (!sessionUnchanged(api, identity, started)) throw new Error('Bootstrap identity changed');
        return bootstrap;
    }

    async function requestBootstrap(api: LoaderClient, expectedUserId: string): Promise<BootstrapResponse> {
        const askHost = (): Promise<unknown> => typeof api.getCurrentUser === 'function'
            ? api.getCurrentUser()
            : Promise.reject(new Error('Authenticated host user unavailable'));
        const [contract, hostUser, payload] = await Promise.all([
            loadBootstrapContract(api),
            askHost(),
            read(`/JellyfinEnhanced/bootstrap?_=${Date.now()}`, api)
        ]);
        const parse = (user: unknown): BootstrapResponse =>
            contract.parseBootstrap(payload, expectedUserId, hostAdministrator(user, expectedUserId, 'Authenticated host user unavailable'));
        try { return parse(hostUser); }
        catch (error) {
            // The account was made an administrator, or is none any more, since the host asked for it.
            if (!forgetHostUser(api)) throw error;
            return parse(await askHost());
        }
    }

    /**
     * Ask for the stored session's bootstrap before the host has signed in (stored-session.ts). The caller may use the
     * answer only for what is not the user's: which code to download, and the server's own notices.
     */
    function requestEarly(api: LoaderClient): Promise<BootstrapResponse> {
        const answer = requestBootstrap(api, currentUserId(api) ?? '');
        answer.catch(() => { /* Whoever takes it asks again. */ });
        early = { key: identity.key(api), startedAt: Date.now(), answer };
        return answer;
    }

    /** Whether an early answer still waits for the host's sign-in. */
    const awaitsSignIn = (): boolean => early !== null && Date.now() - early.startedAt <= STARTUP_ANSWER_MAX_AGE_MS;

    /** The early answer if it was asked for exactly this session and not too long ago. Taken once; any other session drops it. */
    function takeEarly(key: string): Promise<BootstrapResponse> | null {
        const answer = awaitsSignIn() && early?.key === key ? early.answer : null;
        early = null;
        return answer;
    }

    /** Keep `Prefetched` for the modules that would otherwise request each part right after load. */
    function storePrefetched(bootstrap: BootstrapResponse, userId: string): void {
        prefetched = { userId, identity: identity.key(client()), receivedAt: Date.now(), parts: { ...bootstrap.Prefetched } };
    }

    /**
     * Hand out one prefetched startup answer and forget it. Undefined, so the caller
     * requests the endpoint as before, when it is absent, already taken, for another
     * user or session, or older than `maxAgeMs`.
     */
    JE.takePrefetched = (name, maxAgeMs = STARTUP_ANSWER_MAX_AGE_MS) => {
        if (!prefetched || prefetched.identity !== identity.key(client())) return undefined;
        const value = prefetched.parts[name];
        delete prefetched.parts[name];
        return sameUser(prefetched.userId, currentUserId(client())) && Date.now() - prefetched.receivedAt <= maxAgeMs ? value ?? undefined : undefined;
    };

    /** A failed request is not retained, so the next caller retries once before falling back. */
    function getBootstrap(userId: string): Promise<BootstrapResponse> {
        const key = identity.key(client());
        if (bootstrapPromise && bootstrapFor === key + userId) return bootstrapPromise;
        bootstrapFor = key + userId;
        const answer = takeEarly(key)?.catch(() => fetchBootstrap(userId)) ?? fetchBootstrap(userId);
        const promise: Promise<BootstrapResponse> = answer.then(payload => {
            if (key !== identity.key(client())) throw new Error('Bootstrap identity changed');
            if (!sameUser(payload.UserId, userId)) throw new Error('Bootstrap response is for a different user');
            storePrefetched(payload, userId);
            return payload;
        }).catch((error: unknown) => {
            if (bootstrapPromise === promise) bootstrapPromise = null;
            throw error;
        });
        bootstrapPromise = promise;
        return promise;
    }

    const clearPrefetched = (): void => { prefetched = null; };
    return { loadBootstrapContract, fetchBootstrap, requestEarly, getBootstrap, clearPrefetched, awaitsSignIn };
}
export type BootstrapClient = ReturnType<typeof createBootstrapClient>;

/** True while `client` is still the live host client in the same session. */
export const sessionUnchanged = (api: LoaderClient, identity: IdentityScope, key: string): boolean =>
    api === client() && key === identity.key(api);
