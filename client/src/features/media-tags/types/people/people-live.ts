import type { MediaTagsContext } from '../../host';

/**
 * Switched on or off elsewhere, or other words: the cast of an open item gets its tags, or loses them. What the settings
 * panel switches on this page it does itself (settings-panel/media-tags-settings.ts).
 */
export function followPeopleTags({ core: JE }: MediaTagsContext): void {
    JE.live?.feature({
        name: 'people-tags', config: ['PeopleTagsEnabled'], settings: ['peopleTagsEnabled'], words: true,
        apply() {
            for (const el of document.querySelectorAll('.je-people-place-banner, .je-people-age-container')) el.remove();
            for (const el of document.querySelectorAll('.je-deceased-poster')) el.classList.remove('je-deceased-poster');
            JE.initializePeopleTags?.();
        },
    });
}
