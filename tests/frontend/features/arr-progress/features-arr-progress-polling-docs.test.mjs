import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const docs = readFileSync(new URL('../../../../docs/arr/arr-features.md', import.meta.url), 'utf8');
const polling = docs.split('??? info "How often JE asks Sonarr and Radarr"')[1].split('\n## ')[0];

test('Arr background polling docs describe both feature gates and separate history cadence', () => {
  assert.match(polling, /Search and Manage.*enabled.*instance/);
  assert.match(polling, /Show download progress on artwork.*Pick up Sonarr\/Radarr imports/);
  assert.match(polling, /History is read only.*pickup/i);
  assert.match(polling, /every 5 seconds.*import/);
  assert.match(polling, /every 15 seconds.*moving/);
  assert.match(polling, /every 5 minutes/);
  assert.match(polling, /0\.4.*2\.2.*16.*per instance/s);
  assert.match(polling, /tab checks progress, each title in the queue is also looked up again every ten minutes/);
  assert.doesNotMatch(polling, /While Search and Manage is on, the server reads/);
});

test('Arr ring table names season packs as filling and limits blocked imports to missing media', () => {
  const ring = docs.split('| Ring | Meaning |')[1].split('??? info')[0];
  assert.match(ring, /Downloading N%\*\* \| One download has a known percentage, including a season pack/);
  assert.match(ring, /A blocked import shows only for movies or episodes that are still missing/);
});

test('Arr polling docs claim no live queue cadence below the 5-second floor', () => {
  // The poll interval is clamped to 5-300 s, so a moving download is never read faster than every 5 seconds.
  assert.match(polling, /Every 5 seconds while a download is moving/);
  assert.doesNotMatch(polling, /sooner if the poll interval is shorter/);
});
