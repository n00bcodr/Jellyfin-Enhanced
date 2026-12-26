import { settingsUi } from '../host';
import { tagRulesHost } from '../rules-host';
import { createTagLayout } from './tag-layout';
import { followTitleLink } from '../../shared/open-title';
const bridge = tagRulesHost();
bridge.core ??= {};
const layout = createTagLayout({
    get currentSettings() { return bridge.currentSettings || {}; },
    get pluginConfig() { return bridge.pluginConfig || {}; },
    core: {
        get tagLook() { return bridge.core?.tagLook; },
        ui: {
            injectCss: (id, css) => bridge.core?.ui?.injectCss(id, css),
            isScrolling: () => bridge.core?.ui?.isScrolling?.() ?? false,
        },
        dom: { afterNextPaint: callback => bridge.core?.dom?.afterNextPaint ? bridge.core.dom.afterNextPaint(callback) : requestAnimationFrame(callback) },
        tagRenderer: { isIgnoredContext: element => bridge.core?.tagRenderer?.isIgnoredContext(element) ?? false },
        tagScopes: { excludes: (group, element) => bridge.core?.tagScopes?.excludes(group, element) ?? false },
        get tagHidden() { return bridge.core?.tagHidden; },
        get tagText() { return bridge.core?.tagText; },
        get tagImages() { return bridge.core?.tagImages; },
    },
    // Resolve these services at call time: their ordered entries follow the layout.
    tagPosterColours: {
        track: host => bridge.tagPosterColours?.track(host),
        release: host => bridge.tagPosterColours?.release(host),
    },
    get statusTagBackdrop() { return bridge.statusTagBackdrop; },
    drawDue: () => bridge.tagPipeline?.scanIfDue?.(),
    session: { onUserChange: (name, callback) => bridge.session?.onUserChange?.(name, callback) },
    t: (key, values) => bridge.t(key, values),
});
// The admin configuration page's Media Tags tab checks the settings registry through this facade, with tagLayout (step C4).
bridge.mediaTagsSettingsUi = { get registry() { return settingsUi(bridge); } };
bridge.core.tagLayout = layout;
bridge.reinitializeTagLayout = layout.reinitialize;
// A flag and an award on a poster are links of their own (present.ts).
bridge.core.lifecycle?.register('title-links').addListener(document, 'click', followTitleLink);
