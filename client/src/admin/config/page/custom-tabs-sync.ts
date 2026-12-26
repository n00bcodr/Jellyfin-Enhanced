import type { PageModules } from './modules';
import { managesCustomTabs, type OthersEntries } from '../domain/custom-tabs';
import type { WriteScope } from '../domain/write-scope';
import { isAbortError } from '../domain/http';
import { postSettings } from './settings-post';
import type { CustomTabsSyncResult } from './types';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type CustomTabsSyncDeps = Pick<PageModules, 'context' | 'customTabs' | 'mediaTagsTab' | 'plugins'>;

/** What one look at the list, with a write where it was needed, came to. */
interface Look {
    problem: string | null;
    status: CustomTabsSyncResult['status'];
}

export function createCustomTabsSync(m: CustomTabsSyncDeps) {
    const { ApiClient, Dashboard, lifecycle, page, pluginId } = m.context;

    const UNRECORDED = 'Custom Tabs has the new entry, but Jellyfin Enhanced could not save its ownership record. '
        + 'JE will not be able to clean this entry up on a later toggle change. '
        + 'To restore JE management: open the Custom Tabs plugin, delete the JE-managed entry there, then switch the auto-create setting here off and on again; JE will recreate it and record ownership properly.';

    /** How often the list of the Custom Tabs plugin is written at most: once, and again when somebody else wrote it too. */
    const WRITES = 3;

    /** Who owed a sync while plugin detection was open or failed; paid once detection settles for the same account. */
    let owed: { origin: WriteScope; told: boolean } | null = null;
    /** Syncs run one at a time, whether started by a save or once plugin detection settles. */
    let queue: Promise<unknown> = Promise.resolve();

    const canAlert = (): boolean => !lifecycle.disposed && page.isConnected && !page.classList.contains('hide');

    function serialize<T>(task: () => Promise<T>): Promise<T> {
        const next = queue.then(task);
        queue = next.then(() => undefined, () => undefined);
        return next;
    }

    /**
     * Bring the Custom Tabs plugin in line with the stored settings. Its list can only be read and written as a whole, so
     * of two administrators who change an entry at the same moment the second one to write takes back what the first one
     * did. What was written is therefore looked at once more.
     * @returns What to tell the administrator, and whether the sync skipped because plugin detection did not complete.
     */
    async function sync(scope: WriteScope): Promise<{ problem: string | null; unprobed: boolean }> {
        /** From the first look at which an entry was ours: another administrator may have removed one that this page put back. */
        const others: OthersEntries = {};
        for (let write = 1; ; write++) {
            const { problem, status } = await syncOnce(scope, others).catch((error: unknown): Look => {
                if (write === 1 || isAbortError(error)) throw error;
                return { problem: String(error), status: 'unread' };
            });
            if (write > 1 && status === 'unread') {
                // What this page wrote is there. Only whether somebody else wrote at the same moment is not known.
                console.warn('[JE] The Custom Tabs entries could not be looked at again:', problem);
                return { problem: null, unprobed: false };
            }
            if (problem || status !== 'ok' || write === WRITES) {
                return { problem, unprobed: status === 'skipped' && m.plugins.hasCustomTabs !== false };
            }
        }
    }

    /** Records which entries are ours, too. Only the changed ownership flags are written, over what the server holds now. */
    async function syncOnce(scope: WriteScope, others: OthersEntries): Promise<Look> {
        const config = await ApiClient.getPluginConfiguration(pluginId);
        scope.throwIfStale();
        const result = await m.customTabs.syncAllManagedCustomTabs(config, scope, others);
        scope.throwIfStale();
        const owned = result.ownedUpdates.filter(update => (config[update.ownedKey] === true) !== update.value);
        if (owned.length) {
            try {
                const answer = await postSettings(ApiClient, Object.fromEntries(owned.map(update => [update.ownedKey, update.value])));
                if (answer.kind !== 'saved') throw new Error('the server refused the ownership record');
            } catch (error) {
                scope.throwIfStale();
                console.error('[JE] Failed to persist Custom Tabs owned-flag updates:', error);
                return { problem: UNRECORDED, status: result.status };
            }
        }
        return { problem: result.ok ? null : result.detail || 'See browser console for details.', status: result.status };
    }

    /** Run one serialized sync for `origin` (captured before any wait); alerts only while this page is still shown. */
    function runSync(origin: WriteScope, told = false): Promise<void> {
        return serialize(async () => {
            origin.throwIfStale();
            if (m.plugins.checking) {
                owed ??= { origin, told };
                return;
            }
            let problem: string | null;
            let unprobed = false;
            try {
                const outcome = await m.mediaTagsTab.jeHoldMediaTags(scope => {
                    origin.throwIfStale();
                    return sync(scope);
                });
                problem = outcome.problem;
                unprobed = outcome.unprobed;
            } catch (error) {
                if (isAbortError(error)) throw error;
                console.error('[JE] Custom Tabs sync failed:', error);
                problem = 'The saved settings could not be read again.';
            }
            const show = !!problem && !(unprobed && told) && canAlert() && origin.isCurrent();
            if (unprobed) owed ??= { origin, told: told || show };
            if (show) {
                Dashboard.alert({
                    title: 'Custom Tabs sync issue',
                    message: 'Your settings were saved, but the Custom Tabs entry could not be updated.\n\n' + problem,
                });
            }
        });
    }

    /** After a save: when a setting that decides about a Custom Tabs entry changed, sync them, or note it while plugins are still being checked. */
    async function afterSave(names: readonly string[]): Promise<void> {
        if (!names.some(managesCustomTabs)) return;
        const origin = m.mediaTagsTab.jeWriteOrigin();
        if (m.plugins.checking) {
            owed = { origin, told: false };
            return;
        }
        owed = null;
        await runSync(origin);
    }

    /** Plugin detection (and Custom Tabs config check, if active) just settled: pay any sync owed from saves during the check. */
    function pluginsSettled(): void {
        if (!owed) return;
        const { origin, told } = owed;
        owed = null;
        if (!origin.isCurrent()) return;
        if (m.plugins.hasCustomTabs === false) return;
        if (lifecycle.disposed && m.plugins.customTabsCompatState !== 'ok') return;
        void runSync(origin, told).catch((error: unknown) => {
            if (!isAbortError(error)) console.error('[JE] Custom Tabs sync failed:', error);
        });
    }

    return { afterSave, pluginsSettled };
}
