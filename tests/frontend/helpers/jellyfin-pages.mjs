/**
 * What jellyfin-web 12 keeps of the server's answers, for tests: its query client behind the React root, the rows of its
 * older pages, and its details views. Only what JE uses of them, with the same meaning.
 */

/** `ask(key)` is the server: what it answers a query with now. */
export function queryClientIn(document, ask) {
  const queries = [], listeners = new Set(), requests = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const find = key => queries.find(query => same(query.queryKey, key));
  function add(queryKey, { data, active = false, at = Date.now() } = {}) {
    const query = { queryKey, state: { data, fetchStatus: 'idle', dataUpdatedAt: data === undefined ? 0 : at }, active, isActive: () => query.active };
    query.fetch = async () => {
      requests.push(queryKey);
      query.state.fetchStatus = 'fetching';
      query.promise = Promise.resolve(ask(queryKey));
      query.state.data = await query.promise;
      Object.assign(query.state, { fetchStatus: 'idle', dataUpdatedAt: Date.now() });
      return query.state.data;
    };
    queries.push(query);
    for (const listener of [...listeners]) listener({ type: 'added', query });
    return query;
  }
  const client = {
    getQueryCache: () => ({ getAll: () => [...queries], subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } }),
    getQueryData: key => find(key)?.state.data,
    setQueryData(key, data) { const query = find(key); if (query) query.state.data = data; else add(key, { data }); return data; },
    removeQueries({ predicate }) { for (const query of queries.filter(predicate)) queries.splice(queries.indexOf(query), 1); },
    refetchQueries: ({ predicate }) => Promise.all(queries.filter(predicate).map(query => query.fetch()))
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
    data: key => find(key)?.state.data
  };
}

export const cardOf = ({ Id, Name, ImageTags }) => `<div class="card" data-id="${Id}"><div class="cardImageContainer" data-src="/Items/${Id}/Images/Primary?tag=${ImageTags?.Primary ?? ''}"></div><div class="cardText">${Name}</div></div>`;

/** A row as `emby-itemscontainer` makes it: `fetchData` asks, `refreshItems` asks and draws. `drawn` counts. */
export function rowIn(parent, fetchData, { items, paused = false } = {}) {
  const row = parent.ownerDocument.createElement('div');
  row.className = 'itemsContainer';
  const draw = answer => { row.innerHTML = (answer.Items ?? answer).map(cardOf).join(''); };
  Object.assign(row, { drawn: 0, paused, fetchData, async refreshItems() {
    if (row.paused) { row.needsRefresh = true; return; }
    draw(await row.fetchData());
    row.drawn++;
  } });
  if (items) draw(items);
  parent.append(row);
  return row;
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
