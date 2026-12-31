import { broughtIntoOldPage } from '../../host/component-groups-host';
import { installReplaceChildren } from './polyfills';
import { createBootDependencies, createInitializer, prepareComponents } from './boot';
import { letLaterTabsWait, loadLoginImageEarly, prefetchTranslations, registerWholePixelProperties } from './early';
import { createNamespace } from './namespace';
import { renewPage } from './page-update';
import { cameLate, scriptWasCached } from './script-tag';
import { loadSplashScreenEarly } from './splash';
import { storedSessionClient } from './stored-session';

const build = broughtIntoOldPage();
if (build) renewPage(build);
else start();

function start(): void {
    installReplaceChildren();
    letLaterTabsWait();
    const dependencies = createBootDependencies(createNamespace());
    const stored = storedSessionClient();
    const early = stored && dependencies.contracts.requestEarly(stored);
    registerWholePixelProperties();
    if (!cameLate()) loadSplashScreenEarly(dependencies.JE);
    loadLoginImageEarly(dependencies, early);
    if (stored && early) {
        // Also where Jellyfin's posters come first (first-view.ts `posters`): these scripts only define functions, and run after them.
        prefetchTranslations(dependencies.JE, stored);
        early.then(bootstrap => {
            prepareComponents(dependencies, stored, bootstrap, scriptWasCached());
        }).catch(() => { /* The boot asks for everything itself. */ });
    }
    void createInitializer(dependencies)();
}
