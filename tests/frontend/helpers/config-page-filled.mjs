// A configuration with the page's lists and cards filled in, shared by the configuration page tests.
import { readFileSync } from 'node:fs';
import { clone, serverLists } from './config-page.mjs';

export const defaults = JSON.parse(readFileSync(new URL('../fixtures/plugin-configuration.json', import.meta.url), 'utf8'));

// Choices for the parts of the page that are lists and cards rather than single controls.
export const instance = (name, url) => ({ Name: name, Url: url, ApiKey: `key-${name}`, UrlMappings: 'http://a|http://b', PathMappings: '/media|/data', Enabled: true });
export const filled = {
    ...clone(defaults),
    SonarrInstances: JSON.stringify([instance('Shows', 'http://sonarr:8989'), instance('Anime', 'http://anime:8989')]),
    RadarrInstances: JSON.stringify([instance('Movies', 'http://radarr:7878')]),
    // The single-instance fields mirror the first instance.
    SonarrUrl: 'http://sonarr:8989', SonarrApiKey: 'key-Shows', SonarrUrlMappings: 'http://a|http://b',
    RadarrUrl: 'http://radarr:7878', RadarrApiKey: 'key-Movies', RadarrUrlMappings: 'http://a|http://b',
    Shortcuts: defaults.Shortcuts.map((shortcut, i) => (i === 0 ? { ...shortcut, Key: 'Shift+Z' } : shortcut)),
    DefaultLanguage: 'de',
    DEFAULT_REGION: 'IE',
    AutoMovieRequestQualityMode: 'custom',
    AutoMovieRequestCustomServerId: 2,
    AutoMovieRequestCustomProfileId: 7,
    AutoMovieRequestCustomRootFolder: '/movies',
    JellyseerrImportBlockedUsers: serverLists.userId,
    SpoilerAutoEnableLibraryIds: serverLists.libraryId,
    SpoilerStripSeriesOverview: false,
    MaintenanceModeAffectedUsers: JSON.stringify([serverLists.userId]),
    ShowArrLinksAsText: true,
    ShowLetterboxdLinkAsText: true,
    MdblistRatingsSources: 'imdb,tmdb',
};
