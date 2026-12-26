import { guardsKeptChanges, keptChanges } from '../../../host/admin-config-host';
import { warnWhileUnsaved } from '../../../core/unsaved';
import { MIRROR } from '../engine/schema';
import type { PageModules } from './modules';
import { formControls, isCheckable, isTextBox } from './dom';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type FormWatchDeps = Pick<PageModules, 'context' | 'autosave' | 'shortcuts'>;

const LOOK_AGAIN_MS = 1000;

/** Boxes whose controls are no settings: browsing in an import list, and an action's option for one run. */
const NOT_SETTINGS = '.je-arr-seerr-import-picker, .je-spoiler-apply-existing';

/** What the controls are set to, in their order. */
interface Look {
    readonly names: readonly string[];
    readonly values: ReadonlyArray<string | boolean>;
    readonly rows: string;
    readonly shortcuts: string;
}

const sameList = <T>(a: readonly T[], b: readonly T[]): boolean => a === b || (a.length === b.length && a.every((value, i) => value === b[i]));
const sameLook = (a: Look, b: Look | null): boolean => b !== null && sameList(a.values, b.values) && sameList(a.names, b.names) && a.rows === b.rows && a.shortcuts === b.shortcuts;

/**
 * Notices what the administrator changes. Most controls announce it with a change event; rows being added, removed or
 * reordered and the shortcut keys do not, so once a second the form is compared with how it last looked as well.
 */
export function createFormWatch(m: FormWatchDeps) {
    const { form, lifecycle } = m.context;

    let seen: Look | null = null;
    /** Until the administrator touches the form, any difference is a list or select filling in late, not a change. */
    let touched = false;
    /** The box somebody typed in and has not left yet: its text is not finished. */
    let unfinished: Element | null = null;

    /** The sections' own markup has them, so they are found once. */
    const noSettings = [...form.querySelectorAll(NOT_SETTINGS)];

    /** The form's controls with what tells them apart, found anew only when one came, went or moved. */
    let known: { readonly controls: ReturnType<typeof formControls>; readonly names: readonly string[]; readonly rows: string } | null = null;
    const watched = lifecycle.track(new MutationObserver(() => { known = null; }));
    watched.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ['id', 'name', 'type', 'data-source-key'] });

    function findControls(): NonNullable<typeof known> {
        const ignored = new Set(noSettings.flatMap(formControls));
        const names: string[] = [];
        const controls = formControls(form).filter((el, i) => {
            if (el.type === 'file' || ignored.has(el)) return false; // a chosen file can't be read back, and is not part of the saved config shape
            if (el.id.endsWith(MIRROR)) return false; // a linked copy: its original is in the form too
            names.push(el.id || el.name || ('#' + i));
            return true;
        });
        // Rows reordered without any value changing (the MDBList sources).
        const rows = Array.from(form.querySelectorAll<HTMLElement>('[data-source-key]'), row => row.dataset.sourceKey ?? '').join('\n');
        return { controls, names, rows };
    }

    /** How the form looks now. Done every second, so it reads nothing but what each control is set to. */
    function look(): Look {
        if (watched.takeRecords().length) known = null;
        const { controls, names, rows } = known ??= findControls();
        return {
            names, rows,
            values: controls.map(el => isCheckable(el) ? el.checked : el.value),
            // The shortcut overrides are not bound to persistent <input> elements.
            shortcuts: JSON.stringify(m.shortcuts.shortcutOverrides),
        };
    }

    /** The form shows the stored settings, and with `edited` what the administrator had changed before they were read. */
    function markSaved(edited = false): void {
        seen = look();
        touched = edited;
    }

    /** Text still being typed is saved when the field is left (its change event). */
    function typing(): boolean {
        const active = document.activeElement;
        return isTextBox(active) && form.contains(active);
    }

    function lookAgain(): void {
        if (!m.autosave.ready || !form.isConnected) return;
        const now = look();
        if (sameLook(now, seen)) return;
        seen = now;
        if (touched) m.autosave.schedule();
        else m.autosave.settleControls();
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        // What filled in since the last look is taken in just before the first touch, so it is not saved with it.
        for (const type of ['pointerdown', 'focusin', 'keydown']) {
            form.addEventListener(type, () => { if (!touched) lookAgain(); }, true);
        }
        for (const type of ['input', 'change', 'click', 'keydown']) {
            form.addEventListener(type, event => {
                if (!(event instanceof KeyboardEvent && event.key === 'Tab')) touched = true;
            }, true);
        }
        form.addEventListener('input', event => {
            if (event.target instanceof Element && isTextBox(event.target)) unfinished = event.target;
        }, true);
        form.addEventListener('change', () => { unfinished = null; }, true);
        form.addEventListener('change', event => {
            if (!m.autosave.ready) return;
            seen = look();
            m.autosave.schedule(event.target instanceof Element && isCheckable(event.target));
        });
        lifecycle.interval(() => { if (!typing()) lookAgain(); }, LOOK_AGAIN_MS);

        // Saving, waiting for Apply, refused, or still in a box that has not been left.
        warnWhileUnsaved(() => form.isConnected && m.autosave.ready && (m.autosave.unsaved || !sameLook(look(), seen)), lifecycle.signal);
        // Left waiting for Apply on a page that Jellyfin dropped since, and its signal with it.
        if (guardsKeptChanges()) warnWhileUnsaved(() => !!keptChanges());
    }

    return {
        wire,
        markSaved,
        /** Whether the administrator used the form since it was filled. */
        get touched() { return touched; },
        /** Whether somebody is in the middle of a text. It stays theirs while another window has the focus. */
        get midEdit() { return unfinished !== null && document.activeElement === unfinished; },
    };
}
