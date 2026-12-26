import { arrSearchHost } from '../host';
import type { ArrSearchRuntime } from '../runtime';
import { createCalls } from './calls';
import { createDialogs } from './dialog';
import { createDom } from './dom';
import { createErrors } from './errors';
import { createFormatters } from './format';
import { createGates } from './gates';
import { routeKey } from './item-id';
import { createOpening } from './opening';
import { createQueue } from './queue';
import { createReports } from './report';

// js/arr/search/arr-search-core.js: what the item menu's Sonarr/Radarr rows and both dialogs share (runtime.ts).
const { JE, ctx, registry } = arrSearchHost();
const gates = createGates(JE);
const calls = createCalls(JE, () => { opening.forgetOpening(); });
const opening = createOpening(JE, gates, calls);
const errors = createErrors(JE);
const reports = createReports(ctx, gates, calls, errors);
const core: ArrSearchRuntime = {
    ...gates, ...calls, ...opening, ...errors, routeKey,
    ...reports,
    ...createFormatters(JE),
    ...createQueue(JE),
    ...createDom(JE),
    ...createDialogs(ctx, gates, reports.toast),
    timing: { pollMs: 10000, maxPolls: 60 },
};
Object.assign(registry, core);
