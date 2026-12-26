import { arrSearchRuntime } from '../host';
import { createMenu } from './menu';

// js/arr/search/arr-search-menu.js: the administrators' Sonarr/Radarr rows in Jellyfin's item menu.
const { JE, ctx, runtime } = arrSearchRuntime();
JE.arrSearch = createMenu(ctx, runtime);
