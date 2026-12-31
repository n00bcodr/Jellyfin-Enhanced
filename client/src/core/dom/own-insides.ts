/**
 * Where nobody who watches the page looks: the player's clock and subtitle cues, and what JE draws and only its own scripts
 * look into, which is its configuration page, its settings panel (both draw thousands of elements as they open, and more with
 * every change made there) and a card's tag host, which holds nothing but the tag chips. Those keep changing on a settled
 * page (a status badge lands when a lookup answers as its card scrolls into view, a live pass swaps one). Each such write used
 * to wake every subscriber after the next paint (tab and sidebar watchers, header layout, a full card scan). The thing itself
 * coming or going is still reported: the target of that change is what it stood in. One list, because it is in the first load.
 */
const INSIDES = '[data-je-config-page], .osdPositionText, .osdDurationText, .startTimeText, .endTimeText, .endsAtText, .videoSubtitlesInner, .videoSecondarySubtitlesInner, .je-tag-host, #jellyfin-enhanced-panel';

/** Whether something was added to or taken from the page outside of these. */
export const isPageChange = (record: MutationRecord): boolean => (record.addedNodes.length > 0 || record.removedNodes.length > 0)
    && !(record.target instanceof Element && record.target.closest(INSIDES));
