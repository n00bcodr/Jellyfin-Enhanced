// What `npm run dev` (scripts/dev.mjs) decides: what is missing on a machine, what a changed file needs, what a page gets
// from the checkout, and that nothing in Docker is touched but what this checkout made. No Docker here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABEL, firstError, firstTrouble, mustBeJson, namesOf, sortOut, whatIsMissing, whatIsNeeded } from '../../scripts/dev/decide.mjs';
import { fromCheckout, takeTexts } from '../../scripts/dev/front.mjs';
import { Jellyfin, run } from '../../scripts/dev/jellyfin.mjs';
import { commands, counts, texts } from '../../scripts/dev/samples.mjs';
import { Tree } from '../../scripts/dev/tree.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), plugin = 'Jellyfin.Plugin.JellyfinEnhanced/';

test('each thing that is missing is named with the way to get it, and nothing else', () => {
  const ready = { node: '26.2.0', wantedNode: '>=22.12.0', packages: true, sdks: '8.0.400 [/a]\n10.0.100 [/a]\n', docker: { found: true, error: '', system: 'linux' } };
  const rows = [
    [{}, []],
    [{ node: '22.12.0' }, []],
    [{ node: '22.9.0' }, [/^Node 22\.12 or newer .* 22\.9\.0.*nodejs\.org/]],
    [{ packages: false }, [/npm ci/]],
    [{ sdks: '9.0.110 [/a]\n' }, [/\.NET SDK 10 .*https:/]],
    [{ sdks: '' }, [/\.NET SDK 10/]],
    [{ docker: { found: false, error: 'spawn docker ENOENT', system: '' } }, [/^Docker is missing.*https:/]],
    [{ docker: { found: true, error: 'permission denied while trying to connect', system: '' } }, [/usermod -aG docker/]],
    [{ docker: { found: true, error: 'Cannot connect to the Docker daemon', system: '' } }, [/does not answer: start Docker Desktop/]],
    [{ docker: { found: true, error: '', system: 'windows' } }, [/Linux containers/]],
    [{ node: '20.0.0', packages: false }, [/^Node/, /npm ci/]],
  ];
  for (const [facts, sentences] of rows) {
    const missing = whatIsMissing({ ...ready, ...facts });
    assert.equal(missing.length, sentences.length, `${JSON.stringify(facts)}: ${missing.join(' ')}`);
    sentences.forEach((sentence, at) => assert.match(missing[at], sentence));
  }
});

test('a changed file takes what brings it to the page, and no more', () => {
  const rows = [
    ['client', 'client/src/bootstrap/loader/entry.ts', 'client/src/features/bookmarks/library.css', 'client/html/admin-config/configPage.html', 'client/entries/shared.json'],
    ['page', `${plugin}js/core/ui-kit.js`, `${plugin}js/locales/en.json`, `${plugin}Configuration/jeAdmin.js`, `${plugin}Configuration/jeAdmin.css`, `${plugin}Configuration/admin/sections.css`,
      `${plugin}Configuration/admin/sections.js`, `${plugin}Configuration/configPage.html`, `${plugin}Configuration/mediaTagsPage.html`],
    // What the server reads too, or gives out itself.
    ['server', `${plugin}Logger.cs`, `${plugin}JellyfinEnhanced.csproj`, `${plugin}js/enhanced/admintags/sections/layout.js`,
      `${plugin}PluginPages/CalendarPage.html`, `${plugin}Assets/TagPresets/a.json`, 'images/mdblist-logos/imdb.png'],
    ['client server', `${plugin}js/component-groups.json`, `${plugin}js/tags/genre-icons.json`],
    ['', 'client/generated-manifest.json', 'client/html-maps/a.js.map', 'client/src/features/player/README.md', `${plugin}min/js/plugin.js`, `${plugin}old/js/plugin.js`, `${plugin}js/plugin.js.map`],
  ];
  const said = paths => Object.entries(whatIsNeeded(paths)).filter(([, needed]) => needed).map(([what]) => what).join(' ');
  for (const [needs, ...paths] of rows) for (const path of paths) assert.equal(said([path]), needs, path);
  assert.equal(said([`${plugin}js/locales/en.json`, `${plugin}Logger.cs`, 'client/src/a.ts']), 'client server page');
});

test('of a failed build the first error is told, without the folder and the project', () => {
  assert.equal(firstError('  Restore complete\n/a/b/X.cs(1,2): error CS0029: no [/a/b/P/P.csproj]\n/a/b/Y.cs(3,4): error CS1: x\n', '/a/b'), 'X.cs(1,2): error CS0029: no');
  assert.equal(firstError('C:\\a\\X.cs(1,2): error CS0029: no [C:\\a\\P.csproj::TargetFramework=net10.0]', 'C:\\a'), 'X.cs(1,2): error CS0029: no');
  assert.equal(firstError('client/src/a.ts(1,2): error TS2322: Type\n  more'), 'client/src/a.ts(1,2): error TS2322: Type');
  assert.equal(firstError('Build failed with 1 error:\nclient/src/a.ts:1:2: ERROR: Expected ";"'), 'client/src/a.ts:1:2: ERROR: Expected ";"');
  assert.equal(firstError(''), 'no reason was given');
  assert.equal(firstTrouble('[1:2:3] [INF] [7] Main: starts\n[1:2:4] [ERR] [7] App: Error registering plugin services\nSystem.InvalidOperationException: broken\n   at X\n[1:2:5] [ERR] [9] Later: more\n'), 'App: Error registering plugin services System.InvalidOperationException: broken');
  assert.equal(firstTrouble('[1:2:3] [INF] [7] Main: starts\n'), 'Its log names no error.');
});

/** A folder of its own for one test, and a way to write files into it. */
function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'je-dev-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return { path, write: (file, text) => { mkdirSync(dirname(join(path, file)), { recursive: true }); writeFileSync(join(path, file), text); } };
}

test('a mistake in a text file is told with its file and line', async t => {
  const { path, write } = folder(t), en = `${plugin}js/locales/en.json`;
  write(en, '{\n  "a": "1",\n  "b": "2"\n}\n');
  await mustBeJson(path, [en, 'client/src/a.ts', `${plugin}js/locales/gone.json`]);
  for (const [text, place] of [['{\n  "a": "1"\n  "b": "2"\n}\n', /en\.json:3:2: ERROR: Expected "," .*"\\"b\\""/], ['{\n  "a": "1",\n}\n', /en\.json(:\d+:\d+)?: ERROR: /], ['', /en\.json:1:0: ERROR: /]]) {
    write(en, text);
    const error = await mustBeJson(path, [en]).then(() => null, reason => firstError(reason.message, path));
    assert.match(error ?? 'nothing was said', place);
  }
});

test('while a text file has a mistake in it, a page gets the texts from before', t => {
  const { path, write } = folder(t), en = `${plugin}js/locales/en.json`, asked = () => fromCheckout(path, '/JellyfinEnhanced/locales/en.json')?.body.toString();
  write(en, '{"a":"first"}');
  takeTexts(path);                                                      // no page has asked yet
  write(en, '{"a":');
  assert.equal(asked(), '{"a":"first"}\n');
  write(en, '{"a":"second"}');
  assert.equal(asked(), '{"a":"second"}\n');
  write(en, '');
  assert.equal(asked(), '{"a":"second"}\n');
});

test('an edited generated file is told once with its source, and waits for the build that writes it again', () => {
  const edited = new Set(['js/a.js']), byHand = paths => paths.filter(path => edited.has(path)).map(path => ({ path, source: 'client/src/a.ts' }));
  const first = sortOut(['js/a.js', 'client/src/b.ts'], [], byHand);
  assert.deepEqual([first.changes, first.edits], [['client/src/b.ts'], ['js/a.js']]);
  assert.match(first.lines.join('\n'), /^js\/a\.js is generated from client\/src\/a\.ts: edit it there\. .*artifacts\/edited/);
  assert.deepEqual(sortOut(['client/src/b.ts'], first.edits, byHand), { changes: ['client/src/b.ts'], edits: ['js/a.js'], lines: [] });
  edited.clear();                                                       // the build wrote it again
  assert.deepEqual(sortOut(['js/a.js'], first.edits, byHand), { changes: ['js/a.js'], edits: [], lines: [] });
  const many = Array.from({ length: 9 }, (_, at) => `js/${at}.js`);     // a merge
  assert.deepEqual(sortOut(many, [], paths => paths.map(path => ({ path, source: 'x' }))).lines.slice(3), ['6 more generated files were changed by hand or by a merge.']);
});

/** Docker as far as it is asked here: `things` has the labels of what there is, by name. */
function docker(things) {
  const calls = [];
  return { calls, start: async (_, args) => {
    calls.push(args.join(' '));
    if (args[1] !== 'inspect') return { code: 0, stdout: '', stderr: '' };
    if (!(args[2] in things)) return { code: 1, stdout: '[]', stderr: `Error: No such ${args[0]}: ${args[2]}` };
    return { code: 0, stderr: '', stdout: JSON.stringify([args[0] === 'container' ? { Config: { Labels: things[args[2]] } } : { Labels: things[args[2]] }]) };
  } };
}

test('only the container and the volumes of this checkout are ever changed', async () => {
  const mine = namesOf('/home/a/JE'), other = namesOf('/home/b/JE');
  assert.notEqual(mine.container, other.container, 'two checkouts of one name');
  const own = { [LABEL]: mine.id }, names = [mine.container, ...Object.values(mine.volumes)];

  const all = docker(Object.fromEntries(names.map(name => [name, own])));
  const jellyfin = new Jellyfin('/home/a/JE', '/nowhere', undefined, all.start);
  await jellyfin.remove();
  await jellyfin.create();
  await jellyfin.leave();
  const changing = all.calls.filter(call => !/^\w+ inspect /.test(call));
  assert.ok(changing.length >= 7, changing.join('\n'));
  for (const call of changing) {
    assert.ok(names.some(name => call.split(/[ :]/).includes(name)), `names what it is for: ${call}`);
    assert.doesNotMatch(call, /prune|--all|--filter/);
  }
  const made = all.calls.find(call => call.startsWith('container create'));
  assert.match(made, new RegExp(`--label ${LABEL}=${mine.id} `));
  assert.deepEqual(made.match(/--publish \S+/g), ['--publish 127.0.0.1::8096'], 'reached from this machine only');

  // The same name without our label, of a person or of another checkout: it is not touched, and the start ends there.
  for (const labels of [null, {}, { [LABEL]: other.id }]) {
    for (const name of [mine.container, mine.volumes.config]) {
      const foreign = docker({ [name]: labels });
      const wanted = new Jellyfin('/home/a/JE', '/nowhere', undefined, foreign.start);
      await assert.rejects(wanted.create(), /did not make, so it is left alone/);
      await assert.rejects(wanted.remove(), /did not make, so it is left alone/);
      await wanted.leave();
      assert.deepEqual(foreign.calls.filter(call => !/^\w+ inspect /.test(call) && call.split(/[ :]/).includes(name)), []);
    }
  }
});

test('what is in a server is thrown away only when Docker says that its first start did not end', async () => {
  const state = async answer => {
    const jellyfin = new Jellyfin('/home/a/JE', '/nowhere', undefined, async () => ({ stdout: '', stderr: '', ...answer }));
    jellyfin.ask = async () => ({ StartupWizardCompleted: true });
    return jellyfin.state();
  };
  assert.equal(await state({ code: 0 }), 'done');
  assert.equal(await state({ code: 1 }), 'half');
  await assert.rejects(state({ code: 1, stderr: 'Error response from daemon: container x is not running' }), /docker exec: Error response from daemon/);
  await assert.rejects(state({ code: 126, stdout: 'OCI runtime exec failed: exec failed: too many open files' }), /docker exec: OCI runtime exec failed/);
  await assert.rejects(state({ code: 'SIGKILL' }), /docker exec/);
  assert.equal((await run(process.execPath, ['-e', 'process.kill(process.pid, "SIGKILL")'])).code, process.platform === 'win32' ? 1 : 'SIGKILL');
});

test('no other website can sign in to the server, and one that does not answer takes no files', async () => {
  const jellyfin = new Jellyfin('/home/a/JE', '/nowhere', undefined, async () => ({ code: 0, stdout: '', stderr: '' })), sent = {};
  const answers = { '/Startup/User': {}, '/Users/AuthenticateByName': { AccessToken: 'x', User: { Id: '1' } }, '/Items/Counts': { MovieCount: counts.Movie, EpisodeCount: counts.Episode }, '/ScheduledTasks': [{ Key: 'RefreshLibrary', State: 'Idle', LastExecutionResult: {} }], '/System/Configuration': { CorsHosts: ['*'], ServerName: 'kept' } };
  jellyfin.ask = async (address, { body } = {}) => { if (body) sent[address] = body; return answers[address] ?? { Id: '1' }; };
  await jellyfin.setUp();
  assert.deepEqual(sent['/System/Configuration'], { CorsHosts: ['http://nobody.invalid'], ServerName: 'kept' });
  jellyfin.ask = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal(await jellyfin.takesFiles(), false);
  jellyfin.ask = async () => '<script plugin="Jellyfin Enhanced" defer dev="true" src="x"></script>';
  assert.equal(await jellyfin.takesFiles(), true);
});

test('a page gets scripts, styles and texts from the checkout, and nothing beside them', t => {
  const text = address => fromCheckout(root, address)?.body.toString() ?? null, file = path => readFileSync(join(root, plugin, path), 'utf8');
  assert.ok(text('/JellyfinEnhanced/script').includes(file('js/plugin.js')));
  assert.equal(text('/JellyfinEnhanced/js/core/ui-kit.js'), `${file('js/core/ui-kit.js')}\n`);
  assert.equal(text('/JellyfinEnhanced/locales/de-AT.json'), `${file('js/locales/de.json')}\n`, 'a region without a file of its own');
  const admin = text('/JellyfinEnhanced/Configuration/jeAdmin.js');
  for (const part of ['jeAdmin.js', 'admin/per-user.js', 'admin/sections.js']) assert.ok(admin.includes(file(`Configuration/${part}`)), part);
  for (const [address, page] of [['/web/ConfigurationPage?name=Jellyfin%20Enhanced', 'configPage'], ['/web/configurationpage?v=1&name=jellyfin+enhanced', 'configPage'], ['/web/ConfigurationPage?name=JellyfinEnhancedMediaTags', 'mediaTagsPage']]) {
    assert.equal(text(address), `${file(`Configuration/${page}.html`)}\n`, address);
    assert.match(fromCheckout(root, address).type, /^text\/html/);
  }
  assert.equal(fromCheckout(folder(t).path, '/JellyfinEnhanced/script'), null, 'a script that is not there is no end of the front');
  for (const old of ['script?v=1&old=1', 'js/enhanced/config.js?v=1&old=1']) assert.equal(fromCheckout(root, `/JellyfinEnhanced/${old}`), null, 'an old copy is in the plugin alone');
  for (const address of ['/web/ConfigurationPage?name=Playback%20Reporting', '/web/ConfigurationPage', '/JellyfinEnhanced/js/../Logger.cs', '/JellyfinEnhanced/js/%2e%2e/Logger.cs', '/JellyfinEnhanced/js/component-scripts.json', '/JellyfinEnhanced/js/none.js', '/JellyfinEnhanced/bootstrap', '/JellyfinEnhanced/bundle.js', '/web/index.html', '/']) {
    assert.equal(text(address), null, address);
  }
});

test('a look names what is new, changed, replaced or gone since the last one', t => {
  const { path: here, write } = folder(t);
  write('src/a.ts', '1'); write('src/deep/b.ts', '1'); write('src/gone.ts', '1'); write('other/c.ts', '1');
  const tree = new Tree(here, ['src', 'not-there']);
  assert.deepEqual(tree.look(), []);
  write('src/a.ts', '22'); write('src/new/d.ts', '1'); write('src/obj/built.dll', '1'); write('other/c.ts', '22'); rmSync(join(here, 'src/gone.ts'));
  write('src/deep/b.tmp', '333'); renameSync(join(here, 'src/deep/b.tmp'), join(here, 'src/deep/b.ts'));   // how many editors save
  assert.deepEqual(tree.look().sort(), ['src/a.ts', 'src/deep/b.ts', 'src/gone.ts', 'src/new/d.ts']);
  assert.deepEqual(tree.look(), []);
});

test('the samples: a film or episode each, a text with an id for each, and a series of two seasons', () => {
  const files = commands().map(command => command.at(-1)), videos = files.filter(file => file.endsWith('.mp4')), written = texts();
  assert.equal(new Set(files).size, files.length);
  assert.equal(videos.length, counts.Movie + counts.Episode);
  for (const video of videos) assert.match(written.get(video.replace('/media/', '').replace('.mp4', '.nfo')) ?? '', /<uniqueid type="tmdb" default="true">\d+</, video);
  assert.ok(videos.some(video => /Season 02/.test(video)));
  for (const used of commands().flat().filter(word => word.startsWith('/media/.subtitles/'))) assert.ok(written.has(used.replace('/media/', '')), used);
});

test('the dev container and the guide have the versions that the project is built and checked with', () => {
  const read = path => readFileSync(join(root, path), 'utf8'), container = JSON.parse(read('.devcontainer/devcontainer.json')), guide = read('CONTRIBUTING.md');
  const [, dotnet] = /<TargetFramework>net([\d.]+)</.exec(read(`${plugin}JellyfinEnhanced.csproj`));
  const [, node] = /# Matches the ICU version[^\n]*\n\s*node-version: '([\d.]+)'/.exec(read('.github/workflows/regression.yml'));   // the poster tables need exactly this one
  assert.match(container.image, new RegExp(`/dotnet:\\d+-${dotnet}-`));
  assert.equal(container.features['ghcr.io/devcontainers/features/node:2'].version, node);
  assert.deepEqual([guide.includes(`dotnet-sdk-${dotnet} `), guide.includes(`nvm install --default ${node} `)], [true, true]);
  assert.deepEqual(container.forwardPorts, [Number(/const PORT = (\d+)/.exec(read('scripts/dev.mjs'))[1])]);
});
