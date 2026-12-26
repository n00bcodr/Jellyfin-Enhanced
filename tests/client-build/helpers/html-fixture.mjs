// The small HTML projects of html-build.test.mjs and html-policy.test.mjs.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { fixtureConfig, fixtureGlobals } from './fixture-config.mjs';

export const plugin = 'Jellyfin.Plugin.JellyfinEnhanced';
export const outputPath = 'PluginPages/Page.html';
export const defaultTemplate = '<div id="host"></div>\n<!-- JE_TYPED_SCRIPT:main -->\n<p>after</p>\n';

/** Tiny isolated projects run the real TypeScript, esbuild and jsdom paths. */
export function fixture(t, { template = defaultTemplate, source = 'document.title = "typed page";\n', scripts = { main: 'client/src/page.ts' } } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'je-html-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  mkdirSync(join(root, 'client/entries'), { recursive: true });
  put('client/tsconfig.json', fixtureConfig());
  put('client/src/fixture-globals.d.ts', fixtureGlobals);
  put(`${plugin}/JellyfinEnhanced.csproj`, `<Project><ItemGroup>
    <None Remove="PluginPages\\Page.html"/><EmbeddedResource Include="PluginPages\\Page.html"/>
    <EmbeddedResource Include="PluginPages\\Other.html"/>
  </ItemGroup></Project>`);
  put('client/src/page.ts', source);
  put('client/html/pages/page.html', template);
  const manifest = value => put('client/html-entries/pages.json', typeof value === 'string' ? value : JSON.stringify(value));
  manifest({ [outputPath]: { template: 'client/html/pages/page.html', scripts } });
  return {
    root,
    put,
    manifest,
    template: path => put('client/html/pages/page.html', path),
    output: join(root, plugin, outputPath),
    read: () => readFileSync(join(root, plugin, outputPath), 'utf8'),
    /** The source map of a script of the page. */
    map: (name = 'main') => JSON.parse(readFileSync(join(root, `client/html-maps/${outputPath}.${name}.js.map`), 'utf8')),
    ledger: () => JSON.parse(readFileSync(join(root, 'client/generated-manifest.json'), 'utf8')),
  };
}

/**
 * jellyfin-web's translateHtml and parseHtml, copied from the 12.4 bundle's source. These are
 * the only steps between the fetched page and the DOM. Missing keys return the key itself.
 */
export function translateHtml(html) {
  let startIndex = html.indexOf('${');
  if (startIndex === -1) return html;
  startIndex += 2;
  const endIndex = html.indexOf('}', startIndex);
  if (endIndex === -1) return html;
  const key = html.substring(startIndex, endIndex);
  return translateHtml(html.replace('${' + key + '}', key));
}
function parseHtml(html, window) {
  const unwrapped = html.replaceAll('<!--<script', '<script').replaceAll('</script>-->', '</script>');
  const wrapper = window.document.createElement('div');
  wrapper.innerHTML = unwrapped;
  return wrapper;
}

// Only creates detached elements, so the tests can share it.
const parser = new JSDOM('').window;
/** Parses a generated page the way Jellyfin does and returns each script element's text. */
export function scriptTexts(html) {
  return [...parseHtml(translateHtml(html), parser).querySelectorAll('script')].map(script => script.textContent);
}
