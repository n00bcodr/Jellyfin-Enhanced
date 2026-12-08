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
