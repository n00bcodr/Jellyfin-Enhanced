import { whenSettingsChange } from '../../../host/admin-config-host';
import { isAbortError } from '../domain/http';
import type { PageModules } from './modules';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type LiveSettingsDeps = Pick<PageModules, 'context' | 'autosave' | 'formWatch' | 'mediaTagsTab'>;

/** How soon settings that could not be read are asked for again. */
const AGAIN_MS = 5000;

/**
 * The page shows what is stored while it is open, also when it was stored in another tab, by another administrator or by
 * the server itself. What somebody is typing here stays: the rest then follows as soon as they leave the box.
 */
export function createLiveSettings(m: LiveSettingsDeps) {
    const { lifecycle, page } = m.context;
    let due = false;
    let reading = false;
    /** The Media Tags tab, which reads and saves its settings itself, has to read them again. */
    let tagsDue = false;

    function followUp(): void {
        void take();
        if (!tagsDue || m.mediaTagsTab.jeTypingMediaTags()) return;
        tagsDue = false;
        m.mediaTagsTab.jeRefreshMediaTags();
    }

    async function take(): Promise<void> {
        if (!due || reading || lifecycle.disposed || m.formWatch.midEdit) return;
        due = false;
        // Out of sight: the page reads the settings again when it is shown.
        if (page.classList.contains('hide')) return;
        reading = true;
        try {
            const names = await m.autosave.takeOver();
            if (!names) due = true;
            else if (names.length) tagsDue = true;
        } catch (error) {
            // Another account's page starts over by itself.
            if (isAbortError(error)) return;
            console.warn('[JE] Could not read the settings that were saved elsewhere:', error);
            due = true;
            lifecycle.timeout(() => { void take(); }, AGAIN_MS);
            return;
        } finally {
            reading = false;
        }
        // Another change can have come while this one was read.
        followUp();
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        lifecycle.onDispose(whenSettingsChange(() => {
            due = true;
            void take();
        }));
        for (const type of ['change', 'focusout']) page.addEventListener(type, followUp, { signal: lifecycle.signal });
    }

    return { wire };
}
