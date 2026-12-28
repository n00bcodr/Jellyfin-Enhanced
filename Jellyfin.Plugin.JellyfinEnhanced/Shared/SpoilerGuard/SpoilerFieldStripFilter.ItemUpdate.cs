using System;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Providers;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // The metadata editor's save (POST /Items/{itemId}, #1156, #5870). The editor loads a guarded title through the same stripped
    // answer as every other page, so its save would write the blanks and placeholders it was shown over the stored values. That
    // answer therefore names what was replaced in it, under a provider id of its own (SpoilerItemUpdateMerge.Key), and the editor
    // sends back every provider id it was given. So the save itself says what its form did not have, whatever has become of the
    // guard, the settings or the server since. One that does not say so is stored as it was sent, or not at all.
    public sealed partial class SpoilerFieldStripFilter
    {
        private readonly IDtoService? _dtoService;

        private static (string? Controller, string? Action) RouteOf(ActionExecutingContext context) =>
            context.ActionDescriptor.RouteValues is { } values && values.TryGetValue("controller", out var controller) && values.TryGetValue("action", out var action)
                ? (controller, action)
                : default;

        // The save, and "Identify", which stores the provider ids it is sent as well.
        private static bool IsItemUpdateRoute(ActionExecutingContext context) =>
            RouteOf(context) is ("ItemUpdate", "UpdateItem") or ("ItemLookup", "ApplySearchCriteria");

        // One item with all its fields, for somebody who may save it: Jellyfin lets only administrators do that.
        private static bool MayOpenAnEditor(ActionExecutingContext context) =>
            RouteOf(context) is ("UserLibrary", "GetItem" or "GetItemLegacy") && context.HttpContext.User.IsInRole("Administrator");

        private void StripSingle(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg, Guid userId, UserLookupMemo users, MovieScopeBatch movieScope, ActionExecutingContext context)
        {
            var before = MayOpenAnEditor(context) ? SpoilerItemUpdateMerge.Read(item) : null;
            try
            {
                StripItem(item, userState, cfg, userId, users, movieScope);
            }
            finally
            {
                // Also after a failure halfway: what was replaced until then is sent.
                if (before != null) SpoilerItemUpdateMerge.Mark(item, before);
            }
        }

        /// <summary>
        /// Takes the key out of what is about to be stored, and refuses a save (409) that would write what was shown over the
        /// stored values.
        /// </summary>
        private Task CheckItemUpdate(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            var sent = context.ActionArguments.Values;
            SpoilerItemUpdateMerge.TakeKey(sent.OfType<RemoteSearchResult>().FirstOrDefault()?.ProviderIds);
            var posted = sent.OfType<BaseItemDto>().FirstOrDefault();
            var mark = SpoilerItemUpdateMerge.TakeKey(posted?.ProviderIds);
            if (posted == null || MayBeStored(posted, mark, sent.OfType<Guid>().FirstOrDefault())) return next();
            context.Result = new ObjectResult("Spoiler Guard could not check this save for hidden fields, so nothing was saved. Try again, or turn Spoiler Guard off for this title and open the editor again.")
            {
                StatusCode = StatusCodes.Status409Conflict,
            };
            return Task.CompletedTask;
        }

        /// <summary>
        /// Puts the stored values back where a save that had the key still holds what was shown in their place. One without the
        /// key is stored as it is, unless its description is the placeholder: then it was made from an answer without the key (a
        /// list, or one from before there was a key), and nothing says which of its blanks are real.
        /// </summary>
        private bool MayBeStored(BaseItemDto posted, string? mark, Guid itemId)
        {
            try
            {
                var marked = !string.IsNullOrEmpty(mark);
                if (!marked && !HoldsPlaceholder(posted)) return true;
                // Without the item, Jellyfin answers that there is none.
                if (_libraryManager.GetItemById(itemId) is not { } item) return true;
                if (marked)
                {
                    if (_dtoService == null) throw new InvalidOperationException("Jellyfin's item service is unavailable.");
                    SpoilerItemUpdateMerge.Restore(posted, _dtoService.GetBaseItemDto(item, new DtoOptions(true)), mark!);
                    return true;
                }

                // The placeholder is only ever shown in place of a description.
                if (string.IsNullOrWhiteSpace(item.Overview) || SpoilerItemUpdateMerge.Same(item.Overview, posted.Overview)) return true;
                _resolver.WarnRateLimited("fieldstrip-update-placeholder", "Spoiler Guard refused a metadata save whose description was the Spoiler Guard placeholder: it was made from values that were hidden, and would have erased the real ones. Open the editor again, or turn Spoiler Guard off for the title before a program reads it.");
                return false;
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-update:" + ex.GetType().FullName,
                    $"Spoiler Guard could not check a metadata save for hidden fields; the save was refused. {ex.GetType().Name}: {ex.Message}");
                return false;
            }
        }

        private static bool HoldsPlaceholder(BaseItemDto posted) =>
            JellyfinEnhanced.Instance?.Configuration is { SpoilerBlurEnabled: true } cfg
            && SpoilerItemUpdateMerge.Same(posted.Overview, SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder));
    }
}
