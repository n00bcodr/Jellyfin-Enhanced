/**
 * A rule of JE's for a browser from before Chromium 80 (TVs back to 2016), which lacks more than old-styles.ts says for Chromium 80 to
 * 87: `min()`, `max()`, `clamp()` and `env()`, a grid (before 57), variables (before 49), and some that it knows by its own older name.
 * What it cannot say comes as near as it can: a size of the two or three that it is of, a row that wraps for a grid. The loader for such
 * browsers brings it (bootstrap/loader/old-entry.ts); nobody else gets it.
 */
export interface Older {
    /** The declarations of a rule in words the engine knows, and what they say of what stands in the box: `>:nth-child(1)` and its declarations. `gap`: the one between two columns that a rule before it set. */
    rule(lines: readonly string[], gap?: () => string | undefined): { lines: string[]; inside: (readonly [selector: string, declarations: string])[] };
    selector(selector: string): string;
    /** The name of an at-rule: `@keyframes`. */
    head(head: string): string;
    /** A finished rule. */
    flat(rule: string): string;
    /** Notes the variables that a style sheet sets, without its comments: an engine that has none gets their values, another one is told which size counts. `plain`: the same with nothing in what is in quotes. */
    note(css: string, plain: string): void;
    /** Whether the engine has variables. */
    readonly vars: boolean;
    /** What a `style="…"` has in it that needs this. */
    readonly words: readonly string[];
}
/** Null for an engine that needs none of it. */
export type OlderWords = (supports: (condition: string) => boolean, opened: Opened, cut: Cut) => Older | null;

type Opened = <T>(text: string, open: RegExp, write: (inside: string[], before: string, after: string, name: string | undefined) => T) => T | null;
type Cut = (text: string, separator: ',' | ';' | ' ') => string[];

/**
 * What `text` comes to in pixels, with a window of this size; NaN for what is no size. What depends on the element is guessed: text of
 * the page's own size (`em`), in a box half as wide as the window (`%`).
 */
export function amount(text: string, { width, height, rem }: { width: number; height: number; rem: number }): number {
    const units: Record<string, number> = { '': 1, px: 1, vw: width / 100, vh: height / 100, rem, em: rem, '%': width / 200 }, tokens = text.replace(/calc\(/g, '(').replace(/(\d)[dsl](v[hw])\b/g, '$1$2').match(/[\d.]+[a-z%]*|[^\s\d]/g) ?? [];
    let at = 0;
    const one = (): number => {
        const token = tokens[at++] ?? '';
        if (token === '-') return -one();
        if (token === '(') { const inner = sum(); return tokens[at++] === ')' ? inner : NaN; }
        const [, number = '', unit = ''] = /^([\d.]+)([a-z%]*)$/.exec(token) ?? [];
        return number ? +number * (units[unit] ?? NaN) : NaN;
    };
    const product = (): number => {
        let all = one();
        while (tokens[at] === '*' || tokens[at] === '/') all = tokens[at++] === '*' ? all * one() : all / one();
        return all;
    };
    const sum = (): number => {
        let all = product();
        while (tokens[at] === '+' || tokens[at] === '-') all = tokens[at++] === '+' ? all + product() : all - product();
        return all;
    };
    const all = sum();
    return at < tokens.length ? NaN : all;
}

const byte = (text: string, at: number) => parseInt(text.slice(at, at + 2), 16);

/** `size`: how large the window is, and a `rem`. `valueOf`: what the page says for a variable, if anything: Jellyfin's theme, or JE's code. */
export const olderWords = (size: () => { width: number; height: number; rem: number }, valueOf: (variable: string) => string): OlderWords => (supports, opened, cut) => {
    // (The last of what it is about, Chrome 80.)
    if (supports('(overflow-wrap:anywhere)')) return null;
    const window = size(), vars = supports('(--a:0)'), grid = supports('(display:grid)'), alpha = supports('(color:#11223344)'), spaced = supports('(color:rgb(1 2 3 / 4%))'),
        contents = supports('(display:contents)'), sizes = supports('(width:min(1px,2px))'), within = supports('(width:calc(calc(1px)))'), insets = supports('(width:env(a,1px))');
    const values = new Map<string, string>();

    /** Every function of that name in a line, replaced by what `write` makes of what it is given. */
    const each = (line: string, open: RegExp, write: (inside: string[], name: string) => string | null, times = 0): string | null => {
        const next = opened(line, open, (inside, before, after, name = '') => { const made = write(inside, name); return made === null || times > 40 ? { none: true } : { line: before + made + after }; });
        return !next ? line : 'none' in next ? null : each(next.line, open, write, times + 1);
    };
    const px = (text: string) => amount(each(text, /\bvar\(/, ([variable = '', ...fallback]) => values.get(variable) ?? (fallback.join() || null)) ?? '?', window);
    /** The one of the sizes that counts: worked out, or as it is where that depends on the element. */
    function sized(text: string): string {
        return sizes ? text : each(text, /\b(min|max|clamp)\(/, (inside, name) => {
            const all = inside.map(sized), amounts = all.map(px), [least = 0, middle = 0, most = 0] = amounts;
            const winner = name === 'clamp' ? Math.max(least, Math.min(middle, most)) : Math[name as 'min' | 'max'](...amounts);
            // (Over nothing at all stands what the page sets later.)
            const found = all[isNaN(winner) ? name === 'clamp' ? 1 : amounts.findIndex(isNaN) : name === 'max' && !least && all[1]?.includes('var(') ? 1 : amounts.indexOf(winner)] ?? '';
            return /%|[\d.]em\b|var\(/.test(found) || isNaN(winner) ? `calc(${found})` : `${Math.round(winner * 1000) / 1000}${/[a-z]/.test(all.join()) ? 'px' : ''}`;
        }) ?? text;
    }

    /** Three numbers of a colour with commas. For another one's variable what it says now: it has none, and may be no colour that this engine reads. */
    const commas = (text: string) => text.trim().replace(/^var\((--(?!je-)[\w-]+)\s*,\s*([^]*)\)$/, (_, variable: string, otherwise: string) => {
        const now = valueOf(variable).trim();
        return /^\d+ +\d+ +\d+$/.test(now) ? now : otherwise;
    }).replace(/^(\d+) +(\d+) +(\d+)$/, '$1,$2,$3');
    /** `rgb(1 2 3 / 50%)` with commas. */
    const parted = (text: string) => spaced ? text : text.replace(/\brgba?\(((?:[^()]|\([^()]*\))*)\)/g, (whole, inside: string) => {
        const [colour = '', share] = inside.split(/\s+\/\s+/), three = commas(colour);
        return share ? `rgba(${three},${share.endsWith('%') ? parseFloat(share) / 100 : share})` : /^\d+,\d+,\d+$/.test(three) ? `rgb(${three})` : whole;
    });
    /** What a variable is set to: three numbers, or what stands for them, are for a colour. */
    const channels = (text: string) => spaced || !/\d+ +\d+ +\d+\)?\s*$/.test(text) ? text : commas(text);
    /** Before Chrome 51 a calc() has no other in it: brackets say the same. */
    function flat(text: string): string {
        const open: boolean[] = [];
        return within ? text : text.replace(/calc\(|[()]/g, mark => {
            if (mark === ')') { open.pop(); return mark; }
            const within = open.includes(true);
            open.push(mark !== '(');
            return within ? '(' : mark;
        });
    }

    /** What code sets a colour of a whole window to, where there are no variables: it stands in the text of the rule then, and is a colour and nothing else. */
    const byCode = (variable: string): string | undefined => {
        const value = /-(accent|box)$/.test(variable) ? valueOf(variable).trim() : '';
        return /^(#[\da-f]+|[a-z]+|(rgb|hsl)a?\([\d.,%/ ]+\))$/i.test(value) ? value : undefined;
    };

    /** What was said before, and how: the same lines come many times, and these browsers are slow. */
    const before = new Map<string, readonly string[]>();
    const line = (text: string): readonly string[] => {
        const known = before.get(text);
        if (known) return known;
        const said = older(text);
        if (vars || !text.includes('var(')) before.set(text, said);
        return said;
    };
    /** A declaration in older words; none when it says something of a variable that nobody set. */
    function older(text: string): string[] {
        const colon = text.indexOf(':'), name = text.slice(0, colon).trim();
        if (colon < 1) return [text];
        if (name.startsWith('--')) return vars ? [`${name}:${sized(channels(text.slice(colon + 1)))}`] : [];
        let value: string | null = text.slice(colon + 1).trim();
        if (!vars) value = each(value, /\bvar\(/, ([variable = '', ...fallback]) => byCode(variable) ?? values.get(variable) ?? (fallback.length ? fallback.join() : null));
        if (value === null) return [];
        if (!insets) value = each(value, /\benv\(/, ([, fallback = '0px']) => fallback) ?? value;
        // (Cards are what the parts of a width are asked of: one of 170 pixels, as in old-styles.ts.)
        value = parted(value).replace(/([\d.]+)cq[iw]\b/g, 'calc($1*1.7px)');
        // As wide as this, and never wider than its box: both can be said.
        const [, limit, part] = /^min\(([^,()]+),\s*([\d.]+%)\)$/.exec(value) ?? /^min\((?=([\d.]+%),\s*([^,()]+)\)$)/.exec(value) ?? [], [whole, share] = limit?.endsWith('%') ? [part, limit] : [limit, part];
        if (!sizes && whole && share && /^(width|height)$/.test(name)) return [`${name}:${sized(whole)}`, `max-${name}:${share}`];
        value = sized(value);
        if (!alpha) value = value.replace(/#(?:([\da-f]{8})|([\da-f]{4}))\b/gi, (_, long?: string, short = '') => {
            const all = long ?? short.replace(/./g, '$&$&');
            return `rgba(${byte(all, 0)},${byte(all, 2)},${byte(all, 4)},${Math.round(byte(all, 6) / 2.55) / 100})`;
        });
        if (name === 'overflow-wrap') value = value.replace('anywhere', 'break-word');
        if (/^overflow(-[xy])?$/.test(name)) value = value.replace(/\bclip\b/g, 'hidden');
        if (!grid && /^(align|justify)-/.test(name)) value = value.replace(/^(start|end)\b/, 'flex-$1');
        if (name === 'display' && !contents && /contents/.test(value)) return [];
        const bare = value.replace(/\s*!important$/, ''), knows = (as: string, what: string) => supports(`(${as}:${what})`);
        if (/gap$/.test(name)) return [...knows(name, bare) || !grid ? [] : [`grid-${name}:${value}`], `${name}:${value}`];
        // (One of them says that it knows a shape by such a name, and does nothing with it.)
        if (name !== 'aspect-ratio' && !knows(name, bare)) {
            if (knows(`-webkit-${name}`, bare)) return [`-webkit-${name}:${value}`];
            if (/^(fit|max|min)-content/.test(value) && knows(name, `-webkit-${bare}`)) return [`${name}:-webkit-${value}`];
        }
        // (Without the prefix these are for an SVG alone at first. What takes back what was said under the other name says it there too.)
        const shape = name === 'clip-path' ? 'inset(0)' : name === 'filter' ? 'blur(1px)' : '';
        if (shape && !knows(name, shape)) return [`-webkit-${name}:${value}`, `${name}:${value}`];
        return [`${name}:${value}`];
    }

    /** A grid as a flex box: cards that fill the row, a number of columns of one width, columns side by side, or one below the other. */
    function flexed(all: readonly string[], before?: () => string | undefined): ReturnType<Older['rule']> {
        // (What stands in one column comes in the order of the columns, and what stands in all of them in a line of its own.)
        const lines = all.flatMap(one => {
            const [, place] = /^grid-column:\s*(\d+|1 \/ -1)$/.exec(one) ?? [];
            return !place ? [one] : place.includes('/') ? [one, 'flex:1 1 100%', 'max-width:100%'] : [one, `order:${place}`];
        });
        const said = (name: RegExp) => lines.filter(one => name.test(one)).pop()?.replace(/^[^:]*:\s*/, '') ?? '';
        const display = said(/^display:/), columns = said(/^grid-template-columns:/), gap = cut(said(/^(column-)?gap:/), ' ').pop() ?? before?.() ?? '0px';
        // (Columns alone are for a box that another rule made.)
        if (!/grid/.test(display) && (display || !columns)) return { lines, inside: [] };
        const flex = (...more: string[]) => lines.flatMap(one => one.startsWith('display:') ? [one.replace('grid', 'flex'), ...more] : /^grid-(?!row|column|area)/.test(one) ? [] : [one]);
        const [, times = '', of = ''] = /^repeat\(\s*([\w-]+)\s*,\s*([^]*)\)$/.exec(columns) ?? [];
        if (/^auto-/.test(times)) {
            const least = opened(of, /\bminmax\(/, ([first]) => first) ?? of;
            return { lines: flex('flex-wrap:wrap'), inside: [['>*', `flex:1 1 ${least};max-width:calc(${least}*1.6)`]] };
        }
        if (+times && /fr/.test(of)) return { lines: flex('flex-wrap:wrap'), inside: [['>*', `width:calc(100%/${times} - ${gap === '0' ? '0px' : gap});box-sizing:border-box`]] };
        const tracks = times ? Array.from({ length: +times }, () => of) : cut(columns.replace(/\[[^\]]*\]/g, ''), ' ');
        if (tracks.length < 2 && !display) return { lines: [...lines, 'flex-direction:column'], inside: [] };
        if (tracks.length < 2) {
            const [down = '', across = down] = cut(said(/^place-(items|content):/), ' ');
            const to = (where: string) => where === 'start' || where === 'end' ? `flex-${where}` : where;
            return { lines: flex('flex-direction:column', ...down ? [`justify-content:${to(down)}`, `align-items:${to(across)}`] : []), inside: [] };
        }
        return { lines: flex(), inside: tracks.map((track, i) => [`>:nth-child(${i + 1})`, /fr/.test(track) ? `flex:${/([\d.]+)fr/.exec(track)?.[1] ?? 1} 1 0%;min-width:0` : /auto|content/.test(track) ? 'flex:0 0 auto' : `flex:0 0 ${sized(track.replace(/^minmax\([^,]+,|^fit-content\(|\)$/g, ''))}`] as const) };
    }

    return {
        vars, words: ['min(', 'max(', 'clamp(', 'env(', 'grid', 'filter', ...vars ? [] : ['var(']],
        rule: (lines, gap) => {
            let said = lines.flatMap(line);
            // (A picture that says only how wide it is, and in what shape: one drawn in lines would be 150 pixels high.)
            const shape = lines.map(one => /^aspect-ratio:\s*auto ([\d.]+)(?:\s*\/\s*([\d.]+))?/.exec(one)).find(Boolean), wide = said.filter(one => /^width:/.test(one)).pop()?.slice(6);
            if (shape && wide) said = said.map(one => /^height:\s*auto/.test(one) ? `height:calc((${wide})*${shape[2] ?? 1}/${shape[1]})` : one);
            // (In a column that has only a highest height, 38 begins with the 0 of `flex: 1` and stays there: what scrolls is as high as what is in it, and gives way before all others.)
            if (!vars && said.some(one => /^overflow(-y)?:\s*(auto|scroll)/.test(one))) said = said.map(one => one.replace(/^flex:\s*1$/, 'flex:1 99999 auto'));
            return grid ? { lines: said, inside: [] } : flexed(said, gap);
        },
        selector: selector => grid ? selector : selector.replace(/::placeholder/g, '::-webkit-input-placeholder'),
        head: head => /^@keyframes/.test(head) && !supports('(animation:none)') ? head.replace('@', '@-webkit-') : head,
        note: (css, plain) => {
            for (const { index, 0: { length }, 1: before = '', 2: name = '', 3: value = '' } of plain.matchAll(/([;{]\s*)(--[\w-]+)(?=\s*:\s*([^;{}]+))/g)) {
                const from = plain.indexOf(value, plain.indexOf(':', index + before.length + name.length) + 1);
                if (length && !values.has(name)) values.set(name, channels(css.slice(from, from + value.length).replace(/!important\s*$/, '').trim()));
            }
        },
        flat,
    };
};
