# A frozen install of 12.5

What Jellyfin Enhanced 12.5.0.0 (upstream `9d99821cc`) left on a server: its settings, the files all users share, and
those of one user in `user/`. The settings and `user/settings.json` come from a server that ran it. Keys, addresses and
names are made up. So is what the other files hold (bookmarks, hidden and guarded titles, shortcuts, reviews, what was
watched, the watchlist record, a maintenance that is still on); their form follows that version's classes and writers.

**Never write these files anew, not even when a test fails over them.** They stand for the installs people update from.
A build that cannot read one of them needs a migration. A setting that is gone on purpose is named in the test:
`DamagedConfigurationTests.AnOldInstallComesBackWithEverythingItSaid` and the test after it, in
`tests/backend/Core/DamagedConfigurationTests.cs`.
