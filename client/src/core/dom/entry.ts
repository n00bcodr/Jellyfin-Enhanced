import { createDom } from './runtime';
import { browserDomHost, domBridge } from '../../host/dom-host';
import { isOldEngine } from '../../host/old-engine';

const bridge = domBridge();
const core = bridge.core ?? (bridge.core = {});
core.dom ??= createDom(browserDomHost());
// What puts JE's styles into older words (old-styles.ts) comes in the file of the subtitles' looks. After a failed load the next view asks again.
if (isOldEngine()) {
    const ask = () => { void bridge.loader?.ensure(['subtitles']); };
    core.navigation?.onNavigate(ask);
    ask();
}
