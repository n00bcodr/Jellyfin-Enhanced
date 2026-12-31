/** @file What Jellyfin says about bookmarked items: many are asked for in one request. */
import { isMissingItem } from '../shared/item-domain';
import { inTime, lease, readItem, readItems, type BookmarkApiClient, type BookmarkHost } from './host';
import type { Item } from './types';

/** `orphaned`: the server says it is gone; `loadFailed`: it could not be asked (`error`: why). */
export interface Info { item: Item | null; orphaned: boolean; loadFailed: boolean; error?: unknown }

/** Items in one request: their ids are 1,750 characters of its address, and some proxies (IIS) take 2,048 after the question mark. */
const BATCH = 50;
const REQUESTS_AT_ONCE = 4;

const plainId = (id: string): string => id.replace(/-/g, '').toLowerCase();
const FAILED: Info = { item: null, orphaned: false, loadFailed: true };

/** Does `work` for each, a few at a time. */
async function forEach<T>(things: readonly T[], work: (thing: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let thing = things[next++]; thing !== undefined; thing = things[next++]) await work(thing);
  };
  await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, things.length) }, worker));
}

/** The items with these ids, as the signed-in user may see them. Never rejects: what failed says so, and so does what was not asked any more because the user changed. */
export async function askForItems(JE: BookmarkHost, api: BookmarkApiClient, itemIds: Iterable<string>): Promise<Map<string, Info>> {
  const answers = new Map<string, Info>(), userId = api.getCurrentUserId(), ids = [...new Set(itemIds)];
  if (!userId) return new Map(ids.map(id => [id, FAILED]));
  const asked = ids.filter(id => {
    if (!id) answers.set(id, { item: null, orphaned: true, loadFailed: false });
    return !!id;
  });
  const unlisted: string[] = [], isCurrent = lease(JE);
  const batches = Array.from({ length: Math.ceil(asked.length / BATCH) }, (_, i) => asked.slice(i * BATCH, (i + 1) * BATCH));
  await forEach(batches, async batch => {
    if (!isCurrent()) { for (const id of batch) answers.set(id, FAILED); return; }
    try {
      const found = new Map(readItems(await inTime(api.ajax({
        type: 'GET', url: api.getUrl('/Items', { userId, Ids: batch.join(',') }), dataType: 'json'
      }))).map(item => [plainId(item.Id), item]));
      for (const id of batch) {
        const item = found.get(plainId(id));
        if (item) answers.set(id, { item, orphaned: false, loadFailed: false });
        else unlisted.push(id);
      }
    } catch (error) {
      console.warn(`Failed to fetch ${batch.length} items:`, error);
      for (const id of batch) answers.set(id, { ...FAILED, error });
    }
  });
  // A list leaves out more than what is gone (a title the user hid): only the item's own "not found" says that.
  await forEach(unlisted, async id => {
    if (!isCurrent()) { answers.set(id, FAILED); return; }
    try {
      answers.set(id, { item: readItem(await inTime(JE.helpers?.getItemCached ? JE.helpers.getItemCached(id, { userId }) : api.getItem(userId, id))), orphaned: false, loadFailed: false });
    } catch (error) {
      console.warn(`Failed to fetch item ${id}:`, error);
      answers.set(id, isMissingItem(error) ? { item: null, orphaned: true, loadFailed: false } : { ...FAILED, error });
    }
  });
  return answers;
}
