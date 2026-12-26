import { activeContainer } from './active-container';
import type { State } from './types';

/** Sent on the document when the page has read the requests, or an action on one has ended: what counts them counts again. */
export const REQUESTS_CHANGED = 'je:requests-changed';

export interface RequestsChangedDetail { shown?: boolean }

export function announceRequestsChanged(shown?: boolean): void {
  document.dispatchEvent(new CustomEvent<RequestsChangedDetail>(REQUESTS_CHANGED, shown === undefined ? undefined : { detail: { shown } }));
}

/**
 * Tracks whether a loaded Requests list was actually on screen (not behind another Home tab or in a background browser
 * tab). A list that arrived while hidden triggers one reload when the tab returns so it counts as seen without auto-refresh.
 */
export function createRequestsVisibility(
  state: State,
  listen: (target: EventTarget, type: string, listener: EventListener) => void,
  onReturn: () => void,
) {
  const pageShown = (): boolean => (activeContainer(state)?.getClientRects().length || 0) > 0;
  let loadedInBackground = false;
  listen(document, 'visibilitychange', () => {
    if (document.hidden || !loadedInBackground) return;
    loadedInBackground = false;
    if (pageShown()) onReturn();
  });
  return {
    reset(): void { loadedInBackground = false; },
    loaded(announce: boolean): void {
      const shown = !document.hidden && pageShown();
      loadedInBackground = document.hidden;
      if (announce) announceRequestsChanged(shown);
    },
  };
}

/** Sent when a waiting request was decided on this page before Seerr knows it, and when Seerr has it or it did not happen. */
export const WAITING_CHANGED = 'je:requests-waiting';
export type WaitingStep = 'decided' | 'settled' | 'undone';

export function announceWaiting(step: WaitingStep): void {
  document.dispatchEvent(new CustomEvent<WaitingStep>(WAITING_CHANGED, { detail: step }));
}
