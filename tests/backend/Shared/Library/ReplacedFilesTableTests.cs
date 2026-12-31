using MediaBrowser.Controller.Entities.Movies;

namespace JE.Tests.Shared.Library;

/// <summary>
/// A film a user guards and hides goes, and others come: which of them have its guard and its hidden entry afterwards. Every one
/// with its number does. Jellyfin reports what happens in any order, and finds out later, or never, which film a new one is. All of
/// it holds for somebody who sees every film, and for somebody who sees one only when Jellyfin has read its age rating. The look a
/// user or the administrator gave its tags goes by the same rule; its bookmark and its row of the activity page are on one of them.
/// </summary>
[Collection("Plugin singleton")]
public class ReplacedFilesTableTests
{
    private static readonly Dictionary<char, string> Files = new()
    {
        ['A'] = "/films/Film/Film WEBDL.mkv", // the film itself; the number of its title is 1
        ['C'] = "/films/Film/Film Bluray.mkv", // where it lay
        ['D'] = "/films/Film/Film Remux.mkv",
        ['B'] = "/films/Film (2020)/Film.mkv", // in a renamed folder
        ['E'] = "/films/Film (2020)/Film Bluray.mkv",
        ['K'] = "/films-4k/Film/Film.mkv", // in another library
        ['L'] = "/films-4k/Film/Film Old.mkv", // there as well, and long before; it is film 1 too, and the user left it as it is
        ['M'] = "/films-4k/Film (2020)/Film.mkv", // its better file
    };

    // X+ comes, X+1 comes and its number is known at once, X=1 the number becomes known or is changed, X= Jellyfin has read it in and
    // knows none, X- goes. What stands between commas happens in every order. Then those that have the guard and the entry.
    [Theory]
    // One title comes.
    [InlineData("A-", "", "")]
    [InlineData("A-", "C+1", "C")]
    [InlineData("A-", "C+ C=1", "C")]
    [InlineData("A-", "C+ C=", "C")]
    [InlineData("A-", "C+2", "")]
    [InlineData("A-", "C+ C=2", "")]
    [InlineData("A-", "B+1", "B")]
    [InlineData("A-", "B+ B=1", "B")]
    [InlineData("A-", "B+ B=", "")]
    [InlineData("A-", "B+2", "")]
    [InlineData("A-", "A+1", "A")]
    [InlineData("A-", "A+ A=1", "A")]
    // An administrator corrects the number. That of the old one was wrong too, or only that of the new one.
    [InlineData("A-", "C+1 C=2", "C")]
    [InlineData("A-", "C+ C=1 C=2", "C")]
    [InlineData("A-", "B+1 B=2", "B")]
    [InlineData("A-", "C+2 C=1", "C")]
    [InlineData("A-", "B+2 B=1", "B")]
    // It has moved, and another film is put where it lay.
    [InlineData("A-", "B+1, C+2", "B")]
    [InlineData("A-", "B+1, C+ C=2", "B")]
    [InlineData("A-", "B+1, C+ C=", "BC")]
    [InlineData("A-", "B+ B=1, C+ C=2", "B")]
    [InlineData("A-", "B+ B=1, C+ C=", "BC")]
    // A better file, and a copy in another library.
    [InlineData("A-", "C+1, K+1", "CK")]
    [InlineData("A-", "C+ C=1, K+1", "CK")]
    [InlineData("A-", "C+ C=1, K+ K=1", "CK")]
    [InlineData("A- B+1", "C+ C=1", "BC")]
    [InlineData("A-", "B+1, K+1", "BK")]
    [InlineData("A-", "B+ B=1, K+ K=1", "BK")]
    // The new one is found first.
    [InlineData("C+1 A-", "", "C")]
    [InlineData("C+ A-", "C=1", "C")]
    [InlineData("C+ A-", "C=2", "")]
    [InlineData("C+ A-", "C=", "C")]
    [InlineData("C+2 A-", "", "")]
    [InlineData("C+2 A-", "B+1", "B")]
    [InlineData("B+1 A-", "", "B")]
    [InlineData("B+ A-", "B=1", "B")]
    [InlineData("B+1 A-", "C+2", "B")]
    [InlineData("B+1 A-", "C+ C=2", "B")]
    [InlineData("B+1 A-", "C+ C=", "BC")]
    [InlineData("K+1 A-", "C+1", "CK")]
    [InlineData("K+1 A-", "C+ C=1", "CK")]
    // It has moved, and later that day a copy comes to another library.
    [InlineData("A- B+1", "K+1", "BK")]
    [InlineData("B+1 A-", "K+ K=1", "BK")]
    // Both libraries move, or only this one.
    [InlineData("", "A- B+1, L- M+1", "BM")]
    [InlineData("", "B+1 A-, M+1 L-", "BM")]
    [InlineData("", "A- B+ B=1, L- M+ M=1", "BM")]
    [InlineData("", "A- B+1, L=1", "B")]
    [InlineData("", "A- C+1, L=1", "C")]
    [InlineData("", "A- C+ C=1, L=1", "C")]
    [InlineData("", "C+1 A- C=1, L=1", "C")]
    // More than one after the other.
    [InlineData("A- C+1 C-", "D+1", "D")]
    [InlineData("A- C+ C-", "D+ D=1", "D")]
    [InlineData("A- C+ C=2 C-", "D+ D=1", "D")]
    [InlineData("A- C+1 C=2 C-", "D+1", "D")]
    [InlineData("A- C+ C=2", "B+1", "B")]
    [InlineData("A- C+ C-", "B+ B=1", "B")]
    [InlineData("A- B+1 B-", "E+ E=1", "E")]
    [InlineData("A- B+1 B-", "C+ C=1", "C")]
    [InlineData("B+1 A-", "E+1 B-", "E")]
    [InlineData("A- C+1 B+1 C-", "E+1 B-", "E")]
    // The film itself is back.
    [InlineData("A- C+1 C-", "A+1", "A")]
    [InlineData("A- C+1 A+1", "C-", "A")]
    [InlineData("A- B+1", "A+1", "AB")]
    [InlineData("A- K+1 A+1 K-", "C+1", "AC")]
    [InlineData("A- K+1 A+1 K-", "K+1", "AK")]
    [InlineData("A- B+1 B-", "A+ A=1", "A")]
    [InlineData("A- B+1 B-", "B+1", "B")]
    [InlineData("B+1 A- B-", "A+1", "A")]
    [InlineData("B+1 A- B-", "B+1", "B")]
    public async Task TheGuardAndTheEntryOfAFilmAreWhereItCanBe(string first, string then, string has)
    {
        var wrong = new List<string>();
        foreach (var order in Orders([.. then.Split(',').Select(title => title.Split(' ', StringSplitOptions.RemoveEmptyEntries))]))
        {
            foreach (var together in new[] { false, true })
            {
                string[] steps = [.. first.Split(' ', StringSplitOptions.RemoveEmptyEntries), .. order];
                await using var library = new FilmLibrary(people: 2, limited: 1);
                var films = Files.ToDictionary(file => file.Key, file => file.Key == 'A' || (file.Key == 'L' && steps.Any(step => step[0] == 'L')) ? library.Old(file.Value, '1') : new Movie { Id = Guid.NewGuid(), Path = file.Value });
                foreach (var user in new[] { 0, 1 }) library.Choose(user, films['A'], "2026-01-02T03:04:05Z");
                string Those(Func<Movie, bool> are) => string.Concat(films.Keys.Where(film => library.Has(films[film]) && are(films[film])).Order());
                foreach (var step in steps)
                {
                    var film = films[step[0]];
                    char? number = step.Length > 2 ? step[2] : null;
                    if (step[1] == '-') library.Goes(film);
                    else if (step[1] == '=') library.IsRead(film, number);
                    else films[step[0]] = library.Comes(film.Path, number, film.Id);
                    if (!together) await library.WriteAsync();
                    // At no moment can the plot of the film be read, unless Jellyfin takes it for another one.
                    foreach (var user in new[] { 0, 1 })
                    {
                        var open = Those(one => (!one.ProviderIds.TryGetValue("Tmdb", out var its) || its == library.Number('1')) && !library.IsGuarded(user, one));
                        if (!library.Has(films['A']) && open.Any(has.Contains)) wrong.Add($"{user}, {string.Join(' ', steps)}: {open} open after {step}{(together ? ", all at once" : "")}");
                    }
                }

                await library.EndAsync();
                var all = together ? ", all at once" : "";
                foreach (var user in new[] { 0, 1 })
                {
                    var (guarded, hidden) = (Those(film => library.IsGuarded(user, film)), Those(film => library.Hides(user, film)));
                    if ((guarded, hidden) != (has, has)) wrong.Add($"{user}, {string.Join(' ', steps)}: guarded \"{guarded}\", hidden \"{hidden}\"{all}");
                    // The look of its tags is on every one of them, too.
                    var (look, forAll) = (Those(film => library.HasLook(user, film)), Those(library.IsLookForEverybody));
                    if ((look, forAll) != (has, has)) wrong.Add($"{user}, {string.Join(' ', steps)}: look on \"{look}\", for everybody on \"{forAll}\"{all}");
                    // A bookmark and a row of the activity page are there once: on one of them, and under the old one while there is none.
                    foreach (var (what, on) in new[] { ("bookmark", library.BookmarksOf(user)), ("row", library.RowsOf(user)) })
                    {
                        var film = on.Count == 1 ? films.Keys.Single(film => films[film].Id == on[0]) : '?';
                        if (has.Length > 0 ? !has.Contains(film) : film == '?' || library.Has(films[film])) wrong.Add($"{user}, {string.Join(' ', steps)}: {on.Count} {what}, on {film}{all}");
                    }
                }
            }
        }

        Assert.True(wrong.Count == 0, $"has to be \"{has}\"\n{string.Join('\n', wrong)}");
    }

    private static IEnumerable<string[]> Orders(string[][] titles)
    {
        if (titles.All(steps => steps.Length == 0)) return [[]];
        return Enumerable.Range(0, titles.Length).Where(i => titles[i].Length > 0)
            .SelectMany(i => Orders([.. titles.Select((steps, at) => at == i ? steps[1..] : steps)]).Select(rest => (string[])[titles[i][0], .. rest]));
    }
}
