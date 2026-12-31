import type { PageModules } from './modules';
import { NOBODY_TICKED, maintenanceUserIds, shownMaintenanceUsers } from '../domain/config-values';
import { asObject, text, type AdminConfig } from '../domain/config';
import { isAbortError } from '../domain/http';
import type { WriteScope } from '../domain/write-scope';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type MaintenanceSwitchDeps = Pick<PageModules, 'context'>;

export function createMaintenanceSwitch(m: MaintenanceSwitchDeps) {
    const { ApiClient } = m.context;

    function post(action: string, body?: object, query?: Record<string, boolean>): Promise<unknown> {
        return ApiClient.ajax({
            type: 'POST',
            url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/' + action, query),
            ...(body ? { contentType: 'application/json', dataType: 'json', data: JSON.stringify(body) } : {}),
        });
    }

    /**
     * Turn maintenance mode on or off for the users concerned, to match what was just applied.
     * @param wasOn Whether it was on before: a window already running was announced when it started.
     */
    async function follow(config: AdminConfig, wasOn: boolean, scope: WriteScope): Promise<void> {
        if (!config.MaintenanceModeEnabled) {
            // With the daily schedule on, "manual off" must leave a scheduled window running;
            // with it off, nothing should be active, so end a scheduled window right away too.
            await post('Disable', undefined, { includeScheduled: !config.MaintenanceScheduleEnabled });
            return;
        }
        const users = shownMaintenanceUsers(text(config.MaintenanceModeAffectedUsers));
        if (users === NOBODY_TICKED) throw new Error('the stored choice of affected users cannot be read');
        const answer = asObject(await post('Enable', {
            message: config.MaintenanceModeMessage || '',
            notificationMessage: config.MaintenanceModeNotificationMessage || '',
            durationMinutes: config.MaintenanceModeDurationMinutes || 0,
            action: config.MaintenanceModeAction || 'disable_accounts',
            affectedUserIds: maintenanceUserIds(users),
        }));
        scope.throwIfStale();
        if (!wasOn) await announce(config);
        // The window is open for everybody else, and the server goes on trying.
        if (answer.success === false) throw new Error('Jellyfin could not switch off every account');
    }

    /** A native Jellyfin message to all active sessions: it reaches clients without this plugin's script too, such as TV apps, whatever the Active Streams setting. */
    async function announce(config: AdminConfig): Promise<void> {
        try {
            await post('Broadcast', {
                header: 'Server Maintenance',
                text: text(config.MaintenanceModeNotificationMessage).trim() || text(config.MaintenanceModeMessage).trim()
                    || 'Server maintenance is starting. Please finish up and try again later.',
                timeoutMs: 30000,
            });
        } catch (error) {
            if (isAbortError(error)) throw error;
            console.warn('[JE] Maintenance broadcast failed (no active sessions?):', error);
        }
    }

    return { follow };
}
