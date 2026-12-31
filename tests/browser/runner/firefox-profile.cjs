// A Firefox profile that has been started once. Playwright gives every Firefox a new, empty profile, so each one compiles
// the browser's own scripts and installs its built-in add-ons again: 40 % of a start. This keeps the results of that first
// start (script caches and the add-on list; no site data, history or settings of a test) in
// artifacts/browser/firefox-profile and every test Firefox begins with a copy. Delete the folder at any time.
const fs = require('node:fs');
const path = require('node:path');
const { internal } = require('./api.cjs');

const root = path.resolve(__dirname, '../../..');
// The window around the page is laid out and painted on every frame while something in it moves, which costs more than
// most pages under test; it is never looked at. Neither is the page's picture in that window (a screenshot is drawn from
// the page itself), so it is not put together there. Together that is an eighth of Firefox's work. Pages are not
// affected: these rules and settings reach only the browser's own window, its history, favicon and add-on features, and
// the toolbar keeps its height, so the page keeps its place on the screen. The built-in add-ons run in the main process;
// by default they start another one for their background pages.
const CHROME = `#navigator-toolbox { content-visibility: hidden !important; height: 86px !important; }
.browserStack browser { opacity: 0 !important; }
* { animation: none !important; transition: none !important; }
`;
const PREFS = {
  'extensions.webextensions.remote': false,
  'toolkit.legacyUserProfileCustomizations.stylesheets': true,
  'browser.urlbar.formatting.enabled': false, 'browser.chrome.site_icons': false, 'browser.newtabpage.enabled': false,
  'browser.sessionstore.interval': 3600000, 'browser.translations.enable': false, 'places.history.enabled': false,
  'reader.parse-on-load.enabled': false, 'accessibility.force_disabled': 1,
  'extensions.webcompat.enable_shims': false, 'extensions.webcompat.perform_injections': false,
  'extensions.pictureinpicture.enable_picture_in_picture_overrides': false, 'media.videocontrols.picture-in-picture.enabled': false,
  'media.hardware-video-decoding.enabled': false,
  'dom.ipc.processPrelaunch.enabled': false, 'dom.ipc.processCount': 1, 'browser.tabs.remote.warmup.enabled': false,
  'network.prefetch-next': false, 'network.dns.disablePrefetch': true, 'browser.places.speculativeConnect.enabled': false,
  // Firefox takes 200 writes to the history (and moves of the address) from a page in 10 seconds and refuses the next one:
  // "The operation is insecure". Here the tests of a slot share a page, and quick ones used that up for each other. Off, as
  // Playwright has it in Chromium (--disable-ipc-flooding-protection). It hides nothing of JE's: with a page for each test
  // and 40 instead of 200 the whole suite passed (28 December 2026).
  'dom.navigation.navigationRateLimit.count': 0,
};
const KEEP = ['compatibility.ini', 'extensions.json', 'addonStartup.json.lz4', 'startupCache'];
const KEEP_PREFS = /"extensions\.(last|databaseSchema|webextensions\.uuids|pendingOperations|signatureCheckpoint|colorway|blocklist\.pingCount)/;

const revision = JSON.parse(fs.readFileSync(internal('playwright-core/browsers.json'), 'utf8')).browsers.find(b => b.name === 'firefox').revision;
const profile = path.join(root, 'artifacts/browser/firefox-profile', revision);

const settings = dir => {
  fs.writeFileSync(path.join(dir, 'user.js'), Object.entries(PREFS).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(''));
  fs.mkdirSync(path.join(dir, 'chrome'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'chrome/userChrome.css'), CHROME);
};

/** Fills the empty profile folder Playwright made for a Firefox about to start. */
function fill(dir) {
  if (fs.existsSync(profile)) fs.cpSync(profile, dir, { recursive: true });
  settings(dir);
}

/** Starts Firefox once and keeps what it cached, unless that is there already. */
async function prepare() {
  if (fs.existsSync(profile)) return;
  const temp = `${profile}.${process.pid}`;
  fs.mkdirSync(temp, { recursive: true });
  settings(temp);
  const { firefox } = require(internal('playwright-core/index.js'));
  const context = await firefox.launchPersistentContext(temp);
  await (context.pages()[0] || await context.newPage()).setContent('<p>warm</p>');
  await context.close();
  const prefs = fs.readFileSync(path.join(temp, 'prefs.js'), 'utf8').split('\n').filter(line => KEEP_PREFS.test(line));
  for (const entry of fs.readdirSync(temp)) if (!KEEP.includes(entry)) fs.rmSync(path.join(temp, entry), { recursive: true, force: true });
  fs.writeFileSync(path.join(temp, 'prefs.js'), prefs.join('\n') + '\n');
  try { fs.renameSync(temp, profile); } catch { fs.rmSync(temp, { recursive: true, force: true }); }    // another run was first
}

module.exports = { fill, prepare };
