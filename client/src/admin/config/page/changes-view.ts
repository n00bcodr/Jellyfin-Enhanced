import type { PageModules } from './modules';
import { needControl, needHtml, showText } from './dom';
import { agoText, canUndoAlone, changedIn, entryName, shownValues, type HistoryEntry } from '../domain/settings-history';

/** Dependencies this module calls; members are resolved lazily, after every module exists. */
export type ChangesViewDeps = Pick<PageModules, 'context' | 'autosave' | 'settingLabels'>;

/** How long the card stays open before it shrinks to the History button. */
const OPEN_MS = 6000;
const TIMES_MS = 30000;

function make(tag: string, className: string, words = ''): HTMLElement {
    const element = document.createElement(tag);
    if (className) element.className = className;
    showText(element, words);
    return element;
}

function makeButton(words: string, onClick: () => void, className = ''): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'je-changes-btn' + (className ? ' ' + className : '');
    button.textContent = words;
    button.addEventListener('click', onClick);
    return button;
}

/** The corner card that says what was saved, what waits for Apply, and the history panel. Everything is text. */
export function createChangesView(m: ChangesViewDeps) {
    const { JEAdmin, lifecycle, page } = m.context;

    const part = (id: string): HTMLElement => needHtml(page.querySelector('#' + id));
    const labelOf = (name: string): string => m.settingLabels.labelOf(name);

    const stack = part('jeStack');
    const held = part('jeHeld');
    const card = part('jeChangesBar');
    const icon = part('jeChangesIcon');
    const title = needHtml(page.querySelector('#jeChangesText b'));
    const detail = needHtml(page.querySelector('#jeChangesText span'));
    const undoButton = needControl(page.querySelector('#jeUndoBtn'));
    const toggle = part('jeChangesToggle');
    const panel = part('jePanel');
    const panelHeld = part('jePanelHeld');
    const panelProblem = part('jePanelProblem');
    const undoAllButton = needControl(page.querySelector('#jeUndoAllBtn'));
    const list = part('jeChangesList');

    let open = false;
    /** What the card last announced: something new opens it again. */
    let announced = '';
    let shrinkTimer = 0;

    function stopShrinking(): void {
        window.clearTimeout(shrinkTimer);
        shrinkTimer = 0;
        card.classList.remove('je-changes-timing');
    }

    /** Start the time the card stays open, and the bar that shows it running out. */
    function shrinkLater(): void {
        stopShrinking();
        void card.offsetWidth; // so the bar starts again from full
        card.classList.add('je-changes-timing');
        shrinkTimer = lifecycle.timeout(() => {
            // Pointed at, or in use from the keyboard: the time starts over on leaving.
            if (card.matches(':hover') || card.contains(document.activeElement)) { shrinkLater(); return; }
            stopShrinking();
            card.classList.add('je-changes-compact');
        }, OPEN_MS);
    }

    /** A problem stays until it is solved; a saved change is shown for a while. */
    function announce(key: string, stays: boolean): void {
        if (key === announced) return;
        announced = key;
        stopShrinking();
        card.classList.remove('je-changes-compact');
        if (key && !stays) shrinkLater();
    }

    function cardWords(latest: HistoryEntry | undefined): [string, string] {
        const { problem, busy, undone } = m.autosave;
        if (problem) return ['Needs attention', problem];
        if (!latest) return busy ? ['Saving…', ''] : ['', ''];
        const name = entryName(latest, labelOf);
        const values = shownValues(latest);
        const [head, words] = undone
            ? [undone === 1 ? 'Change undone' : `${undone} changes undone`, 'Undo again reverses ' + name]
            : [name, (values ? `${values[0]} → ${values[1]}` : 'Changed') + ' · saved'];
        return [head, busy ? 'Saving…' : words];
    }

    function renderCard(): void {
        const { problem, busy, undone, history } = m.autosave;
        const latest = history[history.length - 1];
        const [head, words] = cardWords(latest);
        card.hidden = !busy && !problem && !latest;
        card.classList.toggle('je-changes-warn', !!problem);
        card.classList.toggle('je-changes-under', open);
        icon.textContent = problem ? 'priority_high' : busy ? 'sync' : 'check';
        showText(title, head);
        showText(detail, words);
        undoButton.hidden = !latest;
        undoButton.disabled = busy;
        toggle.hidden = !latest;
        toggle.setAttribute('aria-expanded', String(open));
        needHtml(toggle.querySelector('.je-changes-count')).textContent = String(history.length);
        announce(problem || (latest ? `${latest.id}:${undone}` : ''), !!problem);
    }

    function row(entry: HistoryEntry, index: number): HTMLElement {
        const line = make('div', 'je-changes-row');
        const what = make('div', 'je-changes-what');
        what.title = m.settingLabels.labelsOf(changedIn(entry)).join(', ');
        what.append(make('b', '', entryName(entry, labelOf)));
        const where = make('small', '', entry.where ? entry.where + ' · ' : '');
        const when = make('time', '', agoText(entry.at, Date.now()));
        when.dataset.at = String(entry.at);
        where.append(when);
        const chips = make('div', 'je-changes-values');
        const values = shownValues(entry);
        if (values) chips.append(make('span', 'je-changes-chip', values[0]), make('span', '', ' → '), make('span', 'je-changes-chip je-changes-new', values[1]));
        else chips.append(make('span', 'je-changes-chip je-changes-new', 'Changed'));
        what.append(where, chips);
        line.append(what);
        if (canUndoAlone(m.autosave.history, index)) line.append(makeButton('Undo', () => m.autosave.undoOne(entry)));
        if (index < m.autosave.history.length - 1) line.append(makeButton('Undo this and everything above', () => m.autosave.undoBackTo(entry), 'je-changes-back'));
        return line;
    }

    function renderPanel(): void {
        const { problem, busy, history } = m.autosave;
        panel.hidden = !open;
        page.classList.toggle('je-history-open', open);
        panelProblem.hidden = !problem;
        showText(panelProblem, problem);
        undoAllButton.hidden = !history.length;
        undoAllButton.disabled = busy;
        // Newest first. Closed, it is empty: rows nobody sees are not kept up to date.
        const rows = open ? history.map(row).reverse() : [];
        list.replaceChildren(...(open && !rows.length ? [make('p', 'je-changes-empty', 'Nothing to undo.')] : rows));
    }

    function render(): void {
        // Work that ends after this copy of the page was set aside has nothing to draw on.
        if (lifecycle.disposed) return;
        held.hidden = !m.autosave.held.length;
        showText(part('jeHeldText'), m.settingLabels.labelsOf(m.autosave.held).join(', '));
        // One set of Apply and Discard buttons: in the panel while it is open, in the corner otherwise.
        const home = open ? panelHeld : stack;
        if (held.parentElement !== home) home.prepend(held);
        renderCard();
        renderPanel();
    }

    function openPanel(show: boolean): void {
        open = show;
        render();
        (show ? part('jePanelClose') : toggle).focus();
    }

    /** Close the panel without moving the focus: nobody asked for it. */
    function close(): void {
        open = false;
        render();
    }

    /** Runs this module's start-up work, in the page's original order. */
    function wire(): void {
        const { signal } = lifecycle;
        lifecycle.onDispose(() => page.classList.remove('je-history-open'));
        const click = (id: string, action: () => void): void => part(id).addEventListener('click', action, { signal });
        click('jeUndoBtn', () => m.autosave.undoLast());
        click('jeUndoAllBtn', () => {
            const [oldest] = m.autosave.history;
            if (oldest) m.autosave.undoBackTo(oldest);
        });
        click('jeChangesToggle', () => openPanel(!open));
        click('jePanelClose', () => openPanel(false));
        click('jeApplyBtn', () => m.autosave.apply());
        click('jeDiscardBtn', () => m.autosave.discard());
        // Pointing at the card holds it open; the time starts over on leaving.
        for (const type of ['mouseleave', 'focusout']) {
            card.addEventListener(type, () => { if (shrinkTimer) shrinkLater(); }, { signal });
        }
        JEAdmin.onDocument('keydown', event => {
            // A dialog or a shortcut being recorded takes Escape first.
            if (event.key === 'Escape' && open && !event.defaultPrevented && !document.querySelector('.jea-dialog')) openPanel(false);
        }, signal);
        lifecycle.interval(() => {
            list.querySelectorAll<HTMLElement>('time').forEach(when => { when.textContent = agoText(Number(when.dataset.at), Date.now()); });
        }, TIMES_MS);
    }

    return { wire, render, close };
}
