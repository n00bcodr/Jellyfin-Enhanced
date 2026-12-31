/**
 * What JE uses of the browser that one from before Chromium 80 lacks (back to 38, LG's TVs of 2016), and that Jellyfin does not bring
 * itself: its web client loads first, with core-js, fetch(), AbortController, URL and IntersectionObserver. Built into the old copy of
 * the loader only (old-entry.ts). Each does what the standard says, and only where the browser has none, as the page is Jellyfin's and
 * other plugins' too. What JE or Jellyfin asks for before it uses it (ResizeObserver, PointerEvent, customElements) stays away: it
 * would say that there is more than there is. (Where JE does not ask, scripts/old-scripts.mjs has something in its place.)
 */
type Listener = EventListenerOrEventListenerObject;

/** Gives `owner` the methods that it lacks. */
function lend<T extends object>(owner: T, methods: Record<string, (this: T, ...args: never[]) => unknown>): void {
    for (const name of Object.keys(methods)) if (!(name in owner)) Object.defineProperty(owner, name, { configurable: true, writable: true, value: methods[name] });
}
/** Gives `owner` the value that it lacks, asked for each time. */
function tell<T extends object>(owner: T, name: string, get: (this: T) => unknown): void {
    if (!(name in owner)) Object.defineProperty(owner, name, { configurable: true, get });
}
const attempt = (test: () => boolean): boolean => { try { return test(); } catch { return false; } };

/** Chrome 54: `before`, `after` and `replaceWith`. A text in them is text, never markup. */
function lendPlaces(): void {
    const together = (nodes: readonly (Node | string)[]) => {
        const all = document.createDocumentFragment();
        for (const node of nodes) all.appendChild(node instanceof Node ? node : document.createTextNode(String(node)));
        return all;
    };
    /** The first one from `node` on, in the direction of `way`, that is not among those that move. */
    const viable = (node: Node | null, way: 'nextSibling' | 'previousSibling', nodes: readonly (Node | string)[]) => {
        while (node && nodes.includes(node)) node = node[way];
        return node;
    };
    for (const owner of [Element.prototype, CharacterData.prototype]) lend<Node>(owner, {
        before(...nodes: (Node | string)[]) {
            const { parentNode: parent } = this, previous = viable(this.previousSibling, 'previousSibling', nodes);
            if (!parent) return;
            const all = together(nodes);
            parent.insertBefore(all, previous ? previous.nextSibling : parent.firstChild);
        },
        after(...nodes: (Node | string)[]) {
            const next = viable(this.nextSibling, 'nextSibling', nodes);
            this.parentNode?.insertBefore(together(nodes), next);
        },
        replaceWith(...nodes: (Node | string)[]) {
            const { parentNode: parent } = this, next = viable(this.nextSibling, 'nextSibling', nodes);
            if (!parent) return;
            const all = together(nodes);
            // (It may be one of those that come in its place.)
            if (this.parentNode === parent) parent.replaceChild(all, this);
            else parent.insertBefore(all, next);
        },
    });
}

function lendNodes(): void {
    // Chrome 51 and 54.
    tell<Node>(Node.prototype, 'isConnected', function () { return (this.ownerDocument ?? this).contains(this); });
    lend<Node>(Node.prototype, {
        getRootNode(options?: GetRootNodeOptions) {
            let root: Node = this;
            for (;;) {
                const next = root.parentNode ?? (options?.composed ? (root as Partial<ShadowRoot>).host : null);
                if (!next) return root;
                root = next;
            }
        },
    });
    // Chrome 69.
    lend<Element>(Element.prototype, {
        toggleAttribute(name: string, force?: boolean) {
            const on = force ?? !this.hasAttribute(name);
            if (!on) this.removeAttribute(name);
            else if (!this.hasAttribute(name)) this.setAttribute(name, '');
            return on;
        },
    });
    // Chrome 61.
    lend<DOMTokenList>(DOMTokenList.prototype, {
        replace(from: string, to: string) {
            if (!this.contains(from)) return false;
            this.remove(from);
            this.add(to);
            return true;
        },
    });
    // Chrome 53. (Under another name it was there before, and knows where the target stood, also when the click took it away.)
    if ('path' in new CustomEvent('je')) lend<Event>(Event.prototype, {
        composedPath() { return Array.from((this as Event & { path?: ArrayLike<EventTarget> }).path ?? []); },
    });
    // Chrome 64. (The picture is there when it has loaded; it may take a moment more to appear.)
    lend<HTMLImageElement>(HTMLImageElement.prototype, {
        decode() {
            return new Promise<void>((resolve, reject) => {
                const settle = () => {
                    if (this.naturalWidth) resolve();
                    else reject(new DOMException('The source image cannot be decoded.', 'EncodingError'));
                };
                if (this.complete) { settle(); return; }
                const come = () => {
                    for (const type of ['load', 'error']) this.removeEventListener(type, come);
                    settle();
                };
                for (const type of ['load', 'error']) this.addEventListener(type, come);
            });
        },
    });
}

/** `text` as a name in a selector, by the letter of the standard (CSSOM, "serialize an identifier"). */
function escapeName(name: string): string {
    const text = `${name}`, as = (character: string) => `\\${character.charCodeAt(0).toString(16)} `;
    return text.replace(/[^]/g, (one, at: number) => one === '\0' ? '\ufffd'
        : /[\x01-\x1f\x7f]/.test(one) || (/\d/.test(one) && (!at || (at === 1 && text.startsWith('-')))) ? as(one)
            : /[\w\u0080-\uffff]/.test(one) || (one === '-' && text !== '-') ? one : `\\${one}`);
}

/** Selectors and what styles say. */
function lendStyles(): void {
    // Chrome 46.
    lend(CSS, { escape: escapeName as never });
    // Chrome 49: a value in any letters, `[href$="/a" i]`. (JE looks for its own addresses so, which others may write otherwise.)
    if (!attempt(() => !document.querySelector('je-none[a="b" i]'))) {
        // (One element, by its name, its class and its attributes, the last in any letters. All else is the browser's to refuse.)
        const inAnyLetters = /^([\w.#-]*(?:\[[\w-]+(?:[$^*|~]?="[^"\\]*")?\])*\[([\w-]+))([$^*]?=)"([^"\\]+)" i\]$/;
        for (const owner of [Document.prototype, Element.prototype]) {
            const { querySelector, querySelectorAll } = owner;
            owner.querySelector = function (this: ParentNode, selector: string) {
                const [, some, name = '', how, value = ''] = inAnyLetters.exec(selector) ?? [], wanted = value.toLowerCase();
                return !some ? querySelector.call(this, selector) : ([].find as (this: NodeListOf<Element>, fits: (element: Element) => boolean) => Element | undefined).call(querySelectorAll.call(this, `${some}]`), element => {
                    const is = (element.getAttribute(name) ?? '').toLowerCase();
                    return how === '$=' ? is.endsWith(wanted) : how === '^=' ? is.startsWith(wanted) : how === '*=' ? is.includes(wanted) : is === wanted;
                }) ?? null;
            } as typeof querySelector;
        }
    }
    // Chrome 60.
    if (!attempt(() => !document.head.matches(':focus-within'))) {
        const { matches } = Element.prototype, within = /^[^"'()[\]\\]*:focus-within[^"'()[\]\\]*$/;
        Element.prototype.matches = function (this: Element, selector: string) {
            if (!within.test(selector)) return matches.call(this, selector);
            const { activeElement: active } = document, has = !!active && active !== document.body && this.contains(active);
            // (In a list, or beside other conditions of the element itself. What is in brackets or quotes is the browser's to refuse.)
            return selector.split(',').some(one => !within.test(one) ? matches.call(this, one) : has && matches.call(this, one.replace(/:focus-within/g, '').trim() || '*'));
        } as typeof matches;
    }
    // Chrome 38 has null for a property that is not there.
    const { getPropertyValue } = CSSStyleDeclaration.prototype;
    if (document.documentElement.style.getPropertyValue('--je-none') as string | null === null) {
        CSSStyleDeclaration.prototype.getPropertyValue = function (name: string) { return (getPropertyValue.call(this, name) as string | null) ?? ''; };
    }
    // Before Chrome 78 a variable is what stands in the box, too, unless each box is told otherwise, by the rule that weighs least:
    // what old-styles.ts says of the margins and the gap of a box is for that box alone.
    if (!CSS.registerProperty && CSS.supports('(--a:0)')) {
        const names = ['top', 'right', 'bottom', 'left'].map(side => `--je-${side}:initial;--je-gap-${side}:initial`).join(';');
        document.head.appendChild(document.createElement('style')).textContent = `*,::before,::after{${names}}`;
    }
    // Chrome 44 and 40.
    tell<Document>(Document.prototype, 'scrollingElement', function () { return this.body; });
    for (const { prototype } of [HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement, HTMLFormElement]) {
        lend<HTMLInputElement>(prototype as HTMLInputElement, { reportValidity() { return this.checkValidity(); } });
    }
}

/** Chrome 61: a place to scroll to in words, `{ top, left }`. How it gets there (`behavior`) is left out. */
function lendScrolling(): void {
    if ('scrollBehavior' in document.documentElement.style) return;
    const { scrollTo, scrollBy } = window, { scrollIntoView } = Element.prototype;
    window.scrollTo = (left?: ScrollToOptions | number, top?: number) => {
        if (left && typeof left === 'object') scrollTo.call(window, left.left ?? window.scrollX, left.top ?? window.scrollY);
        else scrollTo.call(window, left ?? 0, top ?? 0);
    };
    window.scrollBy = (left?: ScrollToOptions | number, top?: number) => {
        if (left && typeof left === 'object') scrollBy.call(window, left.left ?? 0, left.top ?? 0);
        else scrollBy.call(window, left ?? 0, top ?? 0);
    };
    lend<Element>(Element.prototype, {
        scrollTo(left?: ScrollToOptions | number, top?: number) {
            const to = left && typeof left === 'object' ? left : { left, top };
            this.scrollLeft = to.left ?? this.scrollLeft;
            this.scrollTop = to.top ?? this.scrollTop;
        },
        scrollBy(left?: ScrollToOptions | number, top?: number) {
            const by = left && typeof left === 'object' ? left : { left, top };
            this.scrollLeft += by.left ?? 0;
            this.scrollTop += by.top ?? 0;
        },
    });
    Element.prototype.scrollIntoView = function (this: Element & { scrollIntoViewIfNeeded?(centre: boolean): void }, how?: boolean | ScrollIntoViewOptions) {
        const block = how && typeof how === 'object' ? how.block ?? 'start' : how === false ? 'end' : 'start';
        if (this.scrollIntoViewIfNeeded && (block === 'center' || block === 'nearest')) this.scrollIntoViewIfNeeded(block === 'center');
        else scrollIntoView.call(this, block !== 'end');
    };
}

/**
 * What a listener is told beside its event: that it hears one only (`once`, Chrome 55) and until when it listens (`signal`, Chrome 90).
 * Before Chrome 49 all of it counts as `true`, which is `capture`.
 */
function lendListening(): void {
    const { addEventListener, removeEventListener } = EventTarget.prototype;
    const heard = (options: AddEventListenerOptions, between?: () => void): number => {
        const button = document.createElement('button');
        let times = 0;
        addEventListener.call(button, 'je', () => { times++; }, options);
        for (let i = 0; i < 2; i++) { button.dispatchEvent(new CustomEvent('je')); between?.(); }
        return times;
    };
    const until = typeof AbortController === 'function' ? new AbortController() : null, knowsOnce = heard({ once: true }) === 1;
    if (knowsOnce && (!until || heard({ signal: until.signal }, () => { until.abort(); }) === 1)) return;
    const takesOptions = attempt(() => {
        let asked = false;
        addEventListener.call(document.createElement('button'), 'je', () => { /* never */ }, Object.defineProperty({}, 'capture', { get: () => { asked = true; return false; } }));
        return asked;
    });
    /** A listener that was told more than the browser understands, what listens in its place, and what is to do when it goes. */
    interface Kept { type: string; listener: Listener; capture: boolean; heard: Listener; end(): void }
    const kept = new WeakMap<EventTarget, Kept[]>();
    const captures = (options?: boolean | EventListenerOptions | null) => typeof options === 'object' ? !!options?.capture : !!options;
    const find = (target: EventTarget, type: string, listener: Listener, capture: boolean) => kept.get(target)?.find(one => one.listener === listener && one.type === type && one.capture === capture);
    const forget = (target: EventTarget, one: Kept): void => {
        const all = kept.get(target) ?? [], at = all.indexOf(one);
        if (at < 0) return;
        all.splice(at, 1);
        removeEventListener.call(target, one.type, one.heard, one.capture);
        one.end();
    };
    EventTarget.prototype.removeEventListener = function (type: string, listener: Listener | null, options?: boolean | EventListenerOptions) {
        const target = this ?? window, capture = captures(options), one = listener && find(target, type, listener, capture);
        if (one) { forget(target, one); return; }
        removeEventListener.call(target, type, listener, capture);
        // (What was added with options before this script came listens as `capture`.)
        if (!takesOptions && options && typeof options === 'object') removeEventListener.call(target, type, listener, true);
    };
    EventTarget.prototype.addEventListener = function (type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions) {
        const target = this ?? window, capture = captures(options), { once = false, signal = undefined } = options && typeof options === 'object' ? options : {};
        // (A listener that is there already is not added again.)
        if (signal?.aborted || (listener && find(target, type, listener, capture))) return;
        const how = takesOptions && options ? options : capture;
        if (!listener || (!signal && (!once || knowsOnce))) { addEventListener.call(target, type, listener, how); return; }
        const stop = () => { forget(target, one); }, one: Kept = {
            type, listener, capture, end: () => { signal?.removeEventListener('abort', stop); },
            heard: !once ? listener : function (this: unknown, event: Event) {
                stop();
                if (typeof listener === 'function') listener.call(this as EventTarget, event);
                else listener.handleEvent(event);
            },
        };
        if (!kept.has(target)) kept.set(target, []);
        kept.get(target)!.push(one);
        signal?.addEventListener('abort', stop);
        addEventListener.call(target, type, one.heard, how);
    };
}

/** Chrome 71 and 64: how long ago, and the parts of a number. */
function lendWords(): void {
    const MS = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, quarter: 7776e6, year: 31536e6 };
    // The browser has the words of no language for it. When it was, or will be, is said in every one.
    class When {
        constructor(readonly locale?: string | string[]) { }
        format(value: number, unit: string): string {
            const ms = MS[unit.replace(/s$/, '') as keyof typeof MS], at = new Date(Date.now() + value * ms);
            return ms < MS.day ? at.toLocaleTimeString(this.locale, { hour: 'numeric', minute: 'numeric' }) : at.toLocaleDateString(this.locale);
        }
    }
    lend(Intl, { RelativeTimeFormat: When as never });
    lend<Intl.NumberFormat>(Intl.NumberFormat.prototype, {
        formatToParts(value: number) {
            // (The digits of its language and what stands before a fraction, by which the rest is told apart.)
            const plain = new Intl.NumberFormat(this.resolvedOptions().locale), text = this.format(value), parts: { type: string; value: string }[] = [];
            const digits = Array.from({ length: 10 }, (_, digit) => plain.format(digit)).join(''), point = plain.format(1.5).charAt(1);
            for (let i = 0; i < text.length; i++) {
                const one = text.charAt(i), last = parts[parts.length - 1], within = last?.type === 'integer' && digits.includes(text.charAt(i + 1) || ' ');
                const type = digits.includes(one) ? parts.some(part => part.type === 'decimal') ? 'fraction' : 'integer'
                    : within ? one === point ? 'decimal' : 'group' : /[-\u2212]/.test(one) ? 'minusSign' : 'literal';
                if (last?.type === type) last.value += one;
                else parts.push({ type, value: one });
            }
            return parts;
        },
    });
}

/** Chrome 48: everything in a store at once. */
function lendStores(): void {
    const all = (read: (at: IDBCursorWithValue) => unknown) => function (this: IDBObjectStore, range?: IDBValidKey | IDBKeyRange | null, count?: number) {
        type Told = ((event: { target: unknown }) => void) | null;
        const found: unknown[] = [], cursor = this.openCursor(range ?? undefined);
        const request = { result: found, error: null as DOMException | null, onsuccess: null as Told, onerror: null as Told };
        cursor.onsuccess = () => {
            const at = cursor.result;
            if (at) found.push(read(at));
            if (at && found.length !== count) at.continue();
            else request.onsuccess?.({ target: request });
        };
        cursor.onerror = () => { request.error = cursor.error; request.onerror?.({ target: request }); };
        return request;
    };
    if (typeof IDBObjectStore === 'function') lend<IDBObjectStore>(IDBObjectStore.prototype, { getAll: all(at => at.value), getAllKeys: all(at => at.primaryKey) });
}

// Each for itself: what one browser refuses costs no more than that.
for (const some of [lendPlaces, lendNodes, lendStyles, lendScrolling, lendListening, lendWords, lendStores]) {
    try { some(); } catch (error) { console.warn('🪼 Jellyfin Enhanced: an older browser refused', some.name, error); }
}
// Chrome 62.
const began = Date.now() - performance.now();
tell(performance, 'timeOrigin', () => began);
