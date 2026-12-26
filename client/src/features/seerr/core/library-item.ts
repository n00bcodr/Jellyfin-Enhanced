interface ItemIds { jellyfinMediaId?: unknown; jellyfinMediaId4k?: unknown; jellyfinMediaIdHidden?: unknown; jellyfinMediaId4kHidden?: unknown }
/**
 * The item a link may open. Seerr names the same one to everybody, and the server marks those this user cannot open
 * (a library they do not have, or an item that is gone). The status still goes by the id itself.
 */
export function openableItemId(info: ItemIds | null | undefined, is4k = false): string | null {
    const id = is4k ? info?.jellyfinMediaId4k : info?.jellyfinMediaId;
    const hidden = is4k ? info?.jellyfinMediaId4kHidden : info?.jellyfinMediaIdHidden;
    return typeof id === 'string' && id !== '' && hidden !== true ? id : null;
}
