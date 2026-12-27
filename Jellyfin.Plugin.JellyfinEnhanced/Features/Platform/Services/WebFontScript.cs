namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// The page's half of <see cref="WebFontSheet"/>, in the page itself: it has to be there before Jellyfin asks for its font sheet, and
    /// asking for the small one and completing it must never come apart. It has Jellyfin's bundler ask for the small one. An empty font stands
    /// in it for the Chinese, Japanese and Korean ones; the browser loads that font for the first such letter, and then this brings Jellyfin's
    /// own sheet. Where any part of it is not as expected, Jellyfin loads its own as ever. In the JavaScript of old televisions.
    ///
    /// <list type="bullet">
    /// <item>Whoever reads one of these languages needs all of it at once, and so does a browser that does not say what it draws.</item>
    /// <item><c>look</c> is asked again whenever a font is wanted and when all are there: Chromium makes new objects of all fonts when a sheet in
    /// the page changes, and <c>loading</c> says nothing about a font that is wanted while another is on its way.</item>
    /// <item>For a sign it is enough to bring the rules of the signs (<c>sign</c>), behind all other sheets, where Chromium keeps the fonts it has.
    /// When they do not come, Jellyfin's own sheet does.</item>
    /// <item>Jellyfin's own goes right behind the small one: what a theme or a person has set after it still counts.</item>
    /// <item>When it does not come it is asked for again, for two minutes, and after that when the page draws with another font. If Jellyfin was
    /// updated while the page was open, a new page has the new name.</item>
    /// <item><c>came</c> hears of a small sheet that failed before Jellyfin takes it out of the page.</item>
    /// </list>
    /// </summary>
    internal static class WebFontScript
    {
        /// <param name="name">The file name of Jellyfin's sheet (<see cref="WebFontSheet.Name"/>).</param>
        internal static string For(string name) => $"<script fonts=\"{name}\">{Script}</script>\n";

        private const string Script = """
            (function () {
                var fonts = document.fonts, head = document.head, name = document.querySelector('script[fonts]').getAttribute('fonts'), wait = 500, slim, signs, whole, failed;
                if (!fonts || /\b(zh|ja|ko)\b/.test(navigator.languages)) return;
                function bring() {
                    if (whole || !slim) return;
                    var link = whole = slim.cloneNode();
                    link.href = link.href.replace(/[^/]*$/, name);
                    link.onload = link.onerror = function () {
                        if (link.sheet && link.sheet.cssRules.length) return;
                        failed = link;
                        whole = null;
                        function again() { if (wait < 6e4) setTimeout(bring, wait *= 2); }
                        fetch('').then(function (page) { return page.text(); }).then(function (page) {
                            var now = / fonts="(.+?)"/.exec(page);
                            if (now && now[1] !== name) { name = now[1]; wait = 500; }
                        }).then(again, again);
                    };
                    if (failed) failed.parentNode.replaceChild(link, failed);
                    else slim.parentNode.insertBefore(link, slim.nextSibling);
                }
                function sign() {
                    if (signs || whole) return;
                    signs = slim.cloneNode();
                    signs.href = slim.href.replace(/slim$/, 'signs');
                    signs.onload = signs.onerror = function () { if (!signs.sheet || !signs.sheet.cssRules.length) bring(); };
                    head.appendChild(signs);
                }
                function look() {
                    if (slim && !whole) fonts.forEach(function (face) {
                        var brings = /Noto Sans ./.test(face.family) ? bring : !signs && /JE Signs/.test(face.family) && sign;
                        if (brings) face.loaded.then(brings, brings);
                    });
                }
                function came(event) {
                    if (!/\?je-slim$/.test(event.target.href)) return;
                    slim = event.target;
                    if (event.type === 'load') look();
                    else bring();
                }
                head.addEventListener('load', came, true);
                head.addEventListener('error', came, true);
                fonts.addEventListener('loading', look);
                fonts.addEventListener('loadingdone', look);
                (window.webpackChunk = window.webpackChunk || []).push([['je-fonts'], {}, function (modules) {
                    var file = modules.miniCssF;
                    if (file) modules.miniCssF = function (part) { var sheet = file(part); return sheet === name ? sheet + '?je-slim' : sheet; };
                }]);
            })();
            """;
    }
}
