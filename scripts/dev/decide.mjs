// What `npm run dev` (../dev.mjs) decides, apart from doing it: tests/client-build/dev.test.mjs asks these functions.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const PLUGIN = 'Jellyfin.Plugin.JellyfinEnhanced/';
/** On everything this script makes in Docker; its value is the checkout that made it. */
export const LABEL = 'jellyfin-enhanced.dev';

/** What the things of one checkout are called: never the same for two folders. */
export function namesOf(folder) {
  const id = createHash('sha256').update(folder).digest('hex').slice(0, 10);
  const name = `je-dev-${basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${id}`;
  return { id, container: name, volumes: { config: `${name}-config`, cache: `${name}-cache`, media: `${name}-media` } };
}

/** One sentence for each thing that is missing on this machine, with the way to get it. */
export function whatIsMissing({ node, wantedNode, packages, sdks, docker }) {
  const missing = [], older = (a, b) => { const [x, y] = [a, b].map(text => text.split('.').map(Number)); return x[0] - y[0] || x[1] - y[1]; };
  const wanted = /\d+\.\d+/.exec(wantedNode)[0];
  if (older(node, wanted) < 0) missing.push(`Node ${wanted} or newer is needed and this is ${node}: get it from https://nodejs.org.`);
  if (!packages) missing.push('The npm packages are missing: run "npm ci".');
  if (!/^10\./m.test(sdks ?? '')) missing.push('The .NET SDK 10 is missing: get it from https://dotnet.microsoft.com/download/dotnet/10.0.');
  if (!docker.found) missing.push('Docker is missing: get it from https://docs.docker.com/get-started/get-docker/ (Docker Desktop on Windows and macOS, Docker Engine on Linux).');
  else if (/permission denied/i.test(docker.error)) missing.push('Docker does not let this account in: run "sudo usermod -aG docker $USER", then sign out and in again.');
  else if (docker.error) missing.push('Docker is installed but does not answer: start Docker Desktop, or on Linux run "sudo systemctl start docker".');
  else if (docker.system !== 'linux') missing.push('Docker runs Windows containers: choose "Switch to Linux containers" in the menu of Docker Desktop.');
  return missing;
}

/** Scripts that the plugin also reads itself, to know the settings when tags are imported. */
const SERVER_READS_TOO = /^js\/enhanced\/admintags\/sections\/.*\.js$/;
/**
 * What a browser asks for by itself. front.mjs answers with the file as it lies here, so Jellyfin need not know. (Of the
 * settings page the plugin only makes its list of new settings, when Jellyfin starts: that follows with the next start.)
 */
export const FOR_PAGES = /^(js\/.*\.js|js\/locales\/[^/]+\.json|Configuration\/((jeAdmin|admin\/[^/]+)\.(js|css)|(configPage|mediaTagsPage)\.html))$/;

/**
 * What it takes until these changed files (relative to the repository, with /) can be seen:
 * `client` the client is built, `server` the plugin is built and Jellyfin starts again, `page` the page is loaded again.
 */
export function whatIsNeeded(paths) {
  const needs = { client: false, server: false, page: false };
  for (const path of paths) {
    if (/\.(md|map)$/.test(path)) continue;
    if (path.startsWith('client/')) {
      if (!/^client\/(generated-manifest\.json$|html-maps\/)/.test(path)) needs.client = true;   // those two the build writes itself
      continue;
    }
    const file = path.startsWith(PLUGIN) ? path.slice(PLUGIN.length) : null;
    if (/^(min|old)\//.test(file ?? '')) continue;                      // made of the same source as its twin in js/, which counts
    if (file && /^js\/([^/]+|tags\/[^/]+)\.json$/.test(file)) needs.client = true;   // the build reads the lists of scripts and the tags' data
    if (file && FOR_PAGES.test(file) && !SERVER_READS_TOO.test(file)) needs.page = true;
    else needs.server = true;
  }
  return needs;
}

/**
 * Of what a look found, and of the edited generated files that were `waiting`: the `changes` to put in, and the `edits` that
 * wait now for the next build, which writes them again. `lines` is what to say of the new ones. `byHand` is changedByHand of the build.
 */
export function sortOut(paths, waiting, byHand) {
  const all = [...new Set([...paths, ...waiting])], sources = new Map(byHand(all).map(({ path, source }) => [path, source]));
  const lines = paths.filter(path => sources.has(path)).map(path => `${path} is generated from ${sources.get(path)}: edit it there. The next build writes it again and keeps yours in artifacts/edited/.`);
  if (lines.length > 3) lines.splice(3, Infinity, `${lines.length - 3} more generated files were changed by hand or by a merge.`);
  return { changes: all.filter(path => !sources.has(path)), edits: [...sources.keys()], lines };
}

/** Fails with file, line and reason when one of these files should be JSON and is not. */
export async function mustBeJson(root, paths) {
  for (const path of paths) {
    if (!path.endsWith('.json') || !existsSync(join(root, path))) continue;
    const text = readFileSync(join(root, path), 'utf8');
    try { JSON.parse(text); } catch (error) {
      const { transform } = await import('esbuild');                    // says the line, which JSON.parse does not always
      await transform(text, { loader: 'json', sourcefile: path, logLevel: 'silent' });
      throw new Error(`${path}: ERROR: ${error.message}`);
    }
  }
}

/** The first line that says what is wrong, without the folder of this checkout and the project's name behind it. */
export function firstError(text, folder = '') {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const line = lines.find(each => /\berror\s+[A-Z]+\d+\b|\bERROR:/.test(each)) ?? lines.find(each => /\berror\b/i.test(each) && !/\b0 Error/.test(each)) ?? lines[0] ?? 'no reason was given';
  return line.replace(/\s\[[^\]]*proj(::[^\]]*)?\]$/, '').replaceAll(folder ? `${folder}/` : '\0', '').replaceAll(folder ? `${folder}\\` : '\0', '');
}

/** Of Jellyfin's log the first error, with the reason that stands in the line below it: what comes later mostly follows from it. */
export function firstTrouble(log) {
  const lines = log.split(/\r?\n/), at = lines.findIndex(line => /\[(ERR|FTL)\]/.test(line));
  if (at < 0) return 'Its log names no error.';
  const reason = /^\s*[\w.]+(Exception|Error)\b/.test(lines[at + 1] ?? '') ? ` ${lines[at + 1].trim()}` : '';
  return lines[at].replace(/^.*?\[(ERR|FTL)\]\s*(\[\d+\]\s*)?/, '') + reason;
}
