// The TypeScript configuration of the small fixture projects.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryRoot } from '../../../scripts/client-build.mjs';

/** client/tsconfig.json exactly as it is. */
export const productionConfig = readFileSync(join(repositoryRoot, 'client/tsconfig.json'), 'utf8');

/**
 * client/tsconfig.json for a project of a few lines, which the tests build about a hundred times: the same options, but
 * the checker does not check its own 2.4 MB lib.dom.d.ts each time (skipDefaultLibCheck; project files are all
 * checked) or start a thread pool for one file. With `dom: false` the project declares the few browser names it uses
 * (fixtureGlobals) instead of loading the DOM library. The production configuration itself is checked by
 * client:check, scripts/typecheck-selftest.mjs and the tests here that write productionConfig.
 */
export function fixtureConfig({ dom = false } = {}) {
  const config = JSON.parse(productionConfig);
  Object.assign(config.compilerOptions, { skipDefaultLibCheck: true, singleThreaded: true });
  if (!dom) config.compilerOptions.lib = config.compilerOptions.lib.filter(name => !name.startsWith('DOM'));
  return JSON.stringify(config);
}

/** Written as client/src/fixture-globals.d.ts beside fixtureConfig(). */
export const fixtureGlobals = 'declare const document: { title: string };\ndeclare const window: Record<string, unknown>;\n';
