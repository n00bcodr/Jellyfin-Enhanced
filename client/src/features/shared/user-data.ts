/** The part of Jellyfin's client that hears the server's messages. */
interface MessageClient { subscribe?(types: string[], callback: (message: unknown) => void): unknown; getCurrentUserId?(): string | null | undefined }

/**
 * Hears that a title was watched or marked on another device. Jellyfin sends that to one tab of a browser, which passes it on
 * to the tabs where the same user listens under this `name`. Returns what ends it.
 */
export function onUserData(name: string, client: MessageClient, heard: (message: unknown) => void): () => void {
    const user = (): string => client.getCurrentUserId?.() ?? '';
    let tabs: BroadcastChannel | null = null;
    try { tabs = new BroadcastChannel(`je-user-data-${name}`); } catch { /* a browser without: this tab hears what it is told */ }
    if (tabs) tabs.onmessage = ({ data }: MessageEvent<{ user?: unknown; message?: unknown } | null>) => { if (data?.user === user()) heard(data.message); };
    const stop = client.subscribe?.(['UserDataChanged'], message => {
        heard(message);
        tabs?.postMessage({ user: user(), message });
    });
    return () => {
        tabs?.close();
        if (typeof stop === 'function') stop();
    };
}
