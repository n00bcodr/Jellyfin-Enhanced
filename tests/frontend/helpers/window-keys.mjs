import assert from 'node:assert/strict';

/** A window over the page, for someone with a keyboard or a screen reader: opened from `opener` and closed with Escape. */
export async function checkWindow(h, { opener, open, find }) {
  const { document } = h;
  const press = init => { const event = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }); (document.activeElement ?? document.body).dispatchEvent(event); return event; };
  opener.focus();
  assert.equal(document.activeElement, opener, 'the opener has the focus');
  await open();
  const root = find();
  assert.ok(root, 'the window opened');
  const dialog = root.matches('[role=dialog]') ? root : root.querySelector('[role=dialog]');
  assert.ok(dialog, 'it is a dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(dialog.getAttribute('aria-label') || document.getElementById(dialog.getAttribute('aria-labelledby'))?.textContent, 'it has a name');
  assert.ok(dialog.contains(document.activeElement), 'the focus is inside');
  assert.equal(press({ key: 'Enter', repeat: true }).defaultPrevented, true, 'the key that opened it, held too long, presses nothing in it');
  const controls = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]')];
  controls.at(-1).focus();
  assert.equal(press({ key: 'Tab' }).defaultPrevented, true, 'Tab from the last control');
  assert.equal(document.activeElement, controls[0], 'goes to the first');
  assert.equal(press({ key: 'Tab', shiftKey: true }).defaultPrevented, true);
  assert.equal(document.activeElement, controls.at(-1), 'and back');
  assert.equal(press({ key: 'Escape' }).defaultPrevented, true, 'Escape is taken');
  const left = find();
  assert.ok(!left || left.style.display === 'none', 'Escape closes it');
  assert.equal(press({ key: 'Enter', repeat: true }).defaultPrevented, true, 'the key that closed it, held too long, presses nothing behind it');
  const again = find();
  assert.ok(!again || again.style.display === 'none', 'the held key did not open it again');
  h.window.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  const freed = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
  document.body.dispatchEvent(freed);
  assert.equal(freed.defaultPrevented, false, 'let go, the key is free again');
  return { back: () => assert.equal(document.activeElement?.outerHTML.slice(0, 120), opener.outerHTML.slice(0, 120), 'the focus is back') };
}

/**
 * Enter, or OK on a remote, on what has the focus, as a browser sends it: the press, and once more (`held`) for as long as
 * the key stays down. A button it reaches is pressed, unless somebody took the key.
 */
export function pressEnter(h, held = false) {
  const at = h.document.activeElement, event = new h.window.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: held, bubbles: true, cancelable: true });
  at.dispatchEvent(event);
  if (!event.defaultPrevented && at.matches('button')) at.click();
}
