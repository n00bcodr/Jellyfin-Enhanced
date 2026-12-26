/**
 * The colours of the subtitle styles to choose from, in the order a chosen one is saved by. Here, and not with the rest
 * of the subtitles (player/subtitles.ts, which comes with the player), because reading the settings needs them.
 */
export const SUBTITLE_LOOKS: ReadonlyArray<{ readonly textColor: string; readonly bgColor: string }> = [
    { textColor: '#FFFFFFFF', bgColor: 'transparent' },
    { textColor: '#FFFFFFFF', bgColor: '#000000FF' },
    { textColor: '#FFFFFFFF', bgColor: '#000000B2' },
    { textColor: '#FFFF00FF', bgColor: '#000000B2' },
    { textColor: '#FFFFFFFF', bgColor: '#444444B2' },
    { textColor: '#000000FF', bgColor: '#FFFFFFFF' }
];
