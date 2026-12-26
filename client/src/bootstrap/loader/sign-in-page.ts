/** What the page on which somebody signs in has of the administrator's settings: the maintenance banner and the image of who signs in. */
import { client, read, type JsonRecord, type LoaderClient, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import { currentUserId } from './identity';
import { keptFor } from './kept-note';
import { isRecord } from './keys';
import { followMaintenance } from './maintenance';
import { visible } from './page-update';
import { appendScript } from './script-loader';
import { addressOf } from './script-tag';

/** The page looks this often while somebody sees it, and when it is shown, but not more often than the pause. */
const LOOK_MS = 60_000;
const LOOK_PAUSE_MS = 10_000;

export const publicConfig = (api: LoaderClient): Promise<unknown> =>
    read('/JellyfinEnhanced/public-config', api);

let imageWanted = false;
let imageAsked = false;
function followLoginImage(JE: LoaderNamespace, wanted: boolean): void {
    if (wanted === imageWanted) return;
    imageWanted = wanted;
    if (imageAsked) {
        if (wanted) JE.initializeLoginImage?.();
        else JE.stopLoginImage?.();
        return;
    }
    imageAsked = true;
    // It starts by itself as it is loaded.
    appendScript(client().getUrl(addressOf('extras/login-image.js')), undefined, () => { if (!imageWanted) JE.stopLoginImage?.(); }, () => {
        imageAsked = imageWanted = false;
        console.error('🪼 Jellyfin Enhanced: Failed to load login image script.');
    });
}

/** Make both what this configuration says. The same again changes nothing: a banner that somebody closed stays closed. */
export function followSignInPage(JE: LoaderNamespace, config: JsonRecord): void {
    followMaintenance(config);
    followLoginImage(JE, config.EnableLoginImage === true);
}

/**
 * Where nobody is signed in, nothing says that the administrator changed something (docs/rewrite/live.md): the page asks
 * itself when it is shown or seen again, and each minute somebody has it before them. It has just asked as it was opened.
 */
export function watchSignInPage(JE: LoaderNamespace, signal: AbortSignal): void {
    let asked = Date.now();
    const look = (pause: number): void => {
        const api = client(), server = api.getUrl('/');
        if (!visible() || currentUserId(api) || Date.now() - asked < pause) return;
        asked = Date.now();
        publicConfig(api).then(config => {
            if (isRecord(config) && !currentUserId(client()) && server === client().getUrl('/')) followSignInPage(JE, config);
        }).catch(() => { /* The next look. */ });
    };
    const shown = (): void => {
        // Nobody is signed in in a slow start or on "Server unavailable" either, and that user comes back: only this page says that the session is over.
        if (document.querySelector('#loginPage:not(.hide)') && !currentUserId(client())) keptFor(JE.live!, '');
        look(LOOK_PAUSE_MS);
    };
    shown(); // The page may stand there before the loader.
    document.addEventListener('viewshow', shown, { signal });
    // Seen again: the user may have signed in in another tab meanwhile, and what is kept there stays.
    document.addEventListener('visibilitychange', () => { look(LOOK_PAUSE_MS); }, { signal });
    const timer = setInterval(() => { look(LOOK_MS / 2); }, LOOK_MS);
    signal.addEventListener('abort', () => { clearInterval(timer); });
}
