import type { Item } from './types';

/** What a person decided about a request. `unsure`: nobody knows what became of it; its buttons wait until the list was read again. */
export type Decision = 'approve' | 'decline' | 'remove' | 'unsure';
/** `settled`: Seerr has it, and it was the how manieth that ended. */
export interface Made { readonly decision: Decision; settled?: number }
/** The decisions the read list does not know of yet, by request; the newest of a request last. */
export type Decisions = Map<string, Made[]>;

/** What Seerr says of a title as soon as its request is decided. Any other status is the title's own: some of it is there already. */
const NEXT_STATUS: Readonly<Partial<Record<Decision, string>>> = { approve: 'Approved', decline: 'Declined' };

function decided(item: Item, decision: Decision): Item {
  if (decision === 'unsure') return { ...item, unsure: true };
  return { ...item, requestStatus: decision === 'approve' ? 2 : 3, mediaStatus: item.mediaStatus === 'Pending' ? NEXT_STATUS[decision] : item.mediaStatus };
}

/** The requests as they are with what was decided about them. A decided one stays in its place, so nothing moves under a second press. */
export function withDecisions(items: Item[], decisions: Decisions | undefined): Item[] {
  if (!decisions?.size) return items;
  return items.flatMap(item => {
    const made = decisions.get(String(item.id)) ?? [];
    if (made.some(({ decision }) => decision === 'remove')) return [];
    return [made.reduce((now, { decision }) => decided(now, decision), item)];
  });
}
