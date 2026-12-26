/**
 * Style for a link of JE's own among Jellyfin's on an item's page while Druidblack's metadata icons are on (the loader
 * marks the page, bootstrap/loader/boot.ts). His sheet takes the pill off Jellyfin's links by their address and knows none
 * of JE's, which would keep the theme's. The border that says how much of a title is there stays.
 */
export const flatLink = (link: string): string =>
    `[data-je-metadata-icons] .itemExternalLinks > ${link} { background: none !important; padding: 0 !important; border-radius: 0 !important; }`;
