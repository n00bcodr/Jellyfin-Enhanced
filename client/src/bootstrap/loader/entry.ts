import { broughtIntoOldPage } from '../../host/component-groups-host';
import { installReplaceChildren } from './polyfills';
import { createBootDependencies, createInitializer, postersComeFirst, prepareComponents } from './boot';
import { letLaterTabsWait, loadLoginImageEarly, prefetchTranslations, registerWholePixelProperties } from './early';
import { showsPosters } from './first-view';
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
        // Where posters come first, JE's strings and its code are asked for after them (first-view.ts `posters`), unless it has to be there with them.
        const words = (): void => { prefetchTranslations(dependencies.JE, stored); }, posters = showsPosters();
        if (!posters) words();
        early.then(bootstrap => {
            if (postersComeFirst(bootstrap)) return;
            if (posters) words();
            prepareComponents(dependencies, stored, bootstrap, scriptWasCached());
        }).catch(() => { /* The boot asks for everything itself. */ });
    }
    void createInitializer(dependencies)();
}
