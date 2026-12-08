# Configuration page script

`configPage.html` holds the page's markup; its script is these files. The server serves them as one script at
`/JellyfinEnhanced/Configuration/page.js`, in file name order, inside one function:

- They share one scope. A function or variable declared in one file is visible in all of them.
- Order matters for anything that runs at load: add a file with a number that puts it where it must run.
- Each file must be complete statements, so it parses on its own.
- Listen on `document` with `JEAdmin.onDocument`: jellyfin-web may hold several copies of the page, and a plain listener
  from an older copy keeps acting.
- No build step. A new file here is picked up without a csproj or route change.

Settings cards are defined in `../admin/sections.js` and rendered by `../jeAdmin.js`.

## Saving

There is no Save button. `42-autosave.js` compares what the form would write (`buildConfigFromForm` in `40-save.js`) with
what it showed after loading, and posts only the settings that differ to `POST /JellyfinEnhanced/admin/settings` with the
values it expects to replace. A change event schedules this; a once a second check catches widgets that fire none.

- Do not write the whole configuration from this page. Call `jeSaveNow()` before an action that needs the server to hold
  what is on screen.
- A setting whose name matches `JE_HELD` (maintenance, usage statistics, user auto-import, addresses, keys, instances, mappings) waits for
  **Apply** and is not undoable. Check that a new setting of that kind matches.
