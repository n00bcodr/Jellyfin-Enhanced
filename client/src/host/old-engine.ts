import type { OldEngine } from '../core/dom/old-styles';

/** Chromium before 88, or another engine that drops some of what JE's styles say. */
export const isOldEngine = (): boolean => !!window.CSS?.supports && !CSS.supports('selector(:is(a))');

/** Such an engine, to ask what it knows; null in any current one. */
export function oldEngine(): OldEngine | null {
    if (!isOldEngine()) return null;
    // What a box says of its margins and its gap is not for what stands in it.
    for (const side of ['top', 'right', 'bottom', 'left']) {
        for (const name of [`--je-${side}`, `--je-gap-${side}`]) CSS.registerProperty?.({ name, syntax: '*', inherits: false });
    }
    return { supports: condition => CSS.supports(condition), rtl: () => document.documentElement.dir === 'rtl' };
}
