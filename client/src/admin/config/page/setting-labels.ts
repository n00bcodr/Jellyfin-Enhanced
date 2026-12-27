import type { PageModules } from './modules';
import { mediaTagsSurface } from '../../../host/admin-config-host';
import { asHtml } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type SettingLabelsDeps = Pick<PageModules, 'context' | 'mediaTagsTab'>;

const LONGEST_LABEL = 60;

const SONARR = { label: 'Sonarr instances', control: '#sonarrInstancesList' };
const RADARR = { label: 'Radarr instances', control: '#radarrInstancesList' };

/** Settings without one labelled control of their own: what the page calls them, and where they are edited. */
const LISTS: Readonly<Record<string, { label: string; control: string }>> = {
    AutoMovieRequestTriggerType: { label: 'When movie starts / After X minutes watched', control: '#autoMovieRequestTriggerOnStart' },
    AutoMovieRequestCustomServerId: { label: 'Radarr Server', control: '#autoMovieRequestServer' },
    AutoMovieRequestCustomProfileId: { label: 'Quality Profile', control: '#autoMovieRequestProfile' },
    AutoMovieRequestCustomRootFolder: { label: 'Root Folder', control: '#autoMovieRequestRootFolder' },
    JellyseerrImportBlockedUsers: { label: 'Blocked Users', control: '#jellyseerrImportBlockedUsers' },
    SpoilerAutoEnableLibraryIds: { label: 'Auto-enable applies to', control: '#spoilerAutoEnableLibraryList' },
    MaintenanceModeAction: { label: 'Maintenance Mode: Action', control: '#mmAction_accounts' },
    MaintenanceModeAffectedUsers: { label: 'Maintenance Mode: Affected users', control: '#mmUsers_all' },
    MaintenanceScheduleAction: { label: 'Maintenance Mode: Scheduled action', control: '#mmSchedAction_accounts' },
    // Not on the page: it changes with the switch.
    AnalyticsHasBeenConfigured: { label: 'Share Anonymous Usage Statistics', control: '#analyticsEnabled' },
    // The first instance is also stored in the settings there were before the list.
    SonarrInstances: SONARR, SonarrUrl: SONARR, SonarrApiKey: SONARR, SonarrUrlMappings: SONARR,
    RadarrInstances: RADARR, RadarrUrl: RADARR, RadarrApiKey: RADARR, RadarrUrlMappings: RADARR,
    MdblistRatingsSources: { label: 'MDBList rating sources', control: '#mdblistRatingsSourcesAdmin' },
    MdblistRatingsSourceScales: { label: 'MDBList rating source scales', control: '#mdblistRatingsSourcesAdmin' },
    // Saved with the server that is picked, and alone when that has the same number in another Seerr.
    AutoMovieRequestCustomSeerr: { label: 'Radarr Server', control: '#autoMovieRequestServer' },
    Shortcuts: { label: 'Keyboard shortcuts', control: '.je-sc-key' },
};

export function createSettingLabels(m: SettingLabelsDeps) {
    const { JEAdmin, page } = m.context;

    /** Labels read off the Media Tags tab, whose controls are only there while their section is open. One per setting. */
    let seen: Readonly<Record<string, string>> = {};

    /** The control that edits a setting, when it is on the page. */
    function controlOf(name: string): Element | null {
        const list = LISTS[name];
        if (list) return page.querySelector(list.control);
        // A setting's name is a property name; anything else could not be put in a selector as it is.
        if (!/^\w+$/.test(name)) return null;
        const id = JEAdmin.idOf(name) ?? name.charAt(0).toLowerCase() + name.slice(1);
        return page.querySelector(`#${id}, [data-je-field="${name}"], #${name}`);
    }

    /** The label drawn beside a control: its own words, without icons, a "New in v…" badge and the controls inside it. */
    function drawnLabel(control: Element): string {
        const row = control.closest('[data-field-row]');
        const label = row?.querySelector('.je-ta-switch-name, [data-je-label]')
            ?? control.closest('label')
            ?? (control.id ? page.querySelector(`label[for="${control.id}"]`) : null);
        const words = label?.cloneNode(true);
        if (!(words instanceof Element)) return '';
        words.querySelectorAll('.material-icons, .material-symbols-rounded, .je-new-badge, input, select, textarea').forEach(element => element.remove());
        const shown = (words.textContent ?? '').replace(/\s+/g, ' ').trim();
        return shown.length <= LONGEST_LABEL ? shown : '';
    }

    /** What the page calls a setting; without a label anywhere, its own name in words. */
    function labelOf(name: string): string {
        const known = JEAdmin.labelOf(name) ?? LISTS[name]?.label ?? seen[name] ?? mediaTagsSurface()?.adminTags?.settingLabel?.(name);
        if (known) return known;
        const control = controlOf(name);
        return (control && drawnLabel(control)) || name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    }

    /** What the page calls these settings, each name once. */
    function labelsOf(names: readonly string[]): string[] {
        return [...new Set(names.map(labelOf))];
    }

    /** Keep the label of a Media Tags setting while its section is on screen. */
    function remember(name: string): void {
        seen = { ...seen, [name]: labelOf(name) };
    }

    /** Where a setting sits, as "Tab › Card". */
    function whereOf(name: string): string {
        const control = controlOf(name);
        const tab = control?.closest('.jellyfin-tab-content');
        if (!control || !tab) return '';
        const heading = page.querySelector(`.jellyfin-tab-button[data-tab="${tab.id}"] h3`);
        // The heading also holds an icon and, on the Media Tags tab, a state for screen readers.
        const tabName = heading ? Array.from(heading.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim() : '';
        const card = control.closest('fieldset');
        const section = tab.id === m.mediaTagsTab.JE_MT_TAB
            ? asHtml(page.querySelector('.jea-nav-leaf.on[data-je-mt-section]'))?.textContent
            : card && JEAdmin.sectionTitle(card);
        return [tabName, section].filter(Boolean).join(' › ');
    }

    return { labelOf, labelsOf, whereOf, remember };
}
