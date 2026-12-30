// What the browser talks to: everything goes on to the Jellyfin in the container, but the plugin's scripts, styles and texts
// come from this checkout, as they lie there now. So a change of them is there without a restart, and the plugin knows nothing of it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { FOR_PAGES } from './decide.mjs';

const PLUGIN = 'Jellyfin.Plugin.JellyfinEnhanced';
const TYPES = { js: 'application/javascript', css: 'text/css', json: 'application/json', map: 'application/json', html: 'text/html' };
/** The settings page and its old address, by the names that the plugin gives them (JellyfinEnhanced.cs, GetPages). */
const PAGES = { 'jellyfin enhanced': 'configPage.html', jellyfinenhancedmediatags: 'mediaTagsPage.html' };
/** Goes before the plugin's first script: a browser keeps the plugin's texts for a day, and here they change under it. */
const FORGET_TEXTS = "(()=>{try{for(const key of Object.keys(localStorage))if(key.startsWith('JE_translation_'))localStorage.removeItem(key)}catch{}})();";
/** Where a running `npm run dev` says which checkout it is of. */
export const WHO = '/jellyfin-enhanced-dev';

const lastGood = new Map();
/** The bytes of a file; of one with texts, while somebody's mistake is in it, those that it had before. */
export function goodBytes(file) {
  const now = readFileSync(file);
  if (!file.endsWith('.json')) return now;
  try { JSON.parse(now); lastGood.set(file, now); } catch { /* scripts/dev.mjs says where the mistake is */ }
  return lastGood.get(file);
}

/** Reads all texts as they are now, so that a mistake that comes later has something to fall back on. */
export function takeTexts(root) {
  const folder = join(root, PLUGIN, 'js/locales');
  for (const name of readdirSync(folder)) if (name.endsWith('.json')) goodBytes(join(folder, name));
}

/** The plugin's answer to this address from the files here, or null when it is Jellyfin's to give (JePlatformController.Assets.cs). */
export function fromCheckout(root, url) {
  const [address, query] = url.split('?'), inPlugin = file => join(root, PLUGIN, file);
  const files = (...names) => {
    if (!names.every(name => FOR_PAGES.test(name.replace(/\.map$/, '')) && existsSync(inPlugin(name)))) return null;
    const parts = names.map(name => goodBytes(inPlugin(name)));
    return parts.every(Boolean) ? { type: TYPES[names[0].split('.').at(-1)], body: Buffer.concat(parts.flatMap(part => [part, Buffer.from('\n')])) } : null;
  };
  if (/^\/web\/configurationpage$/i.test(address)) {
    const page = PAGES[new URLSearchParams(query).get('name')?.toLowerCase()];
    return page ? files(`Configuration/${page}`) : null;
  }
  const path = /^\/JellyfinEnhanced\/([\w./-]+)$/.exec(address)?.[1];
  // (Copies for old browsers are made while the plugin is packed: they are Jellyfin's to give, as they were when it started.)
  if (!path || path.split('/').includes('..') || new URLSearchParams(query).get('old') === '1') return null;
  if (path === 'script') {
    const script = files('js/plugin.js');
    return script && { ...script, body: Buffer.concat([Buffer.from(FORGET_TEXTS), script.body]) };
  }
  if (path.startsWith('js/')) return files(path);
  const locale = /^locales\/([\w-]+)\.json$/.exec(path)?.[1];
  if (locale) return files(`js/locales/${locale}.json`) ?? files(`js/locales/${locale.split('-')[0]}.json`);
  const kind = /^Configuration\/jeAdmin\.(js|css)$/.exec(path)?.[1];
  return kind ? files(path, ...readdirSync(inPlugin('Configuration/admin')).filter(name => name.endsWith(`.${kind}`)).sort().map(name => `Configuration/admin/${name}`)) : null;
}

const WAIT = '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>Jellyfin starts</title><body style="font:1.2em sans-serif;background:#101010;color:#ddd;padding:2em">Jellyfin starts. This page comes back by itself.';

/** A server for 127.0.0.1; `upstream()` is the port of Jellyfin, or 0 while there is none. */
export function makeFront({ root, id, upstream }) {
  const agent = new http.Agent({ keepAlive: true });
  const ask = request => http.request({ host: '127.0.0.1', port: upstream(), method: request.method, path: request.url, headers: request.headers, agent: request.headers.upgrade ? undefined : agent });
  const front = http.createServer((request, response) => {
    const address = request.url.split('?')[0];
    if (address === WHO) { response.end(id); return; }
    let file = null;
    try { file = ['GET', 'HEAD'].includes(request.method) ? fromCheckout(root, request.url) : null; } catch { /* a file goes while it is read: Jellyfin has one */ }
    if (file) {
      response.writeHead(200, { 'Content-Type': `${file.type}; charset=utf-8`, 'Content-Length': file.body.length, 'Cache-Control': 'no-store' });
      response.end(file.body);
      return;
    }
    const wait = () => {
      if (response.headersSent) { response.destroy(); return; }
      const page = /text\/html/.test(request.headers.accept ?? '');
      response.writeHead(503, { 'Retry-After': '1', 'Cache-Control': 'no-store', 'Content-Type': page ? 'text/html; charset=utf-8' : 'text/plain' });
      response.end(page ? WAIT : 'Jellyfin starts.');
    };
    if (!upstream()) { request.resume(); wait(); return; }
    const passedOn = ask(request).on('error', wait).on('response', answer => {
      response.writeHead(answer.statusCode, answer.statusMessage, answer.rawHeaders);
      answer.on('error', () => response.destroy()).pipe(response);
    });
    response.on('close', () => { if (!response.writableFinished) passedOn.destroy(); });
    request.pipe(passedOn);
  });
  front.on('upgrade', (request, socket, head) => {
    socket.on('error', () => {});
    if (!upstream()) { socket.destroy(); return; }
    ask(request).on('error', () => socket.destroy()).on('response', () => socket.destroy()).on('upgrade', (answer, other, first) => {
      const lines = [];
      for (let at = 0; at < answer.rawHeaders.length; at += 2) lines.push(`${answer.rawHeaders[at]}: ${answer.rawHeaders[at + 1]}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (first.length) socket.write(first);
      if (head.length) other.write(head);
      other.on('error', () => socket.destroy()).on('close', () => socket.destroy()).pipe(socket);
      socket.on('close', () => other.destroy()).pipe(other);
    }).end();
  });
  return front;
}
