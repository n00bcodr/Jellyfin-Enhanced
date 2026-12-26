import type { Dependencies } from './types';
import { ALL_TAB } from './status';

/** Builds the top of the page's Active Downloads section: its heading, then the status tabs and the search box. */
export function downloadsControlsHtml(deps: Dependencies): string {
  const {JE, P} = deps;
  const state = P.state;
  const {translateStatus, getDownloadStatuses} = P;
  const escapeHtml = JE.escapeHtml;

  function tabHtml(status: string, label: string, count: number): string {
    return `<button is="emby-button" type="button" class="je-downloads-tab emby-button ${state.downloadsActiveTab === status ? "active" : ""}" data-tab="${escapeHtml(status)}">
            <span>${escapeHtml(label)}</span>
            <span class="je-downloads-tab-count">${Number(count)}</span>
          </button>`;
  }

  /**
   * The tabs and their counts. A refresh can empty the picked status (its rows moved on, or that instance failed this
   * time): the choice stays, with a tab of its own that counts 0, so nothing but the user changes the filter.
   */
  function tabs(): [status: string, count: number][] {
    const statuses = state.downloads.length > 0 ? getDownloadStatuses() : [];
    const picked = state.downloadsActiveTab;
    if (picked !== ALL_TAB && !statuses.some(([status]) => status === picked)) statuses.push([picked, 0]);
    return statuses;
  }

  /**
   * The status tabs and the search box, whatever the queue looks like: a picked status keeps All and its own tab on
   * screen (also while loading or empty), and an open search keeps the toggle that closes it.
   */
  function controlsHtml(): string {
    const statuses = tabs();
    const searching = state.downloadsSearchVisible;
    if (statuses.length === 0 && !searching) return '';
    const total = statuses.reduce((sum, [, count]) => sum + count, 0);
    const search = searching ? `<div class="je-downloads-search-container">
            <span class="material-icons je-downloads-search-icon" aria-hidden="true">search</span>
            <input type="text" class="je-downloads-search-input" aria-label="${escapeHtml(JE.t('discovery_filter_search'))}" value="${escapeHtml(state.downloadsSearchQuery)}" autofocus>
          </div>` : '';
    const toggle = state.downloads.length > 0 || searching ? `<button class="je-downloads-search-toggle ${searching ? 'active' : ''}" data-action="search" aria-label="${escapeHtml(JE.t('discovery_filter_search'))}" aria-expanded="${searching ? 'true' : 'false'}">
              <span class="material-icons" aria-hidden="true">search</span>
            </button>` : '';
    return `<div class="je-downloads-controls"><div class="je-downloads-tabs">${tabHtml(ALL_TAB, translateStatus('All'), total)}${
      statuses.map(([status, count]) => tabHtml(status, translateStatus(status), count)).join('')}${toggle}</div>${search}</div>`;
  }

  return `<h2><span class="je-msym-rounded je-section-icon" aria-hidden="true">download</span>${JE.t?.('requests_downloads') || 'Downloads'}</h2>${controlsHtml()}`;
}
