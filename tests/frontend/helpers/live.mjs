import { createLiveFeatures } from '../../../client/src/core/live.ts';

/**
 * What the browser keeps of pages (JE.live.kept), without its store: give one to several page loads. `rows`: what is in it, by
 * question; `at` is when it was said. `since`: when what the user may see last changed (Infinity: just now).
 */
export function keptFixture(entries = {}) {
  const rows = new Map(), put = (question, value) => { rows.set(question, { text: JSON.stringify(value), at: Date.now() }); };
  for (const [question, value] of Object.entries(entries)) put(question, value);
  const kept = {
    owner: 'somebody', since: 0, rows,
    known: {
      ready: undefined,
      last(question, within = Infinity) { const entry = rows.get(question); return entry && entry.at >= kept.since && Date.now() - entry.at < within ? { value: JSON.parse(entry.text), at: entry.at } : undefined; },
      asks: question => value => { put(question, value); },
      forget(beginning) { for (const question of [...rows.keys()]) if (question.startsWith(beginning)) rows.delete(question); }
    }
  };
  return kept;
}

/** The same browser as a page that opens finds it: it has said nothing until it has been read (`read()`). */
export function unreadYet(kept) {
  let read, done = false;
  const ready = new Promise(resolve => { read = () => { done = true; resolve(); }; });
  return { ...kept, read, known: { ...kept.known, get ready() { return done ? undefined : ready; }, last: (...asked) => (done ? kept.known.last(...asked) : undefined) } };
}

/**
 * JE.live as the loader publishes it, for a feature loaded on its own. `change({ config: [names], ... })` tells the features
 * what the loader would have told them; put the new values into JE.pluginConfig and JE.currentSettings first.
 */
export function liveFixture() {
  const failed = [];
  const features = createLiveFeatures((name, error) => { failed.push(error); });
  const waited = [], kept = keptFixture();
  function change({ config = [], settings = [], documents = [], ...rest }) {
    const told = { stored: {}, answers: false, words: false, user: false, ...rest, config: new Set(config), settings: new Set(settings), documents: new Set(documents) };
    // The loader forgets what pages showed before it tells anybody that their answers are others now (bootstrap/loader/live.ts).
    if (told.answers) kept.known.forget('');
    features.announce(told, true);
    features.announce(told, false);
    if (failed.length) throw failed.shift();
  }
  const redrawn = [], saved = [];
  return {
    live: { feature: features.feature, switched: features.switched, wrote: save => { waited.push(save); return save; }, changed: async settings => { change({ settings }); }, seen() {}, unchanged: async () => false, stamp: () => null, saved: save => { saved.push(save); }, savedSettings: stamp => { saved.push({ settings: stamp }); return false; }, redrawDetails: concerned => { redrawn.push(concerned ?? true); }, kept },
    /** One entry for each time a feature had details pages drawn again: true for the open one, or what picks them. */
    redrawn,
    /** What the feature said it stored itself. */
    saved,
    /** The saves the feature announced. */
    waited,
    owns: features.owns,
    /** Ask the features that were busy again; how many still are. */
    retry() { features.retry(); if (failed.length) throw failed.shift(); return features.waiting(); },
    change
  };
}
