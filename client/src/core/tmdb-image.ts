/** A picture's path as TMDB writes them, e.g. /abc123.jpg: safe in an address, an attribute and a CSS url(). */
export const isSafeTmdbImagePath = (path: unknown): path is string => typeof path === 'string' && /^\/[\w.-]+\.(?:jpe?g|png|webp|avif|svg)$/i.test(path);

/**
 * The one way to an address of TMDB's pictures. Empty for a path that is not one, whoever sent it: it can stand in an
 * attribute and in a CSS url() as it is, and leads nowhere else on that host.
 */
export function tmdbImage(size: `w${number}` | 'w1440_and_h320_multi_faces' | 'original', path: unknown): string {
    const file = isSafeTmdbImagePath(path) ? path : '';
    return file && `https://image.tmdb.org/t/p/${size}${file}`;
}
