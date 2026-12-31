import type { Dependencies, Item } from './types';
import { answerFirst } from '../../core/answer-first';
import { withDecisions, type Decision, type Decisions, type Made } from './decisions';
import { activeContainer } from './active-container';
import { runtime, type Lease } from './runtime';
import { record, response } from './validation';
import { ACTION_TIMEOUT_MS, describeFailure } from './request-outcome';
import { fromDatabase, seerrHasChanged } from '../shared/seerr-failure';
import { announceRequestsChanged, announceWaiting } from './requests-changed';
import { isIdle } from '../shared/idle-control';

/** The shown list of requests, as the actions on it need it (data.ts). */
export interface RequestList {
  /** The account the shown list belongs to. */
  owner(): Lease | undefined;
  /** What was read before an action no longer counts. */
  outdated(): void;
  /** Reads the list with a request of its own: an earlier poll still under way would bring back the old state. */
  readAnew(): Promise<unknown>;
  /** Draws the list that was read, unless that would move it under the pointer now. */
  draw(lease: Lease): void;
}

/** The options an approval carries (server, quality profile, root folder, tags, who it is for). */
type Options = Readonly<Record<string, unknown>>;
type Kind = 'movie' | 'tv';

/** Approving, declining and removing a request from its card. The card shows the result at once (core/answer-first.ts). */
export function createRequestActions(deps: Dependencies, list: RequestList) {
  const { JE, P, host, ctx } = deps;
  const { state } = P;
  const life = runtime(deps);
  const logPrefix = '🪼 Jellyfin Enhanced: Requests Page:';
  const decisions: Decisions = state.decisions ??= new Map();
  /** The options last chosen for a request whose approval failed, by its number and database: its dialog opens with them again. */
  const chosen = new Map<string, Options>();
  /** Something was decided since the list was read last. */
  let owed = false;
  /** How many decisions Seerr has taken. */
  let taken = 0;
  /** The requests that no longer count as waiting, before Seerr has said so. */
  const uncounted = new Set<string>();

  const keyOf = (requestId: string): string => `request:${requestId}`;
  const shown = (requestId: string): Item | undefined => withDecisions(state.requests, decisions).find(item => String(item.id) === requestId);
  const failureText = (action: 'approve'|'decline') =>
    (action === 'approve' ? JE.t?.('requests_approve_failed') : JE.t?.('requests_decline_failed')) || 'Could not update the request';

  /** The request of a button this page has on screen. */
  function requestOf(btn: HTMLButtonElement): string | undefined {
    const requestId = btn.getAttribute('data-request-id');
    return requestId && /^\d+$/.test(requestId) && btn.isConnected && !btn.disabled && !isIdle(btn) ? requestId : undefined;
  }

  /** The database of Seerr's that a button's request is from: that of its card, which can still show an earlier list than the one read last. */
  const databaseOf = (btn: HTMLButtonElement): string | undefined => btn.closest<HTMLElement>('.je-request-card')?.dataset.seerr;

  /** Draws the requests now, for whoever pressed: nobody else's button may move, see `list.draw`. Focus on a button that went with it stays with its card, but not on another decision: a key held down would press that. */
  function draw(): void {
    const active = document.activeElement, card = active?.closest('.je-request-card'), grid = card?.parentElement;
    const place = card && grid ? Array.from(grid.children).indexOf(card) : -1;
    P.renderSection('requests');
    if (!grid || active?.isConnected) return;
    // The card itself, or what stands in its place now.
    const there = card?.isConnected ? card as HTMLElement
      : grid.isConnected ? grid.children[Math.min(place, grid.children.length - 1)] as HTMLElement | undefined : undefined;
    const next = there?.querySelector<HTMLElement>('a[href], .je-request-watch-btn, .je-request-options-btn') ?? there
      ?? activeContainer(state)?.querySelector<HTMLElement>('.je-requests-section .je-requests-tab.active');
    // (A card with nothing else to press takes the focus itself.)
    if (next && next === there) next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  }

  /**
   * Puts a decision over the list. Returns what ends it: `true` when Seerr has it. It stays over the list all the same until
   * one is shown that was asked for after that (`listAsked`): another can be on its way, from before.
   */
  function decide(requestId: string, decision: Decision): (settled: boolean) => void {
    const mine: Made = { decision }, made = decisions.get(requestId) ?? [];
    decisions.set(requestId, [...made, mine]);
    return settled => {
      const now = decisions.get(requestId) ?? [], at = now.indexOf(mine);
      if (at < 0) return;
      if (settled) mine.settled = ++taken;
      // What came before it was overtaken by it.
      keep(requestId, settled ? now.slice(at) : now.filter(other => other !== mine));
    };
  }
  function keep(requestId: string, left: Made[]): void {
    if (left.length) decisions.set(requestId, left); else decisions.delete(requestId);
  }

  /** A waiting request counts no more from the press on, and once for all that is decided about it. */
  function uncount(requestId: string): void {
    if (uncounted.has(requestId) || shown(requestId)?.requestStatus !== 1) return;
    uncounted.add(requestId);
    announceWaiting('decided');
  }
  function counted(requestId: string, step: 'settled' | 'undone'): void {
    if (uncounted.delete(requestId)) announceWaiting(step);
  }

  /** Reads what Seerr says now, once for several decisions made in a row. */
  async function readTruth(lease: Lease): Promise<void> {
    if (!owed || [...decisions.keys()].some(id => answerFirst(JE).unconfirmed(keyOf(id)) !== undefined)) return;
    owed = false;
    if (!lease.current()) return;
    await list.readAnew();
    list.draw(lease);
  }

  /** An action has ended. From now on no read of the list is answered by one that left before. */
  function ended(): void {
    JE.core.api.manager?.clearCacheMatching?.('/arr/requests?');
    list.outdated();
    announceRequestsChanged();
  }

  /**
   * Shows a decision and sends it.
   * @param failed - The page's own words for a definite failure.
   * @param withReason - See describeFailure.
   */
  function press(requestId: string, decision: 'approve'|'decline'|'remove', lease: Lease, failed: string, send: () => Promise<unknown>, { withReason = false, done }: { withReason?: boolean; done?: () => void } = {}): void {
    let settle: (settled: boolean) => void = () => {};
    const decided = (by: 1 | -1) => { if (opening?.requestId === requestId) opening.decided += by; };
    /** What is not the press itself comes when the person is at another card by now. */
    const drawLater = () => { list.draw(life.capture()); };
    answerFirst(JE).press({
      key: keyOf(requestId), state: decision, send,
      show() {
        uncount(requestId);
        settle = decide(requestId, decision);
        decided(1);
        draw();
        return () => {
          settle(false);
          decided(-1);
          counted(requestId, 'undone');
          drawLater();
        };
      },
      done() {
        settle(true);
        counted(requestId, 'settled');
        owed = true;
        ended();
        done?.();
        void readTruth(lease);
      },
      failed(error) {
        console.error(`${logPrefix} Failed to ${decision} request ${requestId}:`, error);
        ended();
        // None of the requests shown is there any more.
        if (seerrHasChanged(error)) owed = true;
        const failure = describeFailure(error, JE.t, failed, withReason);
        if (failure.unknown) {
          // It may have happened: nobody presses again before the list says what became of it.
          const known = decide(requestId, 'unsure');
          decided(1);
          owed = false;
          drawLater();
          void list.readAnew().finally(() => { known(false); drawLater(); });
        }
        else void readTruth(lease);
        return failure.text;
      },
    });
  }

  /** `skipRetry`: none of these is repeated on its own. */
  const call = (path: string, method: 'POST'|'DELETE', database: string | undefined, body?: Options) => () =>
    JE.core.api.plugin(`/arr/requests/${path}`, { method, ...(body ? { body } : {}), skipRetry: true, timeoutMs: ACTION_TIMEOUT_MS, ...fromDatabase(database) });

  /** The server refused the list of this button, and the page kept that back while somebody rested on it: says so, and shows why. */
  function refused(lease: Lease, text: string): boolean {
    if (!lease.current() || list.owner()) return false;
    JE.toast?.(JE.escapeHtml(text), 4000, { failed: true });
    draw();
    return true;
  }

  function handleRequestAction(btn: HTMLButtonElement, action: 'approve'|'decline'): void {
    const requestId = requestOf(btn);
    if (!requestId || (action!=='approve' && action!=='decline')) return;
    JE.session?.checkNow?.('requests-action');
    const lease=life.capture();
    if(refused(lease, failureText(action)) || !lease.current() || !list.owner()?.current())return;
    if(!state.canApproveRequests || shown(requestId)?.requestStatus!==1){
      // The list has moved on under a button that is still on screen.
      JE.toast?.(JE.escapeHtml(failureText(action)), 4000, { failed: true });
      return;
    }
    press(requestId, action, lease, failureText(action), call(`${requestId}/${action}`, 'POST', databaseOf(btn)));
  }

  /** A whole number from the options answer, or undefined (null in Seerr: nothing chosen yet). */
  const wholeNumber=(value:unknown)=>typeof value==='number' && Number.isInteger(value) ? value : undefined;

  /**
   * Whether a series is an anime, by Seerr's details of it: Sonarr has its own defaults for those (upstream eed536fb).
   * Details that cannot be read count as no: the dialog then starts from the regular defaults.
   */
  async function isAnimeRequest(item: Item | undefined): Promise<boolean> {
    if (item?.type !== 'tv' || !item.tmdbId) return false;
    const details = await ctx.peer('jellyseerrAPI')?.fetchTvShowDetails?.(item.tmdbId).catch(() => null);
    return ctx.peer('jellyseerrModal')?.isAnimeMedia?.(details) === true;
  }

  /** The dialog is part of the Seerr group, which this page does not load: this loads it on first use. */
  const loadDialog = async () => {
    await ctx.peer('jellyseerrModal')?.ensureLoaded?.();
    const dialog = ctx.peer('jellyseerrModal'), seerr = ctx.peer('jellyseerrAPI');
    const {create, createAdvancedOptionsHTML, populateAdvancedOptions, readAdvancedOptions} = dialog ?? {};
    if (!create || !createAdvancedOptionsHTML || !populateAdvancedOptions || !readAdvancedOptions || !seerr?.fetchAdvancedRequestData) {
      throw new Error('The Seerr request dialog is not available');
    }
    return {
      create: create.bind(dialog), html: createAdvancedOptionsHTML.bind(dialog), fill: populateAdvancedOptions.bind(dialog),
      read: readAdvancedOptions.bind(dialog), servers: seerr.fetchAdvancedRequestData.bind(seerr),
      /** Asks what this account may do in Seerr, which `mayNameUser` goes by. */
      rights: () => seerr.checkUserStatus?.({ again: true }).catch(() => null), mayNameUser: () => !!seerr.canSetRequestUser?.(),
    };
  };
  /** The last press on Approve with options. `decided`: how many decisions of the same person about that request came since and were not refused. */
  let opening: { readonly requestId: string; decided: number } | undefined;

  /**
   * Approve with options (upstream a66d70c5): opens the request dialog's advanced options (server, quality profile,
   * root folder, tags and, for administrators who may set it in Seerr, who the request is for) filled with what the
   * request asks for now, then approves with the choices made. The server edits the request in Seerr first, as Seerr's
   * own "Edit request" does.
   * The dialog is there at once; what it lists is asked for together and fills it.
   * @param btn - The clicked button (carries data-request-id and data-request-title).
   */
  async function handleApproveWithOptions(btn: HTMLButtonElement): Promise<void> {
    const requestId = requestOf(btn);
    if (!requestId) return;
    JE.session?.checkNow?.('requests-action');
    const lease=life.capture();
    // Only a request this account's own list shows as pending, with the right to approve it.
    const pending=()=>lease.current() && !!list.owner()?.current() && state.canApproveRequests && shown(requestId)?.requestStatus===1;
    if(refused(lease, failureText('approve')) || !pending())return;
    const turn: NonNullable<typeof opening> = { requestId, decided: 0 };
    opening = turn;
    /** The request can no longer be approved from this window: whoever is still here is told, unless they decided it themselves. */
    const passed = (): void => { if (!turn.decided && lease.here()) JE.toast?.(JE.escapeHtml(failureText('approve')), 4000, { failed: true }); };

    const database = databaseOf(btn), choice = `${requestId}@${database ?? ''}`;
    const item = shown(requestId), likely: Kind = item?.type === 'tv' ? 'tv' : 'movie';
    const words = { title: JE.t?.('requests_approve_with_options') || 'Approve with options', subtitle: btn.getAttribute('data-request-title') || '', buttonText: JE.t?.('requests_approve') || 'Approve' };
    let standIn: { close?(): void } | undefined, left = false;
    try {
      const asked = JE.core.api.plugin(`/arr/requests/${requestId}/options`, { timeoutMs: ACTION_TIMEOUT_MS, ...fromDatabase(database) });
      asked.catch(() => { /* said below */ });
      const dialog = await loadDialog();
      if (turn !== opening) return;
      if (!pending()) { passed(); return; }
      const waiting = dialog.create({ ...words, bodyHtml: '', loading: true, onSave() {}, onClose() { left = true; } });
      standIn = waiting;
      waiting.show();
      const [options, anime, servers, status] = await Promise.all([asked, isAnimeRequest(item), dialog.servers(likely), dialog.rights()]);
      const current = response(options), mediaType: Kind = current.type === 'tv' ? 'tv' : 'movie';
      const lists = mediaType === likely ? servers : await dialog.servers(mediaType);
      // The first time here, which Seerr this is (UserStatus.seerr) is only known by now.
      const advanced: Record<string, unknown> = record(lists) ? { ...(record(status) ? { seerr: status.seerr } : {}), ...lists } : {};
      if (left) return;
      if (!pending()) {
        waiting.close?.();
        passed();
        return;
      }
      const isAnime = mediaType === 'tv' && anime;
      const { seerr } = advanced, listed: unknown[] = Array.isArray(advanced.servers) ? advanced.servers : [];
      /** A server's name, or its `key` for who does not read the names: another one can have its number later. Null: it cannot be read. */
      const serverOf = (id: unknown) => { const server = listed.find(one => record(one) && one.id === id && !one.unread); return record(server) ? server.key ?? server.name : null; };
      const instance = dialog.create({
        ...words,
        bodyHtml: dialog.html('req', { showUser: dialog.mayNameUser(), isAnime }),
        onSave: (modalEl, _button, closeFn) => {
          const settings = dialog.read(modalEl, 'req');
          if (!settings) {
            JE.toast?.(JE.t?.('jellyseerr_modal_toast_options_missing'), 3000);
            return;
          }
          closeFn();
          // The dialog can stay open across a sign-in change, a refresh that no longer lists the request, or a saved setting.
          if(!pending()){ passed(); return; }
          const body: Record<string, unknown> = { ...settings };
          // Nobody is named unless that changes: the request can have been given to somebody else in Seerr meanwhile.
          if (body.userId === current.userId) delete body.userId;
          const person = modalEl.querySelector('#req-user option:checked')?.textContent;
          chosen.set(choice, { ...body, server: serverOf(body.serverId), person });
          // The server's reason when it gave one (Seerr's refusal, "only administrators…"), else the page's own.
          press(requestId, 'approve', lease, failureText('approve'), call(`${requestId}/approve`, 'POST', database, body), { withReason: true, done: () => { chosen.delete(choice); } });
        },
      });
      instance.show(waiting);
      // What was chosen at a refused try counts again as a whole, and only while its server can be read: options belong to their own
      // server. In another Seerr the request and the person have other numbers too.
      const former = chosen.get(choice), earlier = former?.seerr === seerr ? former : undefined, whole = earlier?.profileId !== undefined;
      const there = whole ? serverOf(earlier.serverId) : null, again = there !== null && there === earlier?.server;
      const wanted: Options = { ...current, ...(again ? earlier : {}), userId: earlier?.userId ?? current.userId };
      const serverId = wholeNumber(wanted.serverId);
      const profileId = wholeNumber(wanted.profileId);
      // In a long list they can be further back than those who are there at once: until then they are in it by their name.
      const requestedFor = earlier?.userId !== undefined && typeof earlier.person === 'string' ? { jellyfinUserId: null, name: earlier.person } : undefined;
      const rootFolder = typeof wanted.rootFolder === 'string' && wanted.rootFolder ? wanted.rootFolder : undefined;
      // Without a list nobody chose tags: the request starts from the default ones of its server. An empty list was chosen.
      const tags = Array.isArray(wanted.tags) ? wanted.tags.filter((tag:unknown):tag is number=>typeof tag==='number') : undefined;
      dialog.fill(instance.modalElement, advanced, 'req', current.is4k === true,
        { serverId, profileId, rootFolder, tags, userId: wholeNumber(wanted.userId), requestedFor }, { isAnime });
      // When the server shown now cannot be read either, the dialog has just said so (modal.ts).
      const filled = dialog.read(instance.modalElement, 'req');
      if (whole && there === null && !(record(filled) && filled.profileId === undefined)) {
        JE.toast?.(JE.escapeHtml(JE.t?.('jellyseerr_err_load_server_options') || 'Could not load the request options'), 3000, { failed: true });
      }
    } catch (err) {
      console.error(`${logPrefix} Could not open approve options for request ${requestId}:`, err);
      if (left) return;
      standIn?.close?.();
      const unread = JE.t?.('jellyseerr_err_load_server_options') || 'Could not load the request options';
      if(lease.here())JE.toast?.(JE.escapeHtml(seerrHasChanged(err) ? describeFailure(err, JE.t, unread).text : unread), 4000, { failed: true });
      if (seerrHasChanged(err)) { owed = true; void readTruth(lease); }
    }
  }

  /**
   * Asks for confirmation with Jellyfin's own dialog, falling back to window.confirm on clients that do
   * not expose Dashboard.confirm.
   */
  function confirmRemoval(text: string, title: string): Promise<boolean> {
    return new Promise(resolve => {
      const dashboard = host.Dashboard;
      if (dashboard && typeof dashboard.confirm === 'function') {
        try {
          dashboard.confirm(text, title, ok => resolve(!!ok));
          return;
        } catch (err) {
          console.warn(`${logPrefix} Dashboard.confirm threw, falling back:`, err);
        }
      }
      resolve(host.confirm(title ? `${title}\n\n${text}` : text));
    });
  }

  /**
   * Deletes a request in Seerr after the user confirms. The server checks that the caller made the
   * request or may manage requests; the media itself is never deleted.
   * @param btn - The clicked remove button (carries data-request-id).
   */
  async function handleRemoveRequest(btn: HTMLButtonElement): Promise<void> {
    const requestId = requestOf(btn);
    if (!requestId) return;
    JE.session?.checkNow?.('requests-remove');
    const lease=life.capture();
    // The button must be this account's: only a request its own list says it may remove is asked about.
    const removable=()=>lease.current() && !!list.owner()?.current() && shown(requestId)?.canRemove===true;
    const failed = JE.t?.('requests_remove_request_failed') || 'Could not remove the request';
    if(refused(lease, failed) || !removable())return;

    const title = btn.getAttribute('data-request-title') || '', database = databaseOf(btn);
    const dialogTitle = JE.t?.('requests_remove_request') || 'Remove request';
    const question = (JE.t?.('requests_remove_request_confirm') || 'Remove the request for "{title}"? The media itself is not deleted.')
      .replace('{title}', () => title);
    const held = document.activeElement === btn, yes = await confirmRemoval(question, dialogTitle);
    // Jellyfin's own dialog gives the focus back on a TV only.
    if (held && btn.isConnected && document.activeElement === document.body) btn.focus({ preventScroll: true });
    if (!yes) return;
    // The dialog can stay open across a sign-in change, a refresh that no longer lists the request, or a saved setting: the same
    // number may be another request by then, as with another Seerr. Then nothing is sent, and whoever is still here is told.
    if(!removable()){
      if(lease.here())JE.toast?.(JE.escapeHtml(failed), 4000, { failed: true });
      return;
    }
    press(requestId, 'remove', lease, failed, call(requestId, 'DELETE', database), {
      done: () => { JE.toast?.(JE.escapeHtml(JE.t?.('requests_remove_request_success') || 'Request removed'), 3000); },
    });
  }

  return {
    handleRequestAction, handleApproveWithOptions, handleRemoveRequest,
    prepareOptions(): void { void loadDialog().catch(() => { /* said when it is opened */ }); },
    /** A list is asked for. Returns what to call when it is shown: it knows of every decision that Seerr had taken by now. */
    listAsked(): () => void {
      const known = taken;
      return () => { for (const [id, made] of [...decisions]) keep(id, made.filter(({ settled }) => settled === undefined || settled > known)); };
    },
    /** Another user: nothing of what the one before decided stays. */
    forgetDecisions(): void { decisions.clear(); uncounted.clear(); chosen.clear(); owed = false; opening = undefined; },
  };
}
