import { messageLine } from '../../../core/ui/message-line';
import type { TagRuntimeBridge } from '../host';
import { record, type JsonRecord } from '../pipeline/dto';

const UNDO_MS = 8000;
/** A failure stays longer: whoever pressed Save has gone on, and the button sends the change again. */
const FAILURE_MS = 20_000;

/** What Save does with a look, for whom. */
export interface LookChange {
    /** The item, in words. */
    readonly name: string;
    /** The item or series that gets the look. */
    readonly target: string;
    readonly look: JsonRecord;
    readonly mine: 'keep' | 'remove' | null;
    readonly everyone: 'keep' | 'remove' | null;
    /** The season or episode whose own lock, or own look for everyone, goes when its series gets one. */
    readonly ownLock: string | null;
    readonly ownOverride: string | null;
    /** The look everyone had until now, for Undo. */
    readonly before: JsonRecord | null;
    /** Where its messages go (the settings panel keeps the page behind inert). */
    readonly host: HTMLElement | undefined;
}
interface Message { text: string; button: string; press(): void; host: HTMLElement | undefined; ms: number; failed?: boolean }

/**
 * Keeps a look, or lets it go: the cards show it at once, the server is told behind it. What did not arrive is taken back,
 * and one sentence says so, with a button that sends just that part again.
 */
export function createLookSaver(JE: TagRuntimeBridge, escapeHtml: (value: unknown) => string) {
    /** A message with a button; a new one takes the place of the one before. */
    function say({ text, button: label, press, host, ms, failed = false }: Message): void {
        const isCurrent = JE.core?.tagLook?.captureSession() ?? (() => false);
        document.querySelectorAll('.je-tie-toast').forEach((el) => el.remove());
        const toast = document.createElement('div');
        toast.className = 'je-tie-toast';
        // (JE's line says the others.)
        if (failed) toast.setAttribute('role', 'alert');
        const words = document.createElement('span');
        words.textContent = text;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        const timer = setTimeout(() => toast.remove(), ms);
        button.addEventListener('click', () => {
            clearTimeout(timer);
            toast.remove();
            if (isCurrent()) press();
        });
        toast.append(words, button);
        const inside = host?.isConnected ? host : null;
        (inside ?? (failed ? document.body : messageLine(document))).append(toast);
        if (inside && !failed) JE.toast?.(escapeHtml(text), 3000, { unseen: true });
    }

    async function save(change: LookChange, locksBefore?: JsonRecord): Promise<void> {
        const look = JE.core?.tagLook;
        if (!look) return;
        const { target, name, mine, everyone, host } = change;
        const isCurrent = look.captureSession();
        const lockIds = [target, ...(change.ownLock ? [change.ownLock] : [])];
        const locks = record(JE.currentSettings?.tagLayoutLocks);
        const removed = locksBefore ?? Object.fromEntries(lockIds.filter((id) => locks[id]).map((id) => [id, JSON.parse(JSON.stringify(locks[id])) as unknown]));
        const done = (saving: Promise<boolean>): Promise<boolean> => saving.catch((err: unknown) => {
            console.warn('🪼 Jellyfin Enhanced [TagLook]: saving the item look failed:', err);
            return false;
        });
        // One save for the whole personal change (the series' lock replaces a season's or episode's own).
        const personal = !mine || done(look.editLocks(mine === 'keep' ? { [target]: change.look } : {}, mine === 'keep' ? lockIds.slice(1) : lockIds));
        // Everyone's look goes only once the person's own part is stored: a failure then has changed nothing.
        const ready = everyone !== 'remove' || (await personal && isCurrent());
        const [forMe, forAll] = await Promise.all([
            personal,
            !everyone || (ready && done(look.saveItemOverride(target, everyone === 'keep' ? change.look : null, everyone === 'keep' && change.ownOverride ? { remove: [change.ownOverride] } : {}))),
        ]);
        if (!isCurrent()) return;
        const undo: Array<{ text: string; press(): Promise<boolean> }> = [];
        if (mine && forMe) {
            if (mine === 'keep') JE.toast?.(escapeHtml(JE.t('tag_item_editor_kept', { name })));
            else undo.push({ text: JE.t('tag_item_editor_unlocked', { name }), press: () => look.restoreLocks(removed) });
        }
        if (everyone && forAll) {
            if (everyone === 'keep') JE.toast?.(escapeHtml(JE.t('tag_item_editor_everyone_saved', { name })));
            else undo.push({ text: JE.t('tag_item_editor_everyone_removed', { name }), press: () => look.saveItemOverride(target, change.before, { restoreOnly: true }) });
        }
        if (forMe && forAll) {
            if (undo.length) say({ text: undo.map((part) => part.text).join(' · '), button: JE.t('hidden_content_undo'), press: () => { for (const part of undo) void done(part.press()).then((back) => { if (!back && isCurrent()) JE.toast?.(escapeHtml(JE.t('tag_item_editor_error')), undefined, { failed: true }); }); }, host, ms: UNDO_MS });
            return;
        }
        const both = !!mine && !!everyone;
        say({
            text: JE.t(both && forMe && mine === 'keep' ? 'tag_item_editor_error_everyone_only' : both && forAll ? 'tag_item_editor_error_personal_only' : 'tag_item_editor_error'),
            button: JE.t('panel_media_tags_retry'), host, ms: FAILURE_MS, failed: true,
            press: () => { void save({ ...change, mine: forMe ? null : mine, everyone: forAll ? null : everyone }, removed); },
        });
    }
    return save;
}
