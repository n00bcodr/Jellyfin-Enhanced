import type { ArrProgressHost } from './host';

/** One admission rule for asynchronous answers: the same user (session epoch) and no reset since the question. */
export function createSessionGuard(JE: ArrProgressHost) {
    let generation = 0;
    return {
        /** A test of whether an answer asked for now still belongs to the page's session. */
        responseGuard(): () => boolean {
            const asked = generation;
            const epoch = JE.session?.getEpoch();
            return () => asked === generation && (epoch === undefined || JE.session?.isCurrent(epoch) !== false);
        },
        /** Drops every answer still out. */
        reset(): void { generation++; },
    };
}

export type SessionGuard = ReturnType<typeof createSessionGuard>;
