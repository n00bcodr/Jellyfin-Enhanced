import { tagRulesHost, localeCandidates, savedLanguage } from '../../rules-host';
import { createMediaLanguage } from './media-language';
const bridge = tagRulesHost();
bridge.core ??= {};
bridge.core.mediaLanguage = createMediaLanguage({
    translate: key => bridge.t(key),
    flagSvg: code => bridge.cdn.flagSvg(code),
    localeCandidates: () => localeCandidates(bridge),
    dateLanguage: () => savedLanguage(bridge, 'datetimelocale'),
    settings: () => bridge.currentSettings || {},
    config: () => bridge.pluginConfig || {},
});
