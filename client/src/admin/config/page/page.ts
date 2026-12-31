import type { PageContext } from './context';
import type { PageModules } from './modules';
import { createTheme } from './theme';
import { createPinnedBars } from './pinned-bars';
import { createTabs } from './tabs';
import { createMediaTagsTab } from './media-tags-tab';
import { createLinks } from './links';
import { createDescriptions } from './descriptions';
import { createSearch } from './search';
import { createFormWatch } from './form-watch';
import { createShortcuts } from './shortcuts';
import { createProbes } from './probes';
import { createPlugins } from './plugins';
import { createCustomTabs } from './custom-tabs';
import { createAutoMovie } from './auto-movie';
import { createArr } from './arr';
import { createDisplayCards } from './display-cards';
import { createRegions } from './regions';
import { createSpoiler } from './spoiler';
import { createLoad } from './load';
import { createFormValues } from './form-values';
import { createSettingLabels } from './setting-labels';
import { createChangesView } from './changes-view';
import { createCustomTabsSync } from './custom-tabs-sync';
import { createMaintenanceSwitch } from './maintenance-switch';
import { createApplyToUsers } from './apply-to-users';
import { createAutosave } from './autosave';
import { createLeaving } from './leaving';
import { createLiveSettings } from './live-settings';
import { createMaintenance } from './maintenance';
import { createBranding } from './branding';
import { createLocales } from './locales';
import { createBindings } from './bindings';
import { createDependencies } from './dependencies';
import { createConnections } from './connections';
import { createWhatsNew } from './whats-new';
import { createOverviewCards } from './overview-cards';
import { createGatedHelp } from './gated-help';
import { createServiceStatus } from './service-status';
import { createDepWiring } from './dep-wiring';
import { createArrTests } from './arr-tests';
import { createMappings } from './mappings';
import { createActions } from './actions';
import { createBlockedUsers } from './blocked-users';
import { createTrustedUsers } from './trusted-users';
import { createAudit } from './audit';
import { createTiming } from './timing';
import { shortenDescriptions } from './short-descriptions';
import { addSectionNav } from './section-nav';
import { createMisc } from './misc';

/** The modules that decide how the page looks before its settings are there. */
export type PageFrame = Pick<PageModules, 'theme' | 'pinnedBars' | 'descriptions'>;

/** Before anything of the page is shown: the theme is read now, while that lays out nothing. */
export function createFrame(context: PageContext): PageFrame {
    const theme = createTheme({ context });
    theme.follow();
    return { theme, pinnedBars: createPinnedBars({ context }), descriptions: createDescriptions() };
}

/** What the page's first picture needs besides the cards of the tab it opens with: only those are drawn by now. */
export function startFrame({ theme, pinnedBars, descriptions }: PageFrame, tab: Element | null): void {
    theme.wire();
    pinnedBars.wire();
    descriptions.wire();
    if (tab) {
        shortenDescriptions(tab);
        addSectionNav(tab, pinnedBars);
    }
}

/** Once every card is drawn: build every feature module, then run their start-up work in the page's original order. */
export function startPage(context: PageContext, { theme, pinnedBars, descriptions }: PageFrame): void {
    let tabs: PageModules['tabs'];
    let mediaTagsTab: PageModules['mediaTagsTab'];
    let links: PageModules['links'];
    let search: PageModules['search'];
    let formWatch: PageModules['formWatch'];
    let shortcuts: PageModules['shortcuts'];
    let probes: PageModules['probes'];
    let plugins: PageModules['plugins'];
    let customTabs: PageModules['customTabs'];
    let autoMovie: PageModules['autoMovie'];
    let arr: PageModules['arr'];
    let displayCards: PageModules['displayCards'];
    let regions: PageModules['regions'];
    let spoiler: PageModules['spoiler'];
    let load: PageModules['load'];
    let formValues: PageModules['formValues'];
    let settingLabels: PageModules['settingLabels'];
    let changesView: PageModules['changesView'];
    let customTabsSync: PageModules['customTabsSync'];
    let maintenanceSwitch: PageModules['maintenanceSwitch'];
    let applyToUsers: PageModules['applyToUsers'];
    let autosave: PageModules['autosave'];
    let leaving: PageModules['leaving'];
    let liveSettings: PageModules['liveSettings'];
    let maintenance: PageModules['maintenance'];
    let branding: PageModules['branding'];
    let locales: PageModules['locales'];
    let bindings: PageModules['bindings'];
    let dependencies: PageModules['dependencies'];
    let connections: PageModules['connections'];
    let whatsNew: PageModules['whatsNew'];
    let overviewCards: PageModules['overviewCards'];
    let gatedHelp: PageModules['gatedHelp'];
    let serviceStatus: PageModules['serviceStatus'];
    let depWiring: PageModules['depWiring'];
    let arrTests: PageModules['arrTests'];
    let mappings: PageModules['mappings'];
    let actions: PageModules['actions'];
    let blockedUsers: PageModules['blockedUsers'];
    let trustedUsers: PageModules['trustedUsers'];
    let audit: PageModules['audit'];
    let timing: PageModules['timing'];
    let misc: PageModules['misc'];

    const modules: PageModules = {
        context,
        theme,
        pinnedBars,
        get tabs() { return tabs; },
        get mediaTagsTab() { return mediaTagsTab; },
        get links() { return links; },
        descriptions,
        get search() { return search; },
        get formWatch() { return formWatch; },
        get shortcuts() { return shortcuts; },
        get probes() { return probes; },
        get plugins() { return plugins; },
        get customTabs() { return customTabs; },
        get autoMovie() { return autoMovie; },
        get arr() { return arr; },
        get displayCards() { return displayCards; },
        get regions() { return regions; },
        get spoiler() { return spoiler; },
        get load() { return load; },
        get formValues() { return formValues; },
        get settingLabels() { return settingLabels; },
        get changesView() { return changesView; },
        get customTabsSync() { return customTabsSync; },
        get maintenanceSwitch() { return maintenanceSwitch; },
        get applyToUsers() { return applyToUsers; },
        get autosave() { return autosave; },
        get leaving() { return leaving; },
        get liveSettings() { return liveSettings; },
        get maintenance() { return maintenance; },
        get branding() { return branding; },
        get locales() { return locales; },
        get bindings() { return bindings; },
        get dependencies() { return dependencies; },
        get connections() { return connections; },
        get whatsNew() { return whatsNew; },
        get overviewCards() { return overviewCards; },
        get gatedHelp() { return gatedHelp; },
        get serviceStatus() { return serviceStatus; },
        get depWiring() { return depWiring; },
        get arrTests() { return arrTests; },
        get mappings() { return mappings; },
        get actions() { return actions; },
        get blockedUsers() { return blockedUsers; },
        get trustedUsers() { return trustedUsers; },
        get audit() { return audit; },
        get timing() { return timing; },
        get misc() { return misc; },
    };

    tabs = createTabs(modules);
    mediaTagsTab = createMediaTagsTab(modules);
    links = createLinks(modules);
    search = createSearch(modules);
    formWatch = createFormWatch(modules);
    shortcuts = createShortcuts();
    probes = createProbes(modules);
    plugins = createPlugins(modules);
    customTabs = createCustomTabs(modules);
    autoMovie = createAutoMovie(modules);
    arr = createArr(modules);
    displayCards = createDisplayCards(modules);
    regions = createRegions();
    spoiler = createSpoiler(modules);
    load = createLoad(modules);
    formValues = createFormValues(modules);
    settingLabels = createSettingLabels(modules);
    changesView = createChangesView(modules);
    customTabsSync = createCustomTabsSync(modules);
    maintenanceSwitch = createMaintenanceSwitch(modules);
    applyToUsers = createApplyToUsers(modules);
    autosave = createAutosave(modules);
    leaving = createLeaving(modules);
    liveSettings = createLiveSettings(modules);
    maintenance = createMaintenance(modules);
    branding = createBranding(modules);
    locales = createLocales(modules);
    bindings = createBindings(modules);
    dependencies = createDependencies(modules);
    connections = createConnections(modules);
    whatsNew = createWhatsNew(modules);
    overviewCards = createOverviewCards(modules);
    gatedHelp = createGatedHelp(modules);
    serviceStatus = createServiceStatus(modules);
    depWiring = createDepWiring(modules);
    arrTests = createArrTests(modules);
    mappings = createMappings(modules);
    actions = createActions(modules);
    blockedUsers = createBlockedUsers(modules);
    trustedUsers = createTrustedUsers(modules);
    audit = createAudit(modules);
    timing = createTiming(modules);
    misc = createMisc(modules);

    theme.showImages();
    tabs.wire();
    mediaTagsTab.wire();
    links.wire();
    search.wire();
    formWatch.wire();
    arr.wire();
    displayCards.wire();
    spoiler.wire();
    load.wire();
    changesView.wire();
    applyToUsers.wire();
    autosave.wire();
    leaving.wire();
    liveSettings.wire();
    branding.wire();
    maintenance.wire();
    locales.wire();
    bindings.wire();
    gatedHelp.wire();
    serviceStatus.wire();
    depWiring.wire();
    mappings.wire();
    actions.wire();
    blockedUsers.wire();
    audit.wire();
    timing.wire();
    misc.wire();
}
