// The throwaway Jellyfin of this checkout: one container and three volumes, which bear its name and its label. Nothing else
// in Docker is ever changed. No folder of this machine is handed to Docker, so it is the same on Windows and macOS.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { LABEL, firstError, firstTrouble, namesOf } from './decide.mjs';
import { commands, counts, texts } from './samples.mjs';

export const IMAGE = 'jellyfin/jellyfin:12';
const PLUGIN_ID = 'f69e946a-4b3c-4e9a-8f0a-8d7c1b2c4d9b', PLUGIN = 'Jellyfin.Plugin.JellyfinEnhanced';
/** Only on this machine, and only in a server that is thrown away. */
export const PEOPLE = { administrator: { Name: 'admin', Password: 'admin' }, 'ordinary person': { Name: 'user', Password: 'user' } };
const LIMIT = 180_000;                       // only what hangs gets there
const SET_UP = '/config/je-dev-is-set-up';
const pause = ms => new Promise(done => { setTimeout(done, ms); });

/** Runs a program to its end: { code, stdout, stderr }. `own` lets it go on when this process is stopped or its terminal closed. */
export function run(command, args, { signal, own = false, ...options } = {}) {
  return new Promise(done => {
    const child = spawn(command, args, { ...options, signal, detached: own, windowsHide: true, stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout?.setEncoding('utf8').on('data', data => { stdout += data; });
    child.stderr?.setEncoding('utf8').on('data', data => { stderr += data; });
    child.on('error', error => done({ code: error.code ?? 1, stdout, stderr: stderr || error.message }));
    child.on('close', (code, endedBy) => done({ code: code ?? endedBy, stdout, stderr }));   // a killed program gave no answer
  });
}

export class Jellyfin {
  /** `work` is the ignored folder of the checkout to prepare files in; `signal` ends whatever is under way. */
  constructor(folder, work, signal, start = run) {
    Object.assign(this, namesOf(folder), { folder, work, signal, start, port: 0 });
  }

  async docker(args, options = {}) {
    const result = await this.start('docker', args, { signal: this.signal, ...options });
    if (result.code) throw new Error(`docker ${args[0]}: ${firstError(result.stderr || result.stdout)}`);
    return result.stdout.trim();
  }

  /** What Docker says about a container or volume of our name, or null. One that this checkout did not make stops everything. */
  async #find(kind, name) {
    const { code, stdout, stderr } = await this.start('docker', [kind, 'inspect', name], { signal: this.signal });
    if (code && /no such/i.test(stderr)) return null;
    if (code) throw new Error(`docker ${kind} inspect: ${firstError(stderr)}`);
    const [found] = JSON.parse(stdout);
    if ((kind === 'container' ? found.Config.Labels : found.Labels)?.[LABEL] !== this.id) {
      throw new Error(`Docker has a ${kind} "${name}" that this checkout did not make, so it is left alone. Rename or remove it yourself, then start again.`);
    }
    return found;
  }

  async removeContainer() {
    if (await this.#find('container', this.container)) await this.docker(['container', 'rm', '--force', this.container]);
  }

  /** The container and everything it keeps. */
  async remove() {
    await this.removeContainer();
    for (const volume of Object.values(this.volumes)) if (await this.#find('volume', volume)) await this.docker(['volume', 'rm', volume]);
  }

  async create() {
    await this.removeContainer();
    const labels = ['--label', `${LABEL}=${this.id}`, '--label', `${LABEL}.folder=${this.folder}`];
    for (const volume of Object.values(this.volumes)) if (!await this.#find('volume', volume)) await this.docker(['volume', 'create', ...labels, volume]);
    const { config, cache, media } = this.volumes;
    this.made = true;
    await this.docker(['container', 'create', '--name', this.container, ...labels, '--publish', '127.0.0.1::8096',   // Docker picks a free port; the front asks which
      '--volume', `${config}:/config`, '--volume', `${cache}:/cache`, '--volume', `${media}:/media`, IMAGE]);
  }

  /** Copies the built plugin into the container, which stands still. */
  async install(dll) {
    const files = join(this.work, 'config'), to = join(files, 'plugins/JellyfinEnhanced');
    mkdirSync(to, { recursive: true });
    cpSync(dll, join(to, `${PLUGIN}.dll`));
    // Jellyfin notes in this file when a plugin would not start, and then leaves it out for good: each build begins anew.
    const version = /<AssemblyVersion>([\d.]+)</.exec(readFileSync(join(this.folder, PLUGIN, 'JellyfinEnhanced.csproj'), 'utf8'))[1];
    writeFileSync(join(to, 'meta.json'), JSON.stringify({ guid: PLUGIN_ID, name: 'Jellyfin Enhanced', version, targetAbi: '12.0.0.0', status: 'Active', autoUpdate: false, assemblies: [] }));
    await this.docker(['cp', `${files}/.`, `${this.container}:/config/`]);
  }

  /** Starts it and waits until the plugin answers. Fails with the reason that Jellyfin's log gives. */
  async up() {
    await this.docker(['container', 'start', this.container]);
    const port = Number(/:(\d+)$/m.exec(await this.docker(['container', 'port', this.container, '8096/tcp']))[1]);
    const answers = async path => { try { return (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5000) })).ok; } catch { return false; } };
    const began = Date.now();
    let without = 0;                                                    // since when Jellyfin is there without the plugin
    for (let round = 1; !await answers('/JellyfinEnhanced/version'); round++) {
      this.signal?.throwIfAborted();
      const now = round % 10 ? null : (await this.#find('container', this.container))?.State, there = now?.Running && await answers('/System/Info/Public');
      if (there) without ||= Date.now();
      if ((now && !now.Running) || (without && Date.now() - without > 10_000) || Date.now() - began > LIMIT) {
        const { stdout, stderr } = await this.start('docker', ['container', 'logs', ...(now ? ['--since', now.StartedAt] : []), this.container], { signal: this.signal });
        throw new Error(`${there ? 'Jellyfin runs without the plugin' : now?.Running === false ? 'Jellyfin ended' : 'Jellyfin does not answer'}. ${firstTrouble(`${stdout}\n${stderr}`)}`);
      }
      await pause(100);
    }
    this.port = port;
  }

  /** Stops it, so that a new build can be copied in. */
  async down() {
    this.port = 0;
    await this.docker(['container', 'stop', this.container]);
  }

  /** The last thing, also when the terminal is gone: the container goes, the volumes stay. Only one that this run made. */
  async leave() {
    this.port = 0;
    if (!this.made) return;
    const last = { signal: undefined, own: true };
    if ((await this.start('docker', ['container', 'stop', this.container], last)).code === 0) await this.start('docker', ['container', 'rm', this.container], last);
  }

  async ask(path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
    const identity = `MediaBrowser Client="je-dev", Device="je-dev", DeviceId="je-dev", Version="1"${token ? `, Token="${token}"` : ''}`;
    const response = await fetch(`http://127.0.0.1:${this.port}${path}`, { method, signal: this.signal, headers: { Authorization: identity, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`Jellyfin answers ${method} ${path} with ${response.status}: ${text.slice(0, 200)}`);
    return text && /json/.test(response.headers.get('content-type')) ? JSON.parse(text) : text;
  }

  /** 'done', 'new', or 'half' when an earlier first start did not come to its end: what is in it is then thrown away, so a question that fails is no answer. */
  async state() {
    const { code, stdout, stderr } = await this.start('docker', ['exec', this.container, 'test', '-e', SET_UP], { signal: this.signal });
    if (code === 0) return 'done';
    if (code !== 1 || stderr) throw new Error(`docker exec: ${firstError(stderr || stdout)}`);
    return (await this.ask('/System/Info/Public')).StartupWizardCompleted ? 'half' : 'new';
  }

  /** Makes the sample videos in the container, some at once. */
  async makeSamples() {
    const media = join(this.work, 'media');
    rmSync(media, { recursive: true, force: true });
    for (const [path, text] of texts()) { mkdirSync(dirname(join(media, path)), { recursive: true }); writeFileSync(join(media, path), text); }
    await this.docker(['cp', `${media}/.`, `${this.container}:/media/`]);
    const left = commands();
    await Promise.all(Array.from({ length: 4 }, async () => { while (left.length) await this.docker(['exec', this.container, ...left.shift()]); }));
  }

  /** What Jellyfin's wizard asks, the two people, the two libraries, and the plugin's Dev Mode, in which a page loads each script by itself. */
  async setUp() {
    const { administrator, 'ordinary person': person } = PEOPLE;
    await this.ask('/Startup/Configuration', { body: { ServerName: `JE dev: ${basename(this.folder)}`, UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' } });
    await this.ask('/Startup/User');
    await this.ask('/Startup/User', { body: administrator });
    await this.ask('/Startup/RemoteAccess', { body: { EnableRemoteAccess: true, EnableAutomaticPortMapping: false } });   // Docker's own network counts as remote on some machines
    await this.ask('/Startup/Complete', { method: 'POST' });
    const { AccessToken: token, User: { Id: id, Policy } } = await this.ask('/Users/AuthenticateByName', { body: { Username: administrator.Name, Pw: administrator.Password } });
    await this.ask(`/Users/${id}/Policy`, { token, body: { ...Policy, IsHidden: false } });
    const other = await this.ask('/Users/New', { token, body: person });
    await this.ask(`/Users/${other.Id}/Policy`, { token, body: { ...other.Policy, IsHidden: false } });
    for (const [name, type, folder] of [['Films', 'movies', 'Films'], ['Series', 'tvshows', 'Series']]) {
      await this.ask(`/Library/VirtualFolders?name=${name}&collectionType=${type}&refreshLibrary=false`, { token, body: { LibraryOptions: {
        PathInfos: [{ Path: `/media/${folder}` }], EnableRealtimeMonitor: false, PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US',
        // Everything about the titles lies beside them: nothing is asked of the internet, so it is the same without one.
        TypeOptions: ['Movie', 'Series', 'Season', 'Episode'].map(Type => ({ Type, MetadataFetchers: [], MetadataFetcherOrder: [], ImageFetchers: Type === 'Episode' ? ['Screen Grabber'] : [], ImageFetcherOrder: [] })) } } });
    }
    const settings = `/Plugins/${PLUGIN_ID}/Configuration`;
    await this.ask(settings, { token, body: { ...await this.ask(settings, { token }), DevMode: true } });
    // Everybody knows these passwords, and Jellyfin lets any website in the same browser sign in, unless it is told which one may
    // (an empty list means any): one that cannot exist.
    await this.ask('/System/Configuration', { token, body: { ...await this.ask('/System/Configuration', { token }), CorsHosts: ['http://nobody.invalid'] } });
    await this.ask('/Library/Refresh', { token, method: 'POST' });
    for (const began = Date.now(); ;) {
      const found = await this.ask('/Items/Counts', { token }), scan = (await this.ask('/ScheduledTasks', { token })).find(({ Key }) => Key === 'RefreshLibrary');
      if (found.MovieCount === counts.Movie && found.EpisodeCount === counts.Episode && scan.State === 'Idle') break;
      if (Date.now() - began > LIMIT) throw new Error(`Jellyfin found ${found.MovieCount} of ${counts.Movie} films and ${found.EpisodeCount} of ${counts.Episode} episodes`);
      await pause(250);
    }
    await this.docker(['exec', this.container, 'touch', SET_UP]);
  }

  /** Whether a page gets the scripts of this checkout now: Jellyfin runs, and its pages load them one by one (Dev Mode, a setting of the plugin). */
  async takesFiles() {
    return /<script plugin="[^"]*"[^>]* dev="true"/.test(await this.ask('/web/index.html').catch(() => ''));
  }
}
