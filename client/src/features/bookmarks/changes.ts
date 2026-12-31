/**
 * @file One person's bookmarks as the screen shows them: what the server has, with the changes on their way on top.
 *
 * A change is there in the task of the press, and everything that shows bookmarks hears of it (`je-bookmarks-updated`). The
 * saves go out one after the other (core/answer-first.ts). One that fails is taken out again and one sentence says so; what
 * was changed after it stays, worked out anew on the records without it.
 */
import type { BookmarkOperation } from '../../contracts/generated';
import { answerFirst } from '../../core/answer-first';
import { lease, persistBookmarks, type BookmarkApiClient, type BookmarkHost, type SaveProblem } from './host';
import { applyBookmarkOperations } from './operations';
import type { Bookmark, BookmarkDocument, BookmarkMap, Owner } from './types';

/** How long a failure is shown: whoever pressed has gone on, and is not looking at this any more. */
const FAILURE_MS = 6000;
/** A notice is drawn as markup: it is given names of texts, never a text. */
const isSafeTextKey = (name: string): boolean => /^[a-z_]+$/.test(name);

/** Whether two records say the same: the server has its own `updatedAt`. */
const isSame = (a: Bookmark | undefined, b: Bookmark | undefined): boolean => a && b
  ? (['itemId', 'timestamp', 'label', 'seasonNumber', 'episodeNumber'] as const).every(field => (a[field] || null) === (b[field] || null)) : a === b;

export interface Change<T> {
  /** What it does to these records; null or nothing when there is nothing to do (any more). Throws when it cannot be done to them. */
  operations(records: BookmarkMap): BookmarkOperation[] | null;
  /** What has to be known before it is sent. It shows without that. */
  before?: (() => Promise<void>) | undefined;
  /** The answer once the server has it, from the records with it. */
  result(records: BookmarkMap, operations: readonly BookmarkOperation[]): T;
  /** The answer when there was nothing to do. `left`: whoever asked is no longer signed in. */
  nothing(left: boolean): T;
  /** Said to whoever shows bookmarks; undefined for one that changes nothing they show. */
  reason?: string;
  /** The text that says it did not happen; undefined for one nobody asked for. */
  failure?: () => string;
}
interface Entry { operations: Change<unknown>['operations']; sending: boolean; giveUp(): void }
/** `stored` is what the server has, `shown` that with `waiting` on top: the records of `owner`. */
interface Line { readonly owner: Owner; stored: BookmarkMap; shown: BookmarkMap; readonly waiting: Entry[] }

export function createChanges(JE: BookmarkHost, getApi: () => BookmarkApiClient, keep: (release: unknown) => void) {
  const lines = new WeakMap<Owner, Line>();
  /** Those with something on its way. */
  const busy = new Set<Line>();

  function announce(reason: string | undefined): void {
    if (reason) document.dispatchEvent(new CustomEvent('je-bookmarks-updated', { detail: { reason } }));
  }

  function lineOf(owner: Owner): Line {
    const there = (owner.bookmark ??= { bookmarks: {} }).bookmarks ??= {};
    let line = lines.get(owner);
    if (!line) lines.set(owner, line = { owner, stored: there, shown: there, waiting: [] });
    else if (takeOver(line)) show(line);
    return line;
  }
  /** Other records than those this page put there were read anew (another device changed them): they are what the server has. */
  function takeOver(line: Line): boolean {
    const there = line.owner.bookmark?.bookmarks;
    if (!there || there === line.shown) return false;
    line.stored = there;
    return true;
  }
  function show(line: Line): void {
    line.shown = line.waiting.reduce((records, entry) => {
      try { return applied(records, entry.operations(records)); }
      catch { return records; } // It will fail when its turn comes.
    }, line.stored);
    if (line.owner.bookmark) line.owner.bookmark.bookmarks = line.shown;
    if (line.waiting.length) busy.add(line); else busy.delete(line);
  }
  const applied = (records: BookmarkMap, operations: readonly BookmarkOperation[] | null): BookmarkMap =>
    operations?.length ? applyBookmarkOperations(records, operations) : records;
  /** Takes a change out of the records shown. Whether it still was in there. */
  function remove(line: Line, entry: Entry): boolean {
    const at = line.waiting.indexOf(entry);
    if (at >= 0) line.waiting.splice(at, 1);
    takeOver(line);
    show(line);
    return at >= 0;
  }

  // The loader has put in place what another device saved, and says so: what is on its way from here goes on top of that. At
  // the window, before anybody draws it.
  const onUpdated = (): void => {
    const line = lines.get(JE.userConfig);
    if (line && takeOver(line)) show(line);
  };
  window.addEventListener('je-bookmarks-updated', onUpdated, true);
  keep(() => { window.removeEventListener('je-bookmarks-updated', onUpdated, true); });

  // Somebody else signs in: what was not sent yet never is, and whoever waits for it hears so.
  keep(JE.session?.onUserChange('bookmarks-changes', () => {
    for (const line of [...busy]) {
      const unsent = line.waiting.filter(entry => !entry.sending);
      line.waiting.length = 0;
      show(line);
      for (const entry of unsent) entry.giveUp();
    }
  }));

  /**
   * Shows a change now and saves it.
   * @returns What came of it once the server has answered; rejects when it did not happen, which the screen says by then.
   */
  return function change<T>({ operations, before, result, nothing, reason, failure }: Change<T>): Promise<T> {
    const owner = JE.userConfig, isCurrent = lease(JE), line = lineOf(owner);
    let why: SaveProblem | null = null;
    return new Promise<T>((resolve, reject) => {
      const giveUp = (left: boolean): void => {
        try { resolve(nothing(left)); } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); }
      };
      const say = (): void => {
        const named = why?.problem ?? failure?.();
        const sentence = named && isSafeTextKey(named) ? named : '';
        if (sentence && failure && (why ? why.sameUser : isCurrent())) JE.toast(JE.t(sentence), FAILURE_MS, { failed: true });
      };
      try {
        if (!operations(line.shown)?.length) { giveUp(false); return; }
      } catch (error) {
        say(); // It cannot be done to the records there are.
        throw error;
      }
      const entry: Entry = { operations, sending: false, giveUp: () => { giveUp(true); } };

      async function send(): Promise<void> {
        // An earlier one may have outlived this user's session, or have left nothing for this one to do.
        if (!isCurrent()) { remove(line, entry); giveUp(true); return; }
        entry.sending = true;
        await before?.();
        if (!isCurrent()) { remove(line, entry); giveUp(true); return; }
        // The loader may have put the same records in place anew meanwhile, without a word.
        if (takeOver(line)) show(line);
        let sent: BookmarkOperation[] = [], isThere = false;
        /** What another device saved comes with it, whatever becomes of this change. */
        const stored = (document: BookmarkDocument): void => {
          owner.bookmark = document;
          line.stored = document.bookmarks;
          show(line);
          announce('elsewhere');
        };
        await persistBookmarks(JE, getApi, owner, {
          operations: () => sent = operations(line.stored) ?? [],
          stored,
          arrived(document) {
            const had = line.stored, wanted = applied(had, sent);
            isThere = Object.keys({ ...had, ...wanted }).every(id => wanted[id] === had[id] || isSame(document.bookmarks[id], wanted[id]));
            if (isThere) line.waiting.splice(line.waiting.indexOf(entry), 1);
            stored(document);
            return isThere;
          },
          explain(problem) { why = problem; }
        });
        if (!isThere) line.stored = applied(line.stored, sent);
        const wasShown = remove(line, entry);
        // It shows as it is without the change, or with what the lookup found.
        if ((sent.length ? before : wasShown) && isCurrent()) announce(reason);
        if (sent.length) resolve(result(line.stored, sent)); else giveUp(false);
      }
      answerFirst(JE).press({
        key: 'bookmarks',
        own: !!failure,
        show() {
          line.waiting.push(entry);
          show(line);
          announce(reason);
          return () => {};
        },
        send: () => send().catch((error: unknown) => {
          // Here, not in what `show` returns: whoever waits for the promise finds the records as they are.
          if (remove(line, entry) && isCurrent()) announce(reason && 'restored');
          reject(error);
          throw error;
        }),
        failed() { say(); return null; }
      });
    });
  };
}
