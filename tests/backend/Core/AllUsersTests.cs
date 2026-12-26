using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore.Storage;
using Moq;

namespace JE.Tests;

/// <summary>
/// With the lock mode "Pessimistic" Jellyfin locks its whole database when a transaction begins, and gives it back only when
/// it hears of a commit or a rollback. Of one that is just disposed it hears nothing, and everybody would wait for ever.
/// </summary>
public class AllUsersTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheTransactionOfAReadIsEndedHoweverItWent(bool fails)
    {
        var calls = new List<string>();
        var moment = new Mock<IDbContextTransaction>();
        moment.Setup(m => m.Commit()).Callback(() => calls.Add("commit"));
        moment.Setup(m => m.Rollback()).Callback(() => calls.Add("rollback"));
        int Read()
        {
            calls.Add("read");
            return fails ? throw new IOException("disk") : 7;
        }

        if (fails) Assert.Throws<IOException>(() => AllUsers.InOneMoment(moment.Object, Read));
        else Assert.Equal(7, AllUsers.InOneMoment(moment.Object, Read));

        Assert.Equal(["read", fails ? "rollback" : "commit"], calls);
    }

    [Fact]
    public void ADatabaseWithoutTransactionsIsReadAllTheSame() => Assert.Equal(7, AllUsers.InOneMoment(null, () => 7));
}
