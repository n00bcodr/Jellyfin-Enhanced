import { arrSearchRuntime } from '../host';
import { createManage } from './manage';

// js/arr/search/arr-search-manage.js: the Manage dialog, loaded when one is first opened.
const { JE, runtime } = arrSearchRuntime();
runtime.openManage = createManage(JE, runtime);
