import { bridgeOrNew } from '../../host-details';
import { injectStyleOnce } from '../../discovery/style-once';
import { createCardBatches } from './card-batches';
import { CONFIG, cardsNeeded, createDeduplicator, createScrollEngine } from './seamless-scroll';
import sectionMessageCss from './section-message.css';

const JE = bridgeOrNew();
const { setupInfiniteScroll, cleanupInfiniteScroll } = createScrollEngine(JE);
const { cardsInView, appendInSlices } = createCardBatches(JE);
JE.seamlessScroll = { createDeduplicator, cardsNeeded, cardsInView, appendInSlices, setupInfiniteScroll, cleanupInfiniteScroll, CONFIG };
// The retry row's rules load with the engine, which every Seerr page has, ahead of the discovery sections' stylesheet.
injectStyleOnce('jellyseerr-section-message-styles', sectionMessageCss);
