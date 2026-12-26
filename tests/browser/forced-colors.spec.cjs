// What only a colour tells must still show when Windows replaces the colours (helpers/forced-colors.cjs). The pages with a
// journey of their own are checked there (calendar, downloads, bookmarks, hidden content, settings panel); here are the
// smaller surfaces: their stylesheet as it is shipped, on the elements they mark.
const { test, expect, openPage } = require('./helpers/shared-page.cjs');
const { expectChosenShows, forced, groundContrast } = require('./helpers/forced-colors.cjs');
const fs = require('node:fs');
const path = require('node:path');
const features = path.resolve(__dirname, '../../client/src/features');
const sheet = file => fs.readFileSync(path.join(features, file), 'utf8');

const CHOSEN = [
  ['Catch Up: Movies or Shows', 'catchup/catchup.css', '<div class="je-catchup-tabs"><button class="on">Movies</button><button>Shows</button></div>'],
  ['Catch Up: the activity panel\'s tabs', 'catchup/catchup.css', '<div class="je-catchup-activity open"><div class="atabs"><button class="on">Feed</button><button>Summary</button></div></div>'],
  ['Catch Up: the activity panel\'s filters', 'catchup/catchup.css', '<div class="je-catchup-activity open"><button class="chip on" data-a="watched">watched</button><button class="chip" data-a="open">open</button></div>'],
  ['Catch Up: the seasons in a dialog', 'catchup/catchup.css', '<div class="je-catchup-grid"><button class="on">1</button><button>2</button></div>'],
  ['Arr search: the list of choices on a TV', 'arr-search/core/dialog.css', '<div class="je-as-tv-picker"><button class="je-as-tv-picker-option on" aria-selected="true">HD</button><button class="je-as-tv-picker-option" aria-selected="false">4K</button></div>'],
  ['Seerr: the list of choices on a TV', 'seerr/core/ui/season-modal.css', '<div class="jellyseerr-tv-picker"><button class="jellyseerr-tv-picker-option on" aria-selected="true">HD</button><button class="jellyseerr-tv-picker-option" aria-selected="false">4K</button></div>'],
  ['Seerr: the show a season request is matched to', 'seerr/core/ui/season-modal.css', '<div><button class="jellyseerr-tvdb-match-row selected on">A</button><button class="jellyseerr-tvdb-match-row">B</button></div>'],
  ['Seerr: the tag the arrow keys are on', 'seerr/core/ui/season-modal.css', '<div><div class="jellyseerr-tag-option active on">a</div><div class="jellyseerr-tag-option">b</div></div>'],
];

for (const [name, file, html] of CHOSEN) {
  test(`forced colours: ${name}`, { tag: '@chromium-only' }, async ({ page }) => {
    await openPage(page, `<style>${sheet(file)}</style>${html}`);
    await expectChosenShows(page, '.on', '.on + *');
  });
}

const BARS = [
  ['Activity', 'activity/activity-page.ts', '<div class="je-activity-progress"><div class="je-activity-progress-fill" style="width:40%"></div></div>'],
  ['the active streams list', 'chrome/active-streams.css', '<div style="display:flex"><div class="je-as-progress-bar"><div class="je-as-progress-fill" style="width:40%"></div></div></div>'],
  ['the pause screen', 'player/pause-screen.css', '<div id="pause-screen-progress-bar" style="height:6px"><span style="width:40%"></span></div>'],
];

for (const [name, file, html] of BARS) {
  test(`forced colours: the progress bar of ${name}`, { tag: '@chromium-only' }, async ({ page }) => {
    const text = sheet(file);
    const css = file.endsWith('.css') ? text : text.match(/^\.je-activity-progress \{[\s\S]*?^\.je-activity-progress-fill \{.*$/m)[0];
    await openPage(page, `<style>${css}</style>${html}`);
    await forced(page);
    expect(await groundContrast(page, '[style*="40%"]', 'body')).toBeGreaterThanOrEqual(3);
  });
}
