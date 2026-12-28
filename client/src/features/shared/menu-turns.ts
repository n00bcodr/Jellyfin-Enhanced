import { client as apiClient, type SharedClient } from './host';

/** How long a pressed ⋮ can still bring its menu: Jellyfin's page waits up to 20 seconds for its server. */
const ANSWER_MS = 30_000;

/** What a press was on: the item and its ⋮ or card, null for an item nobody here knows, undefined for nothing with a menu. */
type Pressed = { readonly itemId: string; readonly opener: Element | null } | null | undefined;

/** A press on a ⋮ whose menu has not come: whose title it is, or null once it can be either of several. */
interface Press {
    title: string | null;
    /** Its menu comes before this, or not at all; null while Jellyfin still reads the title, as its menu cannot come yet. */
    until: number | null;
    /** How often the title was read in the press, without those that failed. */
    reads: number;
    /** What is asked about the title and has no answer yet. */
    open: number;
}

/**
 * Whose menu comes next. Jellyfin asks its server between the press on a ⋮ and the menu, and the menu does not say whose it
 * is. For a card's ⋮ and a page's own it reads the title, within the press: until that is answered its menu cannot come, and
 * without an answer it never does. With two titles read before the first menu is there, either one can come first: none of
 * their menus counts as anybody's. All else that Jellyfin needs it has once a menu is there: the menu of every other title that
 * was read comes in the same moment, or never.
 */
export function createMenuTurns() {
    let presses: Press[] = [], pressing: { press: Press; event: Event; page: boolean } | null = null;
    /** The client whose reads are listened to: its own `getItem`, and what is in its place meanwhile. */
    let tap: { client: SharedClient; own: PropertyDescriptor | undefined; pass: SharedClient['getItem'] } | null = null;
    const sure = new WeakMap<Element, boolean>();
    /** The press that is being handed out right now. (What JE reads ahead because of it comes in a task of its own.) */
    const inPress = (): Press | null => (pressing?.event.eventPhase ? pressing.press : null);
    const waiting = (): Press[] => presses = presses.filter(({ until }) => until === null || until > Date.now());

    /** Notes what Jellyfin reads of `client` in a press; what it asks and gets stays as it is. */
    function hear(client: SharedClient): void {
        if (tap?.client === client) return;
        hearNoMore();
        const ask = client.getItem, own = Object.getOwnPropertyDescriptor(client, 'getItem');
        const pass: SharedClient['getItem'] = (userId, itemId) => {
            const answer = ask.call(client, userId, itemId), press = inPress();
            // JE can read the title in the press as well, and nothing says which read is Jellyfin's: its menu can come once one of
            // them is answered, and never does when all have failed.
            // (Of a page Jellyfin reads the version that is picked there, or the title it still shows when the address is ahead.)
            if (press && (pressing?.page || press.title === itemId.replace(/-/g, '').toLowerCase())) {
                if (!press.reads++) press.until = null;
                press.open++;
                answer.then(() => { press.open--; press.until ??= Date.now() + ANSWER_MS; },
                    () => { press.open--; if (!--press.reads && press.until === null) presses = presses.filter((other) => other !== press); });
            }
            return answer;
        };
        client.getItem = pass;
        tap = { client, own, pass };
    }

    /** Puts the client's own back. Where somebody else has wrapped it since, it stays inside theirs, and without a press it notes nothing. */
    function hearNoMore(): void {
        if (tap?.client.getItem !== tap?.pass) return;
        if (tap?.own) Object.defineProperty(tap.client, 'getItem', tap.own);
        else if (tap) Reflect.deleteProperty(tap.client, 'getItem');
        tap = null;
    }

    return {
        /** A click or a menu command, and what it was on: noted when a menu comes of it. */
        heard(event: Event, on: Pressed): void {
            const { target } = event, page = target instanceof Element && !!target.closest('.btnMoreCommands');
            // A menu comes for a ⋮ that is pressed (the playing song's too), and for a remote's menu command on a poster, which Jellyfin
            // makes of a right-click as well. Not on a computer with a touch screen: there that begins its selection, as a finger
            // does, and while posters are chosen a ⋮ only chooses one more.
            if (event.type === 'command' ? !on || page
                : event.type !== 'click' || !(target instanceof Element) || !!target.closest('.card')?.querySelector('.itemSelectionPanel')
                    || (on === undefined && !target.closest('.btnToggleContextMenu'))) return;
            // (No title is known for the song's. After that of a page Jellyfin asks who is signed in, and about a playlist once more.)
            const press: Press = { title: on?.itemId ?? '', until: Date.now() + ANSWER_MS, reads: 0, open: page || on?.opener?.closest('[data-playlistid], [data-type="Playlist"]') ? 1 : 0 };
            waiting().push(press);
            pressing = on || page ? { press, event, page } : null;
            if (pressing) hear(apiClient());
        },
        /** Whether a menu, or the one of `title`, may still come. */
        waits(title?: string): boolean { return waiting().some((press) => title === undefined || press.title === title); },
        /** This menu is here: whether it is known to be the one of `title`, the one pressed last. */
        came(menu: Element, title: string | undefined): boolean {
            let known = sure.get(menu);
            if (known === undefined) {
                const all = waiting(), ready = all.filter(({ until }) => until !== null);
                known = ready.length ? ready.every((press) => press.title !== null && press.title === title) : !all.length;
                sure.set(menu, known);
                // Which of several it was is not known. The newest is struck off: the oldest may be the one that never comes, and its time is up first.
                const mixed = ready.some((press) => press.title !== ready[0]?.title), done = mixed ? ready.pop() : ready.shift();
                presses = all.filter((press) => press !== done && (!press.reads || press.open));
                if (mixed) for (const press of ready) press.title = null;
            }
            return known;
        },
        /** Nothing is waited for any more, and nothing listened to. */
        forget(): void { presses = []; pressing = null; hearNoMore(); },
    };
}
