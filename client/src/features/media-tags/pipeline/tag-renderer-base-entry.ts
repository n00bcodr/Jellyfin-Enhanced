import { apiClient, hasApiClient, tagRuntimeHost } from '../host';
import { createTagHidden } from './tag-hidden';
import { createTagImages } from './tag-images';
import { createTagRenderer } from './tag-renderer-base';
import { createTagText } from './tag-text';

const JE = tagRuntimeHost();
createTagRenderer(JE);
JE.core.tagHidden = createTagHidden(() => JE.pluginConfig);
JE.core.tagText = createTagText(() => JE.pluginConfig);
JE.core.tagImages = createTagImages(() => JE.pluginConfig, () => (hasApiClient() ? (path, query) => apiClient().getUrl(path, query) : null));
