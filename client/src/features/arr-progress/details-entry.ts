import { createDetails } from './details';
import { arrProgressCore, arrProgressHost } from './host';

/** Publishes the details surface; styles-entry.ts starts it. */
const dependencies = arrProgressHost();
const { JE, ctx } = dependencies;
const core = arrProgressCore(ctx);
const surface = createDetails(dependencies, core);

const lifetime = new AbortController();
JE.core?.lifecycle?.register('arr-progress-views').track(lifetime);
for (const type of ['viewbeforeshow', 'viewshow']) document.addEventListener(type, surface.bindView, { capture: true, signal: lifetime.signal });

core.onOff('details', off => {
    if (off.ring) surface.details.clear();
    if (off.arrival) ctx.own.arrProgressArrival?.drop();
    if (off.ring && off.arrival) surface.end();
});
// As the cards: the surface starts again once the incoming user's settings have loaded.
JE.session?.onUserChange('arr-progress-details', surface.end);

ctx.own.arrProgressDetails = surface.details;
ctx.own.initializeArrProgressDetails = surface.initialize;
