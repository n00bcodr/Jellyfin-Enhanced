/** plugin.js for a browser that cannot read today's JavaScript (JellyfinEnhanced.BuildScriptTag): what it lacks first, then the same loader. */
import './old-engine';
import './entry';
import { olderWords } from '../../core/dom/older-words';
import { domBridge } from '../../host/dom-host';

/** What JE's code sets variables to. A browser without any (before Chromium 49) forgets it. */
const set = new Map<string, string>();
if (!CSS.supports('(--a:0)')) {
    const { setProperty } = CSSStyleDeclaration.prototype;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, ...more) {
        if (set.size > 500) set.clear();
        if (`${name}`.startsWith('--je-')) set.set(name, value ?? '');
        setProperty.call(this, name, value, ...more);
    };
}
// (core/dom/old-styles-entry.ts, which comes later, asks for it.)
Object.assign(domBridge().core ??= {}, { olderWords: olderWords(() => ({
    width: window.innerWidth, height: window.innerHeight, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
}), variable => set.get(variable) ?? getComputedStyle(document.documentElement).getPropertyValue(variable)) });
