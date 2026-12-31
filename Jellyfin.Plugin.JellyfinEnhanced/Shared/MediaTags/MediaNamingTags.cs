using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

/// <summary>Path-derived quality facts. Only these labels, never directory paths, leave the server.</summary>
internal sealed record MediaNamingTags(string? Source = null, string? Edition = null)
{
    private const RegexOptions Options = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    private const RegexOptions EveryName = Options | RegexOptions.Compiled;
    private const string Separator = @"[. _\-\[\]()]+";
    private const string OptionalSeparator = @"[. _\-\[\]()]*";
    // Real time, not work done: a thread the processor leaves waiting spends it too, so a limit near one scheduling
    // delay fails ordinary names while a library is read. It only has to end a hostile name.
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);
    private static Regex Token(string pattern, RegexOptions options = Options) => new(@"(?:^|[. _\-\[\](){}])(?:" + pattern + @")(?=$|[. _\-\[\](){}])", options, Timeout);
    private static (Regex Pattern, string Label)[] Rules((string Pattern, string Label)[] rules) => rules.Select(rule => (Token(rule.Pattern), rule.Label)).ToArray();
    private static readonly (string Pattern, string Label)[] SourceWords =
    [
        (@"(?:bd" + OptionalSeparator + @")?remux|bdremux", "REMUX"),
        // Full discs (Radarr's BR-DISK; BD25/BD50 images) are Blu-ray sources.
        // Anime releases write a bare BD ("[BD 1080p HEVC FLAC]").
        (@"blu" + OptionalSeparator + @"ray|b[dr]" + OptionalSeparator + @"rip|br" + OptionalSeparator + @"disk|bd(?:25|50|66|100)?", "BluRay"),
        (@"hd" + OptionalSeparator + "dvd(?:" + OptionalSeparator + "rip)?", "HD DVD"),
        (@"web" + OptionalSeparator + @"(?:dl|rip)", "WEB"),
        // Broadcast captures: HDTV, its rips, PDTV and Sonarr's Raw-HD.
        (@"hdtv(?:" + OptionalSeparator + @"rip)?|pdtv|raw" + OptionalSeparator + "hd|ppv(?:" + OptionalSeparator + "rip)?", "HDTV"),
        // Radarr reads HDRip as a web release.
        (@"hd" + OptionalSeparator + "rip", "WEB"),
        // Standard-definition captures: Sonarr's SDTV, TV/satellite/DVB rips.
        (@"sdtv|(?:tv|sat|dvb)" + OptionalSeparator + "rip", "SDTV"),
        (@"dvd" + OptionalSeparator + "scr", "SCR"),
        (@"dvd(?:" + OptionalSeparator + @"(?:rip|r))?|dvd[59]", "DVD"),
        (@"vhs(?:" + OptionalSeparator + "rip)?", "VHS"),
        (@"(?:hd" + OptionalSeparator + @")?cam(?:rip)?", "CAM"),
        (@"(?:hd" + OptionalSeparator + @")?ts|telesync", "TS"),
        (@"(?:hd" + OptionalSeparator + @")?tc|telecine", "TC"),
        (@"scr|screener|dvd" + OptionalSeparator + @"scr|r5|workprint", "SCR"),
    ];
    // A bare WEB counts anywhere after the title boundary (TRaSH's \bWEB\b): 1080p.WEB.DDP5.1 is a web release.
    // It is also an ordinary word, so any other source word in the name wins over it
    // (Show.S01E01.The.Web.720p.HDTV is HDTV even when the episode title is unknown).
    private static readonly (Regex Pattern, string Label)[] Sources = Rules([.. SourceWords, ("web", "WEB")]);
    private static readonly Regex ExplicitEdition = new(@"\{edition-([^{}\r\n/\\]{1,64})\}", EveryName, Timeout);
    private static readonly Regex NonImax = Token(@"non" + OptionalSeparator + "imax");
    private static readonly (string Pattern, string Label)[] EditionWords =
    [
        (@"director(?:['’]s|s)?" + Separator + @"cut", "Director's Cut"),
        (@"extended(?:" + Separator + @"(?:cut|edition))?", "Extended"),
        ("unrated", "Unrated"),
        (@"theatrical(?:" + Separator + @"cut)?", "Theatrical"),
        (@"imax(?:" + Separator + @"enhanced)?", "IMAX"),
        ("remaster(?:ed)?", "Remastered"),
        (@"criterion(?:" + Separator + @"collection)?", "Criterion"),
        ("uncut", "Uncut"),
        (@"final" + Separator + @"cut", "Final Cut"),
        (@"special" + Separator + @"edition", "Special Edition"),
        // Kometa's edition overlays and TRaSH's edition formats; a bare "Ultimate", "Collector's" or
        // "Anniversary" needs its Cut/Edition word, an anniversary may lead with its number ("25th").
        ("redux", "Redux"),
        (@"ultimate" + Separator + @"(?:cut|edition)", "Ultimate"),
        (@"collector(?:['’]s|s)?" + Separator + @"edition", "Collector's Edition"),
        (@"(?:\d{1,3}(?:st|nd|rd|th)" + Separator + @")?anniversary" + Separator + @"edition|\d{1,3}(?:st|nd|rd|th)" + Separator + @"anniversary", "Anniversary"),
        ("uncensored", "Uncensored"),
        (@"open" + Separator + @"matte", "Open Matte"),
        (@"rogue" + Separator + @"cut", "Rogue Cut"),
        (@"black" + Separator + @"(?:and|&)" + Separator + @"chrome", "Black and Chrome"),
        (@"masters" + Separator + @"of" + Separator + @"cinema|moc", "Masters of Cinema"),
        (@"producer(?:['’]s|s)?" + Separator + @"cut", "Producer's Cut"),
        (@"alternat(?:e|ive)" + Separator + @"cut", "Alternate Cut"),
        (@"assembly" + Separator + @"cut", "Assembly Cut"),
        (@"international" + Separator + @"cut", "International Cut"),
        ("restored", "Restored"),
        // TRaSH's Hybrid: a release merged from several sources.
        ("hybrid", "Hybrid"),
        // Kometa's edition overlays: a 70 mm roadshow release, the fan-restored original Star Wars, a fan edit.
        (@"roadshow(?:" + Separator + @"(?:cut|edition|version))?", "Roadshow"),
        (@"despeciali[sz]ed(?:" + Separator + @"edition)?", "Despecialized"),
        (@"fan" + Separator + @"edit(?:ion)?", "Fan Edit"),
    ];
    private static readonly (Regex Pattern, string Label)[] Editions = Rules(EditionWords);
    // Most names carry no edition: one pattern says so for all of them.
    private static readonly Regex AnyEdition = Token(string.Join('|', EditionWords.Select(rule => rule.Pattern)), EveryName);
    // Where the title ends: after the year in brackets ("(2019)"), else after the first year that
    // does not open the name ("2001 A Space Odyssey 1968"), and for an episode after its SxxEyy
    // marker and episode title (at the first '[' or quality token). Without a year or an episode
    // marker, a name only counts when it carries some release token. Known edition and source
    // words only count from there, so "Uncut Gems (2019)", "Uncut Gems.mkv", "The Final Cut
    // (2004)", "Cam (2018)", "Remux (2024)" or an episode called "The Director's Cut" carry none.
    private static readonly Regex BracketYearToken = new(@"[(\[](?:19|20)\d{2}[)\]]", EveryName, Timeout);
    private static readonly Regex YearToken = new(@"(?:^|[. _\-\[\](){}])(?:19|20)\d{2}(?=$|[. _\-\[\](){}])", EveryName, Timeout);
    // An episode marker: SxxEyy, Sonarr's 1x05, a daily air date (2024-03-15) or an absolute number between
    // " - " separators (anime and absolute naming, " - 105 - " or " - 05 [").
    private static readonly Regex EpisodeToken = new(@"(?:^|[. _\-\[\](){}])(?:s\d{1,3}e\d{1,4}(?:-?e\d{1,4})*|\d{1,2}x\d{2,4}(?:-\d{1,2}x\d{2,4})*|(?:19|20)\d{2}[.\-](?:0[1-9]|1[0-2])[.\-](?:0[1-9]|[12]\d|3[01]))(?=$|[. _\-\[\](){}])"
        + @"|\s-\s(?!(?:19|20)\d{2}(?!\d))\d{1,4}(?=\s-\s|\s*[\[(]|\s*$)", EveryName, Timeout);
    // A scene release group closing the name after its last codec, audio, resolution or source token
    // ("...WEB.H264-TS", "...DTS-HD.MA.5.1-GRP"): its letters are a name, not a release word, so a group called
    // TS or CAM never outranks the release's own source. Compounds such as BD-REMUX, WEB-DL or HD-DVD stay whole.
    private static readonly Regex TrailingGroup = new(@"(?<=(?:^|[. _\-\[\](){}])(?:[xh]\.?26[45]|hevc|avc|av1|vp9|xvid|divx|mpeg2|aac|ac3|e?ac3|dts|ma|ddp?|flac|opus|atmos|truehd|\d\.\d|\d{3,4}p|web|webrip|web" + OptionalSeparator + @"dl|bluray|remux|hdtv|dvdrip|10bit|hdr|hdr10|dv|sdr))-[A-Za-z0-9]{2,}\z", EveryName, Timeout);
    private static readonly Regex ReleaseBoundary = new(@"\[|" + Token(string.Join("|", QualityTagRules.ResolutionTokens.Concat(QualityTagRules.CodecTokens).Select(Regex.Escape)
        .Append(@"remux|bdremux|blu" + OptionalSeparator + @"ray|b[dr]" + OptionalSeparator + @"rip|br" + OptionalSeparator + @"disk|bd(?:25|50|66|100)|web" + OptionalSeparator + @"(?:dl|rip)|web|hdtv(?:" + OptionalSeparator + @"rip)?|pdtv|raw" + OptionalSeparator + @"hd|sdtv|(?:tv|sat|dvb)" + OptionalSeparator + @"rip|vhs(?:" + OptionalSeparator + @"rip)?|dvd[59]|hd" + OptionalSeparator + @"dvd|dvd(?:" + OptionalSeparator + @"rip)?|[hx]" + OptionalSeparator + "26[45]|1080i"))), EveryName, Timeout);
    private static readonly string[] ResolutionOrder = ["8K", "4K", "1440p", "1080p", "1080i", "720p", "576p", "576i", "480p", "480i", "LOW-RES", "SD"];
    private static readonly string[] SourceOrder = QualityTagRules.SourceQualityOrder;

    /// <summary>Same resolution buckets as the quality renderer; source quality breaks equal-resolution ties.</summary>
    internal static MediaNamingTags Detect(string? itemPath, IReadOnlyList<MediaSourceInfo> sources, string? itemName = null, string? originalTitle = null)
    {
        var selected = sources.Select((source, index) => new
        {
            Tags = VersionNames(source.Path, itemPath, itemName, originalTitle),
            Resolution = source.MediaStreams?.Where(s => s.Type == MediaStreamType.Video)
                .Select(s => QualityTagRules.DetectResolution(new TagMediaStream { Height = s.Height, Width = s.Width, DisplayTitle = s.DisplayTitle }))
                .Select(label => Rank(ResolutionOrder, label)).DefaultIfEmpty(int.MaxValue).Min() ?? int.MaxValue,
            Index = index,
        }).OrderBy(s => s.Resolution).ThenBy(s => Rank(SourceOrder, s.Tags.Source)).ThenBy(s => s.Index).FirstOrDefault();
        var tags = selected?.Tags ?? FromPath(itemPath, itemName, originalTitle);
        // A disc structure Jellyfin recognised (a BDMV or VIDEO_TS folder, a Blu-ray or DVD image) names its source
        // when the names do not.
        if (tags.Source == null && selected != null && DiscSource(sources[selected.Index]) is { } disc) tags = tags with { Source = disc };
        // A physical stub takes precedence over release labels in any other version.
        var stub = new[] { itemPath }.Concat(sources.Select(s => s.Path)).FirstOrDefault(IsStub);
        return stub == null ? tags : tags with
        {
            Source = StubSource(string.Join(" | ", new[] { itemName, LocalNames(stub) }
                .Concat(sources.Where(s => string.Equals(s.Path, stub, StringComparison.OrdinalIgnoreCase)).Select(s => s.Name)))),
        };
    }

    /// <summary>The same pick as <see cref="Detect"/> among versions whose labels an entry holds already.</summary>
    internal static (string? Source, string? Edition) Best(IReadOnlyList<TagMediaSource>? sources, IReadOnlyList<TagMediaStream>? streams)
    {
        var best = sources?.OrderBy(source => streams?.Where(stream => stream?.Type == "Video" && stream.SourceId == source.Id)
                .Select(stream => Rank(ResolutionOrder, QualityTagRules.DetectResolution(stream))).DefaultIfEmpty(int.MaxValue).Min() ?? int.MaxValue)
            .ThenBy(source => Rank(SourceOrder, source.Source)).FirstOrDefault();
        return ((sources?.FirstOrDefault(source => IsStub(source.Path)) ?? best)?.Source, best?.Edition);
    }

    /// <summary>
    /// A version's naming facts: its own path, else the item's. A remote version (a URL, as a .strm points to) whose
    /// address names nothing takes the item's file name, so "Film.2020.WEB.strm" keeps WEB.
    /// </summary>
    private static MediaNamingTags VersionNames(string? sourcePath, string? itemPath, string? itemName, string? originalTitle)
    {
        if (string.IsNullOrWhiteSpace(sourcePath)) return FromPath(itemPath, itemName, originalTitle);
        var own = FromPath(sourcePath, itemName, originalTitle);
        return IsUrl(sourcePath) && own.Source == null && own.Edition == null ? FromPath(itemPath, itemName, originalTitle) : own;
    }

    private static string? DiscSource(MediaSourceInfo source)
        => source.VideoType == VideoType.BluRay || source.IsoType == IsoType.BluRay ? "BluRay"
            : source.VideoType == VideoType.Dvd || source.IsoType == IsoType.Dvd ? "DVD" : null;

    /// <summary>
    /// Portable basename for the legacy filename signals sent to the client; a remote address loses its query and
    /// fragment first, so "…mkv?label=IMAX" never reaches a reader of the name as an IMAX or 3D signal.
    /// </summary>
    internal static string? FileName(string? path)
    {
        if (string.IsNullOrEmpty(path)) return null;
        if (IsUrl(path)) path = path.Split('?', '#')[0];
        return path.Replace('\\', '/').Split('/')[^1];
    }

    private static int Rank(string[] order, string? label)
    {
        var rank = Array.IndexOf(order, label);
        return rank < 0 ? int.MaxValue : rank;
    }

    /// <summary>
    /// Detect a file first, then only its immediate parent (both Windows and Unix paths). With the
    /// item's own title (its name, else its original title, so a file named in the original language
    /// under localised metadata counts too), a name that starts with it is read from after the title,
    /// so its words ("Uncut Gems", "The Final Cut", "Cam") never become labels.
    /// </summary>
    internal static MediaNamingTags FromPath(string? path, string? itemName = null, string? originalTitle = null)
    {
        if (string.IsNullOrWhiteSpace(path)) return new();
        // A remote version's URL: its query or fragment is no part of the name.
        if (IsUrl(path)) path = path.Split('?', '#')[0];
        var parts = path.Replace('\\', '/').TrimEnd('/').Split('/');
        var file = parts[^1];
        var extension = System.IO.Path.GetExtension(file).ToLowerInvariant();
        if (extension is ".mkv" or ".mp4" or ".m4v" or ".mov" or ".avi" or ".ts" or ".m2ts" or ".webm" or ".wmv" or ".mpg" or ".mpeg" or ".iso" or ".strm")
            file = file[..^extension.Length];
        var parent = parts.Length > 1 ? parts[^2] : string.Empty;
        var fileRest = WithoutTitles(file, itemName, originalTitle);
        var parentRest = WithoutTitles(parent, itemName, originalTitle);
        var fileRelease = ReleasePart(fileRest);
        var parentRelease = ReleasePart(parentRest);
        return new(IsStub(file) ? StubSource(file + " " + parent) : SourceIn(fileRelease) ?? SourceIn(parentRelease),
            ExplicitEditionIn(file) ?? ExplicitEditionIn(parent) ?? EditionIn(fileRelease) ?? EditionIn(parentRelease));
    }

    private static string WithoutTitles(string name, string? itemName, string? originalTitle)
    {
        var rest = WithoutTitle(name, itemName);
        return ReferenceEquals(rest, name) ? WithoutTitle(name, originalTitle) : rest;
    }

    /// <summary>
    /// The name after a leading copy of the item's title (its words in order, any separators
    /// between them, case-insensitive), or the name itself when it does not start with the title.
    /// The remainder is marked as following a removed title (ReleasePart then reads it all as release text) and
    /// keeps a separator in front, so the year and release rules still see a boundary.
    /// </summary>
    internal static string WithoutTitle(string name, string? itemName)
    {
        if (string.IsNullOrWhiteSpace(itemName) || string.IsNullOrEmpty(name)) return name;
        var titleEnd = AfterWords(name, 0, itemName);
        if (titleEnd > 0) return TitleRemoved + name[titleEnd..];
        // An episode's own title right after its episode marker (SxxEyy, 1x05, a daily date or an absolute number:
        // "Show.S01E01.The.Web.720p.HDTV" for the episode "The Web") is read past too, so its words never become a
        // source or an edition.
        var episode = EpisodeToken.Match(name);
        if (!episode.Success) return name;
        var afterMarker = episode.Index + episode.Length;
        var episodeTitleEnd = afterMarker < name.Length && !IsWordChar(name[afterMarker]) ? AfterWords(name, afterMarker, itemName) : -1;
        // Marked, so release parsing starts right after the removed title ("S01E01.Pilot.Extended.1080p" for
        // "Pilot" keeps Extended) instead of skipping ahead to the first quality word.
        return episodeTitleEnd > 0 ? EpisodeTitleRemoved + name[..afterMarker] + " " + name[episodeTitleEnd..] : name;
    }

    private static bool IsWordChar(char c) => char.IsLetter(c) || char.IsNumber(c);

    /// <summary>
    /// Where <paramref name="name"/> continues after every word (a run of letters and digits) of <paramref name="title"/>,
    /// read from <paramref name="at"/> in order and whole, whatever stands between them; -1 when it does not hold them there.
    /// </summary>
    private static int AfterWords(string name, int at, string title)
    {
        var found = false;
        for (var t = 0; t < title.Length;)
        {
            if (!IsWordChar(title[t]))
            {
                t++;
                continue;
            }

            while (at < name.Length && !IsWordChar(name[at])) at++;
            for (; t < title.Length && IsWordChar(title[t]); t++, at++)
            {
                if (at >= name.Length || !SameLetter(name[at], title[t])) return -1;
            }

            if (at < name.Length && IsWordChar(name[at])) return -1;
            found = true;
        }

        return found ? at : -1;
    }

    private static bool SameLetter(char a, char b)
        => a == b || char.ToUpperInvariant(a) == char.ToUpperInvariant(b) || char.ToLowerInvariant(a) == char.ToLowerInvariant(b);

    private static bool IsUrl(string? path) => path?.Contains("://", StringComparison.Ordinal) == true;

    /// <summary>
    /// <paramref name="path"/> without a scene release group closing its file name (see <see cref="TrailingGroup"/>),
    /// for readers of the raw name such as the IMAX signal: "Film.2020.1080p.H264-IMAX.mkv" names a group, not IMAX.
    /// </summary>
    internal static string? WithoutReleaseGroup(string? path)
    {
        if (string.IsNullOrEmpty(path)) return path;
        if (IsUrl(path)) path = path.Split('?', '#')[0];
        var slash = path.Replace('\\', '/').LastIndexOf('/');
        var file = path[(slash + 1)..];
        var extension = System.IO.Path.GetExtension(file);
        var stem = extension.Length is > 1 and <= 5 ? file[..^extension.Length] : file;
        return path[..(slash + 1)] + TrailingGroup.Replace(stem, string.Empty) + (ReferenceEquals(stem, file) ? string.Empty : extension);
    }

    private static bool IsStub(string? path) => path?.EndsWith(".disc", StringComparison.OrdinalIgnoreCase) == true;

    private static string? LocalNames(string? path) => path == null ? null : string.Join(' ', path.Replace('\\', '/').Split('/').TakeLast(2));

    private static string StubSource(string name)
    {
        var context = name.ToLowerInvariant();
        if (Regex.IsMatch(context, "bluray|blu-ray|bdrip|bd-rip|bdremux", Options, Timeout)) return "BluRay";
        if (Regex.IsMatch(context, "hddvd|hd-dvd|hd dvd", Options, Timeout)) return "HD DVD";
        if (context.Contains("dvd", StringComparison.Ordinal)) return "DVD";
        if (context.Contains("vhs", StringComparison.Ordinal)) return "VHS";
        if (context.Contains("hdtv", StringComparison.Ordinal)) return "HDTV";
        return "Physical";
    }

    /// <summary>The source a name's release text (<see cref="ReleasePart"/>) names.</summary>
    private static string? SourceIn(string release)
    {
        if (release.Length == 0) return null;
        // A release group is a name: when nothing else names a source, there is none (compounds such as
        // HD-DVD, WEB-DL or BD-REMUX are not groups; see TrailingGroup).
        var text = TrailingGroup.Replace(release, string.Empty);
        return Sources.FirstOrDefault(rule => rule.Pattern.IsMatch(text)).Label;
    }

    /// <summary>The part of a file or folder name after its title (see <see cref="YearToken"/>); the whole name when no boundary is known.</summary>
    // Marks a name whose leading title WithoutTitle removed: everything after it is release text, with or without a year.
    private const string TitleRemoved = "\u0001";
    // Marks a name whose known episode title WithoutTitle removed after its episode marker.
    private const string EpisodeTitleRemoved = "\u0002";

    internal static string ReleasePart(string name)
    {
        var stripped = name.StartsWith(TitleRemoved, StringComparison.Ordinal);
        var episodeTitleRemoved = name.StartsWith(EpisodeTitleRemoved, StringComparison.Ordinal);
        var part = stripped ? " " + name[TitleRemoved.Length..] : episodeTitleRemoved ? name[EpisodeTitleRemoved.Length..] : name;
        // An episode marker ends the series title first: a daily air date would otherwise read as a year.
        var episode = EpisodeToken.Match(part);
        var bracketYear = BracketYearToken.Match(part);
        var year = episode.Success ? null : bracketYear.Success ? bracketYear : YearToken.Matches(part).FirstOrDefault(m => m.Index > 0);
        if (year != null) part = part[(year.Index + year.Length)..];
        // Without a year or episode marker, a name only counts when it has a release word, unless the item's own
        // title was already read past ("Film.Extended" for the movie "Film").
        if (year == null && !episode.Success) return stripped || ReleaseBoundary.IsMatch(part) ? part : string.Empty;
        if (episode.Success)
        {
            var rest = part[(episode.Index + episode.Length)..];
            // The known episode title is already gone: everything after it is release text.
            if (episodeTitleRemoved) return rest;
            var boundary = ReleaseBoundary.Match(rest);
            part = boundary.Success ? rest[boundary.Index..] : string.Empty;
        }

        return part;
    }

    /// <summary>The edition a name spells out as "{edition-…}": the user's own words.</summary>
    private static string? ExplicitEditionIn(string name)
    {
        var explicitTag = ExplicitEdition.Match(name);
        if (!explicitTag.Success) return null;
        var value = explicitTag.Groups[1].Value.Trim();
        // It maps to a known edition only when it is exactly that edition ("{edition-Directors Cut}" is Director's
        // Cut, "{edition-Extended Director's Cut}" stays as written).
        var known = Editions.FirstOrDefault(rule => rule.Pattern.Match(value) is { Success: true } m
            && m.Value.Trim('.', ' ', '_', '-', '[', ']', '(', ')', '{', '}').Length == value.Length).Label;
        if (known != null) return known;
        // Explicit custom labels are bounded, plain text and never accept path separators or controls.
        return value.Length > 0 && !value.Any(char.IsControl) ? value : null;
    }

    /// <summary>The first known edition in a name's release text (<see cref="ReleasePart"/>).</summary>
    private static string? EditionIn(string release)
    {
        if (release.Length == 0 || ExplicitEdition.IsMatch(release)) return null;
        var text = TrailingGroup.Replace(release, string.Empty);
        return AnyEdition.IsMatch(text)
            ? Editions.FirstOrDefault(rule => rule.Pattern.IsMatch(text) && (rule.Label != "IMAX" || !NonImax.IsMatch(release))).Label
            : null;
    }
}
