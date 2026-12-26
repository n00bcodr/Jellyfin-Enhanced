/** What an origin looks at; the core and the details group hand in their own view of the host. */
export interface OriginHost {
    JE: { session?: { getEpoch?(): number; isCurrent?(epoch: number): boolean } | undefined };
    /** The live ApiClient, read at call time (the host can replace it on sign-in). */
    apiClient(): {
        getCurrentUserId?(): unknown;
        accessToken?(): unknown;
        serverId?: unknown;
        getUrl(path: string): string;
    } | undefined;
}
function text(read: () => unknown): string | null {
    try {
        const value = read();
        return typeof value === 'string' && value ? value : null;
    } catch {
        return null;
    }
}
/**
 * The account and server a piece of work started under. `current()` is false
 * once the session epoch moved or the host's ApiClient now reports another
 * user/server, even if the session has not noticed yet.
 */
export interface Origin { readonly epoch: number | null; current(): boolean }
export function captureOrigin(host: OriginHost): Origin {
    const session = host.JE.session;
    const epoch = session?.getEpoch?.() ?? null;
    const user = () => text(() => host.apiClient()?.getCurrentUserId?.());
    const server = () => text(() => {
        const client = host.apiClient();
        const id = client?.serverId;
        return typeof id === 'function' ? Reflect.apply(id, client, []) : id;
    });
    const startClient = host.apiClient();
    const root = () => text(() => host.apiClient()?.getUrl('/'));
    const token = () => text(() => host.apiClient()?.accessToken?.());
    const startRoot = root();
    const startToken = token();
    const startUser = user();
    const startServer = server();
    return {
        epoch,
        current: () => host.apiClient() === startClient && root() === startRoot && token() === startToken
            && (epoch === null || session?.isCurrent?.(epoch) !== false) && user() === startUser && server() === startServer
    };
}
