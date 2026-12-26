import type { State } from './types';

const CONTAINER_ID = 'je-downloads-container';

/** The standalone #/downloads page's own container while that page shows, never the copy a cached Plugin Pages view holds. */
function standaloneContainer(state: State): HTMLElement | null {
  if (!state.pageVisible) return null;
  const page = document.getElementById('je-downloads-page');
  return page && !page.classList.contains('hide') ? page.querySelector<HTMLElement>(`#${CONTAINER_ID}`) : null;
}

/** The Home or Custom Tabs container while it is still in the document, except on the Plugin Pages route. */
function tabContainer(state: State): HTMLElement | null {
  const tab = state._customTabContainer;
  return tab && document.contains(tab) && !window.location.hash.includes('userpluginsettings') ? tab : null;
}

/**
 * The container work without an explicit target belongs to: the surface on screen. Jellyfin keeps the Home view cached
 * and hidden after leaving it, so a tab container that is still connected is not necessarily the visible one
 * (upstream 05e8b337).
 */
export function activeContainer(state: State): HTMLElement | null {
  return standaloneContainer(state) ?? tabContainer(state) ?? document.getElementById(CONTAINER_ID);
}

/** activeContainer for a render: also forgets a tab container that is gone. It is kept while the standalone page shows. */
export function claimContainer(state: State): HTMLElement | null {
  const container = activeContainer(state);
  if (container !== state._customTabContainer && !standaloneContainer(state)) state._customTabContainer = null;
  return container;
}
