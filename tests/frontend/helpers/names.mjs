/** The controls under `root` a screen reader has no name for: icon names and what is hidden from it do not count. */
export function nameless(root) {
  const text = node => node.nodeType === 3 ? node.data : node.nodeType !== 1 || node.getAttribute('aria-hidden') === 'true' ? ''
    : node.getAttribute('aria-label') || node.getAttribute('alt') || [...node.childNodes].map(text).join(' ');
  const labels = control => [...control.labels ?? []].map(text).join(' ');
  return [...root.querySelectorAll('button, a[href], select, input:not([type=hidden]), textarea, summary, [tabindex="0"], [role=button], [role=link], [role=dialog]')]
    .filter(control => !control.closest('[aria-hidden="true"]') && !(control.getAttribute('aria-labelledby') || labels(control) || (/^(SELECT|INPUT|TEXTAREA)$/.test(control.tagName) || control.getAttribute('role') === 'dialog'
      ? control.getAttribute('aria-label') || control.getAttribute('placeholder') : text(control)) || control.getAttribute('title') || '').trim())
    .map(control => control.outerHTML.slice(0, 200));
}
