import type { PageModules } from './modules';
import { asObject, stringList } from '../domain/config';
import { dialogList } from '../domain/dialog-list';
import { isAbortError } from '../domain/http';
import type { WriteScope } from '../domain/write-scope';
import { notSavedReason } from './autosave';
import { asHtml, eventDetail } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ApplyToUsersDeps = Pick<PageModules, 'context' | 'autosave' | 'mediaTagsTab'>;

/** What to add when some users' files could not be written, from the answer's lists of user ids ('' when all were). */
function notUpdated(...lists: unknown[]): string {
    const count = new Set(lists.flatMap(stringList)).size;
    return count ? '\n\nNot everything could be updated for ' + count + (count === 1 ? ' user' : ' users') + '. The server log says who and why.' : '';
}

/** Copies saved settings into the personal settings of every user. */
export function createApplyToUsers(m: ApplyToUsersDeps) {
    const { ApiClient, Dashboard, JEAdmin, lifecycle } = m.context;

    /**
     * Ask, save what is on screen, then run one request for the account that asked. When someone else signs in
     * meanwhile it stops without a word.
     * @param properties The settings it copies, when that is not all of them.
     */
    async function afterSaving(question: string, title: string | undefined, failed: string, request: () => Promise<{ title: string; message: string }>, properties?: readonly string[]): Promise<void> {
        const scope: WriteScope = m.mediaTagsTab.jeWriteOrigin();
        if (!await JEAdmin.confirm(question, title) || !scope.isCurrent()) return;
        Dashboard.showLoadingMsg();
        try {
            await m.autosave.saveNow();
            scope.throwIfStale();
            const answer = await request();
            scope.throwIfStale();
            JEAdmin.markApplied(properties);
            Dashboard.alert(answer);
        } catch (error) {
            if (isAbortError(error)) return;
            console.error('[JE] Applying settings to all users failed:', error);
            Dashboard.alert({ title: 'Error', message: notSavedReason(error) ?? failed });
        } finally {
            Dashboard.hideLoadingMsg();
        }
    }

    /** Every plugin setting that users also hold personally. */
    function applyAll(): Promise<void> {
        return afterSaving(
            "Are you sure?\n\nThis copies the saved Display/Playback/etc. values into every user's Enhanced Panel settings, replacing anything they've customized for themselves. This cannot be undone per-user; each user would have to re-apply their own preferences afterward.",
            undefined,
            'Failed to apply settings to all users. Check server logs for details.',
            async () => {
                const result = asObject(await ApiClient.ajax({ type: 'POST', url: ApiClient.getUrl('/JellyfinEnhanced/reset-all-users-settings'), dataType: 'json' }));
                const missed = notUpdated(result.skippedSettingsUserIds, result.skippedHcUserIds, result.skippedSpoilerGuardUserIds);
                return {
                    title: missed ? 'Applied to some users' : 'Success',
                    message: (missed ? 'Applied, but not to everyone.' : 'Applied to all users.') + missed + '\n\nOpen pages follow at once.',
                };
            },
        );
    }

    /** Only the settings a card's banner lists (the server copies just those). */
    function applySelected(event: Event): Promise<void> {
        const detail = eventDetail(event);
        const properties = stringList(detail.props);
        if (!properties.length) return Promise.resolve();
        return afterSaving(
            'Apply these settings to every user?\n\n' + dialogList(stringList(detail.labels)) + '\n\nChanges waiting for Apply are not included. Only these settings change; every other personal setting stays as it is.'
                + (properties.includes('DefaultSubtitleStyle') ? ' The subtitle style brings its colours, also for users who picked subtitle colours of their own.' : ''),
            'Apply to all users',
            'Could not apply the settings to all users. Check the server logs for details.',
            async () => {
                const result = asObject(await ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl('/JellyfinEnhanced/apply-user-settings'),
                    contentType: 'application/json',
                    dataType: 'json',
                    data: JSON.stringify({ properties }),
                }));
                const unsupported = stringList(result.unsupported);
                return {
                    title: 'Applied',
                    message: 'Applied ' + result.applied + ' setting(s) to ' + result.userCount + ' user(s). Open pages show the change at once.'
                        + (unsupported.length ? '\n\nNot applied (no personal copy exists): ' + unsupported.join(', ') : '')
                        + notUpdated(result.skippedUserIds),
                };
            },
            properties,
        );
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        asHtml(document.querySelector('#resetAllUserSettingsBtn'))?.addEventListener('click', () => void applyAll());
        JEAdmin.onDocument('jea-apply-selected', event => void applySelected(event), lifecycle.signal);
    }

    return { wire };
}
