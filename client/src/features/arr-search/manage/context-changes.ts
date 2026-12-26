import type { ArrContext, InstanceRef, StatusAnswer } from '../types';

/**
 * No instance is known to track the item, but not every one could be checked: it may be tracked all the same, so
 * "not tracked" is not said and the context is read again.
 */
export const isUnresolved = (context: ArrContext): boolean => !context.targets.length && !context.resolutionComplete;
/** Some instance tracks the item, and another did not answer: its switch may still be missing. */
export const isPartial = (context: ArrContext): boolean => context.targets.length > 0 && !context.resolutionComplete;

const sameInstances = (a: readonly InstanceRef[], b: readonly InstanceRef[]): boolean => {
    const names = (list: readonly InstanceRef[]): string => JSON.stringify([...new Set(list.map(entry => entry.instanceName))].sort());
    return names(a) === names(b);
};
/** Whether an incomplete context read again says something new: every instance answered, or other ones did or failed. */
export const hasContextChanged = (shown: ArrContext, next: ArrContext): boolean => next.resolutionComplete
    || !sameInstances(next.targets, shown.targets) || !sameInstances(next.errors, shown.errors);

/**
 * Whether a status answer shows that the instances tracking the item are not the ones on screen any more: a name now
 * stands for another server (its revision changed), or, in a complete answer that lists them, there are other ones.
 * A revision missing on either side says nothing.
 */
export function haveTargetsMoved(shown: ArrContext, status: StatusAnswer): boolean {
    const revisions = new Map(shown.targets.map(target => [target.instanceName, target.revision]));
    const moved = [...status.items, ...status.errors, ...(status.targets ?? [])].some(({ instanceName, revision }) => {
        const known = revisions.get(instanceName);
        return Boolean(revision && known) && known !== revision;
    });
    return moved || (status.targets !== undefined && status.isComplete && !sameInstances(status.targets, shown.targets));
}
