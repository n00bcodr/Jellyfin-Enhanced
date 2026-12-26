/** The document event a successful item-menu write (Search, grab, add, monitor) announces its item with. */
export const TOUCHED_EVENT = 'je-arr-touched';

export interface ArrTouchedDetail { readonly itemId: string }

/** The item id a `je-arr-touched` event carries (unchecked: any script can dispatch one). */
export function touchedItem(event: Event): unknown {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    return typeof detail === 'object' && detail !== null && 'itemId' in detail ? detail.itemId : null;
}
