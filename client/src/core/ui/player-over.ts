/**
 * Pages that Jellyfin leaves by itself, one step back, when nothing plays there any more, and whether that is so. The player of a
 * film is taken out of the page then; the one of music stays, empty. (Without one the music plays on another device.)
 */
const PLAYERS = [['#/video', () => !document.querySelector('.videoPlayerContainer, .youtubePlayerContainer')], ['#/queue', () => !!document.querySelector('.mediaPlayerAudio:not([src]):empty')]] as const;
export const isOver = (): boolean => PLAYERS.some(([page, over]) => window.location.hash.startsWith(page) && over());
