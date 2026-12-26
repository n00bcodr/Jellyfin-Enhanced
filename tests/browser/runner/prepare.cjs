// What the test processes would otherwise each work out again, made once per checkout and Playwright version (run.cjs runs
// this first): the started Firefox profile (firefox-profile.cjs) and Playwright's in-page script without comments and long
// names. Playwright sends that script, 300 KB, to every document a locator is used in; two thirds of the size is a
// third to a quarter less work for the browser each time.
const fs = require('node:fs');
const path = require('node:path');
const { internal } = require('./api.cjs');

const { version } = JSON.parse(fs.readFileSync(internal('playwright-core/package.json'), 'utf8'));
const source = internal('playwright-core/lib/generated/injectedScriptSource.js');
const small = path.resolve(__dirname, '../../../artifacts/browser', `playwright-injected-${version}.js`);

function minify() {
  const { code } = require('esbuild').transformSync(require(source).source, { minify: true, keepNames: true, legalComments: 'none' });
  const temp = `${small}.${process.pid}`;
  fs.mkdirSync(path.dirname(small), { recursive: true });
  fs.writeFileSync(temp, code);
  fs.renameSync(temp, small);
}

module.exports = {
  /** Before Playwright's server code loads: makes it send the small script. */
  useSmallScript() {
    if (!fs.existsSync(small)) return;
    require.cache[source] = Object.assign(new (require('node:module'))(source), { filename: source, loaded: true, exports: { source: fs.readFileSync(small, 'utf8') } });
  },
};
if (require.main === module) {
  if (!fs.existsSync(small)) minify();
  if (process.argv.includes('firefox')) require('./firefox-profile.cjs').prepare();
}
