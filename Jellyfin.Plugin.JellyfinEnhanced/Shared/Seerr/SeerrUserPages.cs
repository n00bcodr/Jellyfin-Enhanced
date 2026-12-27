using System;
using System.Text.Json;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The way through the user list of one Seerr address (<c>GET /api/v1/user</c>), page by page to the end Seerr states. Every
    /// reader of that list goes through here, so none takes the first thousand users for all of them.
    /// </summary>
    internal static class SeerrUserPages
    {
        internal const int PageSize = 1000;

        // 100,000 users: an address that answers full pages for ever is not read for ever.
        private const int MaxPages = 100;

        /// <summary>What a reader made of one page.</summary>
        /// <param name="Rows">How many users the page has.</param>
        /// <param name="Total">How many users Seerr says it has, when it says so.</param>
        /// <param name="Found">The reader has what it looked for, so the other pages are not needed.</param>
        /// <param name="Error">Why the page could not be read.</param>
        internal readonly record struct Page(int Rows, int? Total, bool Found = false, SeerrError? Error = null);

        /// <summary>Reads pages until one has what the reader looks for, or the list ends.</summary>
        /// <param name="address">The address, as <see cref="SeerrAddresses.Parse"/> gives it.</param>
        /// <param name="readPage">Reads the page at the given URL. What it throws ends the read.</param>
        /// <returns>Null when the reader found it or saw the whole list, else why the rest of the list is not known.</returns>
        internal static async Task<SeerrError?> ReadAsync(string address, Func<string, Task<Page>> readPage)
        {
            var list = $"{address}/api/v1/user?take={PageSize}";
            var read = 0;
            for (var pages = 0; pages < MaxPages; pages++)
            {
                var page = await readPage(read == 0 ? list : $"{list}&skip={read}").ConfigureAwait(false);
                if (page.Error != null || page.Found) return page.Error;
                read += page.Rows;
                if (page.Total is { } total ? read >= total : page.Rows < PageSize) return null;
                if (page.Rows == 0) break;
            }

            return new SeerrError { Code = SeerrErrorCode.ParseError, Url = list, Message = $"The user list at {address} does not end where Seerr says it does; {read} users were read." };
        }

        /// <summary>How many users Seerr says it has, from the <c>pageInfo</c> of a page, or null.</summary>
        internal static int? Total(JsonElement? pageInfo)
            => pageInfo is { ValueKind: JsonValueKind.Object } info && info.TryGetProperty("results", out var count)
                && count.ValueKind == JsonValueKind.Number && count.TryGetInt32(out var total) ? total : null;
    }
}
