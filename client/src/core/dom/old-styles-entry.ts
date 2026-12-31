import { followStyles } from './old-styles';
import type { OlderWords } from './older-words';
import { domBridge, type DomBridge } from '../../host/dom-host';
import { oldEngine } from '../../host/old-engine';

/** `olderWords`: from the loader for browsers before Chromium 80 (bootstrap/loader/old-entry.ts), which no other browser has. */
const core: DomBridge['core'] & { olderWords?: OlderWords } | undefined = domBridge().core, engine = oldEngine();
if (core?.dom && engine) followStyles(core.dom, document, { ...engine, older: core.olderWords });
