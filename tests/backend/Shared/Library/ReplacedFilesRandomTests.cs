using System.Globalization;
using MediaBrowser.Controller.Entities.Movies;
using Newtonsoft.Json;

namespace JE.Tests.Shared.Library;

/// <summary>
/// Files of two films go, come, move and get their number and their age rating in a random order, in two libraries, while two people
/// guard and hide some, switch the guard off and show them again. One of them sees a film only once it has a rating. Whatever the
/// order was, what the user decided holds.
/// </summary>
[Collection("Plugin singleton")]
public class ReplacedFilesRandomTests
{
    private const int Alice = 0, Bob = 1, Carol = 2;
    private static readonly string[] Folders = ["/films/One", "/films/Two", "/films-4k/One", "/films-4k/Two", "/films/One (2020)", "/films/Two (2020)"];

    // A file, which film it is, and the steps in which it came and went.
    private sealed class File(Movie item, char film)
    {
        public Movie Item { get; set; } = item;
        public char Film { get; } = film;
        public int Came { get; set; }
        public int? Went { get; set; }
        public bool Known { get; set; }
        public int KnownSince { get; set; }
        public int? RatedSince { get; set; }
        public string Folder => Path.GetDirectoryName(Item.Path)!;
        public override string ToString() => $"{Film}:{Item.Path}";
    }

    // What a user chose, in which step.
    private sealed record Choice(File File, int Step);

    private sealed class Person
    {
        // Those that have to count, and those that may.
        public List<Choice> Choices { get; set; } = [];
        public List<Choice> Possible { get; set; } = [];
        public Dictionary<File, int> Undone { get; } = [];
        public HashSet<char> UndoneFilms { get; } = [];

        // How often the user chose a file of a film, each time with a bookmark.
        public Dictionary<char, int> Chosen { get; } = [];

        // A choice counts for the file it was made for, and once that went for every new one with its number that came after the
        // choice or the going, or to the same folder.
        public static bool Counts(Choice choice, File file) => choice.File == file
            || (choice.File.Film == file.Film && choice.File.Went is { } went && file.Came > 0 && (file.Came > choice.Step || file.Came > went || file.Folder == choice.File.Folder));

        public bool HasToGuard(File file) => Choices.Exists(choice => Counts(choice, file) && (choice.File == file || !Undone.ContainsKey(file)));

        public bool MayGuard(File file) => Possible.Exists(choice => Counts(choice, file) && (choice.File == file || !Undone.TryGetValue(file, out var step) || choice.Step > step || file.Came > step));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    [InlineData(6)]
    public async Task WhatAUserDecidedHoldsInEveryOrder(int seed)
    {
        var wrong = new List<string>();
        for (var run = 0; run < 50; run++)
        {
            var log = new List<string>();
            foreach (var what in await RunAsync(new Random((seed * 1000) + run), log)) wrong.Add($"{seed}/{run}: {what}\n    {string.Join("\n    ", log)}");
        }

        Assert.True(wrong.Count == 0, $"{wrong.Count} wrong\n{string.Join('\n', wrong.OrderBy(what => what.Length).Take(5))}");
    }

    private static async Task<List<string>> RunAsync(Random random, List<string> log)
    {
        await using var library = new FilmLibrary(people: 3, limited: Bob);
        var wrong = new List<string>();
        Person[] people = [new(), new()];
        var step = 0;
        var asBoth = false;
        // Since when Bob waits for a film.
        var waits = new Dictionary<char, int>();
        File Old(string path, char film) => new(library.Old(path, film), film) { Known = true, RatedSince = 0 };
        var files = new List<File> { Old("/films/One/1.mkv", '1'), Old("/films/Two/2.mkv", '2'), Old("/films-4k/One/1.mkv", '1') };
        var carols = Old("/films/Three/3.mkv", '3');
        library.Choose(Carol, carols.Item, "2026-01-02T03:04:05Z");
        var before = JsonConvert.SerializeObject((library.GuardsOf(Carol), library.HiddenOf(Carol)));
        Choose(Alice, files[0], "2026-01-02T03:04:05Z");
        Choose(Bob, files[1], "2026-01-02T03:04:05Z");

        for (step = 1; step <= 12; step++)
        {
            var there = files.Where(file => file.Went == null).ToList();
            var unread = there.Where(file => file.RatedSince == null).ToList();
            switch (random.Next(10))
            {
                case 0 or 1 or 2 when there.Count > 0:
                    var going = there[random.Next(there.Count)];
                    log.Add($"- {going}");
                    // What it had goes on to those that lie where it lay.
                    foreach (var person in people.Where(person => person.MayGuard(going))) person.Possible.Add(new Choice(going, person.Possible.Where(choice => Person.Counts(choice, going)).Min(choice => choice.Step)));
                    if (people[Bob].MayGuard(going)) waits.TryAdd(going.Film, step);
                    going.Went = step;
                    // Nobody will know which film it was, and it counted as both that lay in its folder: what a user chose for one
                    // goes on to the other. That is a guard too many, never one too few.
                    asBoth |= !going.Known && files.Exists(file => file.Went != null && file.Folder == going.Folder && file.Film != going.Film);
                    library.Goes(going.Item);
                    break;
                case 3 when files.Find(file => file.Went != null && there.TrueForAll(other => other.Film == file.Film || other.Folder != file.Folder)) is { } back:
                    // Those that have it because of this one keep it, now as their own.
                    foreach (var person in people)
                    {
                        person.Choices.AddRange(Others(person.Choices, back, there, other => other.Known && person.HasToGuard(other)));
                        person.Possible.AddRange(Others(person.Possible, back, there, person.MayGuard));
                    }

                    (back.Went, back.Came, back.Known, back.KnownSince, back.RatedSince) = (null, step, random.Next(2) == 0, step, null);
                    log.Add($"back: {back}{(back.Known ? "" : ", its number is not known")}");
                    back.Item = library.Comes(back.Item.Path, back.Known ? back.Film : null, back.Item.Id, item => LookAt(back, item));
                    break;
                case 3 or 4 or 5 or 6:
                    var film = (char)('1' + random.Next(2));
                    // Two films do not lie in one folder at a time.
                    var folders = Folders.Where(folder => there.TrueForAll(file => file.Film == film || file.Folder != folder)).ToList();
                    if (folders.Count > 0) Comes(folders[random.Next(folders.Count)], film, known: random.Next(2) == 0);
                    break;
                case 7 or 8 when unread.Count > 0:
                    IsRead(unread[random.Next(unread.Count)]);
                    break;
                case 9 when there.Exists(file => file.RatedSince != null):
                    // The user sees what is written.
                    await library.WriteAsync();
                    var user = random.Next(2);
                    var known = there.Where(file => file.Known && (file.RatedSince != null || user != Bob)).ToList();
                    var file = known[random.Next(known.Count)];
                    if (!library.IsGuarded(user, file.Item)) Choose(user, file, DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture));
                    // Not a guard that still waits for whichever comes: that is written for this one first.
                    else if (library.Hides(user, file.Item)) Undo(user, file, there);
                    break;
            }

            if (random.Next(2) == 0) await library.WriteAsync();
            // Before anything is written too, and before Jellyfin knows which film it is.
            foreach (var (user, file) in Everything().Where(one => people[one.User].HasToGuard(one.File) && !library.IsGuarded(one.User, one.File.Item))) wrong.Add($"open for {user} after step {step}: {file}");
        }

        foreach (var file in files.Where(file => file is { Went: null, RatedSince: null }).ToList()) IsRead(file);
        await library.EndAsync();
        foreach (var (user, file) in Everything())
        {
            var (guarded, hidden, person) = (library.IsGuarded(user, file.Item), library.Hides(user, file.Item), people[user]);
            if (person.HasToGuard(file) && !(guarded && hidden)) wrong.Add($"guarded {guarded}, hidden {hidden} for {user}: {file}");
            // The guard of a film that went waits under its number for a user who has no other copy as far as Jellyfin knows. One it
            // finds out about later gets it, and for who sees no new one yet, whichever they see first.
            guarded &= user == Bob ? !(waits.TryGetValue(file.Film, out var since) && since < file.RatedSince)
                : !person.Possible.Exists(choice => choice.File.Film == file.Film && choice.File.Went < file.KnownSince);
            if (!asBoth && !person.MayGuard(file) && (guarded || hidden)) wrong.Add($"guarded {guarded}, hidden {hidden} for {user}, who did not want that: {file}");
            // The look of its tags goes by the same rule. A bookmark and a row of the activity page are there once.
            if (person.HasToGuard(file) && !library.HasLook(user, file.Item)) wrong.Add($"no look for {user}: {file}");
            var (look, bookmarks, rows) = (library.HasLook(user, file.Item), library.BookmarksOf(user).Count(id => id == file.Item.Id), library.RowsOf(user).Count(id => id == file.Item.Id));
            if (!asBoth && !person.MayGuard(file) && look) wrong.Add($"a look for {user}, who did not want that: {file}");
            var most = asBoth ? person.Chosen.Values.Sum() : person.Chosen.GetValueOrDefault(file.Film);
            if (rows > Math.Min(most, 1) || bookmarks > most) wrong.Add($"{bookmarks} bookmarks, {rows} rows for {user}: {file}");
        }

        foreach (var (user, film) in new[] { Alice, Bob }.SelectMany(user => "12".Select(film => (user, film))))
        {
            var copies = Everything().Where(one => one.User == user && one.File.Film == film).Select(one => one.File).ToList();
            if (asBoth || people[user].UndoneFilms.Contains(film) || !copies.Exists(people[user].HasToGuard)) continue;
            var (bookmark, row) = (copies.Exists(file => library.HasBookmark(user, file.Item)), copies.Exists(file => library.WasWatched(user, file.Item)));
            if (!bookmark || !row) wrong.Add($"bookmark {bookmark}, row {row} for {user} on no copy of film {film}");
        }

        if (JsonConvert.SerializeObject((library.GuardsOf(Carol), library.HiddenOf(Carol))) != before) wrong.Add("the data of somebody else has changed");
        return wrong;

        IEnumerable<(int User, File File)> Everything() => new[] { Alice, Bob }.SelectMany(user => files.Where(file => file.Went == null).Select(file => (user, file)));

        void Comes(string folder, char film, bool known)
        {
            var path = $"{folder}/{files.Count}.mkv";
            log.Add($"+ {film}:{path}{(known ? "" : ", its number is not known")}");
            files.Add(new File(library.Comes(path, known ? film : null, beforeItIsReported: item => LookAt(new File(item, film) { Came = step, Known = known }, item)), film) { Came = step, Known = known });
        }

        void LookAt(File file, Movie item)
        {
            foreach (var user in new[] { Alice, Bob }.Where(user => people[user].HasToGuard(file) && !library.IsGuarded(user, item))) wrong.Add($"open for {user} before it is reported in step {step}: {file}");
        }

        void IsRead(File file)
        {
            log.Add($"= {file}");
            (file.Known, file.KnownSince, file.RatedSince) = (true, file.Known ? file.KnownSince : step, step);
            library.IsRead(file.Item, file.Film);
        }

        void Choose(int user, File file, string at)
        {
            log.Add($"{user} guards and hides {file}");
            people[user].Choices.Add(new Choice(file, step));
            people[user].Possible.Add(new Choice(file, step));
            people[user].Undone.Remove(file);
            people[user].Chosen[file.Film] = people[user].Chosen.GetValueOrDefault(file.Film) + 1;
            library.Choose(user, file.Item, at);
        }

        void Undo(int user, File file, List<File> there)
        {
            var person = people[user];
            // A copy with a guard of its own beside the one it is decided about: JE cannot know that before that one goes.
            if (person.Choices.Exists(choice => choice.File == file) && person.Choices.Exists(choice => choice.File != file && choice.File.Went == null && choice.File.Film == file.Film)) return;
            log.Add($"{user} undoes that for {file}");
            // Every other one that has it keeps it, now as its own; one whose number is not known can have it. Nothing is left of
            // those that went.
            person.Choices = [.. person.Choices.Where(choice => choice.File.Film != file.Film), .. Others(person.Choices, file, there, other => other.Known && person.HasToGuard(other))];
            person.Possible = [.. person.Possible.Where(choice => !Person.Counts(choice, file)), .. Others(person.Possible, file, there, person.MayGuard)];
            person.Undone[file] = step;
            person.UndoneFilms.Add(file.Film);
            library.Undo(user, file.Item);
        }
    }

    private static List<Choice> Others(List<Choice> choices, File file, List<File> there, Func<File, bool> has) => [.. there.Where(other => other != file && other.Film == file.Film && has(other))
        .Select(other => new Choice(other, choices.Where(choice => Person.Counts(choice, other)).Min(choice => choice.Step)))];
}
