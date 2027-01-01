import { isRecord, own, type JsonRecord } from './dto';

// ── Tag images ──────────────────────────────────────────────
// The image an administrator uploaded for a quality tag or an award (#958),
// drawn instead of the chip's own content, from the public configuration's
// QualityTagImages and AwardsTagImages ({"4K": {Slug, Version, Width, Height}}),
// keyed by the Tag Styles label that colours the chip. layout/tag-images.ts
// applies it. Native posters draw the same files (Shared/MediaTags/PosterTags/TagImages.cs).
export interface TagImage {
    src: string;
    width: number;
    height: number;
}

/** The groups whose chips take an image: the public setting that lists them and the route that serves them. */
const SOURCES = {
    quality: { setting: 'QualityTagImages', route: 'quality-tag-image' },
    awards: { setting: 'AwardsTagImages', route: 'awards-tag-image' },
} as const;

export type TagImageGroup = keyof typeof SOURCES;

/** Whether chips of this group take an image. */
export const takesImages = (group: string): group is TagImageGroup => group === 'quality' || group === 'awards';

/** How award images are drawn when they are larger than the tags (Configuration/AwardImageSettings.cs). */
export interface LargeAwards {
    /** Percent of the card's shorter side, for each award drawn larger than the tags. */
    sizes: Readonly<Record<string, number>>;
    /** Every image one above the other or side by side, or only the first one with the other awards as text. */
    arrangement: 'stack' | 'row' | 'single';
}

/**
 * The sizes a stored AwardsTagImageSizes document ({"oscar":40}) gives, without the awards that stay as small as the
 * tags. An unreadable document gives none.
 */
export function awardImageSizes(doc: unknown): Record<string, number> {
    if (typeof doc !== 'string' || !doc) return {};
    let parsed: unknown;
    try { parsed = JSON.parse(doc); } catch { return {}; }
    if (!isRecord(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([id, value]) => (typeof value === 'number' && value > 0 ? [[id, Math.min(50, Math.max(10, value))]] : [])));
}

export interface TagImages {
    /** How large award images are drawn, or null while they are as tall as the tags or there are none. */
    largeAwards(): LargeAwards | null;
    /** Whether the administrator uploaded any image for this group. */
    any(group: TagImageGroup): boolean;
    /** The image for a group's chips of this Tag Styles label, or null to keep their own content. */
    of(group: TagImageGroup, label: unknown): TagImage | null;
}

/**
 * @param plugin - The public configuration, read at call time (it is replaced when settings are saved).
 * @param url - ApiClient.getUrl when there is one, read at call time.
 */
export function createTagImages(plugin: () => JsonRecord | undefined,
    url: () => ((path: string, query: Record<string, string>) => string) | null): TagImages {
    return {
        any: (group) => isRecord(plugin()?.[SOURCES[group].setting]),
        largeAwards() {
            const config = plugin();
            const sizes = awardImageSizes(config?.AwardsTagImageSizes);
            if (!Object.keys(sizes).length || !isRecord(config?.AwardsTagImages)) return null;
            const chosen = config?.AwardsTagImageArrangement;
            return { sizes, arrangement: chosen === 'row' || chosen === 'single' ? chosen : 'stack' };
        },
        of(group, label) {
            const { setting, route } = SOURCES[group];
            const map = plugin()?.[setting];
            if (!isRecord(map) || label === null || label === undefined) return null;
            const entry = own(map, String(label));
            if (!isRecord(entry) || typeof entry.Slug !== 'string' || !/^[a-z0-9-]+$/.test(entry.Slug)) return null;
            const width = Number(entry.Width) || 0;
            const height = Number(entry.Height) || 0;
            if (width <= 0 || height <= 0) return null;
            const path = `JellyfinEnhanced/${route}/${entry.Slug}`;
            const query = { v: typeof entry.Version === 'string' ? entry.Version : '' };
            const getUrl = url();
            const src = getUrl ? getUrl(path, query) : `/${path}?v=${encodeURIComponent(query.v)}`;
            return { src, width, height };
        },
    };
}
