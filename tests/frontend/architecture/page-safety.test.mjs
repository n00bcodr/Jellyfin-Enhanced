// What JE's page code must never do again (page-safety.mjs says what and why). No baseline: fix the code instead.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { clientProject, createProject } from '../guards/lib.mjs';
import * as rules from './page-safety.mjs';

const say = found => found.map(({ rule, file, line, text }) => `${rule} ${file}:${line} ${text}`);
const planted = (rule, source) => rules[rule](createProject(typeof source === 'string' ? { 'client/src/features/planted/planted.ts': source } : source)).map(found => found.text);
/** The product is clean, a planted fault is found, and the right way to write it is not. */
function rule(name, title, { faults, fine }) {
  test(title, () => {
    assert.deepEqual(say(rules[name](clientProject())), []);
    for (const [source, texts] of faults) assert.deepEqual(planted(name, source), texts, source);
    for (const source of fine) assert.deepEqual(planted(name, source), [], source);
  });
}

rule('linksThatTell', 'a link to a new tab gives the other site neither a way back nor the address of this server', {
  faults: [
    ['export const a = (u: string) => `<a href="${u}" target="_blank">x</a>`;', ['`<a href="${u}" target="_blank">x</a>`']],
    ["export const a = (u: string) => '<a target=\"_blank\" rel=\"noopener\" href=\"' + u + '\">x</a>';", ["'<a target=\"_blank\" rel=\"noopener\" href=\"' + u + '\">x</a>'"]],
    ["export const a = (l: HTMLAnchorElement) => { l.target = '_blank'; l.rel = 'noopener'; };", ["l.target = '_blank'"]],
  ],
  fine: [
    'export const a = (u: string) => `<a href="${u}" target="_blank" rel="noopener noreferrer">x</a>`;',
    "export const a = (l: HTMLAnchorElement) => { l.target = '_blank'; l.rel = 'noopener noreferrer'; };",
  ],
});

test('the plugin\'s own pages have no link that tells', () => {
  const pages = fs.readdirSync('client/html', { recursive: true }).filter(name => name.endsWith('.html'));
  assert.ok(pages.length >= 8);
  for (const name of pages) {
    assert.deepEqual(rules.tellingLinks(fs.readFileSync(`client/html/${name}`, 'utf8')), [], name);
  }
});

rule('tmdbPicturesByHand', 'a picture of TMDB has its address from tmdbImage, which checks the path', {
  faults: [['export const a = (p: string) => `https://image.tmdb.org/t/p/w500${p}`;', ['`https://image.tmdb.org/t/p/w500${p}`']]],
  fine: ["import { tmdbImage } from '../../core/tmdb-image'; export const a = (p: unknown) => tmdbImage('w500', p);", "export const a = (p: string) => p.startsWith('https://image.tmdb.org/');"],
});

rule('picturesThatTell', 'a picture of TMDB or YouTube is asked for without saying which server shows it', {
  faults: [
    ["export const a = (i: HTMLImageElement, tmdbImage: any) => { i.src = tmdbImage('w92', '/a.jpg'); };", ["i.src = tmdbImage('w92', '/a.jpg')"]],
    ["export const a = (e: any, tmdbImage: any) => { const poster = tmdbImage('w92', '/a.jpg'); return `<img src=\"${e(poster)}\">`; };", ['e(poster)']],
    ["export const a = (id: string) => { const still = `https://img.youtube.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`; return `<p><img class=\"x\" src=\"${still}\"></p>`; };", ['still']],
  ],
  fine: [
    "export const a = (i: HTMLImageElement, tmdbImage: any) => { i.referrerPolicy = 'no-referrer'; i.src = tmdbImage('w92', '/a.jpg'); };",
    "export const a = (own: string, tmdbImage: any) => { const poster = tmdbImage('w92', '/a.jpg'); return `<img referrerpolicy=\"no-referrer\" src=\"${poster}\"><img src=\"${own}\">`; };",
  ],
});
