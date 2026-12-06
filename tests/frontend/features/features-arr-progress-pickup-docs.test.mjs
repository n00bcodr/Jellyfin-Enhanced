// The import pickup runs on the server for every user who can see the library, with or without an administrator
// signed in (ArrArrivalService and JellyfinBridge are hosted services gated on configuration only); only the poster
// ring and the open-page refresh are administrator-only. The switch text and its settings row must say so (R5-5).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sections = readFileSync(new URL('../../../Jellyfin.Plugin.JellyfinEnhanced/Configuration/admin/sections.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../../../docs/arr/arr-settings.md', import.meta.url), 'utf8');

const switchDesc = (() => {
  const item = sections.split("id: 'arrArrivalEnabled'")[1];
  const match = item && item.match(/desc: '((?:[^'\\]|\\.)*)'/);
  return match ? match[1] : '';
})();
const settingsRow = settings.split('\n').find(line => line.startsWith('| **Pick up Sonarr/Radarr imports right away and refresh open pages** |')) || '';

for (const [name, text] of [['the switch description in sections.js', switchDesc], ['the arr-settings.md row', settingsRow]]) {
  test(`regression R5-5: ${name} says the library pickup is for everyone and only the ring and page refresh are administrator-only`, () => {
    assert.ok(text, `${name} found`);
    assert.doesNotMatch(text, /Administrators only\./, 'no blanket administrator-only claim');
    assert.match(text, /every(one| user)[^.]*see the library/i, 'the pickup reaches everyone who can see the library');
    assert.match(text, /with or without an administrator signed in/i);
    assert.match(text, /only the (download )?ring and the (open-)?page refresh are (for )?administrators?(-only| only)/i);
  });
}
