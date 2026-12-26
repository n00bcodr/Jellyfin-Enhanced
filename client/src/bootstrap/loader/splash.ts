import { optionalClient, type LoaderClient, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import { scriptRan } from './script-loader';
import { addressOf, cameLate, splashIsOff } from './script-tag';

const HOST_POLL_MS = 50;
/** One minute. A page that takes longer gets its splash from followSplashSetting. */
const HOST_POLLS = 1200;
let asked = false;

/** Load the splash screen's script, once. It shows a splash while the page starts, and none over a page that is open. */
function loadSplashScreen(JE: LoaderNamespace, api: LoaderClient): void {
    if (asked) return;
    asked = true;
    void scriptRan(api.getUrl(addressOf('others/splashscreen.js')), () => !!JE.initializeSplashScreen).then(ran => {
        if (ran) { if (!JE.initialized) JE.initializeSplashScreen?.(); return; }
        asked = false;
        console.error('🪼 Jellyfin Enhanced: Failed to load splash screen script.');
    });
}

/** As soon as the host client exists, for the page is empty until then; not where the server says that there is no splash screen. */
export function loadSplashScreenEarly(JE: LoaderNamespace, polls = 0): void {
    if (splashIsOff()) return;
    const api = optionalClient();
    if (!api) {
        if (polls < HOST_POLLS) setTimeout(() => loadSplashScreenEarly(JE, polls + 1), HOST_POLL_MS);
        return;
    }
    loadSplashScreen(JE, api);
}

/**
 * The configuration is known, or has changed: the script comes now if there is a splash screen after all (an index.html written
 * before that was so). Somebody is using a page that was there before JE: that one waits until JE runs, and so gets no splash over it.
 */
export function followSplashSetting(JE: LoaderNamespace): void {
    if (asked || !JE.pluginConfig.EnableCustomSplashScreen || (cameLate() && !JE.initialized)) return;
    const api = optionalClient();
    if (api) loadSplashScreen(JE, api);
}
