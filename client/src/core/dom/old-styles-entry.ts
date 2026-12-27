import { followStyles } from './old-styles';
import { domBridge } from '../../host/dom-host';
import { oldEngine } from '../../host/old-engine';

const dom = domBridge().core?.dom, engine = oldEngine();
if (dom && engine) followStyles(dom, document, engine);
