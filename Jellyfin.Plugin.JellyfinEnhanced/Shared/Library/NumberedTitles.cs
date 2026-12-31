using System.Runtime.CompilerServices;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Which titles of the library carry a number of another service (TMDB, TheTVDB, IMDb, Shoko). The database has no index
/// for that question and goes through every number of the service, so an answer is remembered until Jellyfin reports that
/// one of its titles, or any title with that number, was added, changed or removed.
/// <para>
/// Nothing here is about a user: who may open a title is asked of Jellyfin for every request, and a title that is gone
/// meanwhile is one nobody can open.
/// </para>
/// </summary>
internal sealed class NumberedTitles
{
    /// <summary>For what Jellyfin does not report: a title of a channel or of live TV, or a database changed from outside.</summary>
    internal static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(10);

    /// <summary>More numbers than this are not kept; the memory starts again.</summary>
    internal const int Most = 50_000;

    /// <summary>
    /// A name or number longer than this is no real one and is looked up each time: any account may ask about any text, and
    /// that nothing carries it is remembered too. An empty number of an address is null here.
    /// </summary>
    internal const int Longest = 64;

    private const string EveryTitle = "";

    // It lives as long as the library it listens to.
    private static readonly ConditionalWeakTable<ILibraryManager, NumberedTitles> Libraries = new();

    private readonly Lock _gate = new();

    // Guarded by _gate. A question is which titles count: the same number can have one answer for each.
    private readonly Dictionary<string, Answers> _questions = new(StringComparer.Ordinal);
    private long _changes;

    private NumberedTitles(ILibraryManager library)
    {
        library.ItemAdded += OnItemChanged;
        library.ItemUpdated += OnItemChanged;
        library.ItemRemoved += OnItemChanged;
    }

    internal TimeProvider Clock { get; set; } = TimeProvider.System;

    /// <summary>The changes of the library so far. Taken before a read, it tells <see cref="Keep"/> whether one came in between.</summary>
    public long Changes => Interlocked.Read(ref _changes);

    public static NumberedTitles Of(ILibraryManager library) => Libraries.GetValue(library, static of => new NumberedTitles(of));

    /// <summary>
    /// Every library item that carries one of the numbers, as <see cref="JellyfinDbExtension.GetItemIdsByProvidersBatchAsync"/>
    /// reads it. The lists are shared: they are for reading.
    /// </summary>
    public async Task<Dictionary<(string Provider, string Value), List<ProviderMatch>>> FindAsync(
        IDbContextFactory<JellyfinDbContext> databases,
        IReadOnlyCollection<(string Provider, string Value)> numbers,
        CancellationToken ct = default)
    {
        var changes = Changes;
        var found = new Dictionary<(string Provider, string Value), List<ProviderMatch>>();
        var unknown = Recall(EveryTitle, numbers, found);
        if (unknown.Count == 0) return found;
        var read = await databases.GetItemIdsByProvidersBatchAsync(unknown, ct).ConfigureAwait(false);
        Keep(EveryTitle, unknown, read, changes);
        foreach (var (number, titles) in read) found[number] = titles;
        return found;
    }

    /// <summary>Adds what is remembered to <paramref name="found"/>; a number without a title gets no entry.</summary>
    /// <returns>The numbers nothing is remembered about.</returns>
    public List<(string Provider, string Value)> Recall(
        string question,
        IEnumerable<(string Provider, string Value)> numbers,
        Dictionary<(string Provider, string Value), List<ProviderMatch>> found)
    {
        var unknown = new List<(string Provider, string Value)>();
        lock (_gate)
        {
            var answers = _questions.GetValueOrDefault(question);
            foreach (var number in numbers)
            {
                // The database tells upper case from lower case, so only the same spelling is the same question.
                if (answers == null || !answers.ByNumber.TryGetValue(number, out var answer) || answer.Number != number
                    || Clock.GetElapsedTime(answer.ReadAt) >= KeepFor) unknown.Add(number);
                else if (answer.Titles.Count > 0) found[number] = answer.Titles;
            }
        }

        return unknown;
    }

    /// <summary>Remembers what was read about <paramref name="asked"/>, unless the library changed since <paramref name="changes"/>.</summary>
    public void Keep(
        string question,
        IReadOnlyCollection<(string Provider, string Value)> asked,
        IReadOnlyDictionary<(string Provider, string Value), List<ProviderMatch>> read,
        long changes)
    {
        lock (_gate)
        {
            if (_changes != changes) return;
            if (!_questions.TryGetValue(question, out var answers) || answers.ByNumber.Count + asked.Count > Most)
                _questions[question] = answers = new Answers();
            var now = Clock.GetTimestamp();
            foreach (var number in asked.Where(n => n is { Provider.Length: <= Longest, Value.Length: <= Longest })) answers.Put(new Answer(number, read.GetValueOrDefault(number) ?? [], now));
        }
    }

    // Runs on the thread of a library scan: constant work for one title.
    private void OnItemChanged(object? sender, ItemChangeEventArgs e)
    {
        if (e?.Item is not { } item) return;
        lock (_gate)
        {
            Interlocked.Increment(ref _changes);
            foreach (var answers in _questions.Values)
            {
                if (answers.ByNumber.Count == 0) continue;
                answers.ForgetTitle(item.Id);
                foreach (var (provider, value) in item.ProviderIds ?? []) answers.ByNumber.Remove((provider, value));
            }
        }
    }

    private sealed record Answer((string Provider, string Value) Number, List<ProviderMatch> Titles, long ReadAt);

    private sealed class Answers
    {
        private readonly Dictionary<Guid, HashSet<(string Provider, string Value)>> _numbersOf = [];

        // Without regard to case: a title says "tt12" and "Imdb" as it likes, and forgetting too much costs one read.
        public Dictionary<(string Provider, string Value), Answer> ByNumber { get; } = new(IgnoringCase.Instance);

        public void Put(Answer answer)
        {
            ByNumber[answer.Number] = answer;
            foreach (var title in answer.Titles)
            {
                if (!_numbersOf.TryGetValue(title.ItemId, out var numbers)) _numbersOf[title.ItemId] = numbers = new(IgnoringCase.Instance);
                numbers.Add(answer.Number);
            }
        }

        public void ForgetTitle(Guid id)
        {
            if (!_numbersOf.Remove(id, out var numbers)) return;
            foreach (var number in numbers) ByNumber.Remove(number);
        }
    }

    private sealed class IgnoringCase : IEqualityComparer<(string Provider, string Value)>
    {
        public static readonly IgnoringCase Instance = new();

        public bool Equals((string Provider, string Value) x, (string Provider, string Value) y)
            => string.Equals(x.Value, y.Value, StringComparison.OrdinalIgnoreCase) && string.Equals(x.Provider, y.Provider, StringComparison.OrdinalIgnoreCase);

        public int GetHashCode((string Provider, string Value) number)
            => HashCode.Combine(StringComparer.OrdinalIgnoreCase.GetHashCode(number.Provider ?? string.Empty), StringComparer.OrdinalIgnoreCase.GetHashCode(number.Value ?? string.Empty));
    }
}
