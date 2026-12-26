/**
 * The three chips of each preset tile on the Colours tab, in that preset's real palette (GET tag-styles, the same answer
 * the web overlays use). All palettes are asked for together, already when somebody goes for the tab, painted together,
 * and kept until the administrator's styles change: shown again, the tiles are complete at once.
 */
import type { TagRuntimeBridge } from '../pipeline/tag-pipeline';
import { optionalApiClient, type PanelBridge } from './host';
import { queryElements } from '../../shared/dom';

type Deps = Pick<PanelBridge, 'genreTags' | 'tagPosterColours' | 'session' | 'pluginConfig'> & Pick<TagRuntimeBridge, 'live'>;
type ChipKind = 'quality' | 'status' | 'rating' | 'genre';
const isChipKind = (value: string): value is ChipKind => value === 'quality' || value === 'status' || value === 'rating' || value === 'genre';

/** Built-in colours of the chips a preset tile shows, for parts a preset leaves alone. */
const CHIP_DEFAULTS: Readonly<Record<ChipKind, { background: string; color: string; border: string }>> = {
    quality: { background: 'rgba(189, 5, 232, 0.95)', color: '#ffffff', border: 'transparent' },
    status: { background: 'rgba(15, 15, 15, 0.72)', color: '#ffffff', border: 'rgba(255, 255, 255, 0.18)' },
    rating: { background: 'rgba(0, 0, 0, 0.85)', color: '#ffc107', border: 'transparent' },
    genre: { background: 'rgba(10, 10, 10, 0.8)', color: '#E0E0E0', border: 'rgba(255, 255, 255, 0.2)' },
};
/** The genre a preset tile shows when the administrator coloured none of their own. */
export const GENRE_SAMPLE = 'drama';
/**
 * The Poster preset's tile: each chip in the colours a different artwork gives it (a red, a blue and a teal poster),
 * through the same normalisation as the cards (tags/tag-poster-colours.js).
 */
const POSTER_SAMPLE_ART: Readonly<Record<ChipKind, readonly [number, number, number]>> = { quality: [178, 34, 34], status: [30, 60, 140], rating: [20, 120, 130], genre: [96, 40, 128] };
/** A palette that takes longer is painted when it comes; the others do not wait for it. */
const TOGETHER_MS = 1000;

/** A field of an untrusted response object. */
const field = (value: unknown, key: string): unknown => value !== null && typeof value === 'object' ? Reflect.get(value, key) : undefined;
/** The colour overrides a tag-styles answer sets for one chip (only non-empty strings). */
const coloursOf = (value: unknown): { background?: string; color?: string; border?: string } => {
    const out: { background?: string; color?: string; border?: string } = {};
    for (const key of ['background', 'color', 'border'] as const) {
        const v = field(value, key);
        if (v) out[key] = String(v);
    }
    return out;
};

/** What the tiles of one opened section need. */
export interface PresetPalettes {
    /** Ask for the palettes that are not here yet. */
    ask(hub: HTMLElement): void;
    /** Paint the tiles, now and with what still comes; `current` ends it with the section. */
    paint(hub: HTMLElement, current: () => boolean): void;
}

/** One for the page: the answers outlive the section that asked for them. */
export function presetPalettes(JE: Deps): PresetPalettes {
    /** By `data-preset`, under the configuration they were asked for; `all` settles when every one has answered or failed. */
    interface Palettes { readonly styles: Map<string, unknown>; readonly all: Promise<unknown>; readonly config: unknown }
    let kept: Palettes | null = null, again: (() => void) | null = null;

    const palettes = (hub: HTMLElement): Palettes | null => {
        const client = optionalApiClient();
        if (!client?.ajax || kept?.config === JE.pluginConfig) return kept;
        const styles = new Map<string, unknown>();
        const all = Promise.all(queryElements(hub, '.je-mth-preset-chips').map(async (box) => {
            const preset = box.dataset.preset ?? '';
            await null; // `mine` is there from here on, also when asking fails at once.
            try {
                styles.set(preset, await client.ajax({ type: 'GET', url: client.getUrl('JellyfinEnhanced/tag-styles', preset && preset !== 'server' ? { preset } : undefined), dataType: 'json' }));
            } catch (err) {
                // The others stand; this one is asked for again the next time the tab is opened.
                if (kept === mine) kept = null;
                console.warn('🪼 Jellyfin Enhanced: could not load a tag colour preset for the panel', err);
            }
        }));
        const mine: Palettes = { styles, all, config: JE.pluginConfig };
        return kept = mine;
    };

    const paintTile = (box: HTMLElement, styles: unknown): void => {
        // Genre: the first genre the administrator coloured, else the sample one.
        const genreField = field(styles, 'genre');
        const genres: object = genreField !== null && typeof genreField === 'object' ? genreField : {};
        const genre = Object.keys(genres).find((key) => key !== '*' && Reflect.get(genres, key)) || GENRE_SAMPLE;
        const quality = field(styles, 'quality');
        const pick: Readonly<Record<ChipKind, unknown>> = {
            quality: field(quality, '4K') || field(quality, '*'),
            status: field(field(styles, 'status'), 'added'),
            rating: field(field(styles, 'rating'), 'community'),
            genre: Reflect.get(genres, genre) || Reflect.get(genres, '*'),
        };
        const glyph = box.querySelector('[data-chip="genre"]');
        if (glyph instanceof HTMLElement && glyph.dataset.jeGenre !== genre) {
            glyph.dataset.jeGenre = genre;
            const icon = glyph.querySelector('.je-mth-chip-glyph');
            if (icon) icon.textContent = JE.genreTags?.iconFor?.(genre) || 'theaters';
        }
        const stylePreset = field(styles, 'preset');
        const posterGroupsField = field(styles, 'posterGroups');
        const posterList: unknown[] = Array.isArray(posterGroupsField) ? posterGroupsField : [];
        const sampled = stylePreset === 'poster' || posterList.length ? JE.tagPosterColours : null;
        queryElements(box, '[data-chip]').forEach((chip) => {
            const chipKind = chip.dataset.chip || 'quality';
            const kind: ChipKind = isChipKind(chipKind) ? chipKind : 'quality';
            // With a preset per group, only the chips of a group under Poster take the artwork's colours.
            const posterGroups = stylePreset === 'poster' ? null : posterList;
            const art = sampled && (!posterGroups || posterGroups.includes(kind)) ? sampled.normalise(POSTER_SAMPLE_ART[kind]) : null;
            const base = sampled && art ? { background: sampled.css(art.background), color: sampled.css(art.text), border: sampled.css(art.border) } : CHIP_DEFAULTS[kind];
            // Overrides the admin set stay on top, field by field. Inline and important, so that the user's own preset
            // stylesheet does not bleed into another tile.
            const colours = { ...base, ...coloursOf(pick[kind]) };
            chip.style.setProperty('background', colours.background, 'important');
            chip.style.setProperty('color', colours.color, 'important');
            chip.style.setProperty('border-color', colours.border || 'transparent', 'important');
        });
    };

    const paint = (hub: HTMLElement, current: () => boolean): void => {
        const asked = palettes(hub);
        if (!asked) return;
        const draw = () => {
            if (!current()) return;
            for (const box of queryElements(hub, '.je-mth-preset-chips')) {
                const preset = box.dataset.preset ?? '';
                if (asked.styles.has(preset)) paintTile(box, asked.styles.get(preset));
            }
        };
        again = () => { if (current()) paint(hub, current); };
        void Promise.race([asked.all, new Promise(resolve => setTimeout(resolve, TOGETHER_MS))]).then(draw);
        void asked.all.then(draw);
    };

    // Another user may not see what this one's administrator page told; new styles make new tiles.
    JE.session?.onUserChange?.('tag-preset-tiles', () => { kept = again = null; });
    JE.live?.feature({ name: 'tag-preset-tiles', config: ['TagStyle*'], apply: () => { kept = null; again?.(); } });

    return { ask: (hub) => { palettes(hub); }, paint };
}
