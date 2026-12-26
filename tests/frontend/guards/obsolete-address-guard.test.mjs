// O1: the client asks Jellyfin at no address that Jellyfin 13 can switch off or no longer has (addresses.mjs).
// je-test: with client-sources
import test from 'node:test';
import { guard } from './guards.mjs';
import { clientProject } from './lib.mjs';
import { assertClean, assertPlantedFails, assertRatchet, scanPlanted } from './harness.mjs';

const g = guard('obsolete-address-guard');

test('O1: no request to an obsolete address of Jellyfin (ratchet)', t => {
  assertRatchet(t, g, g.scan(clientProject()));
});

for (const [what, source] of [
  ['a template', 'export function ask(c: Client, me: string) { return c.getUrl(`/Users/${me}/Items`, { Ids: "a" }); }'],
  ['a template with a query', 'export function ask(me: string) { return `/users/${me}/items?Recursive=true`; }'],
  ['joined strings', "export function ask(c: Client, me: string) { return c.getUrl('Users/' + me + '/Images/Primary', { width: 26 }); }"],
  ['an address with the server in front', 'export function ask(me: string) { return `${location.origin}/Users/${me}/Images/Primary?quality=40`; }'],
  ['a watched mark', 'export function ask(c: Client, me: string, id: string) { return c.getUrl(`Users/${me}/PlayedItems/${id}`); }'],
  ['an obsolete controller', "export function ask(c: Client) { return c.getUrl('Artists', { Limit: 1 }); }"],
]) {
  test(`O1 self-test: ${what} fails`, () => {
    assertPlantedFails(g, scanPlanted(g, source), ['O1-obsolete-address ask']);
  });
}

test('O1 self-test: the new addresses, users themselves and other texts pass', () => {
  assertClean(g, scanPlanted(g, `
    // /Users/{id}/Items is the old one
    const LABELS = ['Artists', 'Trailers', 'Users'];
    const played = /\\/Users\\/[a-f0-9-]+\\/PlayedItems/i;
    export function ask(c: Client, me: string, id: string) {
      return [c.getUrl('/Items', { userId: me }), c.getUrl(\`/Items/\${id}?userId=\${me}\`), c.getUrl('UserImage', { userId: me }), c.getUrl('/Users/Me'),
        c.getUrl(\`/Users/\${me}\`), c.getUrl('/JellyfinEnhanced/MaintenanceMode/Users'), c.getUrl('/UserPlayedItems/' + id), LABELS, played];
    }`));
});
