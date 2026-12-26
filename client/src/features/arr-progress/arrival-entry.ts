import { createArrival } from './arrival';
import { arrProgressCore, arrProgressHost } from './host';

/** Publishes the arrival surface; the details surface hands it each read of the page. */
const dependencies = arrProgressHost();
const { JE, ctx } = dependencies;
const surface = createArrival(dependencies, arrProgressCore(ctx));

const stopFollowing = JE.core?.navigation?.onNavigate(surface.navigated);
if (stopFollowing) JE.core?.lifecycle?.register('arr-progress-arrival').track(stopFollowing);
JE.session?.onUserChange('arr-progress-arrival', surface.reset);

ctx.own.arrProgressArrival = surface.arrival;
