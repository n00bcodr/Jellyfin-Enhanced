import type { TagImageGroup, TagImages } from '../pipeline/tag-images';
import { childrenOf } from './state';

/** Widest tag image, as a multiple of its height (TagImageStore.MaxAspect, native posters). */
const IMAGE_MAX_ASPECT = 5;

/** Whether the browser sizes a box from its height through aspect-ratio (read once). */
let imageBoxSupported: boolean | null = null;

/**
 * Whether an image chip can keep the text chip's own box (aspect-ratio and vertical writing modes).
 * Older browsers draw the image in the chip's place at an approximate height instead.
 */
function imageBox(): boolean {
    if (imageBoxSupported === null) {
        const css = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS : null;
        imageBoxSupported = !!css && css.supports('aspect-ratio', '2 / 1') && css.supports('writing-mode', 'vertical-lr');
    }
    return imageBoxSupported;
}

/**
 * Inline paint an image chip sets, important so it wins over Tag Styles and custom CSS colours.
 * With flush edges a Tag Styles border is a ring over the chip (--je-tag-ring-color, tag-layout-styles.ts), not its outline.
 */
const IMAGE_PAINT = ['background-color', 'background-image', 'background-size', 'background-position', 'background-repeat', 'background-origin', 'background-clip', 'border-color', 'box-shadow', 'outline', '--je-tag-ring-color', 'aspect-ratio'];

/** The Tag Styles label of a group's chip, or nothing for another element. */
const LABEL_OF: Readonly<Record<TagImageGroup, (chip: HTMLElement) => string | undefined>> = {
    quality: (chip) => (chip.classList.contains('quality-overlay-label') ? chip.dataset.quality : undefined),
    awards: (chip) => (chip.classList.contains('awards-tag') ? chip.dataset.jeAward : undefined),
};

/**
 * Tag images (JE.core.tagImages, #958): a quality or Awards chip whose Tag Styles label has an image from the
 * administrator shows the image instead of its text (and an award's logo), in every density. The chip keeps its
 * text, padding and border, so its box is exactly as tall as the text chips beside it in every layout, look and tag size: the
 * text sits in a zero-width line that sets the height, the chip takes the image's width from that height
 * (aspect-ratio, measured along the chip's vertical inline axis) and the image paints its whole border box.
 * The text stays readable by dots, the summary pill, tooltips and screen readers.
 * The classes keep the name they had when only quality tags took images: custom CSS may name them.
 * @param group - The group of the display copy.
 * @param node - A group display copy.
 * @param images - The lookup, when its entry has loaded.
 * @param keeps - Chips that keep their own content.
 */
export function applyTagImages(group: TagImageGroup, node: HTMLElement, images: TagImages | undefined, keeps?: (chip: HTMLElement) => boolean): void {
    if (!images?.any(group)) return;
    const boxed = imageBox();
    for (const chip of childrenOf(node)) {
        if (keeps?.(chip)) continue;
        const image = images.of(group, LABEL_OF[group](chip));
        if (!image) continue;
        const text = chip.textContent || '';
        const own = [...chip.childNodes];
        const doc = chip.ownerDocument;
        const img = doc.createElement('img');
        img.className = 'je-quality-image';
        img.src = image.src;
        img.width = image.width;
        img.height = image.height;
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        // An image that no longer loads (removed since this page read the configuration) gives the chip's own content back.
        img.onerror = () => {
            chip.classList.remove('je-quality-image-chip', 'je-quality-image-box');
            for (const prop of [...IMAGE_PAINT, 'background', 'border', 'padding']) chip.style.removeProperty(prop);
            chip.replaceChildren(...own);
        };
        const label = doc.createElement('span');
        label.className = 'je-quality-image-text';
        label.textContent = text;
        chip.replaceChildren(img, label);
        chip.classList.add('je-quality-image-chip');
        if (boxed) {
            // The <img> stays hidden in the chip: it loads the file once (the background reuses it) and
            // reports a failed load. Paint covers the border box, so a transparent border still counts.
            const ratio = Math.min(image.width / image.height, IMAGE_MAX_ASPECT);
            // The box has the image's own shape, so filling it hides the pixel `contain` can leave open at an
            // edge when the box is not a whole number of pixels. Only an image wider than the limit is fitted.
            const size = image.width / image.height > IMAGE_MAX_ASPECT ? 'contain' : '100% 100%';
            chip.classList.add('je-quality-image-box');
            const url = `url("${String(image.src).replace(/["\\\n\r]/g, (c) => encodeURIComponent(c))}")`;
            const paint: ReadonlyArray<readonly [string, string]> = [['background-color', 'transparent'], ['background-image', url], ['background-size', size],
                ['background-position', 'center'], ['background-repeat', 'no-repeat'], ['background-origin', 'border-box'],
                ['background-clip', 'border-box'], ['border-color', 'transparent'], ['box-shadow', 'none'], ['outline', 'none'], ['--je-tag-ring-color', 'transparent'],
                ['aspect-ratio', `${Math.round(ratio * 10000) / 10000} / 1`]];
            for (const [prop, value] of paint) chip.style.setProperty(prop, value, 'important');
        } else {
            const paint: ReadonlyArray<readonly [string, string]> = [['background', 'none'], ['border', '0'], ['box-shadow', 'none'], ['padding', '0'], ['outline', 'none'], ['--je-tag-ring-color', 'transparent']];
            for (const [prop, value] of paint) chip.style.setProperty(prop, value, 'important');
        }
        if (!chip.title) chip.title = text;
    }
}
