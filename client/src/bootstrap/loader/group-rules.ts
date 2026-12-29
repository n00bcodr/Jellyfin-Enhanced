import type { JsonRecord, LoaderNamespace } from '../../host/bootstrap-pages-host';
import { hasEnabledArrInstance } from '../../core/arr-instances';
import { groupHasEnabledFeature } from './features';
import { createPageRules, type TabPlaceholders } from './page-rules';
import { currentRoute, isDashboardRoute, isDetailsRoute, isOwnConfigPage, isSeerrDiscoveryListPage, isSeerrRoute, isVideoRoute, type Route } from './route';

// When each component group is needed (js/component-groups.json says what is in it). "core" is always
// needed; a group in the file without a rule here loads at boot. page-rules.ts holds the rules of JE's own
// pages, route.ts how the address is read.

/** A rule: see {@link createGroupRules}. */
export interface GroupRule {
    /**
     * Asked at boot, after every navigation, when a tab or video appears and after a user switch. The group
     * loads the first time it answers true, and then stays loaded. When the Home tab watcher asks, it also
     * passes the placeholders it has just queried; only the page rules read them.
     */
    needed?: (route: Route, placeholders?: TabPlaceholders | null) => boolean;
    /** Groups to load along with it that it is not "after" in js/component-groups.json, because the need depends on the config or the group works without them. */
    with?: () => string[];
    /** JE functions (dotted paths) that load the group when called before it is loaded, then make the call. */
    exports?: readonly string[];
    /** Per export, further groups that call loads in the same request (the function's own modules are in a later group). */
    exportGroups?: Readonly<Record<string, readonly string[]>>;
}

/** The nine poster tag types: any of them on means cards carry JE tags. */
const POSTER_TAG_SETTINGS = ['qualityTagsEnabled', 'genreTagsEnabled', 'ratingTagsEnabled', 'ageRatingTagsEnabled', 'statusTagsEnabled',
    'awardsTagsEnabled', 'customTagsEnabled', 'languageTagsEnabled', 'logoTagsEnabled'] as const;

/** Groups all of whose features start through stage 6, on details pages only. */
const ON_DETAILS = ['elsewhere', 'reviews', 'awards', 'mdblist', 'content-warnings', 'letterboxd', 'arr-tag-links'];
/** Standalone/tab pages that split out a small `-entry` group alongside their page group. */
const PAGED_WITH_ENTRY = ['bookmarks-library', 'hidden-content-page', 'recommendations', 'requests-page', 'calendar-page'];
/** Pages loaded by the page rule alone. */
const PAGED_ONLY = ['catchup', 'activity-page', 'leavingsoon-page'];

/** The rules, over the live namespace. `pluginPagesInstalled()`: null while the boot could not tell. */
export function createGroupRules(JE: LoaderNamespace, pluginPagesInstalled: () => boolean | null) {
    const config = (): JsonRecord => JE.pluginConfig || {};
    const pages = createPageRules(JE, pluginPagesInstalled);
    const { pageRule, entryRule } = pages;
    // Set once a <video> starts loading or playing anywhere (group-triggers.ts): playback can begin
    // before the address changes to the video page.
    let videoSeen = false;

    /**
     * A personal boolean setting as JE.loadSettings resolves it: the user's saved value, else the
     * administrator's default, else off. The rules use it for the first plan, which runs before
     * enhanced/config.js (which owns JE.loadSettings) has been loaded; once JE.currentSettings exists it
     * is read instead, and the plan is made again.
     */
    function userSetting(key: string): boolean {
        const current = JE.currentSettings;
        if (current && Object.prototype.hasOwnProperty.call(current, key)) return current[key] === true;
        const saved = JE.userConfig?.settings?.[key];
        if (typeof saved === 'boolean') return saved;
        const settings = config();
        return (settings[key] ?? settings[key[0]!.toUpperCase() + key.slice(1)]) === true;
    }
    const posterTagsOn = (): boolean => POSTER_TAG_SETTINGS.some(userSetting);
    const playerWanted = (route: Route): boolean => videoSeen || isVideoRoute(route);
    /** A group all of whose features start through stage 6, on details pages only. */
    const onDetails = (group: string) => (route: Route): boolean => isDetailsRoute(route) && groupHasEnabledFeature(JE, group);
    const removalOffered = (): boolean => config().MaintainerrActionsAvailable === true || config().RemovalRequestsAvailable === true;

    const FEATURE_GROUPS: Readonly<Record<string, GroupRule>> = {
        // Poster tags are on every card surface, so they load at boot, but only when the user has a tag type
        // on. The settings panel's Media Tags section ("settings-media-tags") is "after" every tag group, so
        // switching a type on there finds its code loaded. This tree's js/tags/tag-item-menu.js (in this group) also carries upstream's removal-menu
        // module (Maintainerr / removal-request rows, whose item-menu hook has to see the first menu that opens,
        // so with removal rows it loads at boot): the group loads wherever upstream loads either of the two.
        'tags': { needed: () => posterTagsOn() || removalOffered() },
        'tag-direct-play': { needed: () => posterTagsOn() && userSetting('statusTagsEnabled') && userSetting('statusTagsDirectPlay') },
        'tag-poster-colours': { needed: () => posterTagsOn() && !!config().TagStyleWebActive },
        // Asked for by tags/statustags.js when the first status tag is drawn (JE.loader.ensure), never at boot.
        'tag-status-backdrop': { needed: () => false },
        // The item menu's Media Tags row asks for it as it is pressed (tags/tag-item-menu.js).
        'tag-item-editor': { needed: () => false },
        'tag-people': { needed: route => isDetailsRoute(route) && userSetting('peopleTagsEnabled') },
        // Both act before content paints, so they are never deferred.
        'spoiler-guard': { needed: () => !!config().SpoilerBlurEnabled },
        'hidden-content': { needed: () => !!config().HiddenContentEnabled },
        'details': { needed: isDetailsRoute },
        'player': {
            needed: playerWanted,
            // The player shortcuts (enhanced/events.js): one pressed while the group is still arriving is
            // carried out when it has.
            exports: ['cycleAspect', 'togglePlaybackInfo', 'cycleSubtitleTrack', 'turnSubtitlesOff', 'cycleAudioTrack', 'openTrackMenu', 'resetPlaybackSpeed', 'adjustPlaybackSpeed',
                'skipIntroOutro', 'frameStep', 'adjustSubtitleOffset', 'jumpToLastPosition', 'jumpToPercentage', 'toggleSubtitleSync', 'toggleEpisodePreview']
        },
        // The settings panel is after it (js/component-groups.json).
        'subtitles': { needed: playerWanted },
        // Listens for the first "playing" event, which can come before the video page.
        'player-badge': { needed: () => !!config().ShowPlaybackRatingBadge },
        'bookmarks': { needed: route => !!config().BookmarksEnabled && (playerWanted(route) || pages.bookmarkBackfillWanted()) },
        ...Object.fromEntries(PAGED_WITH_ENTRY.flatMap(name => [[`${name}-entry`, { needed: entryRule(name) }], [name, { needed: pageRule(name) }]])),
        ...Object.fromEntries(PAGED_ONLY.map(name => [name, { needed: pageRule(name) }])),
        'settings': {
            // The admin page loads the whole panel: its Media Tags tab draws with the panel's preview and
            // editors ("settings-media-tags" below).
            needed: isOwnConfigPage,
            // The panel's "Manage hidden content" asks the page, synchronously, whether it can show itself.
            with: () => (config().HiddenContentEnabled ? ['hidden-content-page'] : []),
            exports: ['showEnhancedPanel']
        },
        // The panel's Media Tags section and the tag code it drives. The open panel asks for it itself
        // (settings-panel/ui-panel.ts), so the panel shows without waiting for the tags unless it opens on that
        // section; the item tag editor asks for it for its preview.
        'settings-media-tags': { needed: isOwnConfigPage },
        ...Object.fromEntries(ON_DETAILS.map(group => [group, { needed: onDetails(group) }])),
        // Administrators only (its start-up checks), and it reports a broken Sonarr/Radarr setup as it
        // starts, so it keeps starting at boot.
        'arr-links': { needed: () => !!config().ArrLinksEnabled && userSetting('isAdmin') },
        // Administrators only: rings on cards and an open details page can be on any page, so it starts at boot.
        'arr-progress': { needed: () => userSetting('isAdmin') && (config().ArrProgressActive === true || config().ArrArrivalActive === true) },
        // Administrators only, with an enabled Sonarr or Radarr instance (the lists are in their private config).
        // Its item-menu hook has to see the first menu that opens.
        'arr-search': {
            needed: () => config().ArrSearchEnabled === true && userSetting('isAdmin')
                && (hasEnabledArrInstance(config().SonarrInstances) || hasEnabledArrInstance(config().RadarrInstances))
        },
        // Opened from the item menu (JE.loader.ensure), never by a page.
        'arr-search-dialogs': { needed: () => false },
        'seerr-api': { needed: () => !!config().JellyseerrEnabled },
        // Seerr's own stylesheets also style the Requests page's download rows and Spoiler Guard's More Info
        // toggle, by load order. A standalone Recommendations page booted the Seerr group, so they came before
        // every sheet injected from stage 6 on; it now loads on demand, and these two still load at boot then
        // (with Seerr otherwise).
        'seerr-styles': { needed: entryRule('recommendations') },
        'seerr': {
            needed: route => !!config().JellyseerrEnabled && isSeerrRoute(route),
            // Opened from outside its own pages: Home Screen Sections' discover cards and Hidden Content
            // lists (More Info), the Requests page (issues, approving with options).
            exports: ['jellyseerrMoreInfo.open', 'jellyseerrIssueReporter.showReportModal', 'jellyseerrModal.ensureLoaded'],
            // More Info's own modules come in the same request, as when they were part of this group.
            exportGroups: { 'jellyseerrMoreInfo.open': ['seerr-more-info'] }
        },
        // The modal itself: moreinfo/more-info-entry.js (seerr) loads it in idle time once the page has settled,
        // or at once for a call made before that.
        'seerr-more-info': { needed: () => false },
        // Person and BoxSet pages ask for it themselves (discovery/discovery-entry.js) once the item is known;
        // from then on the page counts as needing it, so a load of which nothing arrived is retried there after
        // the pause, as on a list page.
        'seerr-discovery': {
            needed: () => !!config().JellyseerrEnabled && (isSeerrDiscoveryListPage(config()) || JE.discoveryEntry?.isSectionPage?.() === true)
        },
        // Counts waiting or changed requests on the Home tabs before the Requests tab is opened, so it loads at boot,
        // and only while the administrator has turned either on for a Requests tab that exists.
        'requests-tab-badge': {
            needed: () => config().DownloadsPageEnabled === true
                && (config().DownloadsTabBadgeEnabled === true || config().DownloadsStatusBadgeEnabled === true)
                && (config().DownloadsUseNativeTab === true || config().DownloadsUseCustomTabs === true)
        },
        // No flag: plugin revision lists always start, and the configuration page's "Test custom links"
        // uses the plugin-icons module either way. The menus of other plugins are drawn anew by it on any page (plugin-menus.ts).
        'dashboard': { needed: isDashboardRoute, exports: ['redrawPluginMenus'] },
        'theme-selector': { needed: () => !!config().ThemeSelectorEnabled },
        'active-streams': { needed: () => !!config().ActiveStreamsEnabled }
    };

    return {
        FEATURE_GROUPS, pages,
        /** The groups a group's rule asks to load along with it. */
        companions(id: string): string[] {
            try {
                return FEATURE_GROUPS[id]?.with?.() ?? [];
            } catch {
                return [];
            }
        },
        /** Which of the given groups (in order) the current page, or the one at `address`, needs with the present config and user. */
        needed(order: readonly string[], placeholders?: TabPlaceholders | null, address?: string): string[] {
            const route = currentRoute(address);
            return order.filter(id => {
                if (id === 'core') return true;
                const rule = FEATURE_GROUPS[id];
                if (!rule) return true;
                try {
                    return !!rule.needed?.(route, placeholders);
                } catch (error) {
                    console.error(`🪼 Jellyfin Enhanced: Could not decide whether component group '${id}' is needed; loading it.`, error);
                    return true;
                }
            });
        },
        /** A <video> has started loading or playing. */
        sawVideo(): void { videoSeen = true; }
    };
}
