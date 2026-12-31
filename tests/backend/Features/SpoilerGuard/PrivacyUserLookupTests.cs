using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Library;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;

namespace JE.Tests.Features.SpoilerGuard;

// UserLookupMemo: the per-request user lookups behind the controller's admin, access and parental
// checks and Spoiler Guard's field strip and Seerr redaction.
public class PrivacyUserLookupTests
{
    // The parallel title lookups of one batch request (movie collections runs four at a time with
    // nothing reading the caller first) used to each read the caller when they reached it together.
    [Fact]
    public async Task Concurrent_first_lookups_in_one_request_share_one_read()
    {
        var user = new User("caller", "default", "default") { Id = Guid.NewGuid() };
        var entered = 0;
        using var release = new ManualResetEventSlim(false);
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(() =>
        {
            Interlocked.Increment(ref entered);
            release.Wait(Until.Hang);
            return user;
        });
        var memo = new UserLookupMemo(users.Object);

        // Every lookup waits, for the read it runs or for the one that is still running, before that one ends.
        var lookups = Enumerable.Range(0, 4).Select(_ =>
        {
            var lookup = Until.OnThread(() => memo.Get(user.Id), out var thread);
            Until.BlockedOrEnded(thread);
            return lookup;
        }).ToArray();
        release.Set();

        foreach (var found in await Task.WhenAll(lookups)) Assert.Same(user, found);
        Assert.Equal(1, Volatile.Read(ref entered));
        users.Verify(u => u.GetUserById(user.Id), Times.Once);
    }

    // A failed read is not remembered: the next lookup in the same request reads again, as an
    // uncached lookup would, and each check that saw the failure still fails closed on its own.
    [Fact]
    public void A_failed_lookup_is_read_again_by_the_next_call()
    {
        var user = new User("flaky", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.SetupSequence(u => u.GetUserById(user.Id)).Throws(new InvalidOperationException("database is locked")).Returns(user);
        var memo = new UserLookupMemo(users.Object);

        Assert.Throws<InvalidOperationException>(() => memo.Get(user.Id));
        Assert.Same(user, memo.Get(user.Id));
        Assert.Same(user, memo.Get(user.Id));
        users.Verify(u => u.GetUserById(user.Id), Times.Exactly(2));
    }

    // A missing user stays missing for the rest of the request; the next request reads again.
    [Fact]
    public void A_missing_user_is_remembered_only_for_its_request()
    {
        var id = Guid.NewGuid();
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(id)).Returns((User?)null);

        var request = new UserLookupMemo(users.Object);
        Assert.Null(request.Get(id));
        Assert.Null(request.Get(id));
        users.Verify(u => u.GetUserById(id), Times.Once);

        Assert.Null(new UserLookupMemo(users.Object).Get(id));
        users.Verify(u => u.GetUserById(id), Times.Exactly(2));
    }
}
