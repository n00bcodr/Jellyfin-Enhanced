import type { Dom } from './runtime';
import type { Older, OlderWords } from './older-words';

/**
 * JE's styles in Chromium 80 to 87 (older Tizen and webOS TVs), which drops a declaration, or a whole rule, with something in
 * it that it does not know. There, and only there, each of JE's style sheets is put on the page again in words those engines
 * know: `inset` and the block and inline shorthands side by side, `:is()`, `:where()` and a list in `:not()` written out, the
 * gap of a flex row (Chrome 84) as margins, a mixed colour as one that is near it, a part of a card's width as that of a common
 * card, and in a box with a ratio something as high as it. What code sets on an element (`cssText`) is dropped before anybody
 * can read it: no `inset` there. A browser from before Chromium 80 needs more, which its own loader
 * brings: older-words.ts. tests/frontend/architecture/old-engine-styles.test.mjs holds every style of the client to this.
 */

/** What a rule, or the rules with the same selector before it, says of a flex box. */
interface Box { display?: string; direction?: string; wrap?: string; row?: string; column?: string; many?: number }

/** What the engine says of itself. */
export interface OldEngine {
    /** Whether it knows a declaration, `(inset:0)`, or a selector, `selector(:focus-visible)`. */
    supports(condition: string): boolean;
    /** Whether the page reads from right to left. */
    rtl(): boolean;
    /** What a browser from before Chromium 80 needs beside that. */
    older?: OlderWords | undefined;
}

/** What is said in quotes, with escaped ones in it, and what is escaped outside them. */
const QUOTED = /"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|\\[^]/.source;

/**
 * The last of what begins at `i` and says nothing of the rule around it, whatever it is: an escaped character, a text in quotes, an
 * address without quotes, after its bracket. -1 for anything else. (What is asked of every line is asked by hand: before Chromium 64
 * each regular expression goes through Jellyfin's own, which takes its time on a TV.)
 */
function sealed(text: string, i: number): number {
    const mark = text[i];
    if (mark === '\\') return i + 1;
    if (mark === '"' || mark === "'") {
        let end = i + 1;
        while (end < text.length && text[end] !== mark && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
        return text[end] === mark ? end : -1;
    }
    if (mark !== '(' || text.slice(Math.max(0, i - 3), i).toLowerCase() !== 'url' || /^\s*["']/.test(text.slice(i + 1, i + 9))) return -1;
    while (i + 1 < text.length && text[i + 1] !== ')') i += text[i + 1] === '\\' ? 2 : 1;
    return i;
}
/** Says of each of the `marks` in `text` where it stands. */
function eachMark(text: string, marks: string, at: (index: number, mark: string) => void): void {
    for (let i = 0; i < text.length; i++) {
        const mark = text[i]!, end = sealed(text, i);
        if (marks.indexOf(mark) >= 0 && (end < 0 || mark === '(')) at(i, mark);
        if (end >= 0) i = end;
    }
}
const has = (text: string, ...some: string[]): boolean => some.some(one => text.indexOf(one) >= 0);
/** `text`, as long as it is, with nothing to read in what is sealed. */
function quiet(text: string): string {
    if (!has(text, '"', "'", '\\', 'url(')) return text;
    let said = '';
    for (let i = 0; i < text.length; i++) {
        const end = sealed(text, i);
        if (end < 0 || text[i] === '(') said += text[i];
        if (end < 0) continue;
        said += '_'.repeat(end + 1 - said.length);
        i = end;
    }
    return said.slice(0, text.length);
}

/** `text` cut at each separator that stands outside brackets and quotes. */
function cut(text: string, separator: ',' | ';' | ' '): string[] {
    const parts: string[] = [];
    let depth = 0, from = 0;
    const take = (to: number) => {
        const part = text.slice(from, to).trim();
        if (part) parts.push(part);
        from = to + 1;
    };
    eachMark(text, `()[]${separator}`, (index, mark) => {
        if (mark === separator) { if (!depth) take(index); } else depth += mark === '(' || mark === '[' ? 1 : -1;
    });
    take(text.length);
    return parts;
}

/** `text` with what `write` makes of the entries in the first brackets that `open` ends with, of what is before it and of what is after them. */
function opened<T>(text: string, open: RegExp, write: (inside: string[], before: string, after: string, name: string | undefined) => T): T | null {
    const plain = open.test(text) ? quiet(text) : '', found = open.exec(plain);
    if (!found) return null;
    const from = found.index + found[0].length;
    let to = from;
    for (let depth = 1; depth && to < plain.length; to++) depth += plain[to] === '(' ? 1 : plain[to] === ')' ? -1 : 0;
    return write(cut(text.slice(from, to - 1), ','), text.slice(0, found.index), text.slice(to), found[1]);
}

/** Whether a rule is one, and each quote and bracket of it closes in it: what a value broke open is not put on the page again. */
export function isSafeRule(rule: string): boolean {
    const open: string[] = [];
    let safe = true;
    eachMark(rule, '"\'(){}/', (index, mark) => {
        if (mark === '/') { if (rule[index + 1] === '*') safe = false; return; }
        // (Only an @media and its like has rules in it, and nothing comes after the end.)
        if ((mark === '{' && open.length && rule[0] !== '@') || (mark === '}' && open.length < 2 && index < rule.length - 1)) safe = false;
        if (mark === '(' || mark === '{') open.push(mark);
        else if (open.pop() !== (mark === ')' ? '(' : mark === '}' ? '{' : mark)) safe = false;
    });
    return safe && !open.length;
}

/** Where the last part of a selector begins. */
const lastPart = (selector: string): number => { const plain = quiet(selector); return Math.max(...[' ', '>', '+', '~'].map(mark => plain.lastIndexOf(mark))) + 1; };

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
        ?? (quiet(selector).replace(/\([^)]*\)/g, '').match(/\[[^\]]*\]|(?:::?|[.#])?[\w-]+/g) ?? []).reduce((all, one) => all + (one.startsWith('#') ? 1e6 : /^(?:::|\w)/.test(one) ? 1 : 1000), 0);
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
    const [{ length: long }] = /^(?:(?!::)[^])*/.exec(quiet(selector))!, text = selector.slice(0, long), end = selector.slice(long), parts = cut(text, ' '), at = parts.length - 1, last = parts[at] ?? '';
    const of = (sum: number, unit: number) => Math.floor(sum / unit) % 1000, over = (unit: number) => of(now, unit) - of(heavy, unit);
    // (A browser looks a rule up by what the last part of its selector says first: that stays outside if it can.)
    for (const [i, first] of [...parts.slice(0, -1).map((_, i) => [i, ''] as const), [at, last.slice(0, /^(?:[.#]?[\w-]+|\[[^\]]*\])?/.exec(quiet(last))![0].length)] as const, [at, ''] as const]) {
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
    return !has(line, 'color-mix(') ? line : opened(line, /color-mix\(/, ([, first = '', second], before, after) => {
        const [, colour = first, share = 50] = /^(.*\S) ([\d.]+)%$/.exec(first) ?? [];
        return unmixed(before + (second === 'transparent' && +share < 50 ? `rgba(128,128,128,${+share / 100})` : colour) + after);
    }) ?? line;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

const length = (size: string) => size === '0' ? '0px' : size;

/** A margin, a distance (inset) or a block or inline padding, side by side. A margin also says how it goes with a gap. */
function sides(line: string, rtl: boolean, vars: boolean): string {
    if ('mpi'.indexOf(line[0] ?? '') < 0) return line;
    const [, kind, at = '', end, value = '', important = ''] = /^(margin|padding|inset)(?:-(top|right|bottom|left|block|inline))?(?:-(start|end))?\s*:([^!]*)(!.*)?$/.exec(line) ?? [];
    if (!kind || (kind === 'padding' && !/block|inline/.test(at))) return line;
    const values = cut(value, ' '), both = at === 'block' ? ['top', 'bottom'] : at === 'inline' ? rtl ? ['right', 'left'] : ['left', 'right'] : at ? [at] : SIDES;
    return both.map((side, i) => {
        const size = values[i] ?? values[i - 2] ?? values[0] ?? '';
        if (end && (end === 'end') !== (i === 1)) return '';
        return kind === 'margin' && vars ? `--je-${side}:${/\bauto\b/.test(size) ? size : `calc(${length(size)} + var(--je-gap-${side},0px))`}${important};margin-${side}:var(--je-${side})${important}`
            : `${kind === 'inset' ? '' : `${kind}-`}${side}:${size}${important}`;
    }).filter(Boolean).join(';');
}

/** The space a gap leaves on one side of what stands in the box, with the margin that has of its own. */
const spaceBy = (vars: boolean) => (side: string | undefined, size: string) => vars ? `--je-gap-${side}:${size};margin-${side}:var(--je-${side},${size})!important;` : `margin-${side}:${size};`;

/** What stands between two parts of a selector, `>`, and what may look like it: in an attribute, `[a=">"]`, or a number, `(2n+1)`. */
const BESIDE = new RegExp(`\\[(?:${QUOTED}|[^\\]"'\\\\])*\\]|\\([-+\\dn\\s]*\\)|\\s*([>+~])\\s*`, 'g');

export function createTranslation(engine: OldEngine) {
    const { supports, rtl } = engine, older: Older | null = engine.older?.(supports, opened, cut) ?? null, vars = older?.vars ?? true, space = spaceBy(vars);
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
            if ('dfgrc'.indexOf(line[0] ?? '') < 0) continue;
            const [, name = '', text = ''] = /^(display|flex-\w+|(?:row-|column-)?gap)\s*:\s*([^!]*[^!\s])/.exec(line) ?? [];
            // (A gap by its name came with Chromium 66. What a margin can be, it can.)
            if (!name || !supports(`(${name.endsWith('gap') ? 'margin' : name}:${text})`)) continue;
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
        const plainFocus = focusVisible ? selector : selector.replace(/:focus-visible/g, ':focus');
        const meant = cut(older?.selector(plainFocus) ?? plainFocus, ',').flatMap(one => {
            if (!one.includes('(')) return [{ text: one, heavy: one }];
            const spaced = one.replace(BESIDE, (all, between?: string) => between ? ` ${between} ` : all);
            return writtenOut(spaced).flatMap(text => {
                const heavy = text === spaced ? text : evened(text, weight(spaced));
                return heavy === null ? [] : [{ text, heavy }];
            });
        }), selectors = meant.map(({ heavy }) => heavy);
        // (Where the rule says it in older words before, those stand.)
        const said = cut(body, ';').filter((line, i, all) => !has(line, 'color-mix(', 'cq') || !/color-mix\(|\dcq/.test(line) || !all.slice(0, i).some(one => one.split(':')[0] === line.split(':')[0])).map(unmixed);
        const { lines: inWords, inside } = older?.rule(said, () => known(selectors[0] ?? selector).column) ?? { lines: said, inside: [] };
        const lines = vars ? inWords : inWords.map(unmixed), declarations = lines.map(line => sides(line, rtl(), vars)).join(';').replace(/(\d)[dsl](v[hw])\b/g, '$1$2')
            // (Cards are what the parts of a width are asked of: one of 170 pixels.)
            .replace(/([\d.]+)cq[iw]\b/g, 'calc($1*1.7px)');
        const [, wide, high = 1] = ratio || !has(declarations, 'aspect-ratio') ? [] : /(?:^|;)aspect-ratio:\s*([\d.]+)(?:\s*\/\s*([\d.]+))?/.exec(declarations) ?? [];
        // (One selector that nobody knows costs the others their rule.)
        const rules = [...((older ? /:has\(|::|:focus-within| i\]/ : /:has\(|::/).test(selector) || !selectors.length ? selectors : [selectors.join()]).map(one => `${one}{${declarations}}`),
            // (Nor has it a use for one that says how high it is.)
            ...wide && !/(?:^|;)height:\s*\d/.test(declarations) ? selectors.map(one => `${one}::before{content:"";float:left;padding-top:${100 * +high / +wide}%}`) : [],
            ...inside.flatMap(([which, what]) => selectors.map(one => `${one}${which}{${what}}`)),
            ...flexGap ? [] : meant.flatMap(one => gapRules(one.text, one.heavy, lines, everywhere))];
        return older ? rules.map(older.flat) : rules;
    }

    /** The steps of a movement, in words the engine knows. */
    const steps = (body: string): string => body.replace(/\{([^{}]*)\}/g, (_, step: string) => `{${older?.rule(cut(step, ';').map(unmixed)).lines.join(';') ?? step}}`);

    /** The rules of a style sheet, or of a block in one, each as one text. */
    function sheet(css: string, everywhere = true): string[] {
        const rules: string[] = [], around = late, brackets: string[] = [];
        let from = 0, open = 0;
        late = [];
        // (As a browser reads it: a rule that nothing closes ends with the text, one brace too many or a semicolon costs the rule after it,
        // and what stands in brackets goes on past a brace. A text that is broken may not become a rule that the browser would not have.)
        const text = `${css}}}}`;
        eachMark(text, '{}()[]', (index, mark) => {
            const opening = mark === '}' ? '{' : mark === ')' ? '(' : mark === ']' ? '[' : '';
            if (!opening) {
                if (mark === '{' && !brackets.length) open = index;
                brackets.push(mark);
            }
            if (!opening || brackets[brackets.length - 1] !== opening) return;
            brackets.pop();
            if (mark !== '}' || brackets.length) return;
            const body = text.slice(open + 1, index);
            let head = text.slice(from, open).trim();
            from = index + 1;
            // (What ends with a semicolon: an @import, before every rule.)
            for (let [one = ''] = cut(head, ';'); head[0] === '@' && one !== head; [one = ''] = cut(head, ';')) {
                if (rules.every(rule => rule.startsWith('@import'))) rules.push(`${one};`);
                head = head.slice(one.length).replace(/^\s*;\s*/, '');
            }
            if (cut(head, ';')[0] !== head) return;
            if (/^@(media|supports|container|layer)/.test(head)) rules.push(`${head}{${sheet(body, false).join('')}}`);
            else if (head.startsWith('@')) rules.push(`${older?.head(head) ?? head}{${older && /^@keyframes/.test(head) ? steps(body) : body}}`);
            else rules.push(...rule(head, body, everywhere));
        });
        rules.push(...late.flatMap(last => last()));
        late = around;
        return rules;
    }
    const plain = new RegExp(`(${QUOTED})|(?:/\\*[^]*?\\*/|\\s){2,}|/\\*[^]*?\\*/|[^\\S ]`, 'g');
    const read = (css: string) => { const text = css.replace(plain, (_, quoted?: string) => quoted ?? ' '); older?.note(text, quiet(text)); return text; };
    return Object.assign((css: string, everywhere = true) => sheet(read(css), everywhere), {
        /** Takes notice of the variables in a style sheet that is translated later. */
        note(css: string) { if (older) read(css); },
        /** For a browser from before Chromium 80, which has everything of JE's translated. */
        older,
    });
}

/** The ids and classes of JE's own style sheets and elements. (Jellyfin's header and search page have one of JE's too.) */
export const OURS = /\bje-(?!header-actions-host|search-)|jellyseerr|jellyfin-?enhanced|jellyfin-release-notes|(?:genre|language)-tags-styles|quality-tag-enhanced|tmdb-review|pause-screen-|(?:arr|letterboxd)-links?-|theme-selector|seerr-detail-|(?:plugin|activity)-icons-|streaming-(?:lookup|settings|result)|mediaInfoItem-/i;
/** Whether an element is JE's or stands in one of JE's: other plugins, themes, the server's Custom CSS and Jellyfin itself keep their styles as they are. */
const isOurs = (element: Element | null): boolean => !!element && !element.matches('html,head,body') && (OURS.test(`${element.id} ${element.getAttribute('class') ?? ''}`) || element.matches('[data-je-playback-info]') || isOurs(element.parentElement));
export const NEWER = /inset|gap|aspect-ratio|color-mix|\d([dsl]v[hw]|cq[iw])|:(is|where|has|focus-visible)|:not\([^)]*[,\s]|(margin|padding)-(block|inline)\s*:/;
/** What there is to look at in what comes onto the page, for the browser to find: a style sheet, and a style in the markup that may say something of the kind. */
const lookedAt = (more: readonly string[] = []) => ['style', ...[...more, 'gap', 'inset', 'aspect-ratio', 'color-mix', 'dv', 'sv', 'lv', 'cqw', 'cqi', '-block', '-inline'].map(word => `[style*="${word}"]`)].join();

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
    const translate = createTranslation(engine), { older } = translate, LOOKED_AT = lookedAt(older?.words), isNewer = (css: string) => !!older || NEWER.test(css);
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
        if (css && style.sheet && !done.has(style.sheet) && isNewer(css) && isOurs(style)) { news = true; translate.note(css); waiting.set(style, namesIn(quiet(css))); }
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
        if (!css || !isNewer(css) || !isOurs(box)) return box.removeAttribute('data-je-old');
        // (Without what changes with each step of a movement, what hides the box, which nobody would take back, and what would end the rule.)
        css = cut(css, ';').filter(line => (/^(display|flex|margin)/.test(line) || NEWER.test(line) || older?.words.some(word => line.includes(word))) && !/[{}]|^display:\s*none/.test(line)).join(';');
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
