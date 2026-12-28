using System;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;

/// <summary>
/// The rows of the activity page, which go with a title when its file is replaced. Somebody watched it once, so each row is about
/// one of the new copies. Two rows of one user about one title are one, as on the page (<see cref="ActivityFeedBuilder"/>).
/// </summary>
internal sealed class KeptActivity(UserConfigurationManager store, Func<Guid, Guid, TitleIs> isWhat)
    : KeptThings<ActivityEntry>("the activity page", isEverybodys: true, onEveryCopy: false, isWhat)
{
    protected override void Change(Guid owner, Func<Things, bool> change) => store.ChangeActivity(rows =>
    {
        var things = new Things();
        foreach (var row in rows.Values) if (Guid.TryParse(row.ItemId, out var item)) things.Add(item, $"{row.UserId}:{row.ActivityType}", row);
        if (!change(things)) return false;
        var changed = things.Changed.ToList();
        foreach (var (_, before, _) in changed) if (before != null) rows.Remove(rows.First(row => ReferenceEquals(row.Value, before)).Key);
        foreach (var (item, _, now) in changed)
            if (now != null) rows[$"{now.UserId}:{item:N}:{now.ActivityType}"] = With(now, item.ToString("N"), now.OccurredAt, now.Completed, now.Progress);
        return true;
    });

    protected override string? MadeAt(ActivityEntry thing) => thing.OccurredAt;

    protected override Guid UserOf(Guid owner, ActivityEntry thing) => Guid.TryParse(thing.UserId, out var user) ? user : owner;

    protected override bool IsSame(ActivityEntry now, ActivityEntry then) => (now.OccurredAt, now.Completed, now.Progress) == (then.OccurredAt, then.Completed, then.Progress);

    protected override ActivityEntry Join(ActivityEntry there, ActivityEntry coming, bool isOwn)
    {
        // It became a favourite once, and was watched last when it was watched last (RecordActivity).
        var isLater = DateTimeOffset.TryParse(there.OccurredAt, out var at) && ReplacedFiles.IsLater(coming.OccurredAt, at);
        return With(there, there.ItemId, isLater == (there.ActivityType == ActivityService.ActivityTypeWatched) ? coming.OccurredAt : there.OccurredAt, there.Completed || coming.Completed, Math.Max(there.Progress, coming.Progress));
    }

    private static ActivityEntry With(ActivityEntry row, string itemId, string occurredAt, bool completed, double progress)
        => new() { UserId = row.UserId, ItemId = itemId, ActivityType = row.ActivityType, OccurredAt = occurredAt, Completed = completed, Progress = progress };
}
