import type { KnownAnswers } from '../../core/live';
import type { Lease } from './runtime';

/** How long an answer may be shown again before the server has confirmed it: as long as JE.core.api keeps one. */
export const KEEP_MS = 30 * 60_000;
/** How long an answer asked for ahead of time counts as just read. */
const FRESH_MS = 10_000;
/** What this browser kept that is younger than this is not replaced by what the server was told last: it is as new, and whole. */
const RECENT_MS = 30 * 60_000;
/** The most answers kept: a few filters and pages of each list. */
const MOST = 40;

/**
 * One thing to ask the server; `key` is everything the answer depends on. `last`: what the services behind the server said
 * last, when the current answer would be a wait (`older: true`, features/downloads in the API's documentation). `within`: how
 * old what this browser kept may be, in ms. `completes`: the page adds to the answer and keeps it itself (`keeper`).
 */
export interface Question { readonly key: string; read(anew?: boolean): Promise<unknown>; last?(): Promise<unknown>; readonly within?: number; readonly completes?: boolean }

/** An answer on its way. `earlier`: an older one to show until then, or undefined. */
interface Reading { earlier: Promise<unknown>; answer: Promise<unknown> }

type Answer = { older?: unknown; partial?: unknown; errors?: unknown };
const isAnswer = (value: unknown): value is Answer => typeof value === 'object' && value !== null;
const isOlder = (value: unknown): boolean => isAnswer(value) && value.older === true;
/** Whether an answer lacks nothing: only such a one is what a page shows first the next time. */
const isWhole = (value: unknown): boolean => isAnswer(value) && value.older !== true && value.partial !== true && !(Array.isArray(value.errors) && value.errors.length);
/** The name of the page among what the browser keeps. */
const PAGE = 'requests ';

/**
 * The page's last answers, so that a filter or page the user has seen is there at once, and answers asked for just
 * before they are needed. They belong to the user who got them; an action on a request makes them outdated (`forget`).
 * @param identity - Taken with every read: says later whether the same user is still signed in.
 * @param kept - What the browser keeps between two page loads.
 */
export function createAnswers(identity: () => Lease, kept: () => KnownAnswers | undefined = () => undefined) {
  const known = new Map<string, { value: unknown; at: number; owner: Lease }>();
  const ahead = new Map<string, Reading & { at: number; owner: Lease }>();
  /** Counts what made earlier answers outdated: one that left before is not kept. */
  let version = 0;

  /** Taken as a question is asked: keeps its answer in the browser, unless what decides what it holds changed meanwhile. */
  function keeper(question: Question): (value: unknown) => void {
    const keep = kept()?.asks(PAGE + question.key);
    return value => { if (keep && isWhole(value)) keep(value); };
  }
  /** What the browser kept of the last visit, as an older answer, and when the server said it. */
  function before(question: Question): { value: unknown; at: number } | undefined {
    const last = kept()?.last(PAGE + question.key, question.within);
    return last && isAnswer(last.value) ? { value: { ...last.value, older: true }, at: last.at } : undefined;
  }

  async function ask(question: Question, read: () => Promise<unknown>): Promise<unknown> {
    const asked = version, owner = identity(), keep = question.completes ? undefined : keeper(question);
    const value = await read();
    keep?.(value);
    if (asked === version && owner.current() && !isOlder(value)) {
      known.delete(question.key);
      known.set(question.key, { value, at: Date.now(), owner });
      for (const oldest of known.keys()) { if (known.size <= MOST) break; known.delete(oldest); }
    }
    return value;
  }

  /** @param opening - Nothing is on screen for this question yet: an older answer is better than none. */
  function start(question: Question, opening: boolean, anew?: boolean): Reading {
    const now = () => ask(question, () => question.read(anew));
    if (!opening || anew || !question.last) return { earlier: Promise.resolve(), answer: now() };
    const first = ask(question, () => question.last!());
    return { earlier: first.then(value => isOlder(value) ? value : undefined, () => undefined), answer: first.then(value => isOlder(value) ? now() : value) };
  }

  /** The answer asked for ahead of time while it is fresh. It is handed out once. */
  function waiting(key: string) {
    const entry = ahead.get(key);
    return entry && entry.owner.current() && Date.now() - entry.at < FRESH_MS ? entry : undefined;
  }

  return {
    /** The user is about to need this: ask now, unless that has just been done. `opening`: see `take`. */
    prepare(question: Question, opening: boolean): void {
      const { key } = question;
      if (waiting(key)) return;
      const entry = { ...start(question, opening), at: Date.now(), owner: identity() };
      ahead.set(key, entry);
      // A failed read is not handed out: whoever needs the answer asks again.
      entry.answer.catch(() => { if (ahead.get(key) === entry) ahead.delete(key); });
    },
    /**
     * The answer prepared for this question, or a new one. `anew`: neither prepared nor shared with a read under way.
     * @param opening - Nothing is on screen for this question yet: called with an older answer to show until then, if there
     * is one: at once with what the browser kept, then with what the server was told last.
     */
    take(question: Question, anew = false, opening?: (older: unknown, at?: number) => void): Promise<unknown> {
      const last = opening && before(question);
      // (One that cannot be drawn is let go: the current answer follows.)
      if (last) try { opening(last.value, last.at); } catch { /* see above */ }
      const recent = !!last && Date.now() - last.at < RECENT_MS;
      const reading = (anew ? undefined : waiting(question.key)) ?? start(question, !!opening && !recent, anew);
      ahead.delete(question.key);
      // One that cannot be drawn is let go: the current answer follows.
      if (opening && !recent) reading.earlier.then(older => { if (older !== undefined) opening(older); }).catch(() => { /* see above */ });
      return reading.answer;
    },
    /** What the server last said to this question and when, if that may still be shown. */
    last(question: Question): { value: unknown; at: number } | undefined {
      const entry = known.get(question.key);
      return entry && entry.owner.current() && Date.now() - entry.at < KEEP_MS ? entry : undefined;
    },
    before, keeper,
    /** The server refused what begins like this: nothing that was said to it before is shown again. */
    refused(beginning: string): void {
      version++;
      for (const answers of [known, ahead]) for (const key of [...answers.keys()]) if (key.startsWith(beginning)) answers.delete(key);
      kept()?.forget(PAGE + beginning);
    },
    /** The user changed what the lists say: what the browser kept of them goes as well. */
    acted(): void {
      this.forget();
      kept()?.forget(PAGE);
    },
    /** Drops every answer: another user, or an action or the Spoiler Guard changed what they say. */
    forget(): void {
      version++;
      known.clear();
      ahead.clear();
    },
  };
}
export type Answers = ReturnType<typeof createAnswers>;
