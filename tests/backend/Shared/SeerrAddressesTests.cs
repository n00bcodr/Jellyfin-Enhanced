using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace JE.Tests.Shared;

/// <summary>The Seerr URL(s) setting, as each kind of caller reads it.</summary>
public class SeerrAddressesTests
{
    [Fact]
    public void TheAddressesKeepTheirOrderWithoutSpacesSlashesAndBlankLines()
    {
        const string Setting = "\r\n  \n http://b:5055/ \r\n/\nhttp://a/seerr//\n";
        foreach (var separators in Enum.GetValues<SeerrAddressSeparators>())
            Assert.Equal(["http://b:5055", "http://a/seerr"], SeerrAddresses.Parse(Setting, separators));
    }

    [Fact]
    public void ACommaSeparatesAddressesOnlyForCallersThatSaySo()
    {
        const string Setting = "http://a, http://b/\nhttp://c";
        Assert.Equal(["http://a, http://b", "http://c"], SeerrAddresses.Parse(Setting, SeerrAddressSeparators.Lines));
        Assert.Equal(["http://a", "http://b", "http://c"], SeerrAddresses.Parse(Setting, SeerrAddressSeparators.LinesAndCommas));
    }

    [Fact]
    public void ACommaInASignInSeparatesNothing()
    {
        const string Setting = "http://a,http://anna:p,w@b:5055/,https://c,d:5055\nhttp://e/x,http://f";
        Assert.Equal(["http://a", "http://anna:p,w@b:5055", "https://c", "d:5055", "http://e/x", "http://f"], SeerrAddresses.Parse(Setting, SeerrAddressSeparators.LinesAndCommas));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \r\n,/ ")]
    public void ASettingWithoutAnAddressGivesNone(string? setting) => Assert.Empty(SeerrAddresses.Parse(setting, SeerrAddressSeparators.LinesAndCommas));
}
