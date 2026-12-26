using System.Threading.Tasks;
using Jellyfin.Data.Events.Users;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Controller.Events;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Events
{
    /// <summary>
    /// An account's rights or name changed (made an administrator or no longer one, another library, another parental limit):
    /// the pages of that user ask again for what they may read.
    /// </summary>
    public sealed class LiveAccountChanges : IEventConsumer<UserUpdatedEventArgs>
    {
        public Task OnEvent(UserUpdatedEventArgs eventArgs)
        {
            LiveState.Current.UserChanged(eventArgs.Argument.Id.ToString("N"));
            return Task.CompletedTask;
        }
    }
}
