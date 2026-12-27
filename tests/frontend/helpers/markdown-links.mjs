// The links of a Markdown page inside the repository, and which of them lead nowhere: no such file, or no such heading in it.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = /^(?:https:\/\/n00bcodr\.github\.io)?\/Jellyfin-Enhanced\/(?:latest\/)?/;
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** The repository's own Markdown pages. `.github/` belongs to the public repository, `artifacts/` holds records of finished work. */
export function markdownFiles(root = repoRoot) {
  return ['*.md', '{client,docs,scripts,tests,Jellyfin.Plugin.JellyfinEnhanced}/**/*.md']
    .flatMap(pattern => globSync(pattern, { cwd: root, exclude: path => /(^|\/)(node_modules|bin|obj|\.[^/]+)$/.test(path) })).sort();
}

/** The sources of what a user sees, whose addresses lead into the documentation. */
export const sourceFiles = (root = repoRoot) => ['client/{src,html-entries}/**/*.{ts,tsx,html}', 'Jellyfin.Plugin.JellyfinEnhanced/js/locales/*.json', 'Jellyfin.Plugin.JellyfinEnhanced/**/*.cs']
  .flatMap(pattern => globSync(pattern, { cwd: root, exclude: path => /(^|\/)(bin|obj)$/.test(path) })).sort();

/** The links of one page of the repository, each with its file. */
export const linksIn = file => linksOf(readFileSync(join(repoRoot, file), 'utf8')).map(link => ({ file, ...link }));

/** Without code (fenced, indented under a fence, inline) and comments, which hold no links. Line breaks stay. */
const prose = text => text.replace(/^([ \t>]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1?[ \t>]*\2[^\n]*$|<!--[\s\S]*?-->|(`+)(?!`)[\s\S]*?[^`]\3(?!`)/gm, found => found.replace(/[^\n]/g, ' '));

/** The anchors a page has: its headings as GitHub and as MkDocs name them, `{#own}` ones, and ids in its HTML. */
export function anchorsOf(text) {
  const out = new Set(), seen = new Map(), body = text.replace(/^([ \t>]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1?[ \t>]*\2[^\n]*$/gm, '');
  for (const [, id] of body.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) out.add(id);
  for (const [, line] of body.matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*$/gm)) {
    const own = /\{[^}]*#([\w-]+)[^}]*\}\s*$/.exec(line);
    if (own) out.add(own[1]);
    const words = line.replace(/\{[^}]*\}\s*$/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/:[\w-]+:/g, '').replace(/[*`]/g, '').trim().toLowerCase();
    const github = words.replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const mkdocs = words.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[^\w\s-]/g, '').trim().replace(/[-\s]+/g, '-');
    for (const slug of new Set([github, mkdocs])) {
      const again = seen.get(slug) ?? 0;
      seen.set(slug, again + 1);
      out.add(again ? `${slug}-${again}` : slug); if (again) out.add(`${slug}_${again}`);
    }
  }
  return out;
}

/** Every link and picture of a page that points into the repository, with its line. */
export function linksOf(text) {
  const out = [], body = prose(text), at = index => body.slice(0, index).split('\n').length;
  const add = (target, index, html = false) => { if (target && (SITE.test(target) || !/^([a-z][a-z\d+.-]*:|\/\/|\{)/i.test(target))) out.push({ target, line: at(index), html }); };
  for (const m of body.matchAll(/\]\(\s*<?([^()\s>]+(?:\([^()\s]*\)[^()\s>]*)*)>?(?:\s+["'][^)]*["'])?\s*\)/g)) add(m[1], m.index);
  for (const m of body.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]+<?([^\s>]+)>?/gm)) add(m[1], m.index);
  for (const m of body.matchAll(/<(?:a|img|source|video)\b[^>]*?\b(?:href|src)=["']([^"'\s]+)["']/g)) add(m[1], m.index, true);
  return out;
}

/** The addresses of the documentation in a source file: the page the plugin sends a user to. */
const siteLinksOf = text => [...text.matchAll(/https:\/\/n00bcodr\.github\.io\/Jellyfin-Enhanced\/[\w./#-]*/g)].map(m => ({ target: m[0], line: text.slice(0, m.index).split('\n').length }));

/** Sections of the tags page that have pages of their own now; the site sends their old anchors on (docs/javascripts/extra.js). */
export const moved = JSON.parse(readFileSync(join(repoRoot, 'docs/javascripts/extra.js'), 'utf8').match(/var MOVED = (\{[^;]*\});/)[1]);

const GITHUB = /^(\.\.\/)+(security|issues|discussions|releases|pulls?|actions|wiki)\b/;

/** Folders and files that only the maintainer's copy has: a public one is made without them, `.forgejo` first of all. */
const OWN = ['.forgejo', 'artifacts/restructure-plan', 'docs/upstream-sync-procedure.md'];
const leftOut = (root, place) => !existsSync(join(root, '.forgejo')) && OWN.some(own => (place === own || place.startsWith(`${own}/`)) && !existsSync(join(root, own)));

/** Where a link can lead. The site serves docs/a/page.md as a/page/ and no folder without an index, and leaves the paths in a page's HTML as they are. */
function places(file, path, html) {
  if (!path) return [file];
  const from = (folder, to) => posix.normalize(posix.join(folder, to)).replace(/\/$/, '');
  if (SITE.test(path)) { const page = from('docs', path.replace(SITE, '')); return [`${page}.md`, `${page}/index.md`, ...(/\.(?!md$)\w+$/.test(page) ? [page] : [])]; }
  if (path.startsWith('/')) return [from('', path)];
  return [from(posix.dirname(file), path), ...(html && file.startsWith('docs/') ? [from(file.replace(/(\/index)?\.md$/, ''), path)] : [])];
}

/**
 * @param {string} root the repository
 * @param {string} file repo-relative path of the page, or of a source file: then only addresses of the documentation count
 * @param {string} text the page, and {object} sentOn the redirects (given apart, so that a test can plant a fault)
 * @param {string[]} unseen gets the links into a folder that this copy was made without: nobody can say here whether they lead somewhere
 * @returns {string[]} `file:line target: what is wrong`
 */
export function brokenLinks(root, file, text = readFileSync(join(root, file), 'utf8'), sentOn = moved, unseen = []) {
  const pages = new Map(), out = [];
  const anchors = path => { if (!pages.has(path)) pages.set(path, anchorsOf(path === file ? text : readFileSync(join(root, path), 'utf8'))); return pages.get(path); };
  for (const { target, line, html } of (file.endsWith('.md') ? linksOf : siteLinksOf)(text)) {
    const [, path, hash] = /^([^#?]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(target);
    const wrong = why => out.push(`${file}:${line} ${target}: ${why}`);
    if (GITHUB.test(path)) continue;
    const all = places(file, decodeURIComponent(path), html), to = all.find(place => !place.startsWith('..') && (place === file || existsSync(join(root, place))));
    if (!to && all.some(place => leftOut(root, place))) { unseen.push(`${file}:${line} ${target}`); continue; }
    if (!to) { wrong('no such file'); continue; }
    if (!hash || !/\.md$/.test(to) || anchors(to).has(decodeURIComponent(hash))) continue;
    // Sent on, it has to arrive.
    const [page, heading] = (to === 'docs/enhanced/tags.md' && Object.hasOwn(sentOn, hash) && sentOn[hash]) || [];
    if (!page) wrong('no such heading there');
    else if (!existsSync(join(root, `docs/enhanced/${page}.md`)) || !anchors(`docs/enhanced/${page}.md`).has(heading)) wrong(`no such heading where docs/javascripts/extra.js sends it (${page}/#${heading})`);
  }
  return out;
}
