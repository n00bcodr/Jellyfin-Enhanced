/** Jellyfin's socket and the browser's other tabs, for client/src/bootstrap/loader/live.ts. */

/**
 * jellyfin-web 12's client: `subscribe` hears the server's messages by type, over the one socket of its SDK, which connects
 * again by itself and keeps the subscriptions. The SDK is there from the client's creation, its socket from the first subscription.
 */
interface SocketClient {
    subscribe?(types: string[], callback: (message: { Data?: unknown } | undefined) => void): unknown;
    _sdk?: { webSocket?: { socket?: { readyState?: number } | undefined; onStatusChange?(callback: (status: unknown) => void): unknown } };
}
const OPEN = 1;
const socketClient = (): SocketClient | undefined => (window as Window & { ApiClient?: SocketClient }).ApiClient;

export const socketOpen = (): boolean => socketClient()?._sdk?.webSocket?.socket?.readyState === OPEN;

const listening = new WeakSet<object>();
/** Hear the plugin's messages and each new connection of the client there is now; once per client. */
export function onSocket(message: (stamp: unknown) => void, connected: () => void): void {
    const api = socketClient();
    if (!api?.subscribe || listening.has(api)) return;
    listening.add(api);
    try {
        api.subscribe(['KeepAlive'], received => {
            const data = received?.Data;
            if (data && typeof data === 'object' && 'JeLive' in data) message(data.JeLive);
        });
        api._sdk?.webSocket?.onStatusChange?.(status => { if (status === OPEN) connected(); });
    } catch (error) { console.warn('🪼 Jellyfin Enhanced: no messages from the server; changes are looked for now and then:', error); }
}

export interface LiveChannelMessage { session: string; stamp: string }
export interface LiveChannel { send(message: LiveChannelMessage): void }
/** Jellyfin sends each message to one tab of a browser: the tabs tell each other. Null where the browser cannot. */
export function liveChannel(receive: (message: LiveChannelMessage) => void): LiveChannel | null {
    if (typeof BroadcastChannel !== 'function') return null;
    try {
        const channel = new BroadcastChannel('je-live');
        channel.onmessage = event => {
            const data: unknown = event.data;
            if (data && typeof data === 'object' && 'session' in data && 'stamp' in data && typeof data.session === 'string' && typeof data.stamp === 'string')
                receive({ session: data.session, stamp: data.stamp });
        };
        return { send(message) { channel.postMessage(message); } };
    } catch { return null; }
}
