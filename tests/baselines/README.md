# What the gates compare with

`scripts/restructure-gates.sh` reads these files (`docs/rewrite/gates.md`), and `tests/runner/quick.mjs` the `npm-failures.txt`. The lists of
failures, warnings and lost mutation cases only shrink: what is right again is deleted in the same commit, and nothing is ever added to make a
gate pass.

| File | Contents | Gate |
|---|---|---|
| `dotnet-tests.txt`, `npm-tests.txt` | How many tests ran and passed: never fewer | `be`, `fe` |
| `dotnet-failures.txt`, `npm-failures.txt`, `browser-failures.txt` | The tests that may fail: none | `be`, `fe`, `browser` |
| `build-warnings.txt` | `<code> <file>` of each warning of a clean Release build. Whoever moves such a file changes its line | `be` |
| `inventory-routes.txt` | Every route with its verb. A new one is added by hand, in a commit of its own (`contract: …`) | `inv` |
| `mutation-check.txt` | Mutation cases whose place in the code is gone: none | `tool` |
| `jf12-digest.txt` | The Jellyfin image that the labs use, with its digest | `image` |
