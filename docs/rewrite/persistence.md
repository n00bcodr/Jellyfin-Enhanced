# Per-user document revisions

`UserConfigurationManager.ReadUserConfigurationDocument(string userId, string fileName)`
returns an `Infrastructure.Persistence.UserConfigurationDocument`: `Document` is a
complete, detached Newtonsoft `JToken`, `Revision` is an opaque string, and `Exists`
is false only for a missing file. Missing files have revision `missing` and a null
Document, and a file with nothing in it, which a full disk leaves, counts as missing.
Existing JSON null and malformed files throw
`InvalidDataException` once: under the same lock the file is moved to
`.corrupt-{ts}-{id}` beside its place, so the next read finds none and the owner is
not locked out. Jellyfin's log names the document, the user and the kept file. If it
cannot be moved it stays, and every read and save goes on
failing; nothing is written over it. Before an empty or malformed file is taken for
lost it is read once more after 20 ms, because another program may just be writing it.
Bytes that are no text in the file's encoding do not make it malformed: they read as
`U+FFFD`, as in `File.ReadAllText`, and before the next save the file as it was is
copied to `.corrupt-{ts}` beside it. A real tab or line break inside a text is read, too, and the
file is copied before the next save. Its numbers pass through a decimal then: digits after the 28th are only in the copy,
and one that is too large for it, such as `1e400`, still makes the file malformed. Comments, a
comma after the last entry, UTF-16 with a byte order mark and a property that stands
there twice are read, as every release up to 12.19 read them: the last of the two
counts. Of the document's own properties two maps or two lists are one; of two
entries with one id in a map the last replaces the first, nothing is mixed. I/O and
permission failures propagate instead of becoming missing documents, and leave the
file where it is. UTF-8 BOMs
are accepted and included in the hash. Settings routes must additionally validate
that the JSON has the expected object/schema shape.

People and other tools edit these files. `UserConfigurationManager.ParseStored`, and
`UserConfigurationDocument.Read<T>` on top of it, is the one way a file becomes its
type, with the coercions of 12.19: `"9"` is a number, `"true"` and `1` are a switch, a
number is a text, and null or an empty text for a number is the field's default.
A route that hands out the raw tree puts those values into it. Reading writes nothing;
the next save stores the value in its own type. Request bodies and answers of other
servers are not read this way.

`9.5`, `"abc"` or `"NaN"` for a number does not fit. In a document whose type is marked
`[KeepsWhatFits]` such a field has its default, as if it were not there, an entry of a
list that does not fit is left out, and everything else counts. The file is not moved
for it. The next save writes a file that is right, after the store has copied the old
one to `.corrupt-{ts}`. When no copy can be kept, for example because the disk is full, nothing is
saved and the save fails (`KeepBeforeSave`). Of each file the newest five `.corrupt-` copies stay; the store
deletes older ones when it makes a new one. An empty file of such a document is none for the typed readers,
too. Marked are the settings, shortcuts, bookmarks, Elsewhere, DoesTheDogDie triggers,
filter profiles and Media Tags presets. Hidden Content, Spoiler Guard and the
watchlist's memory are not, and must not be: a default there would show what somebody
hid or ask again for what they took off a list. For them such a value stays an error.

Hidden Content and Spoiler Guard are marked `[StaysWhenDamaged]` as well. Their file is
never moved for being damaged, also not when the text itself does not parse: without it the
next read would find no list, and show everything. Every read and save refuses it
until it is repaired, with one line in the log per state of the file. Meanwhile the
response filter of Hidden Content hides what can still be read of it
(`UserConfigurationManager.ReadDamaged`, `DamagedHiddenContent`), or the whole list as it was last read while
the server runs, when some of it is lost; Spoiler Guard guards everything, or
follows the list as last read. Of a value that does not fit, everything else can be read;
of a text with a fault, all up to the fault, because what stands behind it can belong anywhere. The owner starts such a
list anew from the page: the whole-file POST with `StartAnew: true`
copies the file to `.corrupt-{ts}`, and only then saves what can still be read
(`UserConfigurationManager.StartAnew`). `StartAnew` is no part of the document and is not stored.

`TryUpdateUserConfigurationDocument(string userId, string fileName,
string expectedRevision, Func<UserConfigurationDocument, JToken> update,
out UserConfigurationDocument result)` compares the revision while holding the
same per-document lock used by every `SaveUserConfiguration`, strict read, and
legacy RMW call. On mismatch it returns false with the current document, without
calling the mutation or emitting a save event. On success it returns true with
the committed document/revision. The callback receives the current snapshot (with
its Document null for missing). Patch the requested fields of this tree to preserve unknown
fields; returning a replacement tree deliberately replaces the whole document.
Callbacks must not perform nested writes to the same document. Validation or
callback exceptions leave stored bytes untouched.

Revisions are `sha256:` plus lowercase SHA-256 of the exact stored bytes. There is
no in-memory counter, JSON wrapper, schema property, or revision sidecar to migrate
or reconcile after interruption. Existing filenames and document shapes remain
unchanged. A fresh manager or process reconstructs the same revision. Every
ordinary save that changes bytes invalidates previous revisions; byte-identical
writes and an exact change-away-and-back intentionally have the same content
revision. This protocol detects content conflicts, not every historical write.

Writes use a unique adjacent temporary file, flush its bytes to disk, close it,
and replace the destination with a same-filesystem rename. A failed write cleans
up its temporary file when possible and emits no save event. After replacement,
each subscriber is invoked independently, so one exception cannot skip later
cache invalidations. There is no separate revision update that can be interrupted.
This is atomic file replacement, not a guarantee that the containing directory
entry survives sudden power loss on every filesystem: directory fsync and
cross-process/distributed locking are not implemented. The supported writer is
one Jellyfin process; external file edits change the next observed hash but cannot
participate in its process-local CAS lock.

User-ID casing and hyphen aliases resolve to the same lock and canonical directory.
Lock keys include the absolute store path. Invalid path segments and symbolic
links beneath the configured store root are rejected. The configured root is
trusted; this is not protection against a local actor concurrently replacing
filesystem entries. Existing case-variant startup migration and legacy
strict/lenient policies remain: lenient reads return defaults for corrupt input;
legacy strict reads and whole-document replacements retain their quarantine behavior (except for `[StaysWhenDamaged]`) and null-property
schema-drift handling. Strict quarantine now shares the writer lock. No new
on-disk migration is necessary. Legacy typed whole-document saves retain their
existing replacement semantics; callers needing unknown-field retention should
mutate the raw document rather than round-tripping it through a reduced DTO.

The administrator's settings are Jellyfin's file (`BasePlugin`), with the keys of every service in it. Jellyfin empties it
and then fills it, and answers an XML file it cannot parse by writing the defaults over it. So JE does both itself.
`JellyfinEnhanced.SaveConfiguration` makes the text in memory, and `WholeFile.ReplaceWithKeys` writes it to `.je-new`
beside the file, flushes it and puts it in the file's place: one save after the other, with the owner, the rights and the
access list the file had (`FileOwner`, `AccessList`; on Windows `File.Replace` keeps the list, and the new file gets it before
the keys are in it). Without room the old file stays and the save fails. A link stays one; what is swapped is the file it
leads to. Where a swap is impossible (the file is mounted into a container by itself, it belongs to another account and Jellyfin
is not root, the system does not say whose it is, or the new file cannot have its list), the file is written over in its place, and without room its old text
is put back. The `.je-new` goes only after the file itself was read back and is whole; whether it can be deleted then does not
decide whether the save worked, and one that stays is removed at the next save or start. A start that finds the file damaged,
or gone, has the settings of a whole `.je-new` in force. When it cannot put them back (`WholeFile.PutLeftover`), both files stay,
the log says so, and every save and every start tries that first (`_putBack`). A `.je-new` beside a good file is removed unread.
One that cannot be read is no proof that there is none: the settings count as not read then. Where the folder takes no new file
there is no `.je-new`, and a power cut in that moment can still cut the file off. The folder itself is not flushed after a swap
(.NET has no call for that), so after a power cut the file can be the older one, whole.
XML cannot hold most characters below 0x20: .NET writes them as `&#xB;` and refuses the whole file when it reads one, so
`XmlText.Readable` leaves them out of what is saved, and out of a file an earlier version saved.

`JellyfinEnhanced.LoadStoredConfiguration` reads the file first, when the plugin starts. One that was read and is damaged is
copied to `.corrupt-{ts}` beside it, and JE goes on with the defaults. One that could not be read (another account's, locked,
on a share that does not answer) may be whole: `PluginConfiguration.StandIn` is in force in memory only, and as long as
`_unread` says why, nothing is written over the file. A damaged file of which no copy can be made is treated the same way, and
so is a file that is gone after it could not be read, or that could not be made at the start: only the next start makes one then.

Damage is what cannot be parsed at a start. While JE runs, such a text can be a file that somebody is copying into its place at
this moment, so it is only "not readable yet" (`IsDamaged`): the settings in force stay, nothing is saved, and it is read again until it
parses. It counts as damaged once it has been the same, to the byte, for a minute. Then it is copied to `.corrupt-{ts}` as well.
Settings that JE had read or saved before stay in force and are written into the file again; only the stand-in gives way to the defaults.

Unknown is not "off". The stand-in has Spoiler Guard and hidden titles on, as strict as they can be, and every other setting at
its default, by which nothing is shown to others, asked for or sent. Code that would undo or keep something by a setting asks
for `IsStandIn` and waits: a maintenance window neither starts nor ends, new titles wait guarded in memory
(`SpoilerLibraryAddAutoEnabler`), an opt-out of the statistics and films that wait for a watchlist stay noted, the entries in
Plugin Pages stay, and nobody's own settings are reset. A new reader of a setting that does such a thing has to ask too.

Nothing made from the stand-in is stored. A user's first `settings.json` and first `hidden-content.json` begin with what the
administrator has set for new users, so the store makes neither meanwhile, whoever asks (`BeginsWithWhatStandsIn`): a page load
shows JE's defaults without storing them, and a first change or a first hide fails. A new file that begins with the
administrator's values belongs into that rule.

JE's own saves do nothing meanwhile (`UpdateConfiguration` returns false), and an administrator's is refused with the reason
(`SettingsNotReadException`). The settings page draws nothing from the stand-in: it asks `POST admin/settings` with no changes,
which answers with that reason. Asking for a setting (at most once a second) and every save look at the
file again; once it can be read it is in force, and `ConfigurationChanged` and all else that follows a save tell the rest of JE.
A full save that finds it so is refused once more: it was made with the stand-in in view. That carries a mark
(`ClearTranslationCacheTimestamp` is -1), so a script that read all settings then and sends them back later is refused
too. Every save looks first whether the file still has the text JE last read or wrote (`IsAnotherFile`). Another one is an edit by
hand, or the file of a drive that was late: it is read and counts, and the save is refused once.

HTTP preconditions, settings validation/merging, and client conflict handling are
integration work for the endpoint owner. The persistence API alone does not make
legacy blind-write routes reject stale clients.

Trusted store-root symlinks (including ancestors) are resolved before forming lock keys. Symlinks beneath the store root remain rejected. Raw mutations preserve arbitrary JSON numeric values; values outside exact CLR numeric ranges are represented by validated `JRaw` number literals and survive cloning/serialization unchanged. Typed fields retain ordinary numeric tokens where exactly representable.
