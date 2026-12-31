import type { PageModules } from './modules';
import { asObject, asObjects, shown, text } from '../domain/config';
import { NOBODY_TICKED, maintenanceUserIds } from '../domain/config-values';
import { asHtml, needControl, needHtml, needInput } from './dom';
import { whenSeen } from './when-seen';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type MaintenanceDeps = Pick<PageModules, 'context' | 'autosave'>;

export function createMaintenance(m: MaintenanceDeps) {
    const { ApiClient, lifecycle } = m.context;

        // ── Maintenance mode: user checklist ─────────────────────────────────────

        /** True while the boxes show the stored selection; until the list answers, a save keeps the stored value. */
        let usersLoaded = false;
        /** Only the latest read of the list is shown: a later one was started for other stored ids. */
        let usersRequest = 0;

        /** Ends the wait for the card to come on screen. */
        let stopWaiting: (() => void) | null = null;

        /** The stored selection was read: the card asks for the users and the server's time when the administrator comes to it. */
        function showMaintenance() : void {
            usersLoaded = false;
            usersRequest++;
            stopWaiting?.();
            const list = needHtml(document.getElementById('je-mm-user-list'));
            stopWaiting = whenSeen(list.closest('fieldset') ?? list, lifecycle, () => {
                loadMaintenanceUsers();
                readServerTime();
            });
        }

        function loadMaintenanceUsers() : void {
            stopWaiting?.();
            usersLoaded = false;
            const request = ++usersRequest;
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Users'),
                dataType: 'json'
            }).then(function(users) {
                if (request !== usersRequest || lifecycle.disposed) return;
                const inner = asHtml(document.getElementById('je-mm-users-inner'));
                if (!inner) return;
                inner.innerHTML = '';

                const list = asObjects(users);
                if (list.length === 0) {
                    const msg = document.createElement('div');
                    msg.style.cssText = 'opacity:0.55;font-size:0.875em;';
                    msg.textContent = 'No non-admin users found.';
                    inner.appendChild(msg);
                    return;
                }

                // Collect any pre-selected IDs stored on the container by loadConfig
                const listEl = needHtml(document.getElementById('je-mm-user-list'));
                let preselect = [];
                try { preselect = JSON.parse(listEl.dataset.preselect || '[]'); } catch (e) {}
                const preselectAll = preselect.length === 0 && listEl.dataset.preselect !== NOBODY_TICKED;

                const grid = document.createElement('div');
                grid.className = 'jea-usergrid';

                list.forEach(function(u) {
                    // Handle both camelCase and PascalCase from the API
                    const uid  = shown(u.id)  || shown(u.Id)  || '';
                    const uname = shown(u.username) || shown(u.Username) || uid;

                    const checked = preselectAll || preselect.indexOf(uid) !== -1;

                    const label = document.createElement('label');
                    label.style.cssText = 'display:flex;align-items:center;gap:0.45em;padding:0.3em 0.2em;cursor:pointer;border-radius:4px;min-width:0;';

                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.className = 'je-mm-user-cb';
                    cb.value = uid;
                    cb.checked = checked;
                    cb.style.flexShrink = '0';

                    const avatar = document.createElement('span');
                    avatar.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;' +
                        'width:26px;height:26px;border-radius:50%;background:var(--je-surface-3);' +
                        'font-size:0.7em;font-weight:700;flex-shrink:0;overflow:hidden;';
                    const fallbackLetter = document.createTextNode((uname || '?').charAt(0).toUpperCase());
                    // Users without a profile picture get the letter straight
                    // away instead of an image request that can only 404 (an
                    // older server omits hasImage: try the picture as before).
                    const hasImage = u.hasImage !== undefined ? u.hasImage : u.HasImage;
                    if (hasImage === false) {
                        avatar.appendChild(fallbackLetter);
                    } else {
                        // Try to load the user's actual Jellyfin profile picture
                        const img = document.createElement('img');
                        // One request per user: only for those scrolled to.
                        img.setAttribute('loading', 'lazy');
                        img.style.cssText = 'width:26px;height:26px;border-radius:50%;object-fit:cover;display:block;';
                        img.src = ApiClient.getUrl('/UserImage', { userId: uid });
                        img.alt = '';
                        img.onerror = function() {
                            img.style.display = 'none';
                            avatar.appendChild(fallbackLetter);
                        };
                        avatar.appendChild(img);
                    }

                    const name = document.createElement('span');
                    name.className = 'jea-username';
                    name.textContent = uname;

                    label.appendChild(cb);
                    label.appendChild(avatar);
                    label.appendChild(name);
                    grid.appendChild(label);
                });

                inner.appendChild(grid);
                usersLoaded = true;
                // All users, chosen meanwhile, is a change, and not what the boxes filled in.
                if (needInput(document.getElementById('mmUsers_select')).checked && maintenanceUserIds(text(m.autosave.stored.MaintenanceModeAffectedUsers)).length) m.autosave.listArrived('MaintenanceModeAffectedUsers');
            }).catch(function() {
                if (request !== usersRequest || lifecycle.disposed) return;
                usersLoaded = false;
                const inner = asHtml(document.getElementById('je-mm-users-inner'));
                if (!inner) return;
                inner.innerHTML = '';
                const msg = document.createElement('div');
                msg.style.cssText = 'opacity:0.55;font-size:0.875em;';
                msg.textContent = 'Failed to load users.';
                inner.appendChild(msg);
            });
        }

        /** Shows the inline warning when the daily window's start and end time are equal. */
        function updateMaintenanceScheduleWarning() : void {
            const start = needControl(document.getElementById('maintenanceScheduleStart')).value;
            const end = needControl(document.getElementById('maintenanceScheduleEnd')).value;
            needHtml(document.getElementById('mmScheduleSameTimeWarning')).style.display = start && start === end ? '' : 'none';
        }

        /**
         * Shows the server's current time under the daily window: the window runs on the server's
         * clock, which in containers is often UTC rather than the admin's time zone.
         */
        function readServerTime() : void {
            ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/JellyfinEnhanced/MaintenanceMode/Status'),
                dataType: 'json'
            }).then(function(response) {
                if (lifecycle.disposed) return;
                const status = asObject(response);
                const el = asHtml(document.getElementById('mmServerTimeHint'));
                if (!el || !status || !status.ServerLocalTime) return;
                el.textContent = 'Server time is now ' + status.ServerLocalTime + ' (UTC' + status.ServerUtcOffset + '). Set the window in this time zone.';
            }).catch(function() { /* hint only */ });
        }

        function setupMaintenanceModeControls() : void {
            ['maintenanceScheduleStart', 'maintenanceScheduleEnd'].forEach(function(id) {
                needHtml(document.getElementById(id)).addEventListener('input', updateMaintenanceScheduleWarning);
            });

            // Show/hide user checklist based on radio selection
            document.querySelectorAll<HTMLInputElement>('input[name="maintenanceModeUsers"]').forEach(function(radio) {
                radio.addEventListener('change', function() {
                    const listEl = needHtml(document.getElementById('je-mm-user-list'));
                    if (radio.value === 'select') {
                        listEl.style.display = '';
                        // Read once: drawing the list again would put the ticks back to the stored ones.
                        if (!usersLoaded) loadMaintenanceUsers();
                    } else {
                        listEl.style.display = 'none';
                    }
                });
            });

            // Select All / Deselect All buttons
            needHtml(document.getElementById('je-mm-select-all')).addEventListener('click', function() {
                document.querySelectorAll<HTMLInputElement>('.je-mm-user-cb').forEach(function(cb) { cb.checked = true; });
            });
            needHtml(document.getElementById('je-mm-deselect-all')).addEventListener('click', function() {
                document.querySelectorAll<HTMLInputElement>('.je-mm-user-cb').forEach(function(cb) { cb.checked = false; });
            });
        }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        setupMaintenanceModeControls();
    }

    return {
        wire,
        showMaintenance,
        get usersLoaded() { return usersLoaded; },
        updateMaintenanceScheduleWarning,
    };
}
