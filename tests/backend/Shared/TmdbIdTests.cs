using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace JE.Tests.Shared;

public class TmdbIdTests
{
    [Theory]
    [InlineData("603", true)]
    [InlineData("2147483647", true)]
    [InlineData("2147483648", false)]
    [InlineData("0", false)]
    [InlineData("0603", false)]
    [InlineData("-1", false)]
    [InlineData("+1", false)]
    [InlineData(" 603", false)]
    [InlineData("603\0", false)]
    [InlineData("\u0666\u0660\u0663", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void OnlyANumberAsTmdbWritesItIsUsable(string? id, bool usable) => Assert.Equal(usable, TmdbId.IsUsable(id));
}
