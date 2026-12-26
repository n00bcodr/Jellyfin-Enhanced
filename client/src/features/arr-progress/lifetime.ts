import type { ArrProgressHost } from './host';

/** The time a surface runs: what it owns ends with it, also when every feature is torn down. */
export interface Lifetime {
    /** Ends the listeners added with it. */
    readonly signal: AbortSignal;
    /** Runs `dispose` once, when the lifetime ends. */
    own(dispose: (() => void) | undefined): void;
    end(): void;
}

export function startLifetime(JE: ArrProgressHost, name: string): Lifetime {
    const controller = new AbortController();
    const handle = JE.core?.lifecycle?.register(name);
    handle?.track(controller);
    return {
        signal: controller.signal,
        own(dispose) { if (dispose) controller.signal.addEventListener('abort', dispose, { once: true }); },
        end() {
            handle?.teardown();
            controller.abort();
        },
    };
}
