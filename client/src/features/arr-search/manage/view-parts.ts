import type { ArrSearchRuntime } from '../runtime';

/** A message in the flow of the dialog; `live` has it read out. */
export function inlineMessage(runtime: ArrSearchRuntime, tone: 'info' | 'error', text: string, live = false): HTMLElement {
    const box = runtime.el('div', `je-as-msg je-as-msg-${tone} je-as-inline`);
    if (live) box.setAttribute('role', 'status');
    box.append(runtime.icon(tone), runtime.el('span', '', text));
    return box;
}
/** A section with a heading. */
export function section(runtime: ArrSearchRuntime, title: string, content: readonly HTMLElement[]): HTMLElement {
    const heading = runtime.el('h3', 'je-as-section-title', title);
    heading.id = runtime.nextId('je-as-sec');
    const box = runtime.el('section', 'je-as-section');
    box.setAttribute('aria-labelledby', heading.id);
    box.append(heading, ...content);
    return box;
}
