#!/usr/bin/env node
// A throwaway Jellyfin with the plugin of this checkout in it, and with every file that is saved here:
//
//   npm run dev                  starts it (Ctrl+C stops it; what is in it stays for the next start)
//   npm run dev -- --reset       throws away what is in it and starts afresh, with the newest Jellyfin 12
//   npm run dev -- --remove      throws it away and does not start
//   npm run dev -- --port 9000   at this address and no other
//
// It needs Docker, the .NET SDK 10 and "npm ci"; it says what is missing. Everything it writes is in artifacts/dev/, in the
// container and volumes of this checkout (scripts/dev/jellyfin.mjs), and in the generated files that "npm run client:build" writes.
// Several checkouts can run side by side. More: CONTRIBUTING.md.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { firstError, mustBeJson, sortOut, whatIsMissing, whatIsNeeded } from './dev/decide.mjs';
import { WHO, makeFront, takeTexts } from './dev/front.mjs';
import { IMAGE, Jellyfin, PEOPLE, run } from './dev/jellyfin.mjs';
import { Tree } from './dev/tree.mjs';

const root = realpathSync(fileURLToPath(new URL('..', import.meta.url))), work = join(root, 'artifacts/dev');
const PORT = 8960;                                                      // the first one tried; .devcontainer/devcontainer.json forwards it
const say = text => console.log(text);
const fail = text => { console.error(text); process.exit(1); };
const seconds = since => `${((Date.now() - since) / 1000).toFixed(1)} s`;

let options;
try { options = parseArgs({ options: { reset: { type: 'boolean' }, remove: { type: 'boolean' }, port: { type: 'string' }, help: { type: 'boolean' } } }).values; }
catch (error) { fail(`${error.message}\nSee npm run dev -- --help.`); }
if (options.help) { say(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 11).map(line => line.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
if (options.port !== undefined && !(Number(options.port) > 0 && Number(options.port) < 65536)) fail('--port needs a number from 1 to 65535.');
// "npm run dev --reset": npm takes the word for itself and only tells us so.
for (const name of ['reset', 'remove']) options[name] ??= process.env[`npm_config_${name}`] === 'true';

// ------------------------------------------------------------------------------------------------- what is here
const [sdks, engine] = await Promise.all([run('dotnet', ['--list-sdks']), run('docker', ['version', '--format', '{{.Server.Os}}'])]);
const missing = whatIsMissing({
  node: process.versions.node, wantedNode: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines.node,
  packages: existsSync(join(root, 'node_modules/esbuild')), sdks: sdks.stdout,
  docker: { found: engine.code !== 'ENOENT', error: engine.code ? engine.stderr || 'no answer' : '', system: engine.stdout.trim() },
});
if (missing.length) fail(missing.join('\n'));

const stopping = new AbortController();
const jellyfin = new Jellyfin(root, work, stopping.signal);

// The front stands before everything else: it holds the address, and a second start in this checkout finds it there.
const front = makeFront({ root, id: jellyfin.id, upstream: () => jellyfin.port });
const listen = port => new Promise((done, failed) => {
  front.once('error', failed).listen(port, '127.0.0.1', () => { front.removeListener('error', failed); done(front.address().port); });
});
mkdirSync(work, { recursive: true });
const kept = join(work, 'port'), last = existsSync(kept) ? Number(readFileSync(kept, 'utf8')) : 0;
const running = last && await fetch(`http://127.0.0.1:${last}${WHO}`, { signal: AbortSignal.timeout(2000) }).then(answer => answer.text(), () => '');
if (running === jellyfin.id) fail(`It runs already, for this checkout: http://127.0.0.1:${last}. Stop that one first (Ctrl+C where it was started).`);

if (options.remove) {
  await jellyfin.remove().catch(error => fail(error.message));
  say('Removed: the container and the volumes of this checkout.');
  process.exit(0);
}
let port;
for (const wanted of options.port ? [Number(options.port)] : [last, ...Array.from({ length: 50 }, (_, more) => PORT + more), 0]) {
  if (wanted === 0 && wanted === last) continue;
  try { port = await listen(wanted); break; }
  catch (error) { if (options.port) fail(error.code === 'EADDRINUSE' ? `Port ${wanted} is taken by another program. Name another one, or leave --port out.` : error.message); }
}
writeFileSync(kept, String(port));

// ------------------------------------------------------------------------------------------------- its end
let left;
/** Ends everything, once: what is under way, the front and the container. */
const leave = code => left ??= (async () => {
  stopping.abort();
  tree?.close();
  front.close();
  front.closeAllConnections();
  await jellyfin.leave();
  process.exit(code);
})();
let tree;
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});   // the terminal was closed
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(signal, () => { if (!left) say('\nStopping Jellyfin. What is in it stays for the next start.'); leave(0); });
}
process.on('uncaughtException', error => { console.error(error); leave(1); });   // a mistake in this script leaves no container behind

// ------------------------------------------------------------------------------------------------- the steps
const { buildClient, changedByHand, whatWasKept } = await import('./client-build.mjs');   // kept in this process, which makes the second build twice as fast
const PROJECT = 'Jellyfin.Plugin.JellyfinEnhanced/JellyfinEnhanced.csproj', DLL = join(work, 'build/bin/JellyfinEnhanced/release/Jellyfin.Plugin.JellyfinEnhanced.dll');
const TEXTS = 'Jellyfin.Plugin.JellyfinEnhanced/js/locales/';
async function buildPlugin() {
  const { code, stdout, stderr } = await run('dotnet', ['build', PROJECT, '--configuration', 'Release', '--artifacts-path', join(work, 'build'), '-nologo', '-consoleLoggerParameters:NoSummary;Verbosity=quiet'], { cwd: root, signal: stopping.signal });
  if (code) throw new Error(stdout + stderr);
}
async function step(what, doing) {
  const began = Date.now();
  process.stdout.write(`${what} ... `);
  const result = await doing();
  say(seconds(began));
  return result;
}
async function image() {
  const there = async () => (await run('docker', ['image', 'inspect', IMAGE], { signal: stopping.signal })).code === 0;
  if (await there() && !options.reset) return;
  say(`Fetching ${IMAGE} (some 750 MB the first time)`);
  const { code } = await run('docker', ['pull', IMAGE], { signal: stopping.signal, stdio: 'inherit' });
  if (code && !await there()) throw new Error(`Docker could not fetch ${IMAGE}; what it said is above`);
  if (code) say('No newer one could be fetched: the one that is here is used.');
}

async function start() {
  await image();
  if (options.reset) await jellyfin.remove();
  await mustBeJson(root, readdirSync(join(root, TEXTS)).map(name => TEXTS + name));
  whatWasKept(await step('Building the client', () => buildClient())).forEach(say);
  takeTexts(root);
  tree.look();                                                         // what the build wrote is no change
  await step('Building the plugin', buildPlugin);
  const begin = async () => { await jellyfin.create(); await jellyfin.install(DLL); await jellyfin.up(); };
  await step('Starting Jellyfin', begin);
  let state = await jellyfin.state();
  if (state === 'half') {
    await jellyfin.remove();
    await step('The first start did not come to its end last time; starting afresh', begin);
    state = 'new';
  }
  if (state === 'new') {
    await step('Making the sample videos', () => jellyfin.makeSamples());
    await step('Setting Jellyfin up', () => jellyfin.setUp());
  }
}

const saved = new Set(), made = new Set();                              // what somebody saved and what the client's build made of it, until it is in: also after a build that failed
let edits = [];                                                         // generated files that somebody edited: they wait for the next build, which writes them again
const tell = text => say(`${new Date().toLocaleTimeString('en-GB')}  ${text}`);
/** Looks what has changed, and says of an edited generated file which one to edit. */
function take(into = saved) {
  const { changes, edits: now, lines } = sortOut(tree.look(), edits, paths => changedByHand(root, paths));
  edits = now;
  lines.forEach(tell);
  for (const path of changes) into.add(path);
  return changes;
}
/** Builds and puts in what has changed; says when it can be seen. */
async function putIn(since) {
  const [first, ...others] = saved, what = others.length > 1 ? `${first} and ${others.length} more` : [first, ...others].join(', ');
  const needs = whatIsNeeded([...saved, ...made]);
  if (edits.length || [...saved].some(path => !existsSync(join(root, path)))) needs.client = true;   // it writes what is generated again
  const builds = needs.client || needs.server || needs.page;
  try {
    await mustBeJson(root, saved);
    while (needs.client) {
      whatWasKept(await buildClient()).forEach(tell);
      const more = whatIsNeeded(take(made));
      needs.client = more.client;                                      // somebody saved another file in the meantime
      needs.server ||= more.server;
      needs.page ||= more.page;
    }
    if (needs.page && !needs.server && !await jellyfin.takesFiles()) needs.server = true;
    if (needs.server) { tell(`${what}: building the plugin`); await buildPlugin(); }
  } catch (error) {
    const more = left ? [] : take();                                   // saved while it was being built, half of it perhaps: once more, with all of it
    if (more.length) return putIn(since);
    if (!left) tell(`${what}: not built, so the one before keeps running. ${firstError(error.message, root)}`);
    return;
  }
  if ([...saved].some(path => path.startsWith(TEXTS))) takeTexts(root);
  saved.clear();
  made.clear();
  if (needs.server) {
    try { await jellyfin.down(); await jellyfin.install(DLL); await jellyfin.up(); }
    catch (error) { if (!left) tell(`${what}: built, but ${error.message}`); return; }
  }
  if (needs.server || needs.page) tell(`${what}: there after ${seconds(since)}${needs.server ? ', with Jellyfin started again' : ''}. Load the page again.`);
  else tell(`${what}: ${builds ? 'builds, and the plugin is what it was' : 'not a part of the plugin'}.`);
}

try {
  tree = new Tree(root, ['client', 'Jellyfin.Plugin.JellyfinEnhanced', 'images/mdblist-logos']);
  const began = Date.now();
  await start();
  let wake = () => {}, since = 0, events = 0;                           // since: when the first of the new changes came
  tree.watch(() => { since ||= Date.now(); events++; wake(); });
  say(`\nJellyfin with the plugin of this checkout stands after ${seconds(began)}:\n\n  http://127.0.0.1:${port}\n`);
  for (const [who, { Name, Password }] of Object.entries(PEOPLE)) say(`  ${who.padEnd(16)} name ${Name.padEnd(6)} password ${Password}`);
  say('\nSave a file and it is built and put in. Ctrl+C stops; "npm run dev -- --reset" starts afresh.\n');
  for (;;) {
    if (!since) await new Promise(done => { wake = done; });
    for (let seen = 0; seen !== events;) { seen = events; await new Promise(done => { setTimeout(done, 80); }); }   // an editor writes more than once
    const from = since;
    since = 0;
    take();
    // What was saved while something else was put in came later than the first change, which may have been the build's own.
    if (saved.size) await putIn(Math.max(from, Math.min(...[...saved].map(path => statSync(join(root, path), { throwIfNoEntry: false })?.mtimeMs ?? 0))));
  }
} catch (error) {
  if (left) await left;
  console.error(`\n${firstError(error.message, root)}`);
  await leave(1);
}
