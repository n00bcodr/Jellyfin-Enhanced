/**
 * Jellyfin's bundler and playback manager, as JE finds them in the page (client/src/core/jellyfin-modules.ts). In a SyncPlay
 * group Jellyfin puts other methods into the manager, which send a seek, pause or play to the server for everybody:
 * `asked` is what they were given, positions in seconds. Outside a group nothing of JE's may call them.
 * @param plays What this page plays, as Jellyfin's player knows it: `{ item, source, audio, subtitle, method, ownAudio }`. It
 *   can be changed while a test runs; the tracks chosen are in it and in `asked`.
 */
export function playbackManager(h, { group = true, plays = null } = {}) {
  const asked = [], installed = new Set(), found = { times: 0 };
  const manager = {
    syncPlayEnabled: group,
    seek(ticks) { asked.push(`seek ${ticks / 1e7}`); }, pause() { asked.push('pause'); }, unpause() { asked.push('play'); },
  };
  if (plays) Object.assign(manager, {
    getCurrentPlayer: () => plays.player ?? { isLocalPlayer: true, canSetAudioStreamIndex: () => plays.ownAudio === true },
    currentItem: () => plays.item, currentMediaSource: () => plays.source, playMethod: () => plays.method ?? 'DirectPlay',
    getAudioStreamIndex: () => plays.audio, getSubtitleStreamIndex: () => plays.subtitle,
    setAudioStreamIndex(index) { asked.push(`audio ${index}`); plays.audio = index; },
    setSubtitleStreamIndex(index) { asked.push(`subtitle ${index}`); plays.subtitle = index; },
  });
  const text = source => ({ toString: () => source });
  const require = id => { found.times++; return { 1: { f: { seek() { throw new Error('another module'); } } }, 2: { other: () => {}, f: manager } }[id]; };
  require.m = { 1: text('n.seekRelative(e,t)'), 2: text('n.seekRelative=function(e,t){}') };
  // As webpack does: a name is answered once in a page.
  h.window.webpackChunk = { push([[name], , given]) { if (!installed.has(name)) given(require); installed.add(name); } };
  return { asked, manager, found };
}
