// The plugin's scripts as the fixture server serves them to the tag specs: any list of them as one script,
// /tests/browser/scripts/core/ui-kit.js,core/tag-layout.js. A page that has them sent by the test (as an argument of
// page.evaluate) pays for 700 KB of text through the browser's debugging protocol every time, and compiles them anew;
// from a URL the browser keeps both the text and the compiled code from one test to the next.
const { readFileSync } = require('node:fs');
const { brotliDecompressSync } = require('node:zlib');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../Jellyfin.Plugin.JellyfinEnhanced/js');
const PREFIX = '/tests/browser/scripts/';
/** An empty page of the fixture server's origin (fixture.html runs scripts of its own), with a phone's viewport as Jellyfin's pages have. */
const BLANK = '/tests/browser/helpers/blank.html';
/** What about:blank is, no doctype and no viewport, on the fixture server's origin. */
const NOTHING = PREFIX;

/** What is no script of the plugin's: put into window.jeSources as text. The English strings (JSON), the subset icon font, the posters' bold Noto Sans and the fixtures' Liberation Sans, regular and bold (data URLs). */
const fixtureFont = (name) => () => `data:font/ttf;base64,${readFileSync(path.join(__dirname, `../fonts/LiberationSans-${name}.ttf`)).toString('base64')}`;
const TEXTS = {
  english: () => JSON.stringify(JSON.parse(readFileSync(path.join(root, 'locales/en.json'), 'utf8'))),
  icons: () => `data:font/woff2;base64,${readFileSync(path.join(root, 'fonts/materialsymbolsoutlined-subset.woff2')).toString('base64')}`,
  noto: () => `data:font/ttf;base64,${brotliDecompressSync(readFileSync(path.join(root, '../Assets/PosterTags/fonts/NotoSans-Bold.ttf.br'))).toString('base64')}`,
  regular: fixtureFont('Regular'),
  bold: fixtureFont('Bold'),
};

/** What production has from other scripts, compiled from source: the loader's own functions (as window.jeSources.loader), and for features loaded without core/ui-kit.js and the scripts that provide the shared modules, featureContext and those modules. */
const BUILT = {
  loader: () => `(window.jeSources ??= Object.create(null)).loader = ${require('./loader-source.cjs').loaderSource()};\n`,
  context: () => require('../../frontend/helpers/feature-context.cjs').featureContextInstaller(),
  shared: () => require('../../frontend/helpers/feature-context.cjs').sharedModulesInstaller(),
};

const sources = new Map();
/** One entry of a list as script text (every built script is a function of its own, so they can follow each other). */
function source(name) {
  let text = sources.get(name);
  if (text === undefined) {
    if (Object.hasOwn(TEXTS, name)) text = `(window.jeSources ??= Object.create(null)).${name} = ${JSON.stringify(TEXTS[name]())};\n`;
    else if (Object.hasOwn(BUILT, name)) text = BUILT[name]();
    else {
      const file = path.join(root, name);
      if (!file.startsWith(root + path.sep) || path.extname(file) !== '.js') throw new Error(`no script of the plugin's: ${name}`);
      text = `// ${name}\n${readFileSync(file, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '')}\n;\n`;
    }
    sources.set(name, text);
  }
  return text;
}

const urlOf = (names) => PREFIX + names.join(',');
/** The script behind such a URL's path. */
const scriptOf = (pathname) => pathname.slice(PREFIX.length).split(',').map(source).join('');

module.exports = { BLANK, NOTHING, PREFIX, root, source, urlOf, scriptOf };
