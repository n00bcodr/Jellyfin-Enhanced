using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using JE.Tests.Architecture;
using Microsoft.AspNetCore.Http;

namespace JE.Tests.Features.Platform;

/// <summary>
/// jellyfin-web's font sheet, behind the web server's real parts: without its thousand rules for Chinese, Japanese and Korean for the script in
/// JE's page, which asks for that one by an address of its own; as it is at Jellyfin's address, and whenever it is not the sheet this knows.
/// </summary>
[Collection("Plugin singleton")]
public class WebFontSheetTests
{
    private static readonly JsonElement Known = JsonDocument.Parse(File.ReadAllText(Path.Combine(Arch.RepoRoot, "tests", "fixtures", "web-font-sheet.json"))).RootElement;
    private static readonly string Name = Known.GetProperty("name").GetString()!, Slim = Sheet("slim"), Small = Sheet("jellyfin"), Own = "/web/" + Name, Asked = Own + "?je-slim", AskedForSigns = Own + "?je-signs";

    /// <summary>As large as the real one: each rule for these languages is there 40 times, with a longer address.</summary>
    private static readonly string Jellyfins = string.Concat(Lines("jellyfin").Select(rule =>
        rule.Contains("family:Noto Sans ") ? string.Concat(Enumerable.Repeat(rule.Replace(".woff2", new string('n', 900) + ".woff2"), 40)) : rule));

    private const string UseThenAsk = "stale-while-revalidate=2592000", Rule = "private, max-age=0, " + UseThenAsk;

    private static IEnumerable<string> Lines(string sheet) => Known.GetProperty(sheet).EnumerateArray().Select(line => line.GetString()!);

    private static string Sheet(string sheet) => string.Concat(Lines(sheet));

    private static WebFilesTests.Web Web(string? sheet = null)
    {
        var web = new WebFilesTests.Web();
        File.WriteAllText(Path.Combine(web.Folder, Name), sheet ?? Jellyfins);
        File.WriteAllText(Path.Combine(web.Folder, "index.html"), "<!DOCTYPE html><html><head></head><body></body></html>");
        return web;
    }

    private static async Task<string> Text(HttpContext context)
    {
        var sent = context.Response.Body;
        using var reader = new StreamReader(context.Response.Headers.ContentEncoding.ToString() switch
        {
            "br" => new BrotliStream(sent, CompressionMode.Decompress),
            "gzip" => new GZipStream(sent, CompressionMode.Decompress),
            _ => sent,
        });
        return await reader.ReadToEndAsync();
    }

    private static (int, string, string, string, string, string) Head(HttpContext context) => (context.Response.StatusCode, context.Response.Headers.ETag.ToString(), context.Response.Headers.ContentLength.ToString()!,
        context.Response.Headers.ContentEncoding.ToString(), context.Response.Headers.CacheControl.ToString(), context.Response.Headers.Vary.ToString());

    /// <summary>The name that the page's script asks for it by, in front of JE's own tag (bootstrap-asian-letters.test.mjs); null in a page without that script.</summary>
    private static async Task<string?> Named(WebFilesTests.Web web)
    {
        var page = await Text(await web.Ask("/web/index.html"));
        Assert.Contains("<script plugin=\"Jellyfin Enhanced\"", page, StringComparison.Ordinal);
        return Regex.Match(page, "<body><script fonts=\"([^\"]*)\">\\(function.*?</script>\n<script plugin=", RegexOptions.Singleline) is { Success: true } script ? script.Groups[1].Value : page.Contains("je-fonts", StringComparison.Ordinal) ? page : null;
    }

    [Theory]
    [InlineData("/web/")]
    [InlineData("/jellyfin/web/")]
    public async Task ThePageNamesTheSheetAndGetsItWithoutTheirRules(string folder)
    {
        await using var web = Web();
        Assert.Equal(Name, await Named(web));
        var context = await web.Ask(folder + Name + "?je-slim");
        Assert.Equal(Slim, await Text(context));
        Assert.Equal("text/css;charset=utf-8", context.Response.ContentType);
        Assert.Equal("Accept-Encoding", context.Response.Headers.Vary.ToString());
        // Neither says anything true about this sheet: the time is the file's, and a part is not sent.
        Assert.Equal((0, 0), (context.Response.Headers.LastModified.Count, context.Response.Headers.AcceptRanges.Count));
    }

    /// <summary>One rule for each sign that their fonts have, that of the first font in the page's list with it.</summary>
    [Theory]
    [InlineData("/web/")]
    [InlineData("/jellyfin/web/")]
    public async Task TheSignsOfTheirFontsHaveASheetOfTheirOwn(string folder)
    {
        await using var web = Web();
        Assert.Equal(Slim, await Text(await web.Ask(folder + Name + "?je-slim")));
        var context = await web.Ask(folder + Name + "?je-signs");
        Assert.Equal(Sheet("signs"), Regex.Replace(await Text(context), "n{900}", string.Empty));
        Assert.Equal(("text/css;charset=utf-8", Rule), (context.Response.ContentType, context.Response.Headers.CacheControl.ToString()));
        Assert.Equal(Slim, await Text(await web.Ask(folder + Name + "?je-slim")));
    }

    /// <summary>Their fonts claim nearly every sign there is. One that JE writes would bring a megabyte of rules, on a phone a second in which the page stands still.</summary>
    [Fact]
    public async Task NoSignThatJeWritesCountsAsALetterOfTheseLanguages()
    {
        await using var web = Web(Jellyfins.Replace("u+ac00-ac1f", "u+80-2ffff"));
        var letters = Regex.Match(await Text(await web.Ask(Asked)), "family:Noto Sans Asian;[^}]*unicode-range:([^}]*)").Groups[1].Value.Split(',')
            .Select(range => range[2..].Split('-').Select(code => Convert.ToInt32(code, 16)).ToArray()).ToList();
        bool Brings(int letter) => letters.Any(range => range[0] <= letter && letter <= range[1]);
        Assert.All("千가话のᄀ", letter => Assert.True(Brings(letter)));
        Assert.False(Brings(0xFFFD), "the sign for a broken letter in a file's name");
        var texts = new[] { "client/src", "client/html", "Jellyfin.Plugin.JellyfinEnhanced/js/locales" }.SelectMany(folder => Directory.EnumerateFiles(Path.Combine(Arch.RepoRoot, folder), "*", SearchOption.AllDirectories))
            .Where(file => !Regex.IsMatch(Path.GetFileName(file), "^(zh|ja|ko)\\b")) // Their own words bring the sheet anyway.
            .SelectMany(file => File.ReadAllText(file).EnumerateRunes()).Distinct();
        var bring = texts.Where(sign => Rune.GetUnicodeCategory(sign) is UnicodeCategory.OtherSymbol or UnicodeCategory.MathSymbol or UnicodeCategory.NonSpacingMark && Brings(sign.Value)).Select(sign => $"{sign} U+{sign.Value:X}").ToList();
        Assert.True(bring.Count == 0, $"Take another sign, or add it to WebFontSheet.OtherLetters (and to Signs, if one of the fonts has it): {string.Join(", ", bring)}");
    }

    /// <summary>At once and asked behind the page, as every other file of the web client (WebFiles). A cache on the way keeps none: it could take it for Jellyfin's own.</summary>
    [Fact]
    public async Task ABrowserKeepsItAndAsksBehindThePage()
    {
        await using var web = Web();
        foreach (var packed in new[] { "br", "gzip", "" })
        {
            var first = await web.Ask(Asked, packed: packed);
            Assert.Equal((200, packed, Rule), (first.Response.StatusCode, first.Response.Headers.ContentEncoding.ToString(), first.Response.Headers.CacheControl.ToString()));
            var again = await web.Ask(Asked, kept: first.Response.Headers.ETag, packed: packed);
            Assert.Equal((304, Rule), (again.Response.StatusCode, again.Response.Headers.CacheControl.ToString()));
            Assert.Equal(200, (await web.Ask(Asked, kept: first.Response.Headers.ETag, packed: packed == "br" ? "gzip" : "br")).Response.StatusCode);
        }

        // Neither of the two is taken for the other.
        Assert.Equal(200, (await web.Ask(Asked, kept: (await web.Ask(Own)).Response.Headers.ETag)).Response.StatusCode);
        Assert.Equal(200, (await web.Ask(Own, kept: (await web.Ask(Asked)).Response.Headers.ETag)).Response.StatusCode);
    }

    [Fact]
    public async Task AQuestionWithoutTheBodyIsAnsweredLikeOneWithIt()
    {
        await using var web = Web();
        var head = await web.Ask(Asked, "HEAD");
        Assert.Equal(string.Empty, await new StreamReader(head.Response.Body).ReadToEndAsync());
        Assert.Equal(Head(await web.Ask(Asked)), Head(head));
        Assert.Equal(304, (await web.Ask(Asked, "HEAD", kept: head.Response.Headers.ETag)).Response.StatusCode);
    }

    /// <summary>Jellyfin takes the folder in any letters, and tells the capitals of a file's name apart where the computer does. Nobody has to sign in for these
    /// files: however the address is written, each is read, taken apart and packed once.</summary>
    [Fact]
    public async Task HoweverTheFolderIsWrittenEachFileIsMadeOnce()
    {
        await using var web = Web();
        var read = 0;
        web.Another = async (context, next) =>
        {
            await next();
            if (context.Response.StatusCode == 200) read++;
        };
        string[] bases = ["/", "/jellyfin/"], files = ["index.html", Name + "?je-slim", Name + "?je-signs"];
        var first = new Dictionary<string, (int, string, string, string, string, string)>();
        foreach (var file in files)
            foreach (var at in bases) first[file] = Head(await web.Ask($"{at}web/{file}"));
        Assert.Equal(files.Length * bases.Length, read);

        for (var letters = 0; letters < 16; letters++)
        {
            var folder = string.Concat("web".Select((letter, at) => (letters >> at & 1) == 1 ? char.ToUpperInvariant(letter) : letter));
            foreach (var file in files)
            {
                foreach (var at in bases) Assert.Equal(first[file], Head(await web.Ask($"{(letters < 8 ? at : at.ToUpperInvariant())}{folder}/{file}")));
                if (file != "index.html") Assert.Equal(first[file], Head(await web.Ask($"/{folder}/{file}", "HEAD")));
                // What Jellyfin does not have stays unknown, and takes nobody's place.
                Assert.Equal(404, (await web.Ask($"/made/up/{letters}/{folder}/{file}")).Response.StatusCode);
            }
        }

        Assert.Equal(files.Length * bases.Length, read);
        if (File.Exists(Path.Combine(web.Folder, Name.ToUpperInvariant()))) return;
        Assert.Equal(404, (await web.Ask($"/web/{Name.ToUpperInvariant()}?je-slim")).Response.StatusCode);
        Assert.Equal(404, (await web.Ask("/web/INDEX.HTML")).Response.StatusCode);
    }

    [Fact]
    public async Task WhoAsksForAPartGetsAllOfIt()
    {
        await using var web = Web();
        var context = await web.Ask(Asked, range: "bytes=0-9");
        Assert.Equal((200, Slim), (context.Response.StatusCode, await Text(context)));
    }

    /// <summary>A page without JE, an app, a script that did not come: whoever does not ask for the small one has what Jellyfin sends.</summary>
    [Theory]
    [InlineData("")]
    [InlineData("?something")]
    [InlineData("?je-slim=1")]
    public async Task JellyfinsOwnIsSentAsJellyfinSendsIt(string query)
    {
        await using var web = Web();
        await Text(await web.Ask(Asked));
        var address = Own + query;
        await AssertUntouched(web, address, Jellyfins);
        var part = await web.Ask(address, range: "bytes=0-9");
        Assert.Equal((206, 10L), (part.Response.StatusCode, part.Response.ContentLength));
        var head = await web.Ask(address, "HEAD", packed: "");
        Assert.Equal((200, new FileInfo(Path.Combine(web.Folder, Name)).Length), (head.Response.StatusCode, head.Response.ContentLength));
    }

    /// <summary>From the first answer on packed, with the web server's ETag and the rule of WebFiles.</summary>
    private static async Task AssertUntouched(WebFilesTests.Web web, string address, string sheet)
    {
        var context = await web.Ask(address);
        Assert.Equal((200, "br", UseThenAsk), (context.Response.StatusCode, context.Response.Headers.ContentEncoding.ToString(), context.Response.Headers.CacheControl.ToString()));
        Assert.Equal(sheet, await Text(context));
        Assert.Equal(304, (await web.Ask(address, kept: context.Response.Headers.ETag)).Response.StatusCode);
    }

    public static TheoryData<string, string> OtherSheets => new()
    {
        { "a rule that covers every letter", Jellyfins.Replace(";unicode-range:u+2192,u+8a71", string.Empty) },
        { "letters nobody can read", Jellyfins.Replace("u+ac00-ac1f", "u+ac1f-ac00") },
        { "letters that do not exist", Jellyfins.Replace("u+ac00-ac1f", "u+ac00-110000") },
        { "too few rules", Small + new string(' ', 256 * 1024) },
        { "the page has its fonts in another order", Jellyfins.Replace("Noto Sans,Noto Sans", "Noto Sans HK") },
        { "more than the filter reads", Jellyfins + new string(' ', 2 * 1024 * 1024) },
        { "a big sheet of another kind", "html{color:red}" + new string(' ', 256 * 1024) },
    };

    [Theory]
    [MemberData(nameof(OtherSheets))]
    public async Task ASheetBuiltAnotherWayIsNotNamedAndStaysAsItIs(string how, string sheet)
    {
        await using var web = Web(sheet);
        Assert.NotNull(how);
        Assert.Null(await Named(web));
        await AssertUntouched(web, Asked, sheet);
    }

    /// <summary>Jellyfin's web client can be updated under a running server: a page from before asks for the old one, a new one for its own.</summary>
    [Fact]
    public async Task ASheetThatCameLaterStaysAsItIs()
    {
        await using var web = Web();
        Assert.Equal(Slim, await Text(await web.Ask(Asked)));
        const string later = "73560.0000c92878ed0bb4fad6.css";
        File.WriteAllText(Path.Combine(web.Folder, later), Jellyfins);
        await AssertUntouched(web, "/web/" + later + "?je-slim", Jellyfins);
        File.Delete(Path.Combine(web.Folder, Name));
        Assert.Equal(404, (await web.Ask(Asked)).Response.StatusCode);
    }

    /// <summary>What another plugin adds to the sheet stays in it; one it has rebuilt goes out as that plugin made it, and no page asks for another any more.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WhatAnotherPluginMakesOfItCounts(bool rebuilt)
    {
        await using var web = Web();
        web.Another = async (context, next) =>
        {
            if (!context.Request.Path.Value!.EndsWith(".css", StringComparison.Ordinal))
            {
                await next();
                return;
            }

            context.Request.Headers.Remove("Accept-Encoding");
            var body = context.Response.Body;
            using var file = new MemoryStream();
            context.Response.Body = file;
            await next();
            context.Response.Body = body;
            (context.Response.ContentLength, context.Response.Headers.ETag) = (null, "\"another\"");
            await context.Response.WriteAsync((rebuilt ? "html{color:red}" : Jellyfins) + ".another{}");
        };
        Assert.Equal(Name, await Named(web));
        for (var time = 0; time < 2; time++)
        {
            var text = await Text(await web.Ask(Asked));
            Assert.Equal(rebuilt ? "html{color:red}.another{}" : Slim.Replace("@font-face{font-family:Noto Sans Asian", ".another{}@font-face{font-family:Noto Sans Asian"), text);
        }

        Assert.Equal(rebuilt ? null : Name, await Named(web));
    }

    [Fact]
    public async Task NothingElseIsChanged()
    {
        await using var web = Web();
        var other = "1133.03edf3bb7ee048ee10be.css";
        File.WriteAllText(Path.Combine(web.Folder, other), Small);
        await AssertUntouched(web, "/web/" + other + "?je-slim", Small);
        Assert.Equal(404, (await web.Ask("/other/" + Name + "?je-slim")).Response.StatusCode);

        web.Plugin.Plugin.Configuration.DisableScriptInjectionMiddleware = true;
        var off = await web.Ask(Asked);
        Assert.Equal((Jellyfins, string.Empty), (await Text(off), off.Response.Headers.CacheControl.ToString()));
    }
}
