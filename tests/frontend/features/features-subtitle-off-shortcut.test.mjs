import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

const ITEM = '0123456789abcdef0123456789abcdef';
const SESSION = reported => ({
  Id: 'session-1', DeviceId: 'device-1',
  NowPlayingItem: { Id: ITEM, MediaStreams: [{ Type: 'Subtitle', Index: 2, Title: 'English' }, { Type: 'Subtitle', Index: 3, Title: 'French' }] },
  PlayState: { SubtitleStreamIndex: reported, MediaSourceId: 'source-1' }
});

/** Real playback module with a session API that reports `reported` as the active subtitle index. */
function setup(t, reported) {
  const posts = [];
  const toasts = [];
  const h = createHarness({
    url: `http://jellyfin.test/web/index.html#/video?id=${ITEM}`,
    html: '<video></video>',
    JE: {
      isVideoPage: () => true, toast: m => toasts.push(m), escapeHtml: s => s,
      t: (key, vars) => (vars ? `${key}:${Object.values(vars).join(',')}` : key)
    },
    apiClient: {
      deviceId: () => 'device-1',
      ajax: async ({ type, data }) => {
        if (type === 'POST') { posts.push(JSON.parse(data)); return undefined; }
        return [SESSION(reported)];
      }
    }
  });
  t.after(() => h.close());
  h.load('enhanced/player/playback.js');
  return { h, posts, toasts };
}

/** Lets the queued press finish: it awaits the session probe and the command in turn. */
async function settle(done) {
  for (let i = 0; i < 50 && !done(); i++) await Promise.resolve();
}

test('Turn Subtitles Off commands index -1 from any active track', async t => {
  const { h, posts, toasts } = setup(t, 3);
  h.JE.turnSubtitlesOff();
  await settle(() => toasts.length);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].Name, 'SetSubtitleStreamIndex');
  assert.equal(posts[0].Arguments.Index, '-1');
  assert.match(toasts.at(-1), /^toast_subtitle:/);
});

test('Cycle Subtitle Tracks still advances to the next track', async t => {
  const { h, posts } = setup(t, -1);
  h.JE.cycleSubtitleTrack();
  await settle(() => posts.length);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].Arguments.Index, '2');
});

test('Turn Subtitles Off picks the Off row of the open subtitle menu, not the next row', t => {
  const { h, toasts } = setup(t, 3);
  delete h.window.ApiClient; // no API client: the OSD menu path runs directly
  h.window.Element.prototype.getClientRects = function () { return [{}]; };
  h.document.body.insertAdjacentHTML('beforeend',
    '<button class="btnSubtitles" title="Subtitles"></button>' +
    '<div class="dialogContainer"><div class="actionSheet"><div class="actionSheetTitle">Subtitles</div>' +
    '<button class="actionSheetMenuItem" data-id="-1"><span class="listItemBodyText">Off</span></button>' +
    '<button class="actionSheetMenuItem" data-id="2"><span class="listItemBodyText">English</span><span class="listItemIcon check"></span></button>' +
    '<button class="actionSheetMenuItem" data-id="3"><span class="listItemBodyText">French</span></button></div></div>');
  const clicked = [];
  h.document.querySelectorAll('.actionSheetMenuItem').forEach(el => el.addEventListener('click', () => clicked.push(el.getAttribute('data-id'))));
  h.JE.turnSubtitlesOff();
  assert.deepEqual(clicked, ['-1']);
  assert.match(toasts.at(-1), /Off/);
});
