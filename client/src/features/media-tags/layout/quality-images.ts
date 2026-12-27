import type { TagImages } from '../pipeline/tag-images';
import { childrenOf } from './state';

/** Widest quality tag image, as a multiple of its height (QualityTagImageStore.MaxAspect, native posters). */
const QUALITY_IMAGE_MAX_ASPECT = 5;

/** Whether the browser sizes a box from its height through aspect-ratio (read once). */
let qualityImageBoxSupported: boolean | null = null;

/**
 * Whether a quality image chip can keep the text chip's own box (aspect-ratio and vertical writing modes).
 * Older browsers draw the image in the chip's place at an approximate height instead.
 */
function qualityImageBox(): boolean {
    if (qualityImageBoxSupported === null) {
        const css = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS : null;
        qualityImageBoxSupported = !!css && css.supports('aspect-ratio', '2 / 1') && css.supports('writing-mode', 'vertical-lr');
    }
    return qualityImageBoxSupported;
}

/** Inline paint an image chip sets, important so it wins over Tag Styles and custom CSS colours. */
const QUALITY_IMAGE_PAINT = ['background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'background-origin', 'background-clip', 'border-color', 'box-shadow', 'outline', 'aspect-ratio'];

/**
 * Quality tag images (JE.core.tagImages, #958): a quality chip whose Tag Styles label has an image from the
 * administrator shows the image instead of its text, in every density. The chip keeps its text, padding and
 * border, so its box is exactly as tall as the text chips beside it in every layout, look and tag size: the
 * text sits in a zero-width line that sets the height, the chip takes the image's width from that height
 * (aspect-ratio, measured along the chip's vertical inline axis) and the image paints its whole border box.
 * The text stays readable by dots, the summary pill, tooltips and screen readers.
 * @param node - A quality group display copy.
 * @param images - The lookup, when its entry has loaded.
 * @param enabled - Whether the public configuration lists any image.
 */
export function applyQualityImages(node: HTMLElement, images: TagImages | undefined, enabled: boolean): void {
    if (!images || !enabled) return;
    const boxed = qualityImageBox();
    for (const chip of childrenOf(node)) {
        if (!chip.classList.contains('quality-overlay-label')) continue;
        const image = images.of(chip.dataset.quality);
        if (!image) continue;
        const text = chip.textContent || '';
        const doc = chip.ownerDocument;
        const img = doc.createElement('img');
        img.className = 'je-quality-image';
        img.src = image.src;
        img.width = image.width;
        img.height = image.height;
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        // An image that no longer loads (removed since this page read the configuration) gives the text back.
        img.onerror = () => {
            chip.classList.remove('je-quality-image-chip', 'je-quality-image-box');
            for (const prop of [...QUALITY_IMAGE_PAINT, 'background', 'border', 'padding']) chip.style.removeProperty(prop);
            chip.textContent = text;
        };
        const label = doc.createElement('span');
        label.className = 'je-quality-image-text';
        label.textContent = text;
        chip.replaceChildren(img, label);
        chip.classList.add('je-quality-image-chip');
        if (boxed) {
            // The <img> stays hidden in the chip: it loads the file once (the background reuses it) and
            // reports a failed load. Paint covers the border box, so a transparent border still counts.
            const ratio = Math.min(image.width / image.height, QUALITY_IMAGE_MAX_ASPECT);
            // The box has the image's own shape, so filling it hides the pixel `contain` can leave open at an
            // edge when the box is not a whole number of pixels. Only an image wider than the limit is fitted.
            const size = image.width / image.height > QUALITY_IMAGE_MAX_ASPECT ? 'contain' : '100% 100%';
            chip.classList.add('je-quality-image-box');
            const url = `url("${String(image.src).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;
            const paint: ReadonlyArray<readonly [string, string]> = [['background-color', 'transparent'], ['background-image', url], ['background-size', size],
                ['background-position', 'center'], ['background-repeat', 'no-repeat'], ['background-origin', 'border-box'],
                ['background-clip', 'border-box'], ['border-color', 'transparent'], ['box-shadow', 'none'], ['outline', 'none'],
                ['aspect-ratio', `${Math.round(ratio * 10000) / 10000} / 1`]];
            for (const [prop, value] of paint) chip.style.setProperty(prop, value, 'important');
        } else {
            const paint: ReadonlyArray<readonly [string, string]> = [['background', 'none'], ['border', '0'], ['box-shadow', 'none'], ['padding', '0'], ['outline', 'none']];
            for (const [prop, value] of paint) chip.style.setProperty(prop, value, 'important');
        }
        if (!chip.title) chip.title = text;
    }
}
