// What a browser writes down of the server's real answers to JE's own pages, through the store's own code (see helpers/scenario-host.mjs).
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { browserDatabase, pagesStore } from '../helpers/browser-database.mjs';

/** None of the words `marked` may be written down, and `shown`, which the pages do show, is in every answer. */
export async function run(marked, input) {
  const { shown, answers } = JSON.parse(input), database = browserDatabase(), h = createHarness();
  const settled = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => { setImmediate(resolve); }); };
  try {
    database.into(h.window);
    h.window.eval(pagesStore());
    const known = h.window.store.keptPages({ kept: { owner: 'somebody', since: 0 } });
    answers.forEach((answer, index) => known.asks(`answer ${index}`)(answer));
    await settled();
    // Whoever leaves the page has it written at once.
    Object.defineProperty(h.window.document, 'visibilityState', { value: 'hidden' });
    h.window.document.dispatchEvent(new h.window.Event('visibilitychange'));
    await settled();
    const rows = database.rows('JE_pages', 'answers');
    assert.equal(rows.length, answers.length);
    for (const { question, text } of rows) {
      assert.ok(text.includes(shown), `${question}: ${text}`);
      for (const word of marked) assert.ok(!text.toLowerCase().includes(word), `${question} has "${word}": ${text}`);
    }
  } finally { h.close(); }
}
