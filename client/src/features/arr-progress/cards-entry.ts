import { createCards } from './cards';
import { arrProgressCore, arrProgressHost } from './host';

/** Publishes the cards surface; styles-entry.ts starts it. */
const { JE, ctx } = arrProgressHost();
const core = arrProgressCore(ctx);
const { initialize, ...cards } = createCards(JE, core);

core.onOff('cards', off => { if (off.ring) cards.stop(); });
// The settings still live now are the outgoing user's (or none, after a sign-out): the surface starts again once the
// incoming user's have loaded (je:user-data-loaded, styles-entry.ts).
JE.session?.onUserChange('arr-progress-cards', cards.stop);

ctx.own.arrProgressCards = cards;
ctx.own.initializeArrProgressCards = initialize;
