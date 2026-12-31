import { parseHttpUrl } from '../../../core/http-url';
import { lines } from '../domain/config-values';
import type { PageModules } from './modules';
import type { FormControl } from './dom';
import { asControl, asHtml, asInput, needControl, needInput, setClass, setDisabled, setStyle } from './dom';
import { settingDescriptions } from '../setting-descriptions';
import { updateLockedList } from './locked-list';
import { anyArrInstance } from './arr-cards';
import type { CustomTabsV12Hint, SectionDep, IndividualDep, ParentDep } from './types';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type DependenciesDeps = Pick<PageModules, 'context' | 'plugins'>;

export function createDependencies(m: DependenciesDeps) {
        // ================================
        // SETTING DEPENDENCY SYSTEM
        // ================================

        /**
         * Checks whether a TMDB API key is configured in either input field.
         * @returns {boolean} True if a non-empty TMDB key exists
         */
        function hasTmdbKey() : boolean {
            return needControl(document.querySelector('#TMDB_API_KEY')).value.trim().length > 0
                || needControl(document.querySelector('#jellyseerr_TMDB_API_KEY')).value.trim().length > 0;
        }

        /**
         * Elsewhere and the poster provider icons can use either a TMDB key or
         * the Seerr integration (Seerr exposes the same watch-provider data).
         * @returns {boolean} True if a TMDB key or a fully configured Seerr exists
         */
        function hasTmdbOrSeerr() : boolean {
            return hasTmdbKey() || hasJellyseerrConfigured();
        }

        function isMetadataIconsEnabled() : boolean {
            var el = asInput(document.getElementById('metadataIconsEnabled'));
            return !!(el && el.checked);
        }

        /**
         * Returns true iff at least one configured Seerr URL parses as an
         * http(s) URL. A non-empty textarea full of garbage like "seerr.local"
         * (no scheme) used to evaluate truthy here, so the dependency banner
         * would hide and Seerr feature toggles would unlock — features that
         * could never actually work.          */
        function hasAtLeastOneValidSeerrUrl(value: string) : boolean {
            return lines(value).some(line => parseHttpUrl(line));
        }

        /**
         * Checks whether Jellyseerr is enabled with both a URL and API key configured.
         * @returns {boolean} True if Jellyseerr is fully configured
         */
        function hasJellyseerrConfigured() : boolean {
            return needInput(document.querySelector('#jellyseerrEnabled')).checked
                && hasAtLeastOneValidSeerrUrl(needControl(document.querySelector('#jellyseerrUrls')).value)
                && needControl(document.querySelector('#JellyseerrApiKey')).value.trim().length > 0;
        }

        /**
         * Checks whether at least one ENABLED arr service (Sonarr or Radarr) has a URL and API key.
         * Disabled instances are skipped — they're stored config but the fan-out callers
         * (controller endpoints, scheduled tag sync) skip them, so gating dependent
         * features behind a disabled-only set would be misleading.
         * @returns {boolean} True if any enabled arr service is fully configured
         */
        function hasAnyArrService() : boolean {
            return anyArrInstance(true);
        }

        const NEEDS_ARR = 'Add a URL and API key to a Sonarr or Radarr instance to use these features.';

        // Setup fieldsets that hold the connection inputs are tagged with
        // `data-dep-setup` directly in the HTML — `updateSectionDep` walks
        // every fieldset and gates only the ones WITHOUT that marker, so
        // admins can always edit Sonarr/Radarr/Bazarr/Seerr setup boxes
        // regardless of what else is configured.
        var SECTION_DEPS: readonly SectionDep[] = [
            {
                tabSelector: '#seerr',
                checkFn: hasJellyseerrConfigured,
                bannerIcon: 'link_off',
                bannerTitle: 'Connect Seerr to use these settings',
                bannerHint: 'In Seerr Connection Setup, turn on "Enable Seerr integration", then enter a Seerr URL and API key.',
                lockHint: 'Needs Seerr',
                lockedList: 'Available once Seerr is connected',
                bannerId: 'dep-banner-jellyseerr'
            },
            {
                tabSelector: '#arr',
                checkFn: hasAnyArrService,
                bannerIcon: 'link_off',
                bannerTitle: 'Enable a *arr service to configure',
                bannerHint: NEEDS_ARR,
                lockHint: 'Needs a *arr service',
                bannerId: 'dep-banner-arr',
                // Tags of an earlier sync are still shown as links, and the next sync takes them away; a link to Bazarr needs only its address.
                opens: card => !!card.querySelector('#arrTagsSyncEnabled')
                    || !!card.querySelector('#arrLinksEnabled') && !!asControl(document.querySelector('#bazarrUrl'))?.value.trim()
            }
        ];

        var INDIVIDUAL_DEPS: readonly IndividualDep[] = [
            { id: 'elsewhereEnabled',         checkFn: hasTmdbOrSeerr, hint: 'Add a TMDB API Key or enable Seerr to use', icon: 'key' },
            { id: 'ElsewhereUseSeerrRegion',  checkFn: hasJellyseerrConfigured, hint: 'Enable Seerr to use', icon: 'link' },
            { id: 'ElsewhereSeasonProviders', checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showReviews',              checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showReleaseDate',          checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'showElsewhereOnJellyseerr', checkFn: hasTmdbOrSeerr, hint: 'Add a TMDB API Key or enable Seerr to use', icon: 'key' },
            { id: 'autoMovieRequestEnabled',   checkFn: hasTmdbKey, hint: 'Add a TMDB API Key to enable', icon: 'key' },
            { id: 'autoSkipIntro',                 checkFn: function() { return m.plugins.hasIntroSkipper !== false || m.plugins.hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipOutro',                 checkFn: function() { return m.plugins.hasIntroSkipper !== false || m.plugins.hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipRecap',                 checkFn: function() { return m.plugins.hasIntroSkipper !== false || m.plugins.hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipPreview',                 checkFn: function() { return m.plugins.hasIntroSkipper !== false || m.plugins.hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'autoSkipCommercial',                 checkFn: function() { return m.plugins.hasIntroSkipper !== false || m.plugins.hasTheIntroDb !== false; }, hint: 'Install Intro Skipper or TheIntroDB plugin to enable', icon: 'extension' },
            { id: 'bookmarksUsePluginPages',       checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'hiddenContentUsePluginPages',   checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'downloadsUsePluginPages',       checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'calendarUsePluginPages',        checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'recommendationsUsePluginPages', checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'activityFeedUsePluginPages',    checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'leavingSoonPageUsePluginPages',    checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'catchUpUsePluginPages',           checkFn: function() { return m.plugins.hasPluginPages !== false; }, hint: 'Install Plugin Pages plugin to enable', icon: 'extension' },
            { id: 'bookmarksUseCustomTabs',        checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'hiddenContentUseCustomTabs',    checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'downloadsUseCustomTabs',        checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'calendarUseCustomTabs',         checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'recommendationsUseCustomTabs',  checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'activityFeedUseCustomTabs',     checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'leavingSoonPageUseCustomTabs',     checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'catchUpUseCustomTabs',          checkFn: function() { return m.plugins.hasCustomTabs !== false; }, hint: 'Install Custom Tabs plugin to enable', icon: 'extension' },
            { id: 'arrLinksShowStatusSingle', checkFn: hasAnyArrService, hint: NEEDS_ARR, icon: 'link' },
            { id: 'arrTagsSyncFilter',        checkFn: hasAnyArrService, hint: NEEDS_ARR, icon: 'link' },
            { id: 'showLetterboxdLinkAsText', checkFn: function() { return !isMetadataIconsEnabled(); }, hint: 'Forced to icon mode while Metadata Icons (Druidblack) is enabled', icon: 'block' },
            { id: 'showArrLinksAsText',       checkFn: function() { return !isMetadataIconsEnabled(); }, hint: 'Forced to icon mode while Metadata Icons (Druidblack) is enabled', icon: 'block' },
            { id: 'jellyseerrShowDetailPageLinkAsText', checkFn: function() { return !isMetadataIconsEnabled(); }, hint: 'Shown as an icon while Metadata Icons (Druidblack) is enabled', icon: 'block' }
        ];

        // Informational only (unlike INDIVIDUAL_DEPS) — Native Tab is more
        // reliable than Custom Tabs on Jellyfin 12, but Custom Tabs still works.
        var CUSTOM_TABS_V12_HINTS: readonly CustomTabsV12Hint[] = [
            { customId: 'bookmarksUseCustomTabs',       nativeId: 'bookmarksUseNativeTab',       bannerId: 'je-v12-hint-bookmarks' },
            { customId: 'hiddenContentUseCustomTabs',   nativeId: 'hiddenContentUseNativeTab',   bannerId: 'je-v12-hint-hiddenContent' },
            { customId: 'downloadsUseCustomTabs',       nativeId: 'downloadsUseNativeTab',       bannerId: 'je-v12-hint-downloads' },
            { customId: 'calendarUseCustomTabs',        nativeId: 'calendarUseNativeTab',        bannerId: 'je-v12-hint-calendar' },
            { customId: 'recommendationsUseCustomTabs', nativeId: 'recommendationsUseNativeTab', bannerId: 'je-v12-hint-recommendations' },
            { customId: 'activityFeedUseCustomTabs',    nativeId: 'activityFeedUseNativeTab',     bannerId: 'je-v12-hint-activityFeed' },
            { customId: 'leavingSoonPageUseCustomTabs',  nativeId: 'leavingSoonPageUseNativeTab',  bannerId: 'je-v12-hint-leavingSoonPage' },
            { customId: 'catchUpUseCustomTabs',         nativeId: 'catchUpUseNativeTab',         bannerId: 'je-v12-hint-catchUp' }
        ];

        /**
         * Shows the `je-note-banner` under a `*UseCustomTabs` checkbox
         * when it's checked and its Native Tab counterpart isn't.
         * @param {Object} dep - Entry from CUSTOM_TABS_V12_HINTS
         */
        function updateCustomTabsV12Hint(dep: CustomTabsV12Hint) : void {
            var checkbox = asInput(document.getElementById(dep.customId));
            var banner = asHtml(document.getElementById(dep.bannerId));
            if (!checkbox || !banner) return;
            var nativeCheckbox = asInput(document.getElementById(dep.nativeId));
            var shouldWarn = checkbox.checked && !(nativeCheckbox && nativeCheckbox.checked);
            setStyle(banner, 'display', shouldWarn ? '' : 'none');
        }

        /**
         * Shows the warning under "Exclude search items already in library"
         * only while that checkbox is checked.
         */
        function updateSearchExcludeLibraryWarning() : void {
            var checkbox = asInput(document.getElementById('jellyseerrSearchExcludeLibraryItems'));
            var banner = asHtml(document.getElementById('je-search-exclude-library-warning'));
            if (!checkbox || !banner) return;
            setStyle(banner, 'display', checkbox.checked ? '' : 'none');
        }

        /** The look of a row that cannot be used, or its own look. */
        function setDimmed(row: HTMLElement, dimmed: boolean) : void {
            setStyle(row, 'opacity', dimmed ? '0.5' : '');
            setStyle(row, 'cursor', dimmed ? 'not-allowed' : '');
        }

        /**
         * Adds a dependency tag to an element's comma-separated data-dep-disabled attribute.
         * @param {HTMLElement} el - The element to tag
         * @param {string} tag - The dependency tag to add
         */
        function addDepTag(el: HTMLElement, tag: string) : void {
            var existing = (el.getAttribute('data-dep-disabled') || '').split(',').filter(Boolean);
            if (existing.indexOf(tag) !== -1) return;
            existing.push(tag);
            el.setAttribute('data-dep-disabled', existing.join(','));
        }

        /**
         * Removes a dependency tag from an element; returns true if all tags are cleared.
         * @param {HTMLElement} el - The element to update
         * @param {string} tag - The dependency tag to remove
         * @returns {boolean} True if no dependency tags remain on the element
         */
        function removeDepTag(el: HTMLElement, tag: string): boolean {
            const tags = el.getAttribute('data-dep-disabled');
            if (tags === null) return true;
            var existing = tags.split(',').filter(Boolean);
            var filtered = existing.filter(function(t) { return t !== tag; });
            if (filtered.length) {
                if (filtered.length < existing.length) el.setAttribute('data-dep-disabled', filtered.join(','));
                return false;
            }
            el.removeAttribute('data-dep-disabled');
            return true;
        }

        /**
         * Creates an orange warning banner DOM element for a missing section dependency.
         * @param {Object} dep - Dependency rule with bannerIcon, bannerTitle, and bannerHint
         * @returns {HTMLElement} The constructed banner element
         */
        function createDepBanner(dep: SectionDep) : HTMLElement {
            var banner = document.createElement('div');
            banner.id = dep.bannerId;
            banner.className = 'je-dep-banner';
            var icon = document.createElement('i');
            icon.className = 'material-icons je-dep-banner-icon';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = dep.bannerIcon;
            var textDiv = document.createElement('div');
            textDiv.className = 'je-dep-banner-text';
            var strong = document.createElement('strong');
            strong.textContent = dep.bannerTitle;
            var br = document.createElement('br');
            var span = document.createElement('span');
            span.className = 'je-dep-banner-hint';
            span.textContent = dep.bannerHint;
            textDiv.appendChild(strong);
            textDiv.appendChild(br);
            textDiv.appendChild(span);
            banner.appendChild(icon);
            banner.appendChild(textDiv);
            return banner;
        }

        /**
         * Evaluates one section-level dependency rule, showing/hiding banners and disabling inputs.
         * @param {Object} dep - Section dependency rule with checkFn, tabSelector, and banner config
         */
        function updateSectionDep(dep: SectionDep) : void {
            var isMet = dep.checkFn();
            var tab = asHtml(document.querySelector(dep.tabSelector));
            if (!tab) return;
            // Setup cards (Sonarr/Radarr/Bazarr/Shoko config, Seerr connection) stay editable: they carry data-dep-setup in the HTML.
            const targets = Array.from(tab.querySelectorAll<HTMLElement>(':scope > fieldset')).filter(function(f) { return !f.hasAttribute('data-dep-setup'); });

            // One banner for the whole tab instead of one per card; unavailable cards collapse to their title.
            var tabBannerId = dep.bannerId + '-tab';
            var banner = asHtml(document.getElementById(tabBannerId));
            if (!isMet) {
                if (!banner) {
                    banner = createDepBanner(dep);
                    banner.id = tabBannerId;
                    var intro = asHtml(tab.querySelector(':scope > .je-info-banner'));
                    if (intro) { intro.after(banner); } else { tab.prepend(banner); }
                }
                setClass(banner, 'je-hidden', false);
                setClass(banner, 'je-dep-banner', true);
            } else if (banner) {
                setClass(banner, 'je-hidden', true);
            }

            if (dep.lockedList) updateLockedList(m.context.JEAdmin, dep.lockedList, tab, targets, isMet);

            targets.forEach(function(fieldset) {
                const isOpen = isMet || !!dep.opens?.(fieldset);
                setClass(fieldset, 'jea-locked', !isOpen);
                var legend = asHtml(fieldset.querySelector(':scope > legend'));
                if (legend) {
                    const lock = dep.lockHint || 'Not set up';
                    if (isOpen) legend.removeAttribute('data-lock');
                    else if (legend.getAttribute('data-lock') !== lock) legend.setAttribute('data-lock', lock);
                }
                if (!isOpen) {
                    fieldset.querySelectorAll<FormControl>('input, select, textarea, button').forEach(function(el) {
                        setDisabled(el, true);
                        addDepTag(el, dep.bannerId);
                    });
                } else {
                    fieldset.querySelectorAll<HTMLElement>('[data-dep-disabled]').forEach(function(el) {
                        var allClear = removeDepTag(el, dep.bannerId);
                        const lockable = asControl(el);
                        if (allClear && lockable) {
                            setDisabled(lockable, false);
                        }
                    });
                }
            });
        }

        /**
         * Evaluates one individual setting dependency, disabling checkbox and showing hint when unmet.
         * @param {Object} dep - Individual dependency rule with id, checkFn, hint, and icon
         */
        function updateIndividualDep(dep: IndividualDep) : void {
            var checkbox = asControl(document.getElementById(dep.id));
            if (!checkbox) return;
            // A switch lies in its label, a text box beside it.
            var label = checkbox.closest('label') ?? checkbox.labels?.[0];
            if (!label) return;
            var isMet = dep.checkFn();
            var tag = 'ind-' + dep.id;

            if (!isMet) {
                setDisabled(checkbox, true);
                addDepTag(checkbox, tag);
                setDimmed(label, true);
                if (label.title !== dep.hint) label.title = dep.hint;
                addDepTag(label, tag);
                var span = asHtml(label.querySelector('span')) ?? label;
                if (!asHtml(label.querySelector('.dep-required-icon'))) {
                    var icon = document.createElement('i');
                    icon.className = 'material-icons dep-required-icon';
                    icon.setAttribute('aria-hidden', 'true');
                    icon.textContent = dep.icon || 'key';
                    icon.style.cssText = 'font-size: 16px; vertical-align: middle; margin-left: 8px; color: var(--je-warn-text);';
                    icon.title = dep.hint;
                    span.appendChild(icon);
                }
                if (!asHtml(label.querySelector('.dep-hint-text'))) {
                    var hintEl = document.createElement('span');
                    hintEl.className = 'dep-hint-text';
                    hintEl.textContent = dep.hint;
                    span.appendChild(hintEl);
                }
            } else {
                var allClear = removeDepTag(checkbox, tag);
                if (allClear) setDisabled(checkbox, false);
                var labelClear = removeDepTag(label, tag);
                if (labelClear) {
                    setDimmed(label, false);
                    label.removeAttribute('title');
                }
                var reqIcon = asHtml(label.querySelector('.dep-required-icon'));
                if (reqIcon) reqIcon.remove();
                // Not the hint of a parent that is off (updateParentDep).
                var hintText = asHtml(label.querySelector('.dep-hint-text:not([class*="parent-hint-"])'));
                if (hintText) hintText.remove();
            }
        }

        // A setting is held only while it does nothing at all: one that also acts without the switch above it is not listed under it,
        // or names every switch it acts under (anyOf). The settings search shows a folded card too, so its settings are listed as well.
        var PARENT_DEPS: readonly ParentDep[] = [
            { parent: 'elsewhereEnabled', label: 'Enable Elsewhere', children: ['ElsewhereSeasonProviders', 'ElsewhereCustomBrandingText', 'ElsewhereCustomBrandingImageUrl', 'elsewhereIconInput', 'elsewhereIconDelete'] },
            { parent: 'elsewhereEnabled', anyOf: ['elsewhereEnabled', 'showElsewhereOnJellyseerr'], label: 'Enable Elsewhere" / "Show Streaming Providers on Posters', children: ['DEFAULT_PROVIDERS', 'IGNORE_PROVIDERS'] },
            { parent: 'doesTheDogDieEnabled', label: 'Show Content Warnings', children: ['doesTheDogDieApiKey'] },
            { parent: 'mdblistRatingsEnabled', label: 'Enable MDBList Ratings', children: ['mdblistRatingsShowOnItemDetails', 'mdblistRatingsFetchEnabled', 'mdblistRatingsAutoSyncEnabled'] },
            { parent: 'mdblistRatingsShowOnItemDetails', anyOf: ['mdblistRatingsShowOnItemDetails', 'mdblistRatingsScaleOnPosters'], label: 'Show Ratings Row on Item Details" / "Use These Scales on Poster Tags', children: ['mdblistRatingsShowPercentSymbol', 'mdblistRatingsScale'] },
            { parent: 'mdblistRatingsAutoSyncEnabled', label: 'Sync Ratings from MDBList to Jellyfin', children: ['mdblistCommunityRatingSource', 'mdblistCommunityRatingFallbackSource', 'mdblistCriticRatingSource', 'mdblistCriticRatingFallbackSource', 'mdblistRatingsOverwriteExisting'] },
            { parent: 'showReviews', anyOf: ['showReviews', 'showUserReviews', 'showAnilistReviews'], label: 'Show TMDB Reviews" / "Enable User Written Reviews" / "Show AniList Reviews', children: ['reviewsExpandedByDefault'] },
            { parent: 'reviewTranslationEnabled', label: 'Enable Review Translation', children: ['reviewTranslationUrl', 'reviewTranslationApiKey'] },
            { parent: 'showUserReviews', label: 'Enable User Reviews', children: ['mirrorReviewRatingsToJellyfin', 'showUserRatingDash', 'showUserRatingOnPosters'] },
            { parent: 'showUserReviews', anyOf: ['showUserReviews', 'activityFeedEnabled'], label: 'Enable User Reviews" / "Enable Activity Feed', children: ['hideReviewsFromHiddenUsers', 'hideReviewsFromDisabledUsers'] },
            { parent: 'useIcons', label: 'Use Icons', children: ['iconStyle'] },
            { parent: 'letterboxdEnabled', label: 'Enable Letterboxd', children: ['showLetterboxdLinkAsText'] },
            { parent: 'enableCustomSplashScreen', label: 'Enable Custom Splash Screen', children: ['splashScreenImageUrl'] },
            { parent: 'jellyseerrShowSearchResults', label: 'Show Seerr Results in Search', children: ['showCollectionsInSearch'] },
            { parent: 'jellyseerrShowReportButton', label: 'Show Report Issue button', children: ['jellyseerrShowIssueIndicator'] },
            { parent: 'jellyseerrShowDetailPageLink', label: 'Show Seerr link on item detail pages', children: ['jellyseerrShowDetailPageLinkAsText'] },
            { parent: 'downloadsPageEnabled', label: 'Enable Requests Page', children: ['showDownloadsInRequests', 'downloadsFilterByUserRequests', 'downloadsPageShowIssues', 'downloadsUsePluginPages', 'downloadsUseNativeTab', 'downloadsUseCustomTabs', 'downloadsTabBadgeEnabled', 'downloadsStatusBadgeEnabled', 'downloadsPagePollingEnabled', 'downloadsAutoCreateCustomTab'] },
            { parent: 'downloadsPageEnabled', anyOf: ['downloadsPageEnabled', 'arrStatusArtworkProgressEnabled', 'arrArrivalEnabled'], label: 'Enable Requests Page" / "Show download progress on artwork" / "Pick up Sonarr/Radarr imports right away and refresh open pages', children: ['downloadsPollIntervalSeconds'] },
            { parent: 'downloadsTabBadgeEnabled', label: 'Show Pending Count on the Requests Tab', children: ['downloadsTabBadgeAccent'] },
            { parent: 'downloadsStatusBadgeEnabled', label: 'Show Request Updates on the Requests Tab', children: ['downloadsStatusBadgeAccent'] },
            { parent: 'showDownloadsInRequests', label: 'Show Downloads in Requests Page', children: ['downloadsShowHistory'] },
            { parent: 'downloadsShowHistory', label: 'Show Download History Section', children: ['downloadsHistoryAdminOnly'] },
            { parent: 'arrLinksEnabled', label: 'Enable *arr Links', children: ['showArrLinksAsText', 'arrLinksShowStatusSingle'] },
            { parent: 'arrSearchEnabled', label: 'Enable Search in the item menu', children: ['arrSearchManageEnabled', 'arrStatusArtworkProgressEnabled', 'arrArrivalEnabled'] },
            { parent: 'arrArrivalEnabled', label: 'Pick up Sonarr/Radarr imports right away and refresh open pages', children: ['arrBridgeStableSeconds', 'arrBridgeMetadataWaitMinutes'] },
            { parent: 'LeavingSoonMaintainerrEnabled', label: 'Use Maintainerr', children: ['LeavingSoonMaintainerrUrl', 'LeavingSoonMaintainerrApiKey'] },
            { parent: 'ReclaimerrEnabled', label: 'Use Reclaimerr', children: ['ReclaimerrUrl', 'ReclaimerrApiKey', 'ReclaimerrUserRequests'] },
            { parent: 'ReclaimerrUserRequests', label: 'Let users request removals', children: ['ReclaimerrUserHeader'] },
            { parent: 'arrTagsSyncEnabled', label: 'Enable *arr Tags Sync', children: ['arrTagsClearOldTags', 'arrTagsSyncFilter'] },
            { parent: 'arrTagsSyncEnabled', anyOf: ['arrTagsSyncEnabled', 'arrTagsShowAsLinks'], label: 'Enable *arr Tags Sync" / "Show synced tags as links', children: ['arrTagsPrefix'] },
            { parent: 'arrTagsShowAsLinks', label: 'Show synced tags as links', children: ['arrTagsLinksFilter', 'arrTagsLinksHideFilter'] },
            { parent: 'audioLanguageTagSyncEnabled', label: 'Enable Audio Language Tags Sync', children: ['audioLanguageTagPrefix', 'audioLanguageTagShowAsLinks'] },
            { parent: 'calendarPageEnabled', label: 'Enable Calendar Page', children: ['calendarUsePluginPages', 'calendarUseNativeTab', 'calendarUseCustomTabs', 'calendarFirstDayOfWeek', 'calendarTimeFormat', 'calendarHighlightFavorites', 'calendarHighlightWatchedSeries', 'calendarFilterByLibraryAccess', 'calendarShowOnlyRequested', 'calendarForceOnlyRequested', 'calendarAutoCreateCustomTab'] },
            { parent: 'recommendationsPageEnabled', label: 'Enable Recommendations Page', children: ['recommendationsUseNativeTab', 'recommendationsUsePluginPages', 'recommendationsUseCustomTabs', 'recommendationsAutoCreateCustomTab'] },
            { parent: 'activityFeedEnabled', label: 'Enable Activity Feed', children: ['activityFeedShowWatched', 'activityFeedShowFavorited', 'activityFeedShowReviewed', 'activityFeedOwnOnlyForNonAdmins', 'activityFeedShowActiveStreams', 'activityFeedUseNativeTab', 'activityFeedUsePluginPages', 'activityFeedUseCustomTabs', 'activityFeedAutoCreateCustomTab'] },
            { parent: 'leavingSoonPageEnabled', label: 'Enable the Leaving Soon page', children: ['leavingSoonPageUseNativeTab', 'leavingSoonPageUsePluginPages', 'leavingSoonPageUseCustomTabs', 'leavingSoonPageAutoCreateCustomTab'] },
            { parent: 'catchUpEnabled', label: 'Enable Catch Up', children: ['catchUpLogEnabled', 'catchUpUseNativeTab', 'catchUpUsePluginPages', 'catchUpUseCustomTabs', 'catchUpAutoCreateCustomTab'] },
            { parent: 'jellyseerrEnabled', label: 'Enable Seerr integration', children: ['jellyseerrUrls', 'JellyseerrApiKey', 'testJellyseerrBtn', 'jellyseerrUrlMappings', 'validateSeerrMappingsBtn'] },
            { parent: 'autoMovieRequestEnabled', label: 'Enable Automatic Movie Requests', children: ['autoMovieRequestTriggerOnStart', 'autoMovieRequestTriggerOnMinutesWatched', 'autoMovieRequestMinutesWatched', 'autoMovieRequestCheckReleaseDate', 'autoMovieRequestQualityMode', 'autoMovieRequestFallbackOn4k', 'autoMovieRequestSkipIf4k', 'autoMovieRequestServer', 'autoMovieRequestProfile', 'autoMovieRequestRootFolder'] },
            { parent: 'autoSeasonRequestEnabled', label: 'Enable Automatic Season Requests', children: ['autoSeasonRequestRequireAllWatched', 'autoSeasonRequestThresholdValue'] },
            { parent: 'preventWatchlistReAddition', label: 'Don\'t re-add items a user removed from Jellyfin', children: ['watchlistMemoryRetentionDays'] },
            { parent: 'triggerSeerrScanOnItemAdded', label: 'Trigger Seerr scan on item added', children: ['seerrScanDebounceSeconds'] },
            { parent: 'bookmarksEnabled', label: 'Enable Bookmarks', children: ['bookmarksUsePluginPages', 'bookmarksUseNativeTab', 'bookmarksUseCustomTabs', 'bookmarksAutoCreateCustomTab'] },
            { parent: 'hiddenContentEnabled', label: 'Enable Hidden Content', children: ['hiddenContentUsePluginPages', 'hiddenContentUseNativeTab', 'hiddenContentUseCustomTabs', 'hiddenContentAutoCreateCustomTab', 'hiddenContentAdmin'] },
            { parent: 'hiddenContentEnabled', anyOf: ['hiddenContentEnabled', 'removeContinueWatchingEnabled'], label: 'Enable Hidden Content" / "Remove from Continue Watching', children: ['hiddenContentDefaultEnabled', 'hiddenContentDefaultFilterContinueWatching', 'hiddenContentDefaultFilterNextUp', 'hiddenContentDefaultShowHideButtons', 'hiddenContentDefaultShowHideConfirmation', 'hiddenContentDefaultShowButtonJellyseerr', 'hiddenContentDefaultShowButtonDetails', 'hiddenContentDefaultShowButtonLibrary', 'hiddenContentDefaultShowButtonCast', 'hiddenContentDefaultFilterLibrary', 'hiddenContentDefaultFilterSearch', 'hiddenContentDefaultFilterUpcoming', 'hiddenContentDefaultFilterRecommendations', 'hiddenContentDefaultFilterDiscovery', 'hiddenContentDefaultFilterCalendar', 'hiddenContentDefaultFilterRequests', 'hiddenContentDefaultExperimentalHideCollections'] },
            { parent: 'activeStreamsEnabled', label: 'Active Streams Header Widget', children: ['activeStreamsAllUsers'] },
            { parent: 'analyticsEnabled', label: 'Share Anonymous Usage Statistics', children: ['analyticsReportIntervalDays'] },
            { parent: 'maintenanceModeEnabled', label: 'Enable Maintenance Mode', children: ['maintenanceModeDurationMinutes', 'maintenanceModeNotificationMessage', 'mmAction_accounts', 'mmAction_remote'] },
            { parent: 'maintenanceModeEnabled', anyOf: ['maintenanceModeEnabled', 'maintenanceScheduleEnabled'], label: 'Enable Maintenance Mode" / "Enable daily maintenance window', children: ['maintenanceModeMessage', 'maintenanceModeRemindOnPlayback'] },
            { parent: 'maintenanceScheduleEnabled', label: 'Enable daily maintenance window', children: ['maintenanceScheduleStart', 'maintenanceScheduleEnd', 'maintenanceScheduleMessage', 'maintenanceScheduleNotificationMessage', 'mmSchedAction_accounts', 'mmSchedAction_remote'] },
            { parent: 'spoilerBlurEnabled', label: 'Enable Spoiler Guard', children: ['spoilerBlurMode', 'spoilerBlurIntensity', 'spoilerBlurArtwork', 'spoilerStripSeriesOverview', 'spoilerStripOverview', 'spoilerOverviewPlaceholder', 'spoilerStripTags', 'spoilerStripChapters', 'spoilerStripTaglines', 'spoilerStripRatings', 'spoilerStripPremiereDate', 'spoilerReplaceTitle', 'spoilerStripCast', 'spoilerStripReviews', 'spoilerAutoEnableOnFirstPlay', 'spoilerAutoEnableOnSeerrRequest', 'spoilerAutoEnableOnLibraryAdd', 'spoilerAutoEnableSeries', 'spoilerAutoEnableMovies', '.spoilerAutoEnableLibrary', 'spoilerApplyExistingSkipStarted', 'spoilerApplyExistingBtn', 'spoilerKeepMoviePosters', 'spoilerKeepSeasonPosters', 'spoilerKeepEpisodeThumbnails', 'spoilerBlurTrickplay', 'spoilerAdvancedMode'] },
            { parent: 'spoilerStripCast',     label: 'Hide cast on unwatched episodes', children: ['spoilerStripCastMode'] },
            { parent: 'spoilerAdvancedMode',  label: 'Enable advanced per-category reveals', children: ['spoilerNextEpisodeStripTitle', 'spoilerNextEpisodeStripOverview', 'spoilerNextEpisodeStripRatings', 'spoilerNextEpisodeStripImage', 'spoilerCurrentSeasonStripTitle', 'spoilerCurrentSeasonStripOverview', 'spoilerCurrentSeasonStripRatings'] }
        ];

        /**
         * Evaluates one parent-child dependency, disabling children when the parent is unchecked.
         * @param {Object} dep - Parent dependency rule with parent id, label, and children ids
         */
        // Hide (not just dim) a dependent setting and its description while its parent is off. Search mode shows them again via CSS.
        function jeaSetDepHidden(container: Element, description: HTMLElement | undefined, hide: boolean) : void {
            setClass(container, 'jea-dep-hidden', hide);
            if (description) setClass(description, 'jea-dep-hidden', hide);
        }

        /**
         * "Don't re-add removed items" and its retention days only matter when removals are set to "Seerr decides"
         * or "Never". With "Jellyfin decides" or "Both", a removal in Jellyfin also removes the item from Seerr, so
         * there is nothing left to re-add and both rows are hidden. Runs after the parent pass, which would otherwise
         * show the days row and its description again whenever the toggle is on.
         */
        function updateWatchlistMemoryVisibility(descriptions: ReadonlyMap<string, HTMLElement>) : void {
            var mode = asControl(document.querySelector('#watchlistRemovalSync'));
            var toggle = asInput(document.querySelector('#preventWatchlistReAddition'));
            var days = asHtml(document.querySelector('#watchlistMemoryRetentionDays'));
            if (!mode || !toggle || !days) return;
            var applies = mode.value === 'seerr' || mode.value === 'off';
            var toggleRow = toggle.closest('.checkboxContainer, .inputContainer, .selectContainer') || toggle.closest('label');
            var daysRow = asHtml(days.closest('.inputContainer'));
            if (toggleRow) jeaSetDepHidden(toggleRow, descriptions.get('preventWatchlistReAddition'), !applies);
            var showDays = applies && toggle.checked;
            if (daysRow) {
                setStyle(daysRow, 'display', showDays ? '' : 'none');
                jeaSetDepHidden(daysRow, descriptions.get('watchlistMemoryRetentionDays'), !showDays);
            }
        }

        /** What the switch `id` lacks although it is on: its own key, or the service its locked card waits for. */
        function lacks(id: string) : string | undefined {
            const own = INDIVIDUAL_DEPS.find(rule => rule.id === id);
            if (own && !own.checkFn()) return own.hint;
            const card = document.getElementById(id)?.closest('.jea-locked');
            return card ? SECTION_DEPS.find(tab => card.closest(tab.tabSelector))?.bannerHint : undefined;
        }

        /**
         * What the settings under `dep` ask for: its switches while none of them is on, or else what one that is on lacks
         * itself, or the switch further up that holds it. Nothing when a switch is on and works.
         */
        function askedFor(dep: ParentDep) : string | undefined {
            let above: string | undefined;
            for (const id of dep.anyOf ?? [dep.parent]) {
                if (!asInput(document.getElementById(id))?.checked) continue;
                const asked = PARENT_DEPS.filter(rule => rule.children.includes(id)).map(askedFor).find(Boolean) ?? lacks(id);
                if (!asked) return undefined;
                above ??= asked;
            }
            return above ?? 'Enable "' + dep.label + '" to configure';
        }

        function updateParentDep(dep: ParentDep, descriptions: ReadonlyMap<string, HTMLElement>) : void {
            var parent = asHtml(document.getElementById(dep.parent));
            if (!parent) return;
            const wanted = askedFor(dep);
            var tag = 'parent-' + dep.parent;
            var hintClass = 'parent-hint-' + dep.parent;

            const held = dep.children.flatMap(id => (id.startsWith('.') ? Array.from(document.querySelectorAll(id)) : [document.getElementById(id)]).map(element => [id, asControl(element)] as const));
            held.forEach(function([childId, child]) {
                if (!child) return;
                var container = asHtml(child.closest('.checkboxContainer, .inputContainer, .selectContainer, .je-branding-card, .jea-actions'))
                             || child.closest('label');

                if (wanted) {
                    setDisabled(child, true);
                    addDepTag(child, tag);
                    if (container) {
                        setDimmed(container, true);
                        addDepTag(container, tag);
                        jeaSetDepHidden(container, descriptions.get(childId), true);
                        // Add hint unless the dependency opted out (e.g. tag-position
                        // dropdowns, where the disabled styling next to the parent
                        // checkbox already makes the relationship obvious).
                        if (!dep.noHint) {
                            var hint = asHtml(container.querySelector('.' + hintClass));
                            if (!hint) {
                                hint = document.createElement('div');
                                hint.className = 'dep-hint-text ' + hintClass;
                                container.appendChild(hint);
                            }
                            if (hint.textContent !== wanted) hint.textContent = wanted;
                        }
                    }
                } else {
                    // A button that is busy is not held by a rule, and stays as it is.
                    const wasHeld = child.hasAttribute('data-dep-disabled');
                    var allClear = removeDepTag(child, tag);
                    if (allClear && wasHeld) setDisabled(child, false);
                    if (container) {
                        var cc = removeDepTag(container, tag);
                        if (cc) { setDimmed(container, false); jeaSetDepHidden(container, descriptions.get(childId), false); }
                        // Remove hint
                        var hintEl = asHtml(container.querySelector('.' + hintClass));
                        if (hintEl) hintEl.remove();
                    }
                }
            });
        }

        /** Holds the settings of a list that is drawn when the server has answered: `list` is their class, as a rule names it. */
        function holdDrawn(list: string) : void {
            const descriptions = settingDescriptions();
            PARENT_DEPS.filter(dep => dep.children.includes(list)).forEach(dep => updateParentDep(dep, descriptions));
        }

        /**
         * Shows the notes under Default Region and at the top of Elsewhere when Seerr
         * is configured and no TMDB key is set: streaming providers then come from Seerr.
         */
        function updateRegionSourceNote() : void {
            var seerrMode = !hasTmdbKey() && hasJellyseerrConfigured();
            document.querySelectorAll<HTMLElement>('.je-region-source-note').forEach(function(el) { setStyle(el, 'display', seerrMode ? 'flex' : 'none'); });
        }

    return {
        CUSTOM_TABS_V12_HINTS,
        INDIVIDUAL_DEPS,
        PARENT_DEPS,
        SECTION_DEPS,
        hasJellyseerrConfigured,
        holdDrawn,
        updateCustomTabsV12Hint,
        updateIndividualDep,
        updateParentDep,
        updateRegionSourceNote,
        updateSearchExcludeLibraryWarning,
        updateSectionDep,
        updateWatchlistMemoryVisibility,
    };
}
