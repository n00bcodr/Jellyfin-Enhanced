import type { Dom } from './runtime';

/**
 * JE's styles in Chromium 80 to 87 (older Tizen and webOS TVs), which drops a declaration, or a whole rule, with something in
 * it that it does not know. There, and only there, each of JE's style sheets is put on the page again in words those engines
 * know: `inset` and the block and inline shorthands side by side, `:is()`, `:where()` and a list in `:not()` written out, the
 * gap of a flex row (Chrome 84) as margins, a mixed colour as one that is near it, a part of a card's width as that of a common
 * card, and in a box with a ratio something as high as it. What code sets on an element (`cssText`) is dropped before anybody
 * can read it: no `inset` there. tests/frontend/architecture/old-engine-styles.test.mjs holds every style of the client to this.
 */

/** What a rule, or the rules with the same selector before it, says of a flex box. */
interface Box { display?: string; direction?: string; wrap?: string; row?: string; column?: string; many?: number }

/** What the engine says of itself. */
export interface OldEngine {
    /** Whether it knows a declaration, `(inset:0)`, or a selector, `selector(:focus-visible)`. */
    supports(condition: string): boolean;
    /** Whether the page reads from right to left. */
    rtl(): boolean;
}

/** What is said in quotes, with escaped ones in it, and what is escaped outside them. */
const QUOTED = /"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|\\[^]/.source;

const marks = (separator: string) => new RegExp(`${QUOTED}|[()[\\]${separator}]`, 'g');
const MARKS = { ',': marks(','), ';': marks(';'), ' ': marks(' ') };

/** `text` cut at each separator that stands outside brackets and quotes. */
function cut(text: string, separator: keyof typeof MARKS): string[] {
    const parts: string[] = [], plain = !/[\\"'()[\]]/.test(text);
    let depth = 0, from = 0;
    for (const { 0: mark, index } of plain ? [] : text.matchAll(MARKS[separator])) {
        if (mark === '(' || mark === '[') depth++;
        else if (mark === ')' || mark === ']') depth--;
        else if (mark === separator && !depth) { parts.push(text.slice(from, index)); from = index + 1; }
    }
    return (plain ? text.split(separator) : [...parts, text.slice(from)]).map(part => part.trim()).filter(Boolean);
}

/** `text` with what `write` makes of the entries in the first brackets that `open` ends with, of what is before it and of what is after them. */
function opened<T>(text: string, open: RegExp, write: (inside: string[], before: string, after: string, name: string | undefined) => T): T | null {
    const found = open.exec(text);
    if (!found) return null;
    const from = found.index + found[0].length;
    let to = from;
    for (let depth = 1; depth && to < text.length; to++) depth += text[to] === '(' ? 1 : text[to] === ')' ? -1 : 0;
    return write(cut(text.slice(from, to - 1), ','), text.slice(0, found.index), text.slice(to), found[1]);
}

/** Whether each quote and bracket of a rule closes in it: what a value broke open is not put on the page again. */
function isSafeRule(rule: string): boolean {
    const open: string[] = [];
    for (const [mark] of rule.matchAll(new RegExp(`${QUOTED}|["'(){}]`, 'g'))) {
        if (mark === '(' || mark === '{') open.push(mark);
        else if (mark.length === 1 && open.pop() !== (mark === ')' ? '(' : mark === '}' ? '{' : mark)) return false;
    }
    return !open.length;
}

/** Where the last part of a selector begins. */
const lastPart = (selector: string): number => Math.max(...[' ', '>', '+', '~'].map(mark => selector.lastIndexOf(mark))) + 1;

/** The selector without :is(), :where() and a list in :not(): one for each thing it can mean. */
function writtenOut(selector: string): string[] {
    return opened(selector, /:(is|where|not(?=\((?:"[^"]*"|'[^']*'|[^)"',\s])*[,\s]))\(/, (inside, before, after, name) => {
        const each = inside.flatMap(writtenOut);
        if (name === 'not') {
            // (These engines have no word for "nothing around it is such a one": that is left out. The tests say of which rules.)
            const written = before + each.filter(one => cut(one, ' ').length < 2).map(one => `:not(${one})`).join('') + after;
            return written === selector ? [selector] : writtenOut(written);
        }
        const place = lastPart(before), around = before.slice(0, place), own = before.slice(place);
        return each.flatMap(one => {
            const last = lastPart(one), path = one.slice(0, last), found = one.slice(last);
            // What a path in it names may stand inside or outside of what is around it already.
            const ways = new Set([...!path || /(^|[^>+~] )$/.test(around) ? [around + path] : [], ...path && !/[>+~] $/.test(path) ? [path + around] : []]);
            // (An element's name stands in front of the classes beside it.)
            return [...ways].flatMap(way => writtenOut(way + (/^[a-z*]/i.test(found) ? found + own : own + found) + after));
        });
    }) ?? [selector];
}

/** How much a selector weighs against others: a million for each id, a thousand for a class, an attribute or a state, one for an element's name. */
function weight(selector: string): number {
    return opened(selector, /:(is|where|not|has|-webkit-any)\(/, (inside, before, after, name) =>
        weight(before + after) + (name === 'where' ? 0 : name === '-webkit-any' ? 1000 : Math.max(0, ...inside.map(weight))))
        ?? (selector.replace(/\([^)]*\)/g, '').match(/\[[^\]]*\]|(?:::?|[.#])?[\w-]+/g) ?? []).reduce((all, one) => all + (one.startsWith('#') ? 1e6 : /^(?:::|\w)/.test(one) ? 1 : 1000), 0);
}

/**
 * A selector that was written out, as heavy as it was before, so that the same rule wins as in every other browser: what is too
 * heavy has conditions of one element in a `:-webkit-any()`, which weighs a class whatever stands in it; what is too light says
 * of a name that nothing has that it has it not. Null for one that weighed nothing and gave way to every other: none can do that.
 */
function evened(selector: string, heavy: number): string | null {
    if (!heavy) return null;
    let now = weight(selector);
    if (now === heavy) return selector;
    const [, text = '', end = ''] = /^(.*?)(::.*)?$/.exec(selector) ?? [], parts = cut(text, ' '), at = parts.length - 1, last = parts[at] ?? '';
    const of = (sum: number, unit: number) => Math.floor(sum / unit) % 1000, over = (unit: number) => of(now, unit) - of(heavy, unit);
    // (A browser looks a rule up by what the last part of its selector says first: that stays outside if it can.)
    for (const [i, first] of [...parts.slice(0, -1).map((_, i) => [i, ''] as const), [at, /^(?:[.#]?[\w-]+|\[[^\]]*\])?/.exec(last)?.[0] ?? ''] as const, [at, ''] as const]) {
        const all = i === at ? last : parts[i] ?? '', rest = all.slice(first.length);
        if (!(over(1) > 0 ? weight(rest) % 1000 : over(1000) > 0 && weight(rest) > 1000)) continue;
        parts[i] = `${first}:-webkit-any(${rest})`;
        now = weight(parts.join(' ') + end);
    }
    parts[0] += [':not(#je-none)', ':not(.je-none)', ':not(je-none)'].map((not, i) => not.repeat(Math.max(0, -over(1000 ** (2 - i))))).join('');
    return parts.join(' ') + end;
}

/** Without mixed colours: the first of the two, or a grey as thin as a thin one. */
function unmixed(line: string): string {
    return opened(line, /color-mix\(/, ([, first = '', second], before, after) => {
        const [, colour = first, share = 50] = /^(.*\S) ([\d.]+)%$/.exec(first) ?? [];
        return unmixed(before + (second === 'transparent' && +share < 50 ? `rgba(128,128,128,${+share / 100})` : colour) + after);
    }) ?? line;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

const length = (size: string) => size === '0' ? '0px' : size;

/** A margin, a distance (inset) or a block or inline padding, side by side. A margin also says how it goes with a gap. */
function sides(line: string, rtl: boolean): string {
    const [, kind, at = '', end, value = '', important = ''] = /^(margin|padding|inset)(?:-(top|right|bottom|left|block|inline))?(?:-(start|end))?\s*:([^!]*)(!.*)?$/.exec(line) ?? [];
    if (!kind || (kind === 'padding' && !/block|inline/.test(at))) return line;
    const values = cut(value, ' '), both = at === 'block' ? ['top', 'bottom'] : at === 'inline' ? rtl ? ['right', 'left'] : ['left', 'right'] : at ? [at] : SIDES;
    return both.map((side, i) => {
        const size = values[i] ?? values[i - 2] ?? values[0] ?? '';
        if (end && (end === 'end') !== (i === 1)) return '';
        return kind === 'margin' ? `--je-${side}:${/\bauto\b/.test(size) ? size : `calc(${length(size)} + var(--je-gap-${side},0px))`}${important};margin-${side}:var(--je-${side})${important}`
            : `${kind === 'inset' ? '' : 'padding-'}${side}:${size}${important}`;
    }).filter(Boolean).join(';');
}

/** The space a gap leaves on one side of what stands in the box, with the margin that has of its own. */
const space = (side: string | undefined, size: string) => `--je-gap-${side}:${size};margin-${side}:var(--je-${side},${size})!important;`;

export function createTranslation({ supports, rtl }: OldEngine) {
    const focusVisible = supports('selector(:focus-visible)'), ratio = supports('(aspect-ratio:1)');
    // There is no question for the gap of a flex row: what came with it (Chrome 84), and what Safari had with it, answers for it.
    const flexGap = supports('(inset:0)') || supports('(appearance:none)');
    const boxes = new Map<string, Box>();
    /** The rules that a style sheet has at its end, when all that it says of its boxes is known. */
    let late: (() => readonly string[])[] = [];

    /** The conditions of the last part of a selector, a state (`:empty`) among them, or the selector if there are none. */
    const conditions = (selector: string): readonly string[] => [...new Set(selector.slice(lastPart(selector)).replace(/:[\w-]+\([^)]*\)/g, '').match(/[.#:][\w-]+|\[[^\]]*\]/g) ?? [selector])].sort();

    /** What is known of the box: by all rules for one with some of these conditions, the one with the most of them last. */
    function known(selector: string): Box {
        const some = conditions(selector).slice(0, 6).reduce<readonly string[]>((names, one) => [...names, ...names.map(name => name + one)], ['']);
        return Object.assign({}, ...some.map(name => boxes.get(name)).sort((a, b) => (a?.many ?? 0) - (b?.many ?? 0)));
    }

    /** The side of what stands in a box where its gap is, and how large that is. */
    function gapOf({ direction = 'row', row = '0', column = '0' }: Box): { side: string; size: string } {
        const down = direction.startsWith('column'), back = direction.endsWith('reverse');
        return { side: down ? back ? 'top' : 'bottom' : back === rtl() ? 'right' : 'left', size: length(down ? row : column) };
    }
    /** Between two lines: half of the space on either side of each. */
    const lines = ({ direction, wrap, row = '0' }: Box) => ['top', 'bottom'].map(side => space(side, wrap && !direction?.startsWith('column') ? `calc(${length(row)}/2)` : '0px')).join('');

    /** The gap of a flex box as margins of what stands in it; `heavy` is the selector as the rule has it. */
    function gapRules(selector: string, heavy: string, said: readonly string[], everywhere: boolean): string[] {
        const own: Box = {};
        for (const line of said) {
            const [, name = '', text = ''] = /^(display|flex-\w+|(?:row-|column-)?gap)\s*:\s*([^!]*[^!\s])/.exec(line) ?? [];
            if (!name || !supports(`(${name}:${text})`)) continue;
            const [row = '0', column = row] = cut(text, ' ');
            if (name === 'display') own.display = text;
            if (/direction|flow/.test(name)) own.direction = /(row|column)(-reverse)?/.exec(text)?.[0] ?? 'row';
            if (/wrap|flow/.test(name)) own.wrap = /\bwrap/.test(text) ? 'wrap' : '';
            if (/^(row-)?gap/.test(name)) own.row = row;
            if (/^(column-)?gap/.test(name)) own.column = column;
        }
        if (!Object.keys(own).length || selector.includes('::')) return [];
        const before = known(selector), had = !!(before.row || before.column), names = conditions(selector);
        if (own.display === 'contents') {
            // No box: what stands in it stands in the box around it, and has the space of that. (Which a later rule may say.)
            late.push(() => {
                const around = known(selector.slice(0, lastPart(selector)).replace(/[\s>]+$/, '')), { side, size } = gapOf(around);
                return size === '0px' ? [] : [`${heavy}>:nth-child(n){${lines(around)}${space('right', '0px')}${space('left', '0px')}}`, `${heavy}>:not(:last-child),${heavy}:not(:last-child)>*{${space(side, size)}}`];
            });
            return [];
        }
        const box = { ...before, ...own, many: names.length };
        if (boxes.size > 5000) boxes.clear();
        if (everywhere) boxes.set(names.join(''), box);
        if (!/flex/.test(box.display ?? 'flex')) return [];
        const { side, size } = gapOf(box), was = gapOf(before).side;
        // (What has text beside it and no element is the last one, and has the gap too.)
        const rules = size !== '0px' || had ? [`${heavy}>:not(:last-child),${heavy}>[data-je-text]{${space(side, size)}${had && was !== side ? space(was, '0px') : ''}}`] : [];
        if (box.wrap && !box.direction?.startsWith('column') && length(box.row ?? '0') !== '0px') rules.push(`${heavy}>*{${lines(box)}}`);
        // The last of a line has its space too: the tags count with twice the gap which of them find room in one.
        if (own.wrap && size !== '0px') rules.push(`${heavy}{column-gap:calc(2*(${size}))}`);
        return rules;
    }

    /** A rule in words the engine knows, and what goes with it. */
    function rule(selector: string, body: string, everywhere: boolean): string[] {
        const older = focusVisible ? selector : selector.replace(/:focus-visible/g, ':focus');
        const meant = cut(older, ',').flatMap(one => {
            if (!one.includes('(')) return [{ text: one, heavy: one }];
            const spaced = one.replace(/\[[^\]]*\]|\([-+\dn\s]*\)|\s*([>+~])\s*/g, (all, between?: string) => between ? ` ${between} ` : all);
            return writtenOut(spaced).flatMap(text => {
                const heavy = text === spaced ? text : evened(text, weight(spaced));
                return heavy === null ? [] : [{ text, heavy }];
            });
        }), selectors = meant.map(({ heavy }) => heavy);
        // (Where the rule says it in older words before, those stand.)
        const lines = cut(body, ';').filter((line, i, all) => !/color-mix\(|\dcq/.test(line) || !all.slice(0, i).some(one => one.split(':')[0] === line.split(':')[0]));
        const declarations = lines.map(line => sides(unmixed(line), rtl())).join(';').replace(/(\d)[dsl](v[hw])\b/g, '$1$2')
            // (Cards are what the parts of a width are asked of: one of 170 pixels.)
            .replace(/([\d.]+)cq[iw]\b/g, 'calc($1*1.7px)');
        const [, wide, high = 1] = /(?:^|;)aspect-ratio:\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/.exec(declarations) ?? [];
        // (One selector that nobody knows costs the others their rule.)
        return [...(/:has\(|::/.test(selector) || !selectors.length ? selectors : [selectors.join()]).map(one => `${one}{${declarations}}`),
            // (Nor has it a use for one that says how high it is.)
            ...wide && !ratio && !/(?:^|;)height:\s*\d/.test(declarations) ? selectors.map(one => `${one}::before{content:"";float:left;padding-top:${100 * +high / +wide}%}`) : [],
            ...flexGap ? [] : meant.flatMap(one => gapRules(one.text, one.heavy, lines, everywhere))];
    }

    /** The rules of a style sheet, or of a block in one, each as one text. */
    function sheet(css: string, everywhere = true): string[] {
        const rules: string[] = [], around = late;
        let depth = 0, from = 0, open = 0;
        late = [];
        // (As a browser reads it: a rule that nothing closes ends with the text, and one brace too many costs the rule after it.)
        const text = `${css}}}}`;
        for (const { 0: mark, index } of text.matchAll(new RegExp(`${QUOTED}|[{}]`, 'g'))) {
            if (mark === '{' && !depth++) open = index;
            if (mark !== '}' || !depth || --depth) continue;
            // (What ends with a semicolon before the rule: an @import.)
            const heads = cut(text.slice(from, open), ';'), head = heads.pop() ?? '', body = text.slice(open + 1, index);
            from = index + 1;
            rules.push(...heads.map(one => `${one};`));
            if (/^@(media|supports|container|layer)/.test(head)) rules.push(`${head}{${sheet(body, false).join('')}}`);
            else if (head.startsWith('@')) rules.push(`${head}{${body}}`);
            else rules.push(...rule(head, body, everywhere));
        }
        rules.push(...late.flatMap(last => last()));
        late = around;
        return rules;
    }
    const plain = new RegExp(`(${QUOTED})|(?:/\\*[^]*?\\*/|\\s){2,}|/\\*[^]*?\\*/|[^\\S ]`, 'g');
    return (css: string, everywhere = true) => sheet(css.replace(plain, (_, quoted?: string) => quoted ?? ' '), everywhere);
}

/** The ids and classes of JE's own style sheets and elements. (Jellyfin's header and search page have one of JE's too.) */
export const OURS = /\bje-(?!header-actions-host|search-)|jellyseerr|jellyfin-?enhanced|jellyfin-release-notes|(?:genre|language)-tags-styles|quality-tag-enhanced|tmdb-review|pause-screen-|(?:arr|letterboxd)-links?-|theme-selector|seerr-detail-|(?:plugin|activity)-icons-|streaming-(?:lookup|settings|result)|mediaInfoItem-/i;
/** Whether an element is JE's or stands in one of JE's: other plugins, themes, the server's Custom CSS and Jellyfin itself keep their styles as they are. */
const isOurs = (element: Element | null): boolean => !!element && !element.matches('html,head,body') && (OURS.test(`${element.id} ${element.getAttribute('class') ?? ''}`) || element.matches('[data-je-playback-info]') || isOurs(element.parentElement));
export const NEWER = /inset|gap|aspect-ratio|color-mix|\d([dsl]v[hw]|cq[iw])|:(is|where|has|focus-visible)|:not\([^)]*[,\s]|(margin|padding)-(block|inline)\s*:/;
/** What there is to look at in what comes onto the page, for the browser to find: a style sheet, and a style in the markup that may say something of the kind. */
const LOOKED_AT = ['style', ...['gap', 'inset', 'aspect-ratio', 'color-mix', 'dv', 'sv', 'lv', 'cqw', 'cqi', '-block', '-inline'].map(word => `[style*="${word}"]`)].join();

/** What a style sheet is for: the classes and ids of each selector, which are all on the page when it finds something. None, when it can be for any page. */
function namesIn(css: string): string[][] {
    const names: string[][] = [], said = (text: string) => (text.match(/[.#][\w-]+/g) ?? []).map(name => name.slice(1));
    for (const [, head = '', body = ''] of css.replace(/\/\*[^]*?\*\/|:not\([^()]*\)/g, '').matchAll(/(?:^|[{};])([^{};]+)(?=\{([^{}]*))/g)) {
        if (!/^\s*@/.test(head)) for (const one of cut(head, ',')) {
            // (What stands in brackets is one of several, which counts where nothing stands outside.)
            const outside = said(one.replace(/\([^]*\)/, '')), each = outside.length ? [outside] : said(one).map(name => [name]);
            if (!each.length && NEWER.test(body)) return [];
            names.push(...each);
        }
    }
    return names;
}

/** Has every style sheet of JE's, those that come later too, and every `style="…"` with something of the kind translated. */
export function followStyles(dom: Pick<Dom, 'createObserver'>, document: Document, engine: OldEngine): void {
    const translate = createTranslation(engine);
    const done = new WeakSet<CSSStyleSheet>(), inline = new Map<string, string>();
    /** The classes and ids that came onto the page so far, and the style sheets that nothing there is for: most are for pages and windows that are not open. */
    const there = new Set<string>(), waiting = new Map<HTMLStyleElement, readonly string[][]>();
    let news = true;
    const put = (sheet: CSSStyleSheet, rules: readonly string[]) => {
        for (const rule of rules) try { sheet.insertRule(isSafeRule(rule) ? rule : '', sheet.cssRules.length); } catch { /* Dropped, as the engine does by itself. */ }
    };
    const extra = document.head.appendChild(document.createElement('style'));

    function sheetOf(style: HTMLStyleElement): void {
        const css = style.textContent ?? '';
        if (style.sheet && !done.has(style.sheet) && NEWER.test(css) && isOurs(style)) { news = true; waiting.set(style, namesIn(css)); }
    }
    function translated(style: HTMLStyleElement): void {
        const css = style.textContent ?? '', { sheet } = style;
        waiting.delete(style);
        if (!sheet || done.has(sheet)) return;
        done.add(sheet);
        // The element keeps its text, which JE compares. (With another text it has another sheet.)
        const rules = translate(css);
        while (sheet.cssRules.length) sheet.deleteRule(0);
        put(sheet, rules);
    }
    function attributeOf(box: Element): void {
        let css = box.getAttribute('style');
        if (!css || !NEWER.test(css) || !isOurs(box)) return box.removeAttribute('data-je-old');
        // (Without what changes with each step of a movement, and what would end the rule.)
        css = cut(css, ';').filter(line => (/^(display|flex|margin)/.test(line) || NEWER.test(line)) && !/[{}]/.test(line)).join(';');
        let name = inline.get(css);
        if (!name && extra.sheet && inline.size < 1000) {
            inline.set(css, name = String(inline.size));
            put(extra.sheet, translate(`[data-je-old="${name}"]{${css}}`, false));
        }
        if (name && box.getAttribute('data-je-old') !== name) box.setAttribute('data-je-old', name);
    }
    /** What stands before text at the end of a box has its space too. */
    function textAfter(last: Element | null): void {
        for (let next = last?.nextSibling; next; next = next.nextSibling) {
            if (next instanceof Element) return;
            if (next instanceof Text && next.data.trim()) last?.setAttribute('data-je-text', '');
        }
    }
    function look(element: Element): void {
        if (element instanceof HTMLStyleElement) sheetOf(element);
        else attributeOf(element);
    }
    const note = ({ id, classList }: Element) => [id, ...classList].forEach(name => { news = news || !there.has(name); there.add(name); });
    const lookIn = (root: Element) => {
        look(root);
        root.querySelectorAll(LOOKED_AT).forEach(look);
        textAfter(root);
        root.querySelectorAll(':last-child').forEach(textAfter);
        [root, ...root.querySelectorAll('[class],[id]')].forEach(note);
    };
    /** Translates what something on the page needs by now. The rest costs nothing: every sheet that changes has the engine style the whole page again. */
    function settle(): void {
        if (news) for (const [style, names] of waiting) if (!style.sheet || !names.length || names.some(all => all.every(name => there.has(name)))) translated(style);
        news = false;
    }
    lookIn(document.documentElement);
    settle();
    // An observer of its own: the shared one leaves out what JE draws in its settings panel and on the cards. A change of a `style` is no reason to
    // look (a row that scrolls and the player's bar are nothing else); a box is looked at as it comes, and when something is put into it.
    dom.createObserver('je-old-styles', records => {
        const boxes = new Set<Element>();
        for (const { target, addedNodes, attributeName } of records) {
            if (!(target instanceof Element)) continue;
            if (attributeName) note(target);
            if (addedNodes.length) boxes.add(target);
            addedNodes.forEach(node => { if (node instanceof Element) lookIn(node); });
        }
        for (const box of boxes) {
            look(box);
            textAfter(box.lastElementChild);
        }
        settle();
    }, document.documentElement, { childList: true, subtree: true, attributeFilter: ['class'] });
}
