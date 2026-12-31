import { createProgressApi } from './api';
import { createGates } from './gates';
import { arrProgressHost } from './host';
import { libraryId, norm } from './ids';
import { createRevPoller } from './rev-poller';
import { createRing } from './ring';
import { createSessionGuard } from './session-guard';
import type { CoreTiming } from './types';

/** Publishes `JE.arrProgress`: the gates, the calls, the `rev` poller and the ring the group's surfaces share. */
const { JE, ctx } = arrProgressHost();

const timing: CoreTiming = {
    request: 15000, fallbackNext: 30000, minNext: 2000, maxNext: 300000,
    revRetry: [5000, 15000, 60000], hurryNext: 3000, hurryFor: 60000,
};
const gates = createGates(JE);
const guard = createSessionGuard(JE);
const api = createProgressApi({ JE, timing, gates, guard, noteRev: rev => poller.noteRev(rev) });
const poller = createRevPoller({ timing, gates, guard, fetchRev: api.fetchRev });
const ring = createRing((key, params) => JE.t?.(key, params) ?? key);

/** Forgets everything kept for the signed-in user. */
function reset(): void {
    guard.reset();
    gates.reset();
    poller.reset();
}

const lifetime = new AbortController();
JE.core?.lifecycle?.register('arr-progress-core').track(lifetime);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poller.onVisible(); }, { signal: lifetime.signal });
JE.session?.onUserChange('arr-progress-core', reset);

ctx.own.arrProgress = {
    timing, norm, libraryId,
    isAdmin: gates.isAdmin, ringOn: gates.ringOn, arrivalOn: gates.arrivalOn, active: gates.active, onOff: gates.onOff, markOff: gates.markOff, follow: gates.follow,
    responseGuard: guard.responseGuard,
    ...api,
    nextMs: poller.nextMs, watchRev: poller.watchRev, kickRev: poller.kickRev, hurry: poller.hurry, readRev: poller.readRev, lastRev: poller.lastRev, changes: poller.changes,
    ...ring,
    reset,
};
