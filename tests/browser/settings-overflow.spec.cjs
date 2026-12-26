const { test, expect } = require('./helpers/shared-page.cjs');
const s = require('./helpers/settings-surfaces.cjs');

// Standing guard (round 21): on every settings surface (admin Media Tags page, personal hub, item editor),
// at 420, 900 and 1400px (and 1100/1280, where grid columns are narrowest) and in both themes, no text runs past the button, chip or label it is in
// (scrollWidth ≤ clientWidth + 1 unless an ellipsis is intended or the box scrolls). Found in a demo
// review: "Apply defaults to all users" ran past its Quick links button. Poster tags in the live previews
// have their own fitting guards and are left out here.
// A surface is opened once per theme (it reads the theme as it opens). It lives in a frame, whose size is the window's
// size to everything in it (media queries, innerWidth, resize events) and changes without the browser moving a window.
// A width change needs real frames, opening a tab does not: every tab is opened at each width in turn. Time is the
// fixture's (helpers/fast-forward.cjs), so a sweep waits for nothing.

/** Open every tab (and every row) of a surface at each width in turn, collecting what overflows. */
function sweep(frame, surface, widths) {
  return frame.evaluate(async ({ surface, widths }) => {
    /** The frame at another width, with its resize handlers (debounced ones too) and observers done. */
    const resize = async (width) => {
      if (innerWidth === width) return;
      window.frameElement.style.width = `${width}px`;
      await window.jeTime.frames(2);
      await window.jeTime.forward(350);
      if (!matchMedia(`(width: ${width}px)`).matches) throw new Error(`the frame is ${innerWidth}px wide, not ${width}px`);
    };
    const settle = () => window.jeTime.forward(34); // two frames, and what they were asked to run
    const root = surface === 'admin' ? document.querySelector('.je-tag-admin') : surface === 'hub' ? document.querySelector('#jeMediaTagsHub') : document.querySelector('.je-tie, [class*="je-tie"]')?.closest('[role="dialog"], .dialog, body') || document.body;
    const overflows = new Set();
    // Poster art, icons drawn as ligatures and texts that are never drawn as such.
    const EXCLUDED = '.je-tag-host, .je-tag-caption, .je-mtp-art, svg, [data-je-overflow], .material-icons, .material-icons-outlined, .material-symbols-outlined, .je-msym, .je-msym-outlined, option, script, style';
    /** Every other text that is drawn, with its rectangles. */
    function* drawnTexts(range) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      /** The first text after everything in this element. */
      const past = (element) => {
        while (element !== root && !element.nextSibling) element = element.parentElement;
        if (element === root) return null;
        walker.currentNode = element.nextSibling;
        return walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
      };
      for (let node = walker.nextNode(); node;) {
        if (/\S/.test(node.data)) {
          const parent = node.parentElement;
          const excluded = parent.closest(EXCLUDED);
          if (excluded && root.contains(excluded)) { node = past(excluded); continue; }
          range.selectNodeContents(node);
          const rects = range.getClientRects();
          if (rects.length) yield [node, rects];
          else {
            // Most of the page is under an element that is not displayed (the other tabs, closed rows): go past the
            // outermost one at once. Nothing in it is drawn.
            let hidden = null;
            for (let p = parent; p !== root && !p.checkVisibility(); p = p.parentElement) hidden = p;
            if (hidden && getComputedStyle(hidden).display === 'none') { node = past(hidden); continue; }
          }
        }
        node = walker.nextNode();
      }
    }
    // Every line of text must stay inside the content box (inside the padding) of the box that holds it:
    // its nearest block-level ancestor, typically a button, chip, pill or label.
    const check = (where) => {
      const range = document.createRange();
      for (const [node, whole] of drawnTexts(range)) {
        let box = node.parentElement, cs = getComputedStyle(box);
        while (box && (cs.display === 'inline' || cs.display === 'contents')) { box = box.parentElement; if (box) cs = getComputedStyle(box); }
        if (!box) continue;
        if (cs.display === 'none' || cs.visibility === 'hidden' || !box.getClientRects().length || box.clientWidth === 0) continue;
        if (box.clientWidth <= 1 && cs.position === 'absolute') continue; // screen-reader-only text
        if (cs.textOverflow === 'ellipsis' || ['auto', 'scroll'].includes(cs.overflowX)) continue;
        const outer = box.getBoundingClientRect();
        const left = outer.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
        const right = outer.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
        // No line of the whole text runs past: then no word does. (Firefox can answer the first question about freshly
        // laid out text with one empty rectangle; the words then get their own.)
        if (Array.from(whole).every((r) => r.width > 0 && left - r.left <= 1 && r.right - right <= 1)) continue;
        // Word by word: the space a line breaks at hangs past the box in some engines (Firefox counts it in a
        // range's rectangles), but no word may run past it.
        const lines = [];
        for (const word of node.textContent.matchAll(/\S+/g)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          for (const r of range.getClientRects()) if (r.width > 0) { r.word = word[0]; lines.push(r); }
        }
        const past = Math.max(0, ...lines.map((r) => Math.max(left - r.left, r.right - right)));
        const worst = lines.find((r) => Math.max(left - r.left, r.right - right) === past);
        if (past > 1) {
          const text = (box.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50);
          overflows.add(`${where}: <${box.tagName.toLowerCase()}${box.className ? ` class="${String(box.className).slice(0, 40)}"` : ''}> "${text}" runs ${Math.round(past)}px past its box at "${worst && worst.word}"`);
        }
      }
    };
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'));
    const visited = new Set();
    for (const width of widths) {
      await resize(width);
      for (const tab of tabs.length ? tabs : [null]) {
        if (tab) { /** @type {HTMLElement} */ (tab).click(); await settle(); }
        if (!visited.has(tab)) {
          visited.add(tab); // its rows stay open
          const openers = Array.from(root.querySelectorAll('.je-ta-expand[aria-expanded="false"], .je-tge-expand[aria-expanded="false"], .je-tie-gopen[aria-expanded="false"]:not([disabled])'))
            .filter((opener) => opener.getClientRects().length);
          // (The item editor redraws its rows on a click, so only the first of its openers is still there to press.)
          for (const opener of openers) if (opener.isConnected) /** @type {HTMLElement} */ (opener).click();
          await settle();
        }
        check(`${width}px ${tab ? tab.dataset.tab || tab.textContent.trim() : surface}`);
      }
    }
    return [...overflows];
  }, { surface, widths });
}

for (const surface of ['admin', 'hub', 'itemEditor']) {
  // Every width is set here, and mobile Chromium measures these texts to the pixel as desktop Chromium does. Firefox does not.
  test(`no text overflows its control on the ${surface} settings at 420, 900, 1100, 1280 and 1400px, dark and light`, { tag: '@desktop-only' }, async ({ page }) => {
    const failures = [];
    const widths = [420, 900, 1100, 1280, 1400];
    await page.setViewportSize({ width: widths.at(-1), height: 900 });
    await page.goto('/tests/browser/bare.html');
    await page.evaluate((width) => new Promise((resolve) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = `position:fixed;inset:0 auto auto 0;border:0;width:${width}px;height:900px`;
      frame.onload = resolve;
      frame.src = '/tests/browser/bare.html';
      document.body.replaceChildren(frame);
    }), widths[0]);
    const frame = page.frames()[1];
    await s.SURFACES[surface].load(frame, { theme: 'dark', painted: false });
    for (const theme of ['dark', 'light']) {
      if (theme !== 'dark') await s.reopen(frame, surface, theme);
      failures.push(...(await sweep(frame, surface, widths)).map((f) => `${theme} ${f}`));
      widths.reverse(); // the next theme starts at the width this one ended at
    }
    expect(failures).toEqual([]);
  });
}
