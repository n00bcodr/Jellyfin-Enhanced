/**
 * @file The Tag Styles editor's contrast helpers (pure): parse a colour, paint
 * it over another, WCAG luminance and contrast, and the badge a ratio earns.
 */
import { fmt } from './format';

export interface Rgba { r: number; g: number; b: number; a: number }
export interface Rgb { r: number; g: number; b: number }

/**
 * Parses `rgba(r, g, b, a)`, `rgb(r, g, b)` or `#rrggbb`.
 * @param css
 * @returns {Rgba|null}
 */
export function rgbaOf(css: unknown): Rgba | null {
    const value = String(css || '').trim().toLowerCase();
    const hex = /^#([0-9a-f]{6})$/.exec(value);
    const digits = hex?.[1];
    if (digits) return { r: parseInt(digits.slice(0, 2), 16), g: parseInt(digits.slice(2, 4), 16), b: parseInt(digits.slice(4, 6), 16), a: 1 };
    const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(value);
    if (!fn) return null;
    return { r: Number(fn[1]), g: Number(fn[2]), b: Number(fn[3]), a: fn[4] === undefined ? 1 : Number(fn[4]) };
}

/**
 * Paints `top` over the opaque colour `under`, rounding to whole channel values.
 * @param top
 * @param under
 * @returns {Rgba}
 */
export function compositeOver(top: Rgba, under: Rgb): Rgba {
    const mix = (t: number, u: number) => Math.round(t * top.a + u * (1 - top.a));
    return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

/**
 * WCAG 2 relative luminance of an opaque colour.
 * @param c
 * @returns {number}
 */
export function luminance(c: Rgb): number {
    const ch = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/**
 * WCAG contrast of text over a chip background, both painted over a dark poster (#262626).
 * @param text
 * @param background
 * @returns {number|null} The ratio (1-21), or null when a colour does not parse.
 */
export function contrastRatio(text: unknown, background: unknown): number | null {
    const t = rgbaOf(text), b = rgbaOf(background);
    if (!t || !b) return null;
    const bg = compositeOver(b, { r: 38, g: 38, b: 38 });
    const fg = compositeOver(t, bg);
    const l1 = luminance(fg), l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * The contrast badge for a ratio: AA from 4.5, AA large only from 3, else low.
 * @param ratio
 * @returns {{level: string, label: string}}
 */
export function contrastLevel(ratio: number): { level: 'aa' | 'large' | 'low'; label: string } {
    if (ratio >= 4.5) return { level: 'aa', label: 'AA' };
    if (ratio >= 3) return { level: 'large', label: fmt('AA large only') };
    return { level: 'low', label: fmt('Low contrast') };
}

type Triple = [number, number, number];
/** What an artwork's dominant colour becomes on a tag (features/media-tags/layout, the Poster preset). */
type Normalise = (dominant: Triple) => { readonly text: readonly number[]; readonly background: readonly number[] };

/** Every pair of colours a poster can give: the same for every tag, so it is worked out once. */
const bands = new WeakMap<Normalise, ReadonlyArray<{ readonly text: string; readonly background: string }>>();

function bandOf(normalise: Normalise): ReadonlyArray<{ readonly text: string; readonly background: string }> {
    const known = bands.get(normalise);
    if (known) return known;
    const css = (v: readonly number[]) => 'rgb(' + v.join(', ') + ')';
    const band = new Map<string, { text: string; background: string }>();
    // Dominant colours around the hue circle, dark to light.
    for (let hue = 0; hue < 360; hue += 10) {
        for (const [s, l] of [[1, 0.15], [1, 0.3], [1, 0.5], [0.6, 0.7], [1, 0.85]] as const) {
            const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = l - c / 2;
            const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
            const { text, background } = normalise([Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]);
            band.set(text.join() + '/' + background.join(), { text: css(text), background: css(background) });
        }
    }
    const all = [...band.values()];
    bands.set(normalise, all);
    return all;
}

let last: { normalise: Normalise; text: string | undefined; background: string | undefined; worst: number } | null = null;

/** The lowest contrast a tag can have on any poster, when only its text or only its background is set and the artwork gives the other. */
export function worstOverPosters(normalise: Normalise, text: string | undefined, background: string | undefined): number {
    // The tags of a group mostly share the colour that is set, and are asked about one after the other.
    if (last?.normalise === normalise && last.text === text && last.background === background) return last.worst;
    let worst = 21;
    for (const band of bandOf(normalise)) {
        const ratio = contrastRatio(text || band.text, background || band.background);
        if (ratio !== null) worst = Math.min(worst, ratio);
    }
    last = { normalise, text, background, worst };
    return worst;
}
