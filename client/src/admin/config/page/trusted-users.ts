import { createUserChecklist, listedUsers, type UserChecklistDeps } from './user-checklist';

/** The Trusted Users card: non-administrators who get what is otherwise admin-only (the server decides). */
export function createTrustedUsers(m: UserChecklistDeps) {
    const { ApiClient } = m.context;
    return createUserChecklist(m, {
        setting: 'TrustedUsers',
        inputId: 'trustedUsers',
        listId: 'trustedUsersContainer',
        countId: 'trustedUsersCount',
        boxClass: 'trustedUserCheckbox',
        ticked: 'allowed',
        // The maintenance card's list: everyone but the administrators, who have all of it already. Jellyfin's own list of
        // users comes with all their permissions and preferences, over half a second for 200 of them.
        users: async () => listedUsers(await ApiClient.ajax({
            type: 'GET', url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Users'), dataType: 'json',
        }), 'Username'),
        emptyText: 'No non-admin users found.',
    });
}
