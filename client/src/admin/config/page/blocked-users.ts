import type { PageModules } from './modules';
import { asList, text } from '../domain/config';
import { answerLost, importPayload } from '../domain/seerr-import';
import { requestFailureWithBody } from '../domain/http';
import { asHtml, needControl, needHtml } from './dom';
import { createUserChecklist, listedUsers } from './user-checklist';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type BlockedUsersDeps = Pick<PageModules, 'context' | 'autosave' | 'mediaTagsTab'>;

export function createBlockedUsers(m: BlockedUsersDeps) {
    const { ApiClient } = m.context;

        /** Shows the scroll hint while the list goes on below what is visible. */
        function updateScrollHint() : void {
            const container = asHtml(document.getElementById('blockedUsersContainer'));
            const scrollHint = asHtml(document.getElementById('blockedUsersScrollHint'));
            if (!container || !scrollHint) return;
            const atBottom = container.scrollHeight - container.scrollTop <= container.clientHeight + 4;
            scrollHint.style.display = (container.scrollHeight > container.clientHeight && !atBottom) ? 'block' : 'none';
        }

        const list = createUserChecklist(m, {
            setting: 'JellyseerrImportBlockedUsers',
            inputId: 'jellyseerrImportBlockedUsers',
            listId: 'blockedUsersContainer',
            countId: 'blockedUsersCount',
            boxClass: 'blockedUserCheckbox',
            ticked: 'blocked',
            users: async () => listedUsers(await ApiClient.getUsers(), 'Name'),
            emptyText: 'No users found.',
            drawn: () => { requestAnimationFrame(updateScrollHint); },
        });

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        needHtml(document.getElementById('blockedUsersContainer')).addEventListener('scroll', updateScrollHint);
        needHtml(document.getElementById('btnImportJellyseerrUsers')).addEventListener('click', async () => {
            const btn = needControl(document.getElementById('btnImportJellyseerrUsers'));
            const resultDiv = needHtml(document.getElementById('importUsersResult'));
            // The import follows a finished save, outside its queue, so it holds its own scope.
            const scope = m.mediaTagsTab.jeWriteOrigin();
            btn.disabled = true;
            btn.textContent = 'Saving config...';
            resultDiv.style.display = 'none';

            try {
                // Save config first so the server uses the current blocklist
                await m.autosave.saveNow();
                if (m.autosave.held.length) throw new Error('changes are waiting for Apply');
            } catch (e) {
                if (!scope.isCurrent()) {
                    btn.disabled = false;
                    btn.textContent = 'Import Users Now';
                    return;
                }
                resultDiv.style.display = 'block';
                resultDiv.textContent = (m.autosave.held.length ? 'Apply or discard the waiting changes first.' : 'Could not save config.') + ' Import was not attempted.';
                resultDiv.style.color = 'var(--je-bad-text)';
                console.error('Config save failed before import:', e);
                btn.disabled = false;
                btn.textContent = 'Import Users Now';
                return;
            }

            try {
                scope.throwIfStale();
                btn.textContent = 'Importing...';
                const response = await ApiClient.fetch({
                    url: ApiClient.getUrl('JellyfinEnhanced/jellyseerr/import-users'),
                    type: 'POST',
                    dataType: 'json'
                });

                // Handle different response shapes defensively (object, wrapped object, or JSON string)
                scope.throwIfStale();
                const payload = importPayload(response);

                const usersImported = Number(payload.usersImported);
                const totalUsers = Number(payload.totalUsers);
                const importedCount = Number.isFinite(usersImported) ? usersImported : 0;
                const totalCount = Number.isFinite(totalUsers) ? totalUsers : 0;
                const errors = asList(payload.errors);

                resultDiv.style.display = 'block';
                // surface backend errors[] so the admin sees WHY
                // partial imports failed (email collision, 401, etc.) instead
                // of a flat "Imported 0 new users" with no diagnosis.
                while (resultDiv.firstChild) resultDiv.removeChild(resultDiv.firstChild);
                const summary = document.createElement('div');
                summary.textContent = 'Imported ' + importedCount + ' new user(s) out of ' + totalCount + ' total.';
                summary.style.color = errors.length > 0 ? 'var(--je-warn-text)' : 'var(--je-good-text)';
                resultDiv.appendChild(summary);
                if (errors.length > 0) {
                    const list = document.createElement('ul');
                    list.style.marginTop = '6px';
                    list.style.color = 'var(--je-bad-text)';
                    list.style.fontSize = '0.9em';
                    for (const err of errors) {
                        const li = document.createElement('li');
                        li.textContent = String(err);
                        list.appendChild(li);
                    }
                    resultDiv.appendChild(list);
                }
            } catch (e) {
                const failure = await requestFailureWithBody(e);
                const answer = failure.body;
                if (!scope.isCurrent()) return;
                resultDiv.style.display = 'block';
                while (resultDiv.firstChild) resultDiv.removeChild(resultDiv.firstChild);
                const msg = document.createElement('div');
                // The server knows whether Seerr refused, was silent, or was asked a moment ago.
                msg.textContent = answerLost(failure)
                    ? "Jellyfin's answer did not arrive. The import may still be running; check the users in Seerr before trying again. If they do not appear, check the Seerr configuration and the API key."
                    : text(answer?.error) || 'Import failed. Check Seerr configuration and API key permissions.';
                msg.style.color = 'var(--je-bad-text)';
                resultDiv.appendChild(msg);
                // Show response.errors[] when the server returned 502 with structured errors.
                const detailErrors = asList(answer?.errors);
                if (detailErrors.length > 0) {
                    const list = document.createElement('ul');
                    list.style.marginTop = '6px';
                    list.style.color = 'var(--je-bad-text)';
                    list.style.fontSize = '0.9em';
                    for (const err of detailErrors) {
                        const li = document.createElement('li');
                        li.textContent = String(err);
                        list.appendChild(li);
                    }
                    resultDiv.appendChild(list);
                }
                console.error('User import failed:', e);
            } finally {
                btn.disabled = false;
                btn.textContent = 'Import Users Now';
            }
        });
    }

    return {
        wire,
        show: list.show,
        value: list.value,
    };
}
