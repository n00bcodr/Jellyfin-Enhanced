import assert from 'node:assert/strict';
import {plain} from './harness.mjs';

/** What the server makes of a change (BookmarkDocumentService.Apply), on its own copy of the document. */
function applied(document, operations) {
 const bookmarks = document.bookmarks ??= {};
 for (const {Kind, Id, SourceId, ExpectedItemId, Offset, Fields} of operations) {
  if (Kind === 'delete-all') { for (const id of Object.keys(bookmarks)) delete bookmarks[id]; continue; }
  if (Kind === 'create') { assert.equal(Id in bookmarks, false); bookmarks[Id] = {...Fields}; continue; }
  const sourceId = Kind === 'copy' || Kind === 'replace' ? SourceId : Id, source = bookmarks[sourceId];
  if (!source || (source.itemId ?? null) !== ExpectedItemId) throw Object.assign(new Error('Bookmark conflict'), {status: 409});
  const moved = {...source, timestamp: Math.max(0, source.timestamp + (Offset ?? 0))};
  if (Kind === 'delete' || Kind === 'replace') delete bookmarks[sourceId];
  if (Kind === 'copy' || Kind === 'replace') bookmarks[Id] = {...moved, syncedFrom: source.itemId, ...Fields};
  else if (Kind === 'offset') bookmarks[Id] = {...moved, syncedFrom: ''};
  else if (Kind === 'edit' || Kind === 'backfill') bookmarks[Id] = {...source, ...Fields};
  else if (Kind !== 'delete') assert.fail(`Unknown bookmark operation: ${Kind}`);
 }
 return document;
}

/**
 * The server for bookmark tests: it keeps its own copy of the document, takes changes to it over the guarded route, and
 * answers for many items at once what the test's `getItem` (or JE's cached one) says about each. Tests of invalid
 * responses use their own ajax, never this one.
 * @param save Called with the document as it is stored next; a rejection fails the request and nothing is stored.
 * @returns Binds a new `JE.userConfig` to the server; `reads` holds the ids of each request for items.
 */
export function installBookmarkPersistenceFixture(h, save) {
 let revision = 'fixture:0', sequence = 0;
 const documents = new WeakMap(), reads = [];
 const bind = () => { h.JE.userConfig.bookmarkRevision = revision; documents.set(h.JE.userConfig, plain(h.JE.userConfig.bookmark ?? {bookmarks: {}})); };
 bind();
 // The harness's address has no query: this server reads it.
 const getUrl = h.window.ApiClient.getUrl;
 h.window.ApiClient.getUrl = (path, query) => getUrl(path) + (query ? `?${new URLSearchParams(query)}` : '');
 const ajax = h.window.ApiClient.ajax?.bind(h.window.ApiClient) ?? (request => { throw new Error(`Unexpected request: ${request.url}`); });
 async function itemsOf(ids) {
  reads.push(ids);
  const {JE, window: {ApiClient}} = h, answers = await Promise.allSettled(ids.map(async id => JE.helpers?.getItemCached ? JE.helpers.getItemCached(id) : ApiClient.getItem(ApiClient.getCurrentUserId(), id)));
  // A list leaves out what is gone, and what this user may not see.
  return {Items: answers.flatMap(({value}) => value ? [value] : [])};
 }
 h.window.ApiClient.ajax = async request => {
  const query = new URL(request.url, 'http://jellyfin.test').searchParams;
  if (request.type === 'GET' && query.has('Ids') && !query.has('Fields')) return itemsOf(query.get('Ids').split(','));
  if (request.type !== 'POST' || !request.url.endsWith('/bookmark-document')) return ajax(request);
  const body = JSON.parse(request.data), owner = h.JE.userConfig;
  assert.equal(body.Revision, revision);
  assert.ok(Array.isArray(body.Operations) && body.Operations.length > 0);
  assert.equal('Document' in body, false);
  const next = applied(plain(documents.get(owner) ?? {}), body.Operations);
  await save('bookmark.json', plain(next), {throwOnError:true});
  documents.set(owner, next);
  revision = `fixture:${++sequence}`;
  return {Revision: revision};
 };
 return Object.assign(bind, {reads});
}
