// What a visitor who is not signed in gets of the public configuration (Features/Platform/Services/SignedOutConfig.cs):
// enough for the page to download the same code ahead of the sign-in as with the whole of it, and nothing more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const source = path => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const named = field => [...source('Jellyfin.Plugin.JellyfinEnhanced/Features/Platform/Services/SignedOutConfig.cs')
  .match(new RegExp(`> ${field} =\\s*\\[([^\\]]*)\\]`))[1].matchAll(/"(\w+)"/g)].map(match => match[1]);
const ahead = named('DownloadedAhead');
const switches = [...source('Jellyfin.Plugin.JellyfinEnhanced/Transport/BootstrapConfig.cs').split('class BootstrapPrivateConfig')[0]
  .matchAll(/public required bool (\w+)/g)].map(match => match[1]);

const { outputFiles } = await build({ entryPoints: [new URL('../../../client/src/bootstrap/loader/group-rules.ts', import.meta.url).pathname], bundle: true, format: 'esm', write: false });
const { createGroupRules } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const SIGN_IN = '#/login?serverid=1';

/** The groups the sign-in page downloads with a configuration. */
function downloaded(config) {
  const rules = createGroupRules({ pluginConfig: config }, () => null);
  const errors = [];
  const originalError = console.error;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = { location: { hash: SIGN_IN } };
  console.error = (...args) => { errors.push(args.map(arg => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg))).join(' ')); };
  try {
    const groups = rules.needed(['core', ...Object.keys(rules.FEATURE_GROUPS)], null, SIGN_IN);
    assert.deepEqual(errors, [], 'every group rule answered without an error');
    return groups.join();
  } finally {
    console.error = originalError;
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  }
}
const only = (config, names) => Object.fromEntries(Object.entries(config).filter(([name]) => names.includes(name)));

test('the sign-in page downloads the same code as with the whole configuration, whatever is on', () => {
  assert.ok(switches.length > 150, `only ${switches.length} switches were found`);
  assert.deepEqual(ahead.filter(name => !switches.includes(name)), [], 'switches only');
  const all = value => Object.fromEntries(switches.map(name => [name, value]));
  const pages = switches.filter(name => /PageEnabled$|^HiddenContentEnabled$|^BookmarksEnabled$/.test(name));
  const configs = [all(true), all(false)];
  for (const name of switches) {
    configs.push(
      { ...all(true), [name]: false },
      { ...all(false), [name]: true },
      { ...all(false), ...Object.fromEntries(pages.map(page => [page, true])), [name]: true },
      { ...all(false), DownloadsPageEnabled: true, DownloadsUseNativeTab: true, [name]: true },
    );
  }
  for (const config of configs) assert.equal(downloaded(only(config, ahead)), downloaded(config));
});

test('every switch a visitor gets is one the download depends on', () => {
  const groups = config => downloaded(config);
  const on = Object.fromEntries(ahead.map(name => [name, true])), off = Object.fromEntries(ahead.map(name => [name, false]));
  const pages = Object.fromEntries(ahead.filter(name => /PageEnabled$|^HiddenContentEnabled$|^BookmarksEnabled$/.test(name)).map(name => [name, true]));
  const tags = { ...off, QualityTagsEnabled: true, StatusTagsEnabled: true };
  const requestsTab = { ...off, DownloadsPageEnabled: true, DownloadsUseNativeTab: true };
  const bases = [on, off, { ...off, ...pages }, tags, requestsTab];
  const idle = ahead.filter(name => bases.every(base => groups({ ...base, [name]: true }) === groups({ ...base, [name]: false })));
  // A tab of the page is enough by either switch, so one of them alone is only seen where the other is off.
  assert.deepEqual(idle, []);
});
