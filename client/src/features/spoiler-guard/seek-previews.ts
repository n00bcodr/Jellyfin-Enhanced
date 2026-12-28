/**
 * The pictures above the time line of Jellyfin's player are cut from sheets whose address is the same with and without a guard,
 * and a browser keeps a sheet for weeks: one from before its title was guarded would be shown after it. While something is
 * guarded, the address names the list, so that no copy from before a change of it is taken. For whoever guards nothing it stays
 * as Jellyfin has it. (Asking the server about every copy would show: each sheet would wait for the answer.)
 */
import { spoilerHost } from './host';
const { internal, host } = spoilerHost();
const sheet = /\bVideos\/[^/?]+\/Trickplay\//i;
const marked = new WeakSet<object>();

/** Once per client: signing in to another server brings a new one. */
internal.markSeekPreviews = function() {
    const client = host.ApiClient, address = client?.getUrl;
    if (!client || !address || marked.has(client)) return;
    marked.add(client);
    client.getUrl = function(name, params, ...rest) {
        const list = sheet.test(name) ? internal.listName() : '';
        return address.call(this, name, list ? { ...params, jeGuarded: list } : params, ...rest);
    };
};
