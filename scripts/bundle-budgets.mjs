#!/usr/bin/env node
// Prints what scripts/bundle-budgets.json measures, from the current tree: per scenario the groups a cold
// Home load runs, its module count and raw / gzip-9 bytes, the loader's (plugin.js) and those of the whole first
// load (the bundle, the loader and the other files), plus each of these files, each group's raw bytes and the manifest's.
// Use it to fill in "measured" and a new "history" entry when a change moves the numbers on purpose.
// Run from the repository root after `npm ci`: node scripts/bundle-budgets.mjs
import { fileSize, groupSizes, manifestSize, measureScenario, scenarios, signInPageFiles } from '../tests/frontend/helpers/bundle-budget.mjs';

const cleanups = [];
const context = { after: fn => cleanups.push(fn) };
const result = { manifest: manifestSize(), scenarios: {}, files: {}, groups: Object.fromEntries(groupSizes().map(group => [group.id, group.rawBytes])) };
try {
  const files = new Set(await signInPageFiles(context));
  for (const [name, scenario] of Object.entries(scenarios())) {
    const { requests, ...measured } = await measureScenario(context, scenario);
    result.scenarios[name] = measured;
    for (const file of measured.files) files.add(file);
  }
  for (const file of files) result.files[file] = fileSize(file);
} finally {
  for (const cleanup of cleanups) cleanup();
}
console.log(JSON.stringify(result, null, 2));
