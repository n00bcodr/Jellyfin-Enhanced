import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { lostBesideHas, rules, selectors, withoutHas } from '../../helpers/css-rules.mjs';

// jellyfin-web 12.4 draws a card's played / unplayed-count indicator inside .cardContent, not beside JE's tag host,
// so only `.cardScalable:has(.countIndicator, .playedIndicator)` tells the stylesheet to move top-right tags below
// it. A browser without :has() (Chrome before 105, Firefox before 121) drops every rule whose selector list holds
// one, and its tags then sit on the indicator.

/** The layout stylesheet, as the tag runtime injects it. */
function layoutStylesheet(t) {
  const h = createHarness({ JE: { currentSettings: {}, pluginConfig: {}, t: k => k } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js']) h.load(file);
  return h.JE.core.tagLayout.buildStyles();
}

test('without :has(), top-right tags still leave the played indicator room on every card', t => {
  const all = rules(layoutStylesheet(t));
  const HAS_INDICATOR = '.cardScalable:has(.countIndicator, .playedIndicator) > .je-tag-host';
  const room = all.filter(([, selector]) => selector.startsWith(HAS_INDICATOR));
  assert.ok(room.length >= 5, `the indicator rules were found (${room.length})`);
  const old = withoutHas(all);
  for (const [conditions, selector, body] of room) {
    const media = conditions.filter(c => c.startsWith('@media'));
    const fallback = selector.split(HAS_INDICATOR).join('.cardScalable > .je-tag-host');
    assert.ok(old.some(([c, s, b]) => s === fallback && b === body && c.filter(x => x.startsWith('@media')).join() === media.join()),
      `a browser without :has() keeps: ${fallback} { ${body} }`);
  }
  // A browser with :has() never reads them.
  for (const [conditions, selector] of all.filter(([, s]) => s.startsWith('.cardScalable > .je-tag-host')))
    assert.ok(conditions.includes('@supports not selector(:has(*))'), selector);
});

test('without :has(), no layout rule is lost for one beside it in its list', t => {
  assert.deepEqual(lostBesideHas(layoutStylesheet(t)), []);
});

test('without :has(), Flush drops the top edge of the first top chip, but not of a top-right one below an indicator', t => {
  const old = withoutHas(rules(layoutStylesheet(t)));
  const edge = old.filter(([, s, b]) => /border-top-color: transparent/.test(b) && /:first-child/.test(s) && /data-je-slot="tl"/.test(s));
  assert.ok(edge.length, 'top-left and top-right chips have their rule');
  for (const [, list] of edge) for (const s of selectors(list).filter(x => x.includes('data-je-slot="tr"')))
    assert.match(s, /:not\([^)]*\.cardScalable > \.je-tag-host\[data-je-indicator-gap\] > \[data-je-slot="tr"\]/, 'the one that leaves an indicator room keeps its edge');
});

test('without :has(), a flush status chip rides above the badges, and the summaries give way to the reveal', t => {
  const old = withoutHas(rules(layoutStylesheet(t)));
  assert.ok(old.some(([, s, b]) => s === '.je-tag-host[data-je-layout="corners"][data-je-edge="flush"][data-je-status-top]' && b === 'z-index: 3;'));
  const reveal = old.filter(([, s]) => s.includes('.je-tag-host:not([data-je-reveal-full]) > '));
  assert.ok(reveal.some(([, s, b]) => s.includes('[data-je-slot="dots"]') && b === 'opacity: 0;'));
  assert.ok(reveal.some(([, s, b]) => s.endsWith('.je-tag-pill[href]') && b === 'pointer-events: none;'));
});
