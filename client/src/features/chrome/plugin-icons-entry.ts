import { liveFeature } from '../shared/live-feature';
import { chromeContext, optionalBridge } from './host';
import { createPluginIcons, type PluginIconsBridge } from './plugin-icons';
import { redrawPluginMenus, type PluginMenusBridge } from './plugin-menus';

const JE = optionalBridge<PluginIconsBridge & PluginMenusBridge>();
if (JE) {
    const icons = createPluginIcons(JE);
    const own = chromeContext(JE, ['initializePluginIcons', 'stopPluginIconsMonitoring', 'customPlugins', 'redrawPluginMenus']).own;
    own.initializePluginIcons = liveFeature(JE, {
        name: 'plugin-icons', config: ['PluginIconsEnabled'], answers: true, enabled: () => JE.pluginConfig?.PluginIconsEnabled !== false, start: icons.start
    });
    own.stopPluginIconsMonitoring = icons.stopMonitoring;
    // Configuration page "Test Links" forces a reload of the custom links.
    own.customPlugins = { refresh: icons.refresh };
    // The menus of the plugins that can show JE's pages.
    own.redrawPluginMenus = redrawPluginMenus;
}
