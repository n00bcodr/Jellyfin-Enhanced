import { preLoginChromeContext, ensureBridge, hostClient } from './host';
import { createLoginImage, type LoginClient, type LoginImageBridge } from './login-image';

const loginImage = createLoginImage(() => hostClient<LoginClient>());
const own = preLoginChromeContext(ensureBridge<LoginImageBridge>(), ['initializeLoginImage', 'stopLoginImage']).own;
own.initializeLoginImage = loginImage.initializeLoginImage;
own.stopLoginImage = loginImage.stopLoginImage;
// Start immediately when the script loads.
loginImage.initializeLoginImage();
