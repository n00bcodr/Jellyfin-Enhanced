using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The language tags JE writes into Jellyfin, by the task that goes through the whole library and by the save of one changed title:
/// which tags they take away again. A tag of an administrator's own that is taken away is gone for good.
/// </summary>
[Collection("Plugin singleton")]
public sealed class AudioLanguageTagsTests
{
    private const string WholeLibrary = "the whole library", OneTitle = "one changed title";

    // Jellyfin derives an item's kind from its class name, so the double keeps it.
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public required string[] Audio { get; init; }
        public int Reads { get; private set; }

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
        {
            Reads++;
            return [new() { MediaStreams = [.. Audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language })] }];
        }
    }

    /// <summary>Some of Jellyfin 12's languages, as its Localization/Cultures answers. Cebuano and Filipino have no two-letter code: Jellyfin 10.11 left such languages out.</summary>
    private static ILocalizationManager Languages()
    {
        CultureDto[] all =
        [
            new("Burmese", "Burmese", "my", ["mya", "bur"]), new("Cebuano", "Cebuano", "", ["ceb"]), new("Chinese", "Chinese", "zh", ["zho", "chi"]),
            new("English", "English", "en", ["eng"]), new("Filipino; Pilipino", "Filipino; Pilipino", "", ["fil"]), new("French", "French", "fr", ["fra", "fre"]),
            new("Hindi", "Hindi", "hi", ["hin"]), new("Multiple languages", "Multiple languages", "", ["mul"]), new("Pahlavi", "Pahlavi", "", ["pal"]),
            new("Portuguese", "Portuguese", "pt", ["por"]), new("Serbian", "Serbian", "sr", ["srp"]), new("Spanish; Castilian", "Spanish; Castilian", "es", ["spa"]),
            new("Turkish", "Turkish", "tr", ["tur"]),
        ];
        var localization = new Mock<ILocalizationManager>();
        localization.Setup(l => l.GetCultures()).Returns(all);
        localization.Setup(l => l.FindLanguageInfo(It.IsAny<string>())).Returns((string code) => all.FirstOrDefault(language =>
            language.ThreeLetterISOLanguageNames.Append(language.TwoLetterISOLanguageName).Append(language.DisplayName).Contains(code, StringComparer.OrdinalIgnoreCase)));
        return localization.Object;
    }

    /// <summary>The tags of a film with these audio tracks and tags after a run.</summary>
    private static async Task<string[]> TagsAfter(string run, string prefix, string[] audio, string[] tags, bool enabled = true)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.AudioLanguageTagSyncEnabled = enabled;
        f.Plugin.Configuration.AudioLanguageTagPrefix = prefix;
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film", Audio = audio, Tags = tags };
        var library = new Mock<ILibraryManager>();
        library.Holds([film]);
        library.Setup(l => l.GetItemById<BaseItem>(film.Id)).Returns(film);
        library.Setup(l => l.UpdateItemAsync(It.IsAny<BaseItem>(), It.IsAny<BaseItem>(), It.IsAny<ItemUpdateType>(), It.IsAny<CancellationToken>())).Returns(Task.CompletedTask);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Languages(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var previous = BaseItem.LibraryManager;
        BaseItem.LibraryManager = library.Object;
        try
        {
            if (run == WholeLibrary)
            {
                await new AudioLanguageTagsSyncTask(library.Object, Languages(), cache, f.Core.Logger).ExecuteAsync(new Progress<double>(), default);
            }
            else
            {
                cache.BuildFullCache(null, default);
                var reads = film.Reads;
                cache.EnqueueUpdate(film.Id);
                typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);
                Assert.True(film.Reads > reads, "the title was built again");
            }
        }
        finally { BaseItem.LibraryManager = previous; }

        return film.Tags;
    }

    [Theory]
    [InlineData(WholeLibrary)][InlineData(OneTitle)]
    public async Task ATagSomebodyMadeByHandStaysAlthoughItBeginsWithThePrefix(string run)
    {
        string[] own =
        [
            "Mine", "Audio: Commentary", "Audio: Director's Cut", "Audio: 5.1", "Audio: DTS", "Audio: HD", "Audio: Old", "Audio: ", "Audio:French", "Audio: French dub",
            // A language and something that is no region or script; JE writes neither another case nor these codes, which it has a name for.
            "Audio: English (Commentary)", "Audio: English (Main)", "Audio: English (640)", "Audio: English (Main, France)", "Audio: English ()", "Audio: French (France",
            "Audio: french", "audio: French", "Audio: FRE", "Audio: HI", "Audio: FR (Canada)",
            // Codes of languages nobody has heard of, and abbreviations everybody uses.
            "Audio: PAL", "Audio: SDH",
        ];
        var left = await TagsAfter(run, "Audio: ", ["eng"], own);
        Assert.Equal([.. own, "Audio: English"], left);
    }

    /// <summary>Every form in which a version of JE has written a language, on Jellyfin 10.11 or 12, of languages the film does not have.</summary>
    [Theory]
    [InlineData(WholeLibrary)][InlineData(OneTitle)]
    public async Task ATagJeWroteForALanguageTheFilmNoLongerHasGoes(string run)
    {
        string[] stale =
        [
            "Audio: French", "Audio: French (Canada)", "Audio: Spanish; Castilian", "Audio: Spanish; Castilian (Latin America)", "Audio: English (001)",
            "Audio: Burmese (Myanmar (Burma))", "Audio: Turkish (Turkey)", "Audio: Turkish (Türkiye)", "Audio: Chinese (Simplified)", "Audio: Chinese (Traditional, Taiwan)", "Audio: Serbian (Latn)",
            // Codes: of a language Jellyfin has no name for, or 10.11 had none for, and of tracks JE once took for a language.
            "Audio: YUE", "Audio: YUE (Hong Kong SAR China)", "Audio: FIL", "Audio: ZXX", "Audio: MUL", "Audio: Multiple languages", "Audio: QAA",
            // The film has this one: its tag from Jellyfin 10.11 makes room for the name.
            "Audio: CEB",
        ];
        var left = await TagsAfter(run, "Audio: ", ["eng", "ceb"], ["Mine", .. stale]);
        Assert.Equal(["Mine", "Audio: English", "Audio: Cebuano"], left);
    }

    /// <summary>JE's own are the tags with the prefix as it is now. One left blank is the default, and never "every tag begins with it".</summary>
    [Theory]
    [InlineData("", "JE Language: French", "JE Language: English")]
    [InlineData("   ", "JE Language: French", "JE Language: English")]
    [InlineData("JE ", "JE French", "JE English")]
    [InlineData("Audio", "AudioFrench", "AudioEnglish")]
    [InlineData("Sound: ", "Sound: French", "Sound: English")]
    public async Task OnlyTagsWithThePrefixAsItIsNowGo(string prefix, string stale, string added)
    {
        string[] others = [.. new[] { "French", " French", "JE Language: French", "JE Arr Tag: French", "Audio: French" }.Except([stale])];
        foreach (var run in new[] { WholeLibrary, OneTitle })
        {
            var left = await TagsAfter(run, prefix, ["eng"], [.. others, stale]);
            Assert.Equal([.. others, added], left);
        }
    }

    [Theory]
    [InlineData(WholeLibrary)][InlineData(OneTitle)]
    public async Task SwitchedOffItLeavesEveryTag(string run)
    {
        string[] tags = ["Mine", "Audio: French", "Audio: Commentary"];
        Assert.Equal(tags, await TagsAfter(run, "Audio: ", ["eng"], tags, enabled: false));
    }
}
