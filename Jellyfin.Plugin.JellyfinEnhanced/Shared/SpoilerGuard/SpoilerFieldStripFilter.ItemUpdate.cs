using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // The metadata editor's save (POST /Items/{itemId}, #1156). The editor loads a guarded title through
    // the same stripped response as every other page, so without this check its save would write the
    // blanks and placeholders it was shown over the stored values.
    public sealed partial class SpoilerFieldStripFilter
    {
        private readonly IDtoService? _dtoService;

        private static bool IsItemUpdateRoute(ActionExecutingContext context)
        {
            var rv = context.ActionDescriptor.RouteValues;
            return rv != null
                && rv.TryGetValue("controller", out var controller) && controller == "ItemUpdate"
                && rv.TryGetValue("action", out var action) && action == "UpdateItem";
        }

        /// <summary>Checks a metadata save before it runs; refuses it (409) when the check failed for a user who guards titles.</summary>
        private Task CheckItemUpdate(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            if (JellyfinEnhanced.Instance?.Configuration is { SpoilerBlurEnabled: true } updateCfg
                && !KeepHiddenFieldsOnUpdate(context, updateCfg))
            {
                // The check failed for a user who guards titles: saving as sent could
                // write stripped values over real ones, so nothing is saved.
                context.Result = new ObjectResult("Spoiler Guard could not check this save for hidden fields, so nothing was saved. Try again, or turn Spoiler Guard off for this title first.")
                {
                    StatusCode = StatusCodes.Status409Conflict,
                };
                return Task.CompletedTask;
            }

            return next();
        }

        /// <summary>
        /// Puts the stored value back on every field of a posted item update that this user only saw
        /// stripped. It rebuilds the item for the poster as stored and through <see cref="StripItem"/>
        /// exactly as their client receives it, and hands both to <see cref="SpoilerItemUpdateMerge"/>.
        /// A title outside the user's Spoiler Guard scope strips nothing, so its save goes through unchanged and
        /// is not rebuilt at all: that reads every person, genre and stream of the title.
        /// A watched title in scope is checked against what the strip shows while it is unwatched, since
        /// the editor may have been opened before it was watched.
        /// </summary>
        /// <returns>False when the check failed for a user who guards titles, so the save must not run.</returns>
        private bool KeepHiddenFieldsOnUpdate(ActionExecutingContext context, PluginConfiguration cfg)
        {
            var guarded = false;
            try
            {
                if (!context.ActionArguments.TryGetValue("request", out var body) || body is not BaseItemDto posted) return true;
                if (!context.ActionArguments.TryGetValue("itemId", out var idArg) || idArg is not Guid itemId || itemId == Guid.Empty) return true;
                var userId = _resolver.ResolveUserId(context.HttpContext) ?? Guid.Empty;
                if (userId == Guid.Empty) return true;
                var userState = _resolver.LoadUserState(context.HttpContext, userId);
                guarded = !SpoilerUserResolver.GuardsNothing(userState);
                if (_libraryManager.GetItemById(itemId) is not { } item) return true;
                var movieScope = MovieScopeBatch.ForRequest(context.HttpContext, userState);
                // As StripItem finds out about the item's DTO.
                var named = new BaseItemDto { Id = item.Id, Type = item.GetBaseItemKind(), SeriesId = (item as IHasSeries)?.SeriesId };
                if (!guarded || !(NamesGuardedTitle(named, userState, movieScope) || IsPartOfGuardedTitle(named, userState, movieScope)))
                {
                    KeepPlaceholders(posted, item, cfg);
                    return true;
                }

                if (_dtoService == null)
                {
                    _resolver.WarnRateLimited("fieldstrip-update-no-dto", "Spoiler Guard cannot check metadata saves for hidden fields: Jellyfin's item service is unavailable.");
                    return false;
                }

                var users = new UserLookupMemo(_userManager);
                var user = users.Get(userId);
                if (user == null) return true;

                // Same field set as the item page the editor loads from (all fields, with user data).
                var options = new DtoOptions(true);
                var stored = _dtoService.GetBaseItemDto(item, options, user);
                var unwatched = _dtoService.GetBaseItemDto(item, options, user);
                // Full strip: as the title looked before it, or anything of its season, was watched. It ignores advanced
                // mode's per-category reveals too, because the episode's category may have changed since the editor
                // loaded it (another episode was watched), so this covers any of them.
                StripItem(unwatched, userState, cfg, userId, users, movieScope, fullStrip: true);
                if (!SpoilerItemUpdateMerge.HidesSavedFields(stored, unwatched))
                {
                    // Spoiler Guard hides nothing the editor saves on this title for this user.
                    KeepPlaceholders(posted, item, cfg);
                    return true;
                }

                var sawRealValues = SpoilerItemUpdateMerge.ShowsHiddenValues(posted, stored, unwatched, RevealableFields(stored, userState, cfg));
                KeepPlaceholders(posted, item, cfg);

                // Blank character names in the post are the strip's own only when title replacement applies.
                var rolesStripped = !sawRealValues && ShouldStrip(cfg.SpoilerReplaceTitle, userState.Prefs?.ReplaceEpisodeTitles);

                var shown = _dtoService.GetBaseItemDto(item, options, user);
                StripItem(shown, userState, cfg, userId, users, movieScope);
                SpoilerItemUpdateMerge.Restore(posted, stored, shown, keepBlankRoles: rolesStripped);

                // The editor may have loaded the title while it was still unwatched and been saved after it
                // was watched, so unless the post still carries values that strip hides (the editor showed the
                // real ones), the fields the strip no longer touches are also checked against what this
                // user's strip shows for the unwatched title.
                if (!sawRealValues)
                {
                    SpoilerItemUpdateMerge.Restore(posted, stored, unwatched, onlyWhereUnchangedIn: shown, keepBlankRoles: rolesStripped);
                }

                return true;
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-update:" + ex.GetType().FullName,
                    $"Spoiler Guard could not check a metadata save for hidden fields{(guarded ? "; the save was refused" : string.Empty)}. {ex.GetType().Name}: {ex.Message}");
                return !guarded;
            }
        }

        /// <summary>
        /// Puts the description or title back when the posted one is exactly the admin's Spoiler Guard placeholder.
        /// That text only comes from an editor that loaded the title while it was protected, so it is never
        /// real metadata, whatever the title's state is now.
        /// </summary>
        private static void KeepPlaceholders(BaseItemDto posted, BaseItem stored, PluginConfiguration cfg)
        {
            var placeholder = SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder);
            if (!string.IsNullOrEmpty(placeholder) && !string.IsNullOrEmpty(stored.Overview) && stored.Overview != placeholder
                && string.Equals(posted.Overview?.Trim(), placeholder, StringComparison.Ordinal))
            {
                posted.Overview = stored.Overview;
            }

            // An episode or season without numbers has the placeholder for a title too.
            if (!string.IsNullOrEmpty(placeholder) && !string.IsNullOrEmpty(stored.Name) && stored.Name != placeholder
                && string.Equals(posted.Name?.Trim(), placeholder, StringComparison.Ordinal))
            {
                posted.Name = stored.Name;
            }
        }

        /// <summary>
        /// The saved fields advanced mode may show on an episode in some category (next episode or current
        /// season) while hiding the rest, so the editor may have had their real values on a stripped load.
        /// </summary>
        private static HashSet<string> RevealableFields(BaseItemDto item, UserSpoilerBlur userState, PluginConfiguration cfg)
        {
            var fields = new HashSet<string>(StringComparer.Ordinal);
            if (!SpoilerNextUnwatchedService.RevealsByCategory(cfg, userState)
                || item.Type != Jellyfin.Data.Enums.BaseItemKind.Episode)
            {
                return fields;
            }

            foreach (var reveal in new[] { RevealFor(SpoilerEpisodeCategory.NextEpisode, cfg), RevealFor(SpoilerEpisodeCategory.CurrentSeason, cfg) })
            {
                if (reveal.Title) fields.UnionWith(SpoilerItemUpdateMerge.TitleFields);
                if (reveal.Overview) fields.Add(nameof(BaseItemDto.Overview));
                if (reveal.Ratings) fields.UnionWith(SpoilerItemUpdateMerge.RatingFields);
            }

            return fields;
        }
    }
}
