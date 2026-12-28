/** Saves the user's keys, on top of what another tab or device has set since this page heard of them (docs/rewrite/live.md). */
import { answerFirst, type StillSaving } from '../../core/answer-first';
import { readSaved, saveOnStored, type SaveOnStored } from '../shared/saved-answer';
import { apiClient, currentUserKey, type PanelBridge, type Shortcut, type ShortcutsDocument } from './host';

type Deps = Pick<PanelBridge, 't' | 'toast' | 'core' | 'session' | 'live' | 'saveUserSettings'> & { stillSaving?: StillSaving };

/** What was changed in a list and is not stored yet: the actions with their keys. A list the server sends takes that one's place, without it. */
const notStored = new WeakMap<readonly Shortcut[], Map<string, string | undefined>>();

/** The keys as the server has them now, and their stamp. */
async function readStored(): Promise<{ stored: Shortcut[]; stamp: string | null }> {
    const client = apiClient();
    const { body, stamp } = await readSaved(await client.ajax({ type: 'GET', url: client.getUrl(`/JellyfinEnhanced/user-settings/${client.getCurrentUserId()}/shortcuts.json?_=${Date.now()}`) }));
    const stored: unknown = Object(body).Shortcuts;
    if (!Array.isArray(stored)) throw new Error('Invalid shortcuts document');
    return { stored, stamp };
}

/** `action` has another key in the list by now, or none: its default one. */
export function saveShortcuts(JE: Deps, { Shortcuts: list }: ShortcutsDocument, action: string): void {
    const user = currentUserKey(), isCurrent = () => currentUserKey() === user;
    const keyOf = (name: string) => list.find(({ Name }) => Name === name)?.Key;
    const changed = notStored.get(list) ?? new Map<string, string | undefined>();
    notStored.set(list, changed.set(action, keyOf(action)));
    answerFirst(JE).press({
        key: 'shortcuts',
        own: true,
        state: JSON.stringify(list),
        // It is on the page already, and stays when the server does not take it: then it goes along with the next one.
        show: () => () => { /* nothing to take back */ },
        send() {
            const save = saveOnStored(async refused => {
                let Shortcuts = list, madeFrom = JE.live?.stamp() ?? null;
                if (refused) {
                    const { stored, stamp } = await readStored();
                    if (!isCurrent()) throw new Error('Another user has signed in');
                    Shortcuts = [...stored.filter(({ Name }) => !changed.has(Name)), ...list.filter(({ Name }) => changed.has(Name))];
                    madeFrom = stamp;
                }
                const sent = [...changed.keys()].map(name => [name, keyOf(name)] as const), options: SaveOnStored = { throwOnError: true, isCurrent, madeFrom };
                await JE.saveUserSettings('shortcuts.json', { Shortcuts }, options);
                for (const [name, key] of sent) if (keyOf(name) === key) changed.delete(name);
            });
            return JE.live?.wrote(save) ?? save;
        },
        failed(error) {
            console.error('🪼 Jellyfin Enhanced: Failed to save shortcuts.json:', error);
            const key = Object(error).status === 413 ? 'save_too_large' : 'toast_settings_save_failed', text = JE.t(key);
            return text && text !== key ? text : 'Your settings could not be saved. Please try again.';
        }
    });
}
