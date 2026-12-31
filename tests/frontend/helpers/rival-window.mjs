const ENOUGH = 50;

/**
 * A menu of Jellyfin while it closes, as MUI draws it: it takes the focus back each time something outside of it gets the
 * focus, and hands it to its opener when it is gone. It stops after `ENOUGH` times, where a browser would run out of stack.
 */
export function rivalWindow(document, opener) {
  const menu = document.createElement('div');
  menu.tabIndex = -1;
  document.body.append(menu);
  const rival = { answers: 0, menu, close() {
    document.removeEventListener('focusin', contain);
    menu.remove();
    opener.focus();
  } };
  function contain() {
    if (menu.contains(document.activeElement) || rival.answers >= ENOUGH) return;
    rival.answers++;
    menu.focus();
  }
  document.addEventListener('focusin', contain);
  menu.focus();
  return rival;
}
