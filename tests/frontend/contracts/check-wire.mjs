// Cross-language test bridge: run the shipped validator over a real C# response (see helpers/scenario-host.mjs).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const contract = new vm.Script(readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/js/contracts/bootstrap.js', import.meta.url), 'utf8'));

export function run([user, admin], input) {
  const context = vm.createContext({ window: {} });
  contract.runInContext(context);
  const value = JSON.parse(input);
  if (user === 'bookmarks') context.window.__JE_BOOTSTRAP_CONTRACT__.parseBookmarkDocument(value);
  else if (user === 'settings') context.window.__JE_BOOTSTRAP_CONTRACT__.parseSettingsDocument(value, admin === 'true');
  else context.window.__JE_BOOTSTRAP_CONTRACT__.parseBootstrap(value, user, admin === 'true');
}
