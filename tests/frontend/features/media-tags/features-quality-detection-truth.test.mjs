import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { qualityTags } from '../../helpers/quality-tags.mjs';

// Independent expected labels (not web/native agreement): tests/fixtures/quality-detection-truth.json.
const truth = JSON.parse(readFileSync(new URL('../../../fixtures/quality-detection-truth.json', import.meta.url)));

const page = qualityTags({ t: key => key });
const chips = (t, settings, streams) => page(t, { settings: { tagLayout: 'corners', ...settings } })
  .render({ Type: 'Movie', StreamData: { Streams: structuredClone(streams), Sources: [] } }, 'truth');

const all = { qualityAudioDisplayMode: 'all', qualityVideoCodecDisplayMode: 'all', qualityHdrDisplayMode: 'all' };
for (const row of truth.cases) {
  test(`truth: ${row.name} (Highest)`, t => {
    assert.deepEqual(chips(t, { tagLayoutSettingsVersion: 1 }, row.streams), row.highest);
  });
  test(`truth: ${row.name} (All)`, t => {
    assert.deepEqual(chips(t, { tagLayoutSettingsVersion: 1, ...all }, row.streams), row.all);
  });
  if (row.legacy) test(`truth: ${row.name} (version-0 settings)`, t => {
    assert.deepEqual(chips(t, { tagLayoutSettingsVersion: 0 }, row.streams), row.legacy);
  });
}
