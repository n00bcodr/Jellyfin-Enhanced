import { injectStyleOnce } from '../discovery/style-once';
import iconCss from './recommendation-icons.css';
import tileCss from './recommendation-tiles.css';
import { recommendationsHost } from './stage';
// /js/jellyseerr/recommendations/recommendations-styles.js
// Recommendations Page: tile and category-page styles. This module loads at boot while the page is delivered standalone
// (in the recommendations-entry group; the page itself loads when it is opened), and with the page otherwise. Its one
// rule that reaches outside the page, the global .je-msym-rounded icon rule, is injected as this module loads, where the
// whole sheet used to be. The rest is injected by the page's modules as they load (P.injectTileStyles), so it still comes
// after the Seerr group's CSS, which loads with the page and which it overrides at equal specificity.
injectStyleOnce('je-recommendations-icon-styles', iconCss);
recommendationsHost().P.injectTileStyles = () => { injectStyleOnce('je-recommendations-tile-styles', tileCss); };
