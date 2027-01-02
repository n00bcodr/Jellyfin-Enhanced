/**
 * The stylesheet of a group's image chips (#958, layout/tag-images.ts): the picture is the badge. The chip keeps the
 * padding, border and font size every layout, look and tag size gives a text chip, so it is exactly as tall as one: its
 * text is a zero-width line (still read by screen readers) and the chip's inline axis runs down, so the inline
 * aspect-ratio (the image's own, at most five times as wide as high like TagImageStore.MaxAspect) turns that height into
 * the width. The image is the chip's background over the whole border box, set inline.
 * @param chip - The class of the group's chips.
 * @param height - About a text chip's height, for browsers without aspect-ratio, which show the image alone.
 */
export const tagImageCss = (chip: string, height: string): string => `
                .${chip}.je-quality-image-box {
                    display: block;
                    writing-mode: vertical-lr;
                    box-sizing: border-box;
                    min-width: 0;
                }
                .${chip}.je-quality-image-box .je-quality-image { display: none; }
                .${chip}.je-quality-image-box .je-quality-image-text {
                    display: block;
                    writing-mode: horizontal-tb;
                    width: 0;
                    overflow: hidden;
                    white-space: nowrap;
                    color: transparent;
                }
                .${chip}.je-quality-image-chip:not(.je-quality-image-box) {
                    display: block;
                    line-height: 0;
                }
                .${chip}:not(.je-quality-image-box) .je-quality-image {
                    display: block;
                    height: calc(${height});
                    width: auto;
                    max-width: calc(5 * (${height}));
                    object-fit: contain;
                }
                .${chip}:not(.je-quality-image-box) .je-quality-image-text {
                    position: absolute;
                    width: 1px;
                    height: 1px;
                    overflow: hidden;
                    clip-path: inset(50%);
                    white-space: nowrap;
                }
`;
