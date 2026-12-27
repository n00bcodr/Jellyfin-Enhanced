/**
 * What jellyfin-web 12 keeps of the server's answers, for tests: its query client behind the React root, the rows of its
 * older pages, and its details views. Only what JE uses of them, with the same meaning.
 */

/** `ask(key)` is the server: what it answers a query with now. */
export function queryClientIn(document, ask) {
  const queries = [], listeners = new Set(), requests = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const find = key => queries.find(query => same(query.queryKey, key));
  const tell = (type, query) => { for (const listener of [...listeners]) listener({ type, query }); };
  /**
   * What is kept of an answer (the library's structural sharing): the one from before when it says the same, else a new object of both.
   * Only a first answer is kept as whoever asked is given it.
   */
  const shared = (before, answer) => (before === undefined ? answer : same(before, answer) ? before : structuredClone(answer));
  function add(queryKey, { data, active = false, at = Date.now() } = {}) {
    const query = { queryKey, state: { data, status: data === undefined ? 'pending' : 'success', fetchStatus: 'idle', dataUpdatedAt: data === undefined ? 0 : at }, active, isActive: () => query.active };
    // As query-core 5.91.2 does. `restart` (as `refetchQueries` asks): a request under way for a query that has an answer is given up for a new one. Whoever
    // joined it gets nothing, and whoever began it goes over to the one under way by then, once: when that is given up too, they get nothing either.
    query.fetch = async restart => {
      if (query.state.fetchStatus === 'fetching' && query.promise) {
        if (!restart || query.state.data === undefined) return query.promise;
        query.giveUp();
      }
      requests.push(queryKey);
      query.state.fetchStatus = 'fetching';
      let given = false;
      const asked = query.promise = new Promise((resolve, reject) => {
        query.giveUp = () => { given = true; reject(new Error('CancelledError')); };
        Promise.resolve(ask(queryKey)).then(resolve, reject);
      });
      try {
        const answer = await asked;
        query.setState({ data: shared(query.state.data, answer), status: 'success', fetchStatus: 'idle', dataUpdatedAt: Date.now() });
        return answer;
      } catch (error) {
        if (given) return query.promise;
        query.setState({ status: 'error', fetchStatus: 'idle' });
        throw error;
      }
    };
    query.setState = change => { Object.assign(query.state, change); tell('updated', query); };
    queries.push(query);
    tell('added', query);
    return query;
  }
  const client = {
    getQueryCache: () => ({ getAll: () => [...queries], find: ({ queryKey }) => find(queryKey), subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } }),
    getQueryData: key => find(key)?.state.data,
    setQueryData(key, data) { const query = find(key); if (query) query.state.data = data; else add(key, { data }); return data; },
    removeQueries({ predicate }) { for (const query of queries.filter(predicate)) { queries.splice(queries.indexOf(query), 1); query.giveUp?.(); } },
    refetchQueries: ({ predicate }) => Promise.all(queries.filter(predicate).map(query => query.fetch(true).catch(() => undefined)))
  };
  const root = document.createElement('div');
  root.id = 'reactRoot';
  root.__reactContainer$test = { memoizedProps: null, child: { memoizedProps: { value: 1 }, child: { memoizedProps: { client } } } };
  document.body.append(root);
  return {
    client, add, requests, root,
    /** The first word of each kept query that is not JE's own. */
    kept: () => queries.filter(query => !query.queryKey.includes('JellyfinEnhanced')).map(query => query.queryKey.at(-1)),
    /** What jellyfin-web does when it needs an answer: the kept one, else it asks. */
    read: async key => find(key)?.state.data ?? (find(key) ?? add(key)).fetch(),
    /** The same for a kept answer that is older than a minute: what is under way, else it asks. */
    renew: key => (find(key) ?? add(key)).fetch(),
    data: key => find(key)?.state.data
  };
}

export const cardOf = ({ Id, Name, ImageTags }) => `<div class="card" data-id="${Id}"><div class="cardImageContainer" data-src="/Items/${Id}/Images/Primary?tag=${ImageTags?.Primary ?? ''}"></div><div class="cardText">${Name}</div></div>`;

/** A row as `emby-itemscontainer` makes it: `fetchData` asks, `refreshItems` asks and draws, once its page is shown (`resume`). `drawn` counts. */
export function rowIn(parent, fetchData, { items, paused = false } = {}) {
  const row = parent.ownerDocument.createElement('div');
  row.className = 'itemsContainer';
  const draw = answer => { row.innerHTML = (answer.Items ?? answer).map(cardOf).join(''); };
  Object.assign(row, { drawn: 0, paused, fetchData, async refreshItems() {
    if (row.paused) { row.needsRefresh = true; return; }
    row.needsRefresh = false;
    const answer = await row.fetchData();
    draw(answer);
    row.drawn++;
    row.afterRefresh?.(answer);
  }, async resume() {
    row.paused = false;
    if (row.needsRefresh) await row.refreshItems();
  } });
  if (items) draw(items);
  parent.append(row);
  return row;
}

/**
 * The list of films of the old layout (`movies.js`): `fetchData` shows Jellyfin's loading circle and notes that the list is loading, which its buttons for
 * the next and the previous page wait for. Only `afterRefresh` ends both, and that also takes the page to its top.
 */
export function filmListIn(parent, fetchData, options) {
  const view = parent.ownerDocument.defaultView, list = rowIn(parent, () => { list.loading = true; return fetchData(); }, options);
  return Object.assign(list, { loading: false, afterRefresh(answer) {
    if (!Number.isInteger(answer.TotalRecordCount)) throw new Error('its pages are counted from the answer');
    list.loading = false;
    view.scrollTo(0, 0);
  } });
}

/** A details view and its controller: a fresh show asks for the item (`read`) and draws it; a restored one leaves it as it is. */
export function detailsViewIn(document, read) {
  const view = document.createElement('div');
  view.id = 'itemDetailPage';
  view.innerHTML = '<div class="nameContainer"></div><textarea class="review"></textarea><div class="itemsContainer"></div>';
  const [name, , list] = view.children;
  view.shows = 0;
  const draw = async () => {
    const { title, items } = read();
    await null;
    name.innerHTML = `<h1>${title}</h1>`;
    await (view.slow ?? null);
    list.innerHTML = items.map(cardOf).join('');
  };
  view.addEventListener('viewshow', event => { if (!event.detail.isRestored) { view.shows++; view.drawing = draw(); } });
  document.body.append(view);
  view.show = isRestored => {
    view.classList.remove('hide');
    view.dispatchEvent(new document.defaultView.CustomEvent('viewshow', { bubbles: true, detail: { isRestored, params: {} } }));
    return view.drawing;
  };
  return view;
}
