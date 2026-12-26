import { arrSearchRuntime } from '../host';
import { createInteractive } from './interactive';

// js/arr/search/arr-search-interactive.js: the Interactive Search dialog, loaded when one is first opened.
const { JE, runtime } = arrSearchRuntime();
runtime.openInteractive = createInteractive(JE, runtime);
