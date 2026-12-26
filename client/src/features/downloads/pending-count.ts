import type { DownloadsHost, DownloadsWindow } from './host';
import type { WaitingStep } from './requests-changed';
import type { ShownBadge } from './tab-badge-view';
import { record } from './validation';

const LOG = '🪼 Jellyfin Enhanced: [requests-tab-badge]';
/** Answers in a row that do not say whether a count applies, after which nothing more is asked. */
const MOST_UNKNOWN = 3;
const SEEN_CHANNEL = 'je-requests-seen';

interface Answer { flag: boolean | null; count: number | null }
interface Source {
  readonly path: string;
  readonly key: 'canApprove' | 'tracked';
  readonly enabled: () => boolean;
  /** False once ruled out for this user, true once confirmed, null before that. */
  allowed: boolean | null;
  count: number | null;
  unknown: number;
}
export interface BadgeChange {
  pendingSwitched?: boolean;
  updatesSwitched?: boolean;
  intervalChanged?: boolean;
  answersChanged?: boolean;
  settingChanged?: boolean;
}

const makeSource = (path: string, key: Source['key'], enabled: () => boolean): Source =>
  ({ path, key, enabled, allowed: null, count: null, unknown: 0 });

function readAnswer(value: unknown, key: Source['key']): Answer {
  const obj = record(value) ? value : {};
  const flag = obj[key], count = obj.count;
  return {
    flag: typeof flag === 'boolean' ? flag : null,
    count: typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null,
  };
}

function openSeenChannel(onSeen: (session: string) => void): { broadcast(session: string): void; close(): void } | null {
  if (typeof BroadcastChannel !== 'function') return null;
  try {
    const channel = new BroadcastChannel(SEEN_CHANNEL);
    channel.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (record(data) && typeof data.session === 'string' && data.session) onSeen(data.session);
    };
    return {
      broadcast: session => { if (session) channel.postMessage({ session }); },
      close: () => channel.close(),
    };
  } catch { return null; }
}

/**
 * Counts pending approvals and own request status updates for the Requests tab badge.
 * Approvers keep the pending count (also at zero); everyone else sees their own request updates until they
 * open the Requests page. Recording a visit (POST /seen) runs in its own slot apart from GET reads.
 */
export function createBadgeCounts(JE: DownloadsHost, host: DownloadsWindow, hasPlace: () => boolean, changed: () => void) {
  const pending = makeSource('/arr/requests/pending-count', 'canApprove', () => JE.pluginConfig?.DownloadsTabBadgeEnabled === true);
  const updates = makeSource('/arr/requests/status-changes', 'tracked',
    () => JE.pluginConfig?.DownloadsStatusBadgeEnabled === true && JE.currentSettings?.requestsStatusBadgeEnabled !== false);

  /** Requests decided on this page that the pending count still has: Seerr does not know yet … */
  let decided = 0;
  /** … and has these, but was not asked since. */
  let settled = 0;
  let mayAsk = true;
  let timer: number | undefined;
  /** GET read under way. Cancelled by navigation away, stop(), answers changes or a newer forced read. */
  let reading: AbortController | undefined;
  /** POST /seen under way. Separate from `reading`: only account change, sign-out or teardown ends it. */
  let visiting: AbortController | undefined;
  /** A visit is owed (not yet sent, failed, or a real new visit arrived while POST /seen was in flight). */
  let seenQueued = false;
  /** When an unconfirmed visit is given up so a late send cannot clear newer changes. */
  let seenExpires = 0;
  /** Advances on every confirmed visit (local or cross-tab) so earlier updates GETs no longer count. */
  let seenSeq = 0;
  /** Advances when server answers change so an old Seerr's POST /seen cannot write onto the new one. */
  let answersGen = 0;

  const pollMs = (): number => Math.min(300, Math.max(15, Number(JE.pluginConfig?.DownloadsPollIntervalSeconds) || 30)) * 1000;
  const applies = (s: Source): boolean => s.enabled() && s.allowed !== false;
  const isApprover = (): boolean => applies(pending) && pending.allowed === true;
  const statusOffered = (): boolean => JE.pluginConfig?.DownloadsStatusBadgeEnabled === true;

  function currentSession(): string {
    const api = host.ApiClient, user = api?.getCurrentUserId?.();
    if (!api || !user) return '';
    try { return `${api.getUrl('/')}|${user}`; } catch { return ''; }
  }

  const seenChannel = openSeenChannel(session => {
    if (session !== currentSession()) return;
    seenSeq++;
    updates.count = 0;
    changed();
  });

  const stopTimer = (): void => { clearInterval(timer); timer = undefined; };
  const stopIfIdle = (): void => { if (!applies(pending) && !applies(updates)) stopTimer(); };
  /** Ends polling and any GET read under way; leaves an in-flight POST /seen alone. */
  const stop = (): void => { stopTimer(); reading?.abort(); reading = undefined; };
  const resetSource = (s: Source): void => {
    s.allowed = null; s.count = null; s.unknown = 0;
    if (s === pending) decided = settled = 0;
  };
  const visitDue = (): boolean => {
    if (seenQueued && Date.now() > seenExpires) seenQueued = false;
    return seenQueued && statusOffered() && updates.allowed !== false;
  };

  /** @returns Whether the server settled this source: with a number, or by ruling it out. */
  function accept(s: Source, answer: Answer, knownSettled: number): boolean {
    if (answer.flag === null) {
      if (s.allowed !== true && ++s.unknown >= MOST_UNKNOWN) s.allowed = false;
      return s.allowed === false;
    }
    s.unknown = 0;
    s.allowed = answer.flag;
    if (!s.allowed) { s.count = null; return true; }
    if (answer.count === null) return false;
    s.count = answer.count;
    if (s === pending) settled -= knownSettled;
    return true;
  }

  async function tryGet(s: Source, mine: AbortController, knownSettled: number, seenAtStart: number): Promise<void> {
    try {
      const value = await JE.core.api.plugin(s.path, { skipRetry: true, skipCache: true, givesWay: true, signal: mine.signal });
      if (reading !== mine || (s === updates && seenAtStart !== seenSeq)) return;
      accept(s, readAnswer(value, s.key), knownSettled);
    } catch (error) {
      if (reading === mine) console.debug(`${LOG} count unavailable:`, error);
    }
  }

  async function read(force = false, skipUpdates = false): Promise<void> {
    if (!mayAsk || document.hidden || !hasPlace()) return;
    const askPending = applies(pending);
    const askUpdates = !skipUpdates && !visiting && !visitDue() && !isApprover() && applies(updates);
    if (!askPending && !askUpdates) return;
    if (reading) { if (!force) return; reading.abort(); }

    const mine = reading = new AbortController(), seenAtStart = seenSeq;
    if (askPending) await tryGet(pending, mine, settled, seenAtStart);
    if (reading === mine && !skipUpdates && !visiting && !visitDue() && !isApprover() && applies(updates)) {
      await tryGet(updates, mine, 0, seenAtStart);
    }
    if (reading !== mine) return;
    reading = undefined;
    if (pending.allowed === true && hasPlace()) startTimer();
    changed();
    stopIfIdle();
  }

  /** Records a visit in its own slot; at most one POST /seen is ever under way. */
  async function sendVisit(): Promise<void> {
    if (!mayAsk || document.hidden || visiting || !visitDue()) return;
    seenQueued = false;
    const mine = visiting = new AbortController(), gen = answersGen;
    let recorded = false;
    try {
      const value = await JE.core.api.plugin(`${updates.path}/seen`, { method: 'POST', skipRetry: true, skipCache: true, signal: mine.signal });
      if (visiting !== mine) return;
      if (gen === answersGen) recorded = accept(updates, readAnswer(value, updates.key), 0);
    } catch (error) {
      if (visiting === mine) console.debug(`${LOG} count unavailable:`, error);
    }
    if (visiting !== mine) return;
    visiting = undefined;
    if (gen !== answersGen) { if (visitDue()) return sendVisit(); return; }
    if (recorded) {
      if (updates.allowed === true) { seenSeq++; updates.count = 0; seenChannel?.broadcast(currentSession()); }
    } else if (statusOffered() && updates.allowed !== false && Date.now() <= seenExpires) {
      seenQueued = true;
    }
    if (updates.allowed === true && hasPlace()) startTimer();
    changed();
    stopIfIdle();
    if (recorded && visitDue()) return sendVisit();
  }

  function poll(): void {
    if (document.hidden) return;
    if (visitDue()) void sendVisit();
    if (timer !== undefined && !reading) void read(false);
  }

  function startTimer(): boolean {
    if (!mayAsk || timer !== undefined || (!applies(pending) && !applies(updates))) return false;
    timer = window.setInterval(poll, pollMs());
    return true;
  }

  function start(): void {
    if (startTimer()) void read(false);
  }

  async function recount(): Promise<void> {
    if (visitDue()) {
      await Promise.all([hasPlace() && applies(pending) ? read(true, true) : undefined, sendVisit()]);
      return;
    }
    await read(true);
  }

  /** One path for live config/answer changes and the personal updates toggle. */
  function applyChange(c: BadgeChange = {}): void {
    if (c.pendingSwitched || c.answersChanged) resetSource(pending);
    if (c.updatesSwitched || c.answersChanged) { resetSource(updates); if (!statusOffered()) seenQueued = false; }
    if (c.answersChanged) answersGen++;
    if (c.pendingSwitched || c.updatesSwitched || c.intervalChanged || c.answersChanged) stop();
    changed();
    if (!applies(pending) && !applies(updates)) { stop(); return; }
    if (!hasPlace()) return;
    if (timer === undefined) start();
    else if (c.settingChanged && applies(updates) && !isApprover()) void read(true);
  }

  return {
    current(): ShownBadge | null {
      if (isApprover()) {
        const count = pending.count === null ? null : Math.max(0, pending.count - decided - settled);
        return count !== null && count > 0 ? { kind: 'pending', count } : null;
      }
      return applies(updates) && updates.allowed === true && updates.count !== null && updates.count > 0
        ? { kind: 'updates', count: updates.count } : null;
    },
    decision(step: WaitingStep): void {
      if (step === 'decided') decided++;
      else if (decided > 0) { decided--; if (step === 'settled') settled++; }
      changed();
    },
    start, stop, poll, recount, applyChange,
    requestsChanged(shown?: boolean): Promise<void> {
      if (!shown) return recount();
      if (pending.unknown >= MOST_UNKNOWN) resetSource(pending);
      if (updates.unknown >= MOST_UNKNOWN) resetSource(updates);
      seenQueued = true;
      seenExpires = Date.now() + pollMs() * 1.5;
      const pendingRead = hasPlace() && applies(pending) ? read(true, true) : undefined;
      return Promise.all([pendingRead, sendVisit()]).then(() => undefined);
    },
    forget(): void {
      mayAsk = false; stop();
      visiting?.abort(); visiting = undefined; seenQueued = false;
      resetSource(pending); resetSource(updates);
    },
    begin(): void { mayAsk = true; },
    dispose(): void { seenChannel?.close(); },
  };
}
