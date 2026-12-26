using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests;

/// <summary>
/// What a browser writes down of the answers to one of JE's pages, for the first frame of its next visit, through the store's own
/// code (client/src/core/kept-pages.ts). It is on a disk others may read, so nothing internal may be in it.
/// </summary>
internal static class KeptAnswers
{
    /// <summary>The body of an answer, as it goes to the browser.</summary>
    public static JsonElement Body(IActionResult answer) => answer is ContentResult { Content: { } json }
        ? JsonSerializer.Deserialize<JsonElement>(json)
        : JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(answer).Value);

    /// <summary>Fails when one of the words (lower case) is written down, or <paramref name="shown"/>, which the page shows, is not.</summary>
    public static Task HoldNoneOf(string[] marked, string shown, params JsonElement[] answers)
        => NodeScenarios.Run("tests/frontend/contracts/check-kept-answers.mjs", marked, JsonSerializer.Serialize(new { shown, answers }));
}
