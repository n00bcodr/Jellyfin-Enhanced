# More Info on TV web layouts

Trailer buttons use the official YouTube IFrame API, independently of Jellyfin’s playback manager. The playback-policy check is mandatory; the local media guard cannot detect every native or remote session. Opening a clip loads external JavaScript on demand in the Jellyfin web context, with network, privacy and script-trust implications. Browser support, identification, provider challenges and embedding policy can prevent playback. Do not proxy or bypass these checks. Native Android TV support is not implied. Desktop and mobile links navigate externally instead.

## Maintaining the local QR encoder

`Jellyfin.Plugin.JellyfinEnhanced/js/jellyseerr/moreinfo/more-info-qr.js` embeds only the byte-mode matrix encoder from Kazuhiko Arase’s [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT; retain the full notice and trademark credit). No runtime download or build step. Only pass validated printable ASCII URLs. Canvas rendering and the four-module border belong to the dialog, not the library.

To reproduce the current subset, run `npm pack --ignore-scripts qrcode-generator@2.0.4` in a temporary directory. Extract `package/dist/qrcode.mjs` (SHA-256 `ea91d7118a5395289170da848b7c6758b996163bfbccf312591ab65a4911b7c0`). Keep the existing notice, strict IIFE and final assignment. Replace the body between the strict directive and the blank line before the assignment as follows (inclusive, one-based source lines):

1. Copy 18–384, dropping `export ` from `const qrcode`. Insert these lines:
   ```js
       if (mode && mode !== 'Byte') throw new Error('Expected byte mode');
       const newData = qr8BitByte(data);
   ```
2. Append 406–451, 728–742, 814–1595 and 1716–1744 in order. This excludes alternate input modes, character converters and output helpers. Replace both `while (true)` with `for (;;)`, trim trailing spaces and use LF.
3. Compare the result byte-for-byte before updating. For a new release, review the upstream diff, integrity and license; reselect by function rather than reusing offsets. Update the notice and recipe, run the TV QR tests and independently decode short and long URLs from rendered pixels before merging.
