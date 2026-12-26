/** @file Where the page puts the preview (settings/ui-panel-tag-preview.ts) and what it says about it. */
import { find, must } from './dom';
import type { TagPreview, TagPreviewOptions } from '../settings/ui-panel-tag-preview';

/** Draw the preview into the page's aside. */
export function mountPreview(root: HTMLElement, create: (mount: HTMLElement, options: TagPreviewOptions) => TagPreview | null, options: TagPreviewOptions): TagPreview | null {
    const mount = must(root, '.je-ta-preview-mount');
    const preview = create(mount, options);
    // The preview's explanation and the native poster line join "How looks are chosen", so the samples and that one
    // disclosure fit beside the settings without a second scroll (the preview updates both in place).
    const why = find(root, '.je-ta-preview-why');
    const foot = mount.querySelector('.je-mtp-foot');
    if (why && foot) why.insertBefore(foot, why.querySelector('.je-ta-preview-note'));
    const nativeLine = root.querySelector('#jeTaNative');
    if (why && nativeLine) why.append(nativeLine);
    return preview;
}
