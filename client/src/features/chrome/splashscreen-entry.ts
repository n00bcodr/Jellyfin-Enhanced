import { preLoginChromeContext, ensureBridge, optionalBridge } from './host';
import { createSplashScreen, type SplashBridge } from './splashscreen';

const JE = ensureBridge<SplashBridge>();
const splash = createSplashScreen(() => optionalBridge<SplashBridge>()?.pluginConfig);
// Before any competing splash renders. Switched on while the page is open, this script comes only now: too late for that.
if (JE.initialized) splash.follow();
else splash.installPreemptiveStyles();
const own = preLoginChromeContext(JE, ['initializeSplashScreen', 'hideSplashScreen']).own;
own.initializeSplashScreen = splash.initializeSplashScreen;
own.hideSplashScreen = splash.hide;
JE.live?.feature({ name: 'splash-screen', config: ['EnableCustomSplashScreen'], apply: splash.follow });
console.log('🪼 Jellyfin Enhanced: Splash screen module loaded.');
