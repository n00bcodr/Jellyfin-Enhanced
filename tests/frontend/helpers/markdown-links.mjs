// The links of a Markdown page inside the repository, and which of them lead nowhere: no such file, or no such heading in it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = /^(?:https:\/\/n00bcodr\.github\.io)?\/Jellyfin-Enhanced\/(?:latest\/)?/;
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function walkFiles(root, folder, match, skip, out) {
  const full = join(root, folder);
  if (!existsSync(full)) return;
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (skip(entry.name)) continue;
    const rel = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkFiles(root, rel, match, skip, out);
    else if (entry.isFile() && match(entry.name)) out.push(rel);
  }
}

let cachedMarkdownFiles, cachedSourceFiles;

/** The repository's own Markdown pages. `.github/` belongs to the public repository, `artifacts/` holds records of finished work. */
export function markdownFiles(root = repoRoot) {
  if (root === repoRoot && cachedMarkdownFiles) return [...cachedMarkdownFiles];
  const out = [];
  const skip = name => name === 'node_modules' || name === 'bin' || name === 'obj' || name.startsWith('.');
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.md')) out.push(entry.name);
  }
  for (const dir of ['client', 'docs', 'scripts', 'tests', 'Jellyfin.Plugin.JellyfinEnhanced']) {
    walkFiles(root, dir, name => name.endsWith('.md'), skip, out);
  }
  out.sort();
  if (root === repoRoot) cachedMarkdownFiles = out;
  return [...out];
}

/** The sources of what a user sees, whose addresses lead into the documentation. */
export function sourceFiles(root = repoRoot) {
  if (root === repoRoot && cachedSourceFiles) return [...cachedSourceFiles];
  const out = [];
  const skip = name => name === 'bin' || name === 'obj' || name.startsWith('.');
  for (const dir of ['client/src', 'client/html-entries']) {
    walkFiles(root, dir, name => /\.(?:ts|tsx|html)$/.test(name), skip, out);
  }
  const locales = join(root, 'Jellyfin.Plugin.JellyfinEnhanced/js/locales');
  if (existsSync(locales)) {
    for (const entry of readdirSync(locales, { withFileTypes: true })) {
      if (entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.json')) {
        out.push(`Jellyfin.Plugin.JellyfinEnhanced/js/locales/${entry.name}`);
      }
    }
  }
  walkFiles(root, 'Jellyfin.Plugin.JellyfinEnhanced', name => name.endsWith('.cs'), skip, out);
  out.sort();
  if (root === repoRoot) cachedSourceFiles = out;
  return [...out];
}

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

const repoExists = new Map(), repoAnchors = new Map(), repoLinks = new Map();
const hasRepoPath = place => {
  let found = repoExists.get(place);
  if (found === undefined) repoExists.set(place, found = existsSync(join(repoRoot, place)));
  return found;
};

/**
 * @param {string} root the repository
 * @param {string} file repo-relative path of the page, or of a source file: then only addresses of the documentation count
 * @param {string} text the page, and {object} sentOn the redirects (given apart, so that a test can plant a fault)
 * @param {string[]} unseen gets the links into a folder that this copy was made without: nobody can say here whether they lead somewhere
 * @returns {string[]} `file:line target: what is wrong`
 */
export function brokenLinks(root, file, text, sentOn = moved, unseen = []) {
  const inRepo = root === repoRoot, customText = text !== undefined;
  const pages = inRepo ? repoAnchors : new Map(), out = [];
  const exists = place => (inRepo ? hasRepoPath(place) : existsSync(join(root, place)));
  const anchors = path => {
    if (customText && path === file) return anchorsOf(text);
    let known = pages.get(path);
    if (known === undefined) pages.set(path, known = anchorsOf(readFileSync(join(root, path), 'utf8')));
    return known;
  };
  let foundLinks;
  if (inRepo && !customText) {
    foundLinks = repoLinks.get(file);
    if (foundLinks === undefined) {
      const source = readFileSync(join(root, file), 'utf8');
      foundLinks = (file.endsWith('.md') ? linksOf : siteLinksOf)(source);
      repoLinks.set(file, foundLinks);
    }
  } else {
    const source = customText ? text : readFileSync(join(root, file), 'utf8');
    foundLinks = (file.endsWith('.md') ? linksOf : siteLinksOf)(source);
  }
  for (const { target, line, html } of foundLinks) {
    const [, path, hash] = /^([^#?]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(target);
    const wrong = why => out.push(`${file}:${line} ${target}: ${why}`);
    if (GITHUB.test(path)) continue;
    const all = places(file, decodeURIComponent(path), html), to = all.find(place => !place.startsWith('..') && (place === file || exists(place)));
    if (!to && all.some(place => leftOut(root, place))) { unseen.push(`${file}:${line} ${target}`); continue; }
    if (!to) { wrong('no such file'); continue; }
    if (!hash || !/\.md$/.test(to) || anchors(to).has(decodeURIComponent(hash))) continue;
    // Sent on, it has to arrive.
    const [page, heading] = (to === 'docs/enhanced/tags.md' && Object.hasOwn(sentOn, hash) && sentOn[hash]) || [];
    if (!page) wrong('no such heading there');
    else if (!exists(`docs/enhanced/${page}.md`) || !anchors(`docs/enhanced/${page}.md`).has(heading)) wrong(`no such heading where docs/javascripts/extra.js sends it (${page}/#${heading})`);
  }
  return out;
}
