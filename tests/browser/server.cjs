// Local static fixture server. No Jellyfin host or external service is impersonated. tests/browser/run.cjs runs it in
// its own process; `npx playwright test` starts it with `node tests/browser/server.cjs`.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const { NOTHING, PREFIX, scriptOf } = require('./helpers/tag-scripts.cjs');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };

/** fixture.html with its scripts in the page itself: most tests open it, and a request costs a browser more than running a script. */
function fixture() {
  const read = url => (url === '/tests/browser/shared-modules.js' ? require('../frontend/helpers/feature-context.cjs').sharedModulesInstaller() : fs.readFileSync(path.join(root, url), 'utf8'));
  return fs.readFileSync(path.join(__dirname, 'fixture.html'), 'utf8')
    .replace(/<script src="([^"]+)"><\/script>/g, (_, url) => `<script>${read(url).replace(/<\/(?=script)/gi, '<\\/').replace(/^\/\/# sourceMappingURL=.*$/m, '')}\n//# sourceURL=${url}\n</script>`);
}

/** The administrator's configuration page and its assets, which the plugin's server puts together of Configuration/ and Configuration/admin/ (see jeAdmin.js). */
const ADMIN = '/tests/browser/admin/';
function adminFile(name) {
  const dir = path.join(root, 'Jellyfin.Plugin.JellyfinEnhanced/Configuration'), ext = path.extname(name);
  const read = file => fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\/\/# sourceMappingURL=.*$/gm, '');
  const parts = name.startsWith('jeAdmin.') ? fs.readdirSync(path.join(dir, 'admin')).filter(file => file.endsWith(ext)).sort().map(file => read(`admin/${file}`)) : [];
  return Buffer.from([read(name), ...parts].join('\n'));
}

function createServer() {
  let page;
  const streams = new Map();
  const files = new Map();    // the tree does not change during a run, and most tests ask for the same few files
  return http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(parsed.pathname);
    // Deliberately unfinished HTTP bodies let browser tests exercise cancellation
    // after headers, a boundary that route.fulfill and resolved JSON mocks miss.
    if (pathname === '/tests/browser/stream-status') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(streams.get(parsed.searchParams.get('id')) || null));
      return;
    }
    if (pathname === '/tests/browser/stream') {
      const id = parsed.searchParams.get('id');
      const state = { closed: false, completed: false };
      streams.set(id, state);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.write('{"pending":');
      const timer = setTimeout(() => { state.completed = true; res.end('false}'); }, 60000);
      res.once('close', () => { clearTimeout(timer); state.closed = true; });
      return;
    }
    // The tree does not change during a run, so a browser may keep every file of it from one test to the next. All else
    // that is answered here is not to be kept: the runner clears a browser's cache only after requests to other hosts.
    const send = (type, data) => {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'max-age=86400, immutable' });
      res.end(data);
    };
    const refuse = status => { res.writeHead(status, { 'Cache-Control': 'no-store' }).end(); };
    // canopy K1b: what the bundle's earlier scripts publish on JE.core.sharedModules (client/shared-modules.json), for
    // pages that load a script without its provider (fixture.html, specs that build on it). Compiled from source.
    if (pathname === '/tests/browser/shared-modules.js') {
      send('text/javascript', require('../frontend/helpers/feature-context.cjs').sharedModulesInstaller());
      return;
    }
    // Several of the plugin's scripts as one (helpers/tag-scripts.cjs).
    if (pathname === NOTHING) { send('text/html; charset=utf-8', '<html><head></head><body></body></html>'); return; }
    if (pathname.startsWith(PREFIX)) {
      try { if (!files.has(pathname)) files.set(pathname, Buffer.from(scriptOf(pathname))); } catch { refuse(404); return; }
      send('text/javascript; charset=utf-8', files.get(pathname));
      return;
    }
    if (['jeAdmin.js', 'jeAdmin.css', 'configPage.html'].some(name => pathname === ADMIN + name)) {
      if (!files.has(pathname)) files.set(pathname, adminFile(path.basename(pathname)));
      send(types[path.extname(pathname)] || 'text/html; charset=utf-8', files.get(pathname));
      return;
    }
    if (pathname === '/') { send('text/html', page ??= fixture()); return; }
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep)) { refuse(403); return; }
    if (files.has(file)) { send(types[path.extname(file)] || 'text/html', files.get(file)); return; }
    fs.readFile(file, (error, data) => {
      if (error) { refuse(404); return; }
      files.set(file, data);
      send(types[path.extname(file)] || 'text/html', data);
    });
  });
}

module.exports = { createServer };
if (require.main === module) createServer().listen(Number(process.env.JE_BROWSER_PORT || 4179), '127.0.0.1');
