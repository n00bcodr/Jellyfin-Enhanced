import { isRecord, own, type JsonRecord } from './dto';

// ── Quality tag images ──────────────────────────────────────────────
// The image an administrator uploaded for a quality tag (#958), drawn
// instead of the chip's text, from the public configuration's
// QualityTagImages ({"4K": {Slug, Version, Width, Height}}), keyed by the
// Tag Styles label that colours the chip. layout/quality-images.ts applies
// it. Native posters draw the same files (Shared/MediaTags/PosterTags/QualityTagImages.cs).
export interface TagImage {
    src: string;
    width: number;
    height: number;
}

export interface TagImages {
    /** The image for quality chips of this Tag Styles label, or null to keep their text. */
    of(label: unknown): TagImage | null;
}

/**
 * @param plugin - The public configuration, read at call time (it is replaced when settings are saved).
 * @param url - ApiClient.getUrl when there is one, read at call time.
 */
export function createTagImages(plugin: () => JsonRecord | undefined,
    url: () => ((path: string, query: Record<string, string>) => string) | null): TagImages {
    return {
        of(label) {
            const map = plugin()?.QualityTagImages;
            if (!isRecord(map) || label === null || label === undefined) return null;
            const entry = own(map, String(label));
            if (!isRecord(entry) || typeof entry.Slug !== 'string' || !/^[a-z0-9-]+$/.test(entry.Slug)) return null;
            const width = Number(entry.Width) || 0;
            const height = Number(entry.Height) || 0;
            if (width <= 0 || height <= 0) return null;
            const path = `JellyfinEnhanced/quality-tag-image/${entry.Slug}`;
            const query = { v: typeof entry.Version === 'string' ? entry.Version : '' };
            const getUrl = url();
            const src = getUrl ? getUrl(path, query) : `/${path}?v=${encodeURIComponent(query.v)}`;
            return { src, width, height };
        },
    };
}
