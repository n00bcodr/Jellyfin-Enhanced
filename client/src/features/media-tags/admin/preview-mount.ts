/** @file Where the page puts the preview (settings/ui-panel-tag-preview.ts) and what it says about it. */
import { find, must } from './dom';
import type { Config } from './values';
import type { TagPreview, TagPreviewOptions } from '../settings/ui-panel-tag-preview';

/**
 * The plugin configuration the preview draws with: this page's, which stands in for the public one while it draws. The
 * quality tag and award images (#958) and the hidden age ratings only come with the public one. The server gives each custom rule
 * its id there too: here a rule goes by its place in the table, or the preview takes it for none and shows its sample label.
 * @param shared - The public configuration.
 */
export function previewPlugin(config: Config, shared: Config | undefined): Config {
    const rules = Array.isArray(config.CustomTagRules) ? config.CustomTagRules : [];
    return {
        ...config,
        CustomTagRules: rules.map((rule, i) => ({ ...(typeof rule === 'object' ? rule : {}), Id: `preview:${i}` })),
        TagHiddenAgeRatings: shared?.TagHiddenAgeRatings ?? [],
        QualityTagImages: shared?.QualityTagImages ?? null,
        AwardsTagImages: shared?.AwardsTagImages ?? null,
    };
}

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
