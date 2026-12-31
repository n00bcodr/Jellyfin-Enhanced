import { clientOrigin, hostDashboard, keepChanges, keptChanges } from '../../../host/admin-config-host';
import { PAGE_PARKING, savingLast, type PageCopy } from '../page-copy';
import type { PageModules } from './modules';
import { eventDetail } from './dom';
import { appliable, unfinished, type FormNotes } from './form-values';
import { NOT_APPLIED, OFFLINE, PARTLY_APPLIED, PARTLY_OFFLINE, UNREADABLE, notApplied, together } from './save-messages';
import { postSettings, type SettingsAnswer } from './settings-post';
import { asObject, standsIn, type AdminConfig, type JsonValue } from '../domain/config';
import { dialogList } from '../domain/dialog-list';
import { isAbortError } from '../domain/http';
import { createSettingChanges, pick, settingValue, without } from '../domain/setting-changes';
import { waitsForApply, isSecretSetting, keptTogether, serviceOf, withMadeIn } from '../domain/setting-policy';
import { addFields, canUndoAlone, changedFields, describeEntry, undoPlan, type FieldChange, type HistoryEntry } from '../domain/settings-history';
import { sameWriteOrigin, type WriteOrigin, type WriteScope } from '../domain/write-scope';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type AutosaveDeps = Pick<PageModules, 'context' | 'autoMovie' | 'changesView' | 'customTabsSync' | 'formValues' | 'formWatch' | 'gatedHelp' | 'load' | 'maintenanceSwitch' | 'mediaTagsTab' | 'serviceStatus' | 'settingLabels'>;

/** How long a change waits for the next one before it is saved, and how soon after a save a switch does not wait. */
const SETTLE_MS = 400;

/** The settings on screen are not saved; the message says why. */
class NotSaved extends Error {}

/** Why an action that needs the saved settings was not run, for its message; undefined for any other failure. */
export function notSavedReason(error: unknown): string | undefined {
    return error instanceof NotSaved ? error.message : undefined;
}

type SaveAnswer = Exclude<SettingsAnswer, { kind: 'conflict' }> | { kind: 'declined'; names: readonly string[] };

interface Saved {
    fields: Record<string, FieldChange>;
    /** Why the server refused a setting. */
    refused: Array<{ name: string; reason: string }>;
    /** Settings someone else changed, which the administrator chose to keep: the page has to show them. */
    declined: readonly string[];
    /** What stopped the save after some of it was stored. */
    failure?: { error: unknown };
}

/**
 * What the page would store now, what the server holds, and which settings the administrator changed. `screen` is
 * what was on screen at that moment, for telling later edits from the ones being saved.
 */
interface Collected {
    server: AdminConfig;
    built: AdminConfig;
    screen: AdminConfig;
    found: FormNotes;
    names: string[];
}

/** What became of changes that waited for Apply. */
interface Applied {
    names: readonly string[];
    /** Why the server refused the rest. */
    refused: readonly string[];
    declined: readonly string[];
    failure?: { error: unknown };
}

const NOTHING_SAVED: Saved = { fields: {}, refused: [], declined: [] };

/**
 * Settings save as they are changed. One queue runs every save, Apply and undo in turn; each posts only the settings
 * concerned, with the values it expects to replace, so what another administrator changed meanwhile is asked about.
 */
export function createAutosave(m: AutosaveDeps) {
    const { ApiClient, Dashboard, JEAdmin, form, lifecycle, pluginId } = m.context;
    const page: PageCopy = m.context.page;

    const changes = createSettingChanges();
    let history: readonly HistoryEntry[] = [];
    let nextId = 1;
    /** Changed settings waiting for Apply. */
    let held: readonly string[] = [];
    /** What was on screen when the page was left, until the controls are filled again. */
    let lastSeen: AdminConfig | null = null;
    let problem = '';
    let running = 0;
    /** How many changes the last undo reverted, until something else is saved. */
    let undone = 0;
    let queue: Promise<unknown> = Promise.resolve();
    let timer = 0;
    /** When the last save ended. */
    let savedAt = -Infinity;
    /** The account the controls were filled for: the only one their changes are ever saved as. */
    let owner: WriteScope | null = null;
    let ownerOrigin: WriteOrigin | null = null;
    /** Resolves when another copy of the page takes over: a save still reading the settings has nothing to compare then. */
    let setAside = (): void => {};
    const whenSetAside = new Promise<null>(resolve => { setAside = () => resolve(null); });

    const labelOf = (name: string): string => m.settingLabels.labelOf(name);
    const render = (): void => m.changesView.render();
    /** These changed settings wait for Apply, as `built` has them. The next copy of the page shows them again. */
    function hold(names: readonly string[], built: Readonly<AdminConfig>): void {
        held = names;
        keepChanges(names.length ? { values: pick(built, names), over: changes.expected(names) } : null);
    }
    const notes = (): FormNotes => ({ refused: [], warnings: [], incomplete: [] });
    /** What the controls amount to over the configuration this page last read, as `changes` compares it. */
    const onScreen = (): AdminConfig => m.formValues.readForm(changes.stored, notes());

    function enqueue<T>(task: () => Promise<T>): Promise<T> {
        const next = queue.then(task);
        queue = next.then(() => undefined, () => undefined);
        return next;
    }

    /** Run work in turn, shown as saving while it waits and runs. */
    function run<T>(task: () => Promise<T>): Promise<T> {
        running++;
        render();
        return enqueue(task).finally(() => {
            running--;
            savedAt = performance.now();
            render();
        });
    }

    function cancelTimer(): void {
        window.clearTimeout(timer);
        timer = 0;
    }

    /** The account the controls belong to, checked before every effect. */
    function currentOwner(): WriteScope {
        if (!owner) throw new Error('the settings have not been read');
        owner.throwIfStale();
        return owner;
    }

    /** What was changed, saved and reported for one account is not for the next one to see or undo. */
    function forget(): void {
        history = [];
        undone = 0;
        held = [];
        problem = '';
        changes.clear();
        m.changesView.close();
    }

    /**
     * Someone else is signed in now. What is on screen was filled and changed for another account: nothing of it is
     * saved or reported, and the page is read again for the account there is.
     */
    async function startOver(): Promise<void> {
        forget();
        if (lifecycle.disposed) return;
        await m.load.loadConfig();
    }

    /** Whether the client no longer says who is signed in, which is not the same as someone else being. */
    function identityLost(): boolean {
        if (!ownerOrigin) return false;
        const now = clientOrigin();
        return (ownerOrigin.userId !== null && now.userId === null) || (ownerOrigin.serverId !== null && now.serverId === null);
    }

    /**
     * What to tell the administrator about work that failed. Work that stopped because the account changed is not
     * reported: the page starts over and the error is passed on.
     */
    async function explain(error: unknown, what: string, otherwise: string): Promise<string> {
        const unreadable = identityLost();
        if (isAbortError(error) && !unreadable) {
            await startOver();
            throw error;
        }
        console.error(`[JE] ${what}`, error);
        return unreadable ? UNREADABLE : otherwise;
    }

    // ── Loading ──────────────────────────────────────────────────────────

    /** The controls are about to be filled: nothing is saved until they are. */
    function loading(): void {
        cancelTimer();
        const origin = clientOrigin();
        if (ownerOrigin && !sameWriteOrigin(ownerOrigin, origin)) forget();
        changes.suspend();
        ownerOrigin = origin;
        owner = m.mediaTagsTab.jeWriteOrigin();
    }

    /**
     * The configuration was read. Returns what to fill the controls with: it, and what the administrator changed and
     * had not saved by now, which filling them would otherwise drop.
     */
    function filling(config: AdminConfig): AdminConfig {
        const moved = changes.filled ? changes.movedIn(config) : [];
        const edited = changes.filled && m.formWatch.touched && owner?.isCurrent() === true;
        const kept = changes.filled ? null : keptChanges();
        const shown = kept ? changes.resume(config, kept.values, kept.over) : changes.read(config, edited ? onScreen() : null);
        lastSeen = null;
        hold(changes.carrying.filter(waitsForApply), shown);
        if (moved.length) m.serviceStatus.settingsStored(moved);
        return shown;
    }

    /** The controls show what `filling` returned: later differences are the administrator's. */
    function loaded(): void {
        page.classList.remove('je-filling');
        problem = '';
        changes.begin(onScreen());
        const carrying = changes.carrying.length > 0;
        m.formWatch.markSaved(carrying);
        if (carrying) schedule();
        render();
    }

    function loadFailed(): void {
        page.classList.remove('je-filling');
        changes.clear();
        held = [];
        problem = 'The settings did not load, so changes are not saved. Retry from the message at the top of this page, or reload it.';
        render();
    }

    /** The page is on screen again: read the settings again, after whatever is being saved. What waits for Apply stays. */
    function showAgain(): Promise<void> {
        // Nothing is saved from a form that is still being filled; a read that never answers must not block this one.
        if (!changes.ready) return m.load.loadConfig();
        return enqueue(async () => {
            if (timer) await savePending();
            await m.load.loadConfig();
        });
    }

    /** Give up what waits for Apply now, and show what is stored. */
    function discard(): Promise<void> {
        const giveUp = (waiting: AdminConfig): void => {
            changes.giveUp(waiting);
            hold([], {});
        };
        const now = changes.filled ? onScreen() : {};
        const waiting = pick(now, Object.keys(now).filter(waitsForApply));
        if (!changes.ready) {
            giveUp(waiting);
            return m.load.loadConfig();
        }
        return enqueue(async () => {
            if (timer) await savePending();
            giveUp(waiting);
            await m.load.loadConfig();
        });
    }

    /** Read the settings again and keep every edit: another copy of the page stored something after this one read them. */
    function readAgain(): void {
        quietly(enqueue(() => m.load.loadConfig()));
    }

    /** Draw these as they are stored now. A refused entry keeps its box and its reason; a switch that comes back can make one refused. */
    function redraw(config: AdminConfig, names: readonly string[]): void {
        const toldBefore = problem !== '';
        m.load.refill(config, names);
        if (!toldBefore && m.formWatch.midEdit) return; // What is still being typed is not refused yet.
        const found = notes();
        m.formValues.readForm(changes.stored, found);
        if (!found.refused.length) return;
        problem = together(...found.refused.map(({ reason }) => reason));
        m.formWatch.markSaved(true);
        render();
    }

    /**
     * Settings may have been stored elsewhere: in another tab, by another administrator or by the server. Show those here
     * and keep every edit that is not saved, with the value it was made over. Resolves with the settings that are
     * different now, or null when that has to wait because somebody is typing.
     */
    async function takeOver(): Promise<readonly string[] | null> {
        // Not read yet, or not readable then: all of them are new to the page.
        if (!changes.ready) { await m.load.loadConfig(); return Object.keys(changes.stored); }
        return enqueue(async () => {
            if (timer) await savePending();
            const scope = currentOwner();
            const server = await Promise.race([ApiClient.getPluginConfiguration(pluginId), whenSetAside]);
            if (!server || !form.isConnected) return [];
            scope.throwIfStale();
            if (standsIn(server)) { await m.load.loadConfig(); return []; }
            if (m.formWatch.midEdit) return null;
            const names = changes.movedIn(server);
            // Mostly it was this page that saved them.
            if (names.length) redraw(server, names);
            return names;
        });
    }

    /** A list that fills in after the page loaded: a stored id it no longer offers is only dropped once the list is changed. */
    function listArrived(name: string): void {
        if (changes.filled) changes.settle(name, onScreen()[name]);
    }

    /** Controls that moved before the administrator touched anything filled in by themselves. */
    function settleControls(): void {
        if (!changes.ready) return;
        const built = onScreen();
        for (const name of Object.keys(built)) changes.settle(name, built[name]);
    }

    // ── Saving ───────────────────────────────────────────────────────────

    /** From what this page last read or wrote: the server compares it with what it holds, and names what differs. */
    function collectEdits(): Collected {
        const found = notes();
        const built = m.formValues.readForm(changes.stored, found);
        return { server: { ...changes.stored }, built, screen: built, found, names: changes.pending(built, changes.stored) };
    }

    /**
     * As `collectEdits`, but over what the server holds now where that matters: for what waits for Apply, and while
     * maintenance mode is on, which the server switches off by itself when its time is over.
     */
    async function collect(): Promise<Collected> {
        const scope = currentOwner();
        m.gatedHelp.enforceTabExclusivity();
        const edits = collectEdits();
        if (!edits.names.some(waitsForApply) && edits.server.MaintenanceModeEnabled !== true) return edits;
        const server = await Promise.race([ApiClient.getPluginConfiguration(pluginId), whenSetAside]);
        const found = notes();
        if (!server) return { server: {}, built: {}, screen: {}, found, names: [] };
        scope.throwIfStale();
        // A view set aside meanwhile has no controls of its own: the page's ids are the newer view's.
        const built = form.isConnected ? m.formValues.readForm(server, found) : {};
        const names = changes.pending(built, server);
        return { server, built, screen: form.isConnected ? onScreen() : {}, found, names };
    }

    /** Post in the Media Tags tab's turn too, so neither save overtakes the other. */
    async function post(values: Readonly<Record<string, JsonValue>>, expected: Readonly<Record<string, JsonValue>>): Promise<SettingsAnswer> {
        const scope = currentOwner();
        const answer = await m.mediaTagsTab.jeHoldMediaTags(async turn => {
            scope.throwIfStale();
            turn.throwIfStale();
            return postSettings(ApiClient, values, expected);
        });
        scope.throwIfStale();
        return answer;
    }

    /**
     * Save, asking before overwriting what changed elsewhere since this page read it: that is noted in `server`, and what
     * may be overwritten in `agreed`.
     */
    async function send(values: Readonly<Record<string, JsonValue>>, expected: Readonly<Record<string, JsonValue>>, server: AdminConfig = {}, agreed = new Set<string>()): Promise<SaveAnswer> {
        const answer = await post(values, expected);
        if (answer.kind !== 'conflict') return answer;
        const names = Object.keys(answer.values);
        Object.assign(server, answer.values);
        const overwrite = await JEAdmin.confirm('Changed elsewhere since this page read it:\n\n' + dialogList(m.settingLabels.labelsOf(names)) + '\n\nOverwrite with your change?', 'Changed elsewhere');
        currentOwner();
        if (!overwrite) return { kind: 'declined', names };
        for (const name of names) agreed.add(name);
        return send(values, without(expected, agreed), server, agreed);
    }

    /** @param agreed What the administrator said may be overwritten, when the same settings are sent in several goes. */
    async function commit(changed: readonly string[], server: AdminConfig, built: AdminConfig, agreed: Set<string>): Promise<Saved> {
        const names = withMadeIn(changed);
        const [first] = names;
        if (!first) return NOTHING_SAVED;
        const values = Object.fromEntries(names.map(name => [name, settingValue(built[name])]));
        const answer = await send(values, without(changes.expected(names), agreed), server, agreed);
        if (answer.kind === 'declined') return { ...NOTHING_SAVED, declined: keptTogether(answer.names, names) };
        if (answer.kind === 'refused') return { ...NOTHING_SAVED, refused: [{ name: first, reason: answer.reason }] };
        const stored: Record<string, JsonValue> = {};
        for (const name of names) {
            const value = isSecretSetting(name) ? undefined : answer.values[name];
            stored[name] = settingValue(value === undefined ? built[name] : value);
            changes.saved(name, stored[name], built[name]);
        }
        if (form.isConnected) {
            if (names.includes('MaintenanceModeEnabled')) m.formValues.maintenanceStored(stored.MaintenanceModeEnabled === true);
            m.serviceStatus.settingsStored(names);
            m.autoMovie.settingsStored(names);
            m.gatedHelp.renderDashboards();
        }
        await m.customTabsSync.afterSave(names);
        return { ...NOTHING_SAVED, fields: changedFields(names, server, stored) };
    }

    /**
     * Save settings that do not depend on each other. One the server refuses, or someone else changed, does not hold
     * back the others: they are then sent one by one. Switches going off go first: of two that exclude each other the
     * server never sees both on.
     */
    async function commitEach(names: readonly string[], server: AdminConfig, built: AdminConfig, agreed = new Set<string>()): Promise<Saved> {
        const joint = await commit(names, server, built, agreed);
        if (joint.declined.length) {
            const rest = await commitEach(names.filter(name => !joint.declined.includes(name)), server, built, agreed);
            return { ...rest, declined: [...joint.declined, ...rest.declined] };
        }
        if (names.length < 2 || !joint.refused.length) return joint;
        let all = NOTHING_SAVED;
        for (const name of [...names.filter(each => built[each] === false), ...names.filter(each => built[each] !== false)]) {
            try {
                const one = await commit([name], server, built, agreed);
                all = { fields: addFields(all.fields, one.fields), refused: [...all.refused, ...one.refused], declined: [...all.declined, ...one.declined] };
            } catch (error) {
                // What was stored before this is still to be listed, so it can be undone.
                return { ...all, failure: { error } };
            }
        }
        return all;
    }

    /**
     * Apply settings. What belongs to one service (an address and its key) is applied or refused as one; when the server
     * refuses them all together, each service is tried by itself.
     */
    async function commitServices(names: readonly string[], server: AdminConfig, built: AdminConfig): Promise<Applied> {
        const outcome = (group: readonly string[], { refused, declined }: Saved): Applied => ({
            names: refused.length || declined.length ? [] : group, refused: refused.map(({ reason }) => reason), declined,
        });
        const agreed = new Set<string>();
        const joint = outcome(names, await commit(names, server, built, agreed));
        const services = [...new Set(names.map(serviceOf))];
        if (services.length < 2 || !joint.refused.length) return joint;
        let all: Applied = { names: [], refused: [], declined: [] };
        for (const service of services) {
            const group = names.filter(name => serviceOf(name) === service);
            try {
                const one = outcome(group, await commit(group, server, built, agreed));
                all = { names: [...all.names, ...one.names], refused: [...all.refused, ...one.refused], declined: [...all.declined, ...one.declined] };
            } catch (error) {
                return { ...all, failure: { error } };
            }
        }
        return all;
    }

    function remember(fields: Record<string, FieldChange>, mediaTags = false): void {
        const [first] = Object.keys(fields);
        if (!first) return;
        undone = 0;
        history = [...history, { id: nextId++, mediaTags, fields, at: Date.now(), where: m.settingLabels.whereOf(first) }];
    }

    /**
     * Show what someone else saved, which the administrator chose to keep.
     * @param declined The settings that stay as they are stored; what waits for Apply is discarded with them.
     * @param screen What was on screen when those edits were read: a control changed again since is a new edit.
     */
    async function showStored(declined: readonly string[], screen: AdminConfig): Promise<void> {
        if (lifecycle.disposed) return;
        const dropped = held.length > 0;
        changes.giveUp(pick(screen, [...declined, ...held]));
        await m.load.loadConfig();
        if (dropped) Dashboard.alert({ title: 'Changes discarded', message: 'The page shows what is stored now. The changes that were waiting for Apply have to be made again.' });
    }

    /** Runs in the queue. Resolves false when something on screen could not be saved. */
    async function savePending(): Promise<boolean> {
        cancelTimer();
        if (!changes.ready || !form.isConnected) return false;
        let refusals = '';
        let offline = OFFLINE;
        try {
            const { server, built, screen, found, names } = await collect();
            // Without controls there was nothing to compare; what waited is still kept.
            if (form.isConnected) hold(names.filter(waitsForApply), built);
            const { fields, refused, declined, failure } = await commitEach(names.filter(name => !waitsForApply(name)), server, built);
            remember(fields);
            refusals = together(...found.refused.map(({ reason }) => reason), ...refused.map(({ name, reason }) => `${labelOf(name)} was not saved: ${reason}`));
            if (failure) {
                if (Object.keys(fields).length) offline = PARTLY_OFFLINE;
                throw failure.error;
            }
            problem = '';
            // Reading the page again says for itself when it failed.
            if (declined.length) await showStored(declined, screen);
            problem = together(refusals, problem);
            return !problem;
        } catch (error) {
            problem = together(refusals, await explain(error, 'Could not save a change:', offline));
            return false;
        }
    }

    /** Work started from a control: what stopped because the account changed ends without a word. */
    function quietly(work: Promise<unknown>): void {
        void work.catch((error: unknown) => {
            if (!isAbortError(error)) console.error('[JE] Settings change failed:', error);
        });
    }

    /** Save every change that does not wait for Apply. Resolves false when something could not be saved. */
    function save(): Promise<boolean> {
        cancelTimer();
        return run(savePending);
    }

    /** @param atOnce A switch was flipped, which is a whole change: only a series of them waits to be saved together. */
    function schedule(atOnce = false): void {
        const series = timer !== 0 || running > 0 || performance.now() - savedAt < SETTLE_MS;
        cancelTimer();
        if (changes.ready) timer = lifecycle.timeout(() => quietly(save()), atOnce && !series ? 0 : SETTLE_MS);
    }

    /** For actions that work from the saved configuration: rejects (notSavedReason) unless it holds what is on screen. */
    async function saveNow(): Promise<void> {
        // A Media Tags change still on its way goes first.
        await m.mediaTagsTab.jeHoldMediaTags(async turn => turn.throwIfStale());
        const saved = await save();
        // What was changed here last is then saved apart from this, perhaps only later.
        if (page.jeParked) throw new NotSaved('Another copy of this page was opened meanwhile, so nothing was applied. Start it again here.');
        if (!saved) throw new NotSaved(problem || 'The settings could not be saved.');
    }

    // ── The page is left, or another copy of it takes over ───────────────

    /** Where the administrator is told which changes could not be saved, and why. */
    type Report = (lost: readonly string[], reasons: readonly string[]) => void;

    /** Save what the controls amounted to when they were last on screen, and name what could not be. */
    async function saveLast(built: AdminConfig, refusals: readonly string[], report: Report): Promise<void> {
        currentOwner();
        // What waits for Apply is kept, and shown again by the next copy of the page.
        const left = (): string[] => changes.pending(built, changes.stored).filter(name => !waitsForApply(name));
        const reasons = [...refusals];
        try {
            const { refused, declined, failure } = await commitEach(left(), { ...changes.stored }, built);
            changes.giveUp(pick(built, declined));
            reasons.push(...refused.map(({ name, reason }) => `${labelOf(name)}: ${reason}.`));
            if (failure) throw failure.error;
        } catch (error) {
            if (isAbortError(error) && !identityLost()) return;
            console.error('[JE] Could not save the last changes of a page that was set aside:', error);
            reasons.push(identityLost() ? 'Who is signed in could not be read.' : 'The server could not be reached or failed.');
        }
        const lost = left();
        if (lost.length || reasons.length) report(m.settingLabels.labelsOf(lost), reasons);
    }

    /** Read the controls while they can be, keep what waits for Apply, and save the rest after what is already being posted. */
    function saveScreen(report: Report): void {
        const unread = timer !== 0;
        cancelTimer();
        if (!changes.filled || !m.formWatch.touched) return;
        m.gatedHelp.enforceTabExclusivity();
        const found = notes();
        const built = m.formValues.readForm(changes.stored, found);
        lastSeen = built;
        hold(changes.pending(built, changes.stored).filter(waitsForApply), built);
        // What an earlier save refused has been said already, and what waits is not lost.
        const lost = unread ? found.refused.filter(({ setting }) => !held.includes(setting)) : [];
        savingLast(enqueue(() => saveLast(built, lost.map(({ reason }) => reason), report)).catch((error: unknown) => {
            if (!isAbortError(error)) console.error('[JE] Settings change failed:', error);
        }));
    }

    /** Another copy of the page takes over: the controls are about to leave the document. */
    function parking(): void {
        setAside();
        saveScreen((lost, reasons) => {
            Dashboard.alert({
                title: 'Changes not saved',
                message: 'Another copy of this page was opened before everything you changed was saved.\n\n' + (lost.length ? dialogList(lost) + '\n\n' : '') + together(...reasons, 'Make the changes again here if you still want them.'),
            });
        });
    }

    /**
     * Jellyfin shows another page. It may have dropped this one already, and controls are found by id, so the page is back
     * in the document for as long as they are read.
     */
    function leave(): void {
        const dropped = page.isConnected ? null : page.getRootNode();
        if (dropped) {
            setAside();
            // Another copy is the live one: the ids are its controls'.
            if (!(dropped instanceof Element) || document.getElementById(page.id)) return;
            document.body.append(dropped);
        }
        try {
            saveScreen((lost, reasons) => {
                hostDashboard().alert?.(together(`Jellyfin Enhanced could not save what you changed${lost.length ? ': ' + lost.join(', ') : ''}.`, ...reasons));
            });
        } finally {
            if (dropped instanceof Element) dropped.remove();
        }
    }

    /** The changed settings that wait for Apply on screen now, whether or not a save has looked at them yet. */
    function unapplied(): readonly string[] {
        return changes.ready ? changes.pending(onScreen(), changes.stored).filter(waitsForApply) : [];
    }

    /** The administrator leaves without what waits for Apply or could not be saved. */
    function abandon(): void {
        changes.giveUp(onScreen());
        hold([], {});
        problem = '';
        render();
    }

    // ── Apply ────────────────────────────────────────────────────────────

    /** What waits and can be applied as it stands. `found` then says what holds back the rest. */
    function readyToApply(found: FormNotes): string[] {
        m.formValues.readForm(changes.stored, found);
        return appliable(held, found);
    }

    function tellUnfinished(names: readonly string[], found: FormNotes): void {
        problem = together(problem, notApplied(unfinished(names, found).map(({ reason }) => reason)));
    }

    async function applyPending(): Promise<void> {
        // Saving comes first, so this is what could not be saved, and applying does not change that.
        const unsaved = problem;
        let offline = NOT_APPLIED;
        try {
            const { server, built, screen, found, names } = await collect();
            const waiting = names.filter(waitsForApply);
            if (found.refused.length) problem = unsaved || together(...found.refused.map(({ reason }) => reason));
            tellUnfinished(waiting, found);
            const ready = appliable(waiting, found);
            if (!ready.length) return;
            for (const warning of found.warnings) Dashboard.alert(warning);
            const applied = await commitServices(ready, server, built);
            if (applied.names.length) offline = PARTLY_APPLIED;
            // When the page was left meanwhile, what goes on waiting is as it was on screen last.
            const last = lastSeen ?? built;
            hold(changes.pending(last, changes.stored).filter(waitsForApply), last);
            // The page is then filled anew: what is wrong and still on screen is found again with the next save.
            if (applied.declined.length) await showStored(applied.declined, screen);
            else if (applied.refused.length) problem = together(problem, 'Not applied: ' + applied.refused.join(' '));
            const maintenance = applied.names.filter(name => name.startsWith('Maintenance'));
            if (maintenance.length) await followMaintenance(server, built, maintenance);
            if (applied.failure) throw applied.failure.error;
        } catch (error) {
            problem = together(problem, await explain(error, 'Could not apply the changes:', offline));
        }
    }

    async function followMaintenance(server: AdminConfig, built: AdminConfig, applied: readonly string[]): Promise<void> {
        const config = { ...server, ...Object.fromEntries(applied.map(name => [name, built[name]])) };
        try {
            await m.maintenanceSwitch.follow(config, server.MaintenanceModeEnabled === true, currentOwner());
        } catch (error) {
            if (isAbortError(error)) throw error;
            console.warn('[JE] Maintenance mode apply failed:', error);
            problem = together(problem, 'The maintenance settings are saved, but maintenance mode could not be switched to match them.');
        }
    }

    /** Apply was clicked and is saving or asking: a second click of a double click means the same. */
    let applying = false;

    async function apply(): Promise<void> {
        if (applying) return;
        applying = true;
        try { await askToApply(); } finally { applying = false; }
    }

    async function askToApply(): Promise<void> {
        await save();
        if (!form.isConnected) return;
        const found = notes();
        const names = readyToApply(found);
        if (!names.length) {
            // Why an address is refused has been said by the save.
            tellUnfinished(held, found);
            render();
            return;
        }
        if (await JEAdmin.confirm('Apply these changes?\n\n' + dialogList(m.settingLabels.labelsOf(names)) + '\n\nThey cannot be undone from the history.', 'Apply changes')) await run(applyPending);
    }

    // ── Undo ─────────────────────────────────────────────────────────────

    /**
     * Revert changes. What is still unsaved is saved first, and `choose` then picks from the list as it is (oldest
     * first), so an edit made just before the click is not mistaken for another administrator's.
     */
    async function undoPending(choose: () => readonly HistoryEntry[]): Promise<void> {
        await savePending();
        // What cannot be applied, a mistyped address and the key for it, stays as it was typed and holds nothing back.
        if (held.length && (!form.isConnected || readyToApply(notes()).length)) {
            Dashboard.alert({ title: 'Apply or discard first', message: 'Some changes are still waiting for Apply. Apply or discard them, then undo.' });
            return;
        }
        const entries = choose();
        if (!entries.length) return;
        // A refused edit is still on screen, and so is the reason.
        const unsaved = problem;
        const plan = undoPlan(entries);
        try {
            const answer = await send(plan.changes, plan.expected);
            if (answer.kind === 'declined') return;
            if (answer.kind === 'refused') {
                problem = together(unsaved, 'Could not undo: ' + answer.reason);
                return;
            }
            const names = Object.keys(plan.changes);
            const stored = Object.fromEntries(Object.entries(plan.changes).map(([name, value]) => [name, settingValue((isSecretSetting(name) ? undefined : answer.values[name]) ?? value)]));
            for (const [name, value] of Object.entries(stored)) changes.moved(name, value);
            history = history.filter(entry => !entries.includes(entry));
            undone = entries.length;
            m.serviceStatus.settingsStored(names);
            // The answer says what is stored now: only what was undone is drawn again, unless the settings were never read.
            if (!changes.ready) await m.load.loadConfig();
            else if (form.isConnected && !lifecycle.disposed) redraw({ ...changes.stored, ...stored }, names);
            await m.customTabsSync.afterSave(names);
            if (entries.some(entry => entry.mediaTags)) m.mediaTagsTab.jeRefreshMediaTags();
        } catch (error) {
            problem = together(unsaved, await explain(error, 'Could not undo:', 'Could not undo: the server could not be reached or failed.'));
        }
    }

    const undo = (choose: () => readonly HistoryEntry[]): Promise<void> => run(() => undoPending(choose));

    /** Undo the latest change there is now: one made after this is not it. An edit still unsaved is, once it is saved. */
    function undoLast(): Promise<void> {
        const latest = history[history.length - 1];
        if (!latest || changes.edited(onScreen()).some(name => !waitsForApply(name))) return undo(() => history.slice(-1));
        return undo(() => (history.includes(latest) && canUndoAlone(history, history.indexOf(latest)) ? [latest] : []));
    }

    function undoOne(entry: HistoryEntry): Promise<void> {
        return undo(() => {
            const index = history.indexOf(entry);
            if (index < 0) return [];
            if (canUndoAlone(history, index)) return [entry];
            Dashboard.alert({ title: 'Changed again since', message: 'A later change touched the same setting, or one that belongs to it. Use "Undo this and everything above" on it.' });
            return [];
        });
    }

    async function undoBackTo(entry: HistoryEntry): Promise<void> {
        await save();
        const from = (): readonly HistoryEntry[] => (history.includes(entry) ? history.slice(history.indexOf(entry)) : []);
        const entries = from();
        if (!entries.length) return;
        const items = dialogList([...entries].reverse().map(each => describeEntry(each, labelOf)));
        const what = entries.length === 1 ? 'this change' : `these ${entries.length} changes`;
        if (await JEAdmin.confirm(`Undo ${what}?\n\n${items}`, 'Undo changes')) await undo(from);
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        page.addEventListener(PAGE_PARKING, parking, { signal: lifecycle.signal });
        // The Media Tags tab saves its own fields; they join the same list.
        JEAdmin.onDocument('je-media-tags-store', event => {
            const detail = eventDetail(event);
            if (detail.type !== 'saved' || !detail.values) return;
            const values = asObject(detail.values);
            const previous = asObject(detail.previous);
            for (const name of Object.keys(values)) {
                m.settingLabels.remember(name);
                changes.saved(name, values[name], values[name]);
            }
            m.serviceStatus.settingsStored(Object.keys(values));
            m.gatedHelp.renderDashboards();
            remember(changedFields(Object.keys(values).filter(name => name in previous), previous, values), true);
            render();
        }, lifecycle.signal);
    }

    return {
        wire,
        get history() { return history; },
        get held() { return held; },
        get problem() { return problem; },
        get busy() { return running > 0; },
        get undone() { return undone; },
        /** Whether the controls show the stored settings and their changes are saved. */
        get ready() { return changes.ready; },
        /** Whether leaving now would lose something: saving, waiting for Apply, or not accepted. */
        get unsaved() { return running > 0 || held.length > 0 || timer !== 0 || problem !== ''; },
        /** The configuration as this page last read or wrote it. */
        get stored() { return changes.stored; },
        loading,
        filling,
        loaded,
        loadFailed,
        showAgain: () => quietly(showAgain()),
        discard: () => quietly(discard()),
        leave,
        unapplied,
        abandon,
        readAgain,
        takeOver,
        /** The settings whose controls show an edit carried over a new reading of the settings. */
        get carrying() { return changes.carrying; },
        listArrived,
        settleControls,
        schedule,
        save: () => quietly(save()),
        saveNow,
        apply: () => quietly(apply()),
        undoLast: () => quietly(undoLast()),
        undoOne: (entry: HistoryEntry) => quietly(undoOne(entry)),
        undoBackTo: (entry: HistoryEntry) => quietly(undoBackTo(entry)),
    };
}
