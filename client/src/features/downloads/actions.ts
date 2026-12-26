import type { Dependencies, List } from "./types";

import { runtime } from './runtime';
import { ALL_TAB, statusKey } from './status';
export function install(deps: Dependencies) {
  const {P} = deps;
  const life = runtime(deps);
  if(life.installed.has('actions'))return;
  life.installed.add('actions');

  



  const state = P.state;
  const read = { requests: () => P.fetchRequests(), issues: () => P.fetchIssues(), history: () => P.fetchHistory() };

  /** Shows the page or filter just chosen at once, as far as it is known, and reads it. */
  function choose(list: List, newFilter = false): void {
    const lease = life.capture();
    P.showChosen(list, newFilter);
    void read[list]().then(() => {
      if (!lease.current()) return;
      P.show(lease, list);
      P.prepareNext(list);
    });
  }

  /**
   * Filter downloads by status
   */
  function filterDownloads(status: string) {
    state.downloadsActiveTab = status === ALL_TAB ? ALL_TAB : statusKey(status);
    state.downloadsSearchQuery = "";
    P.renderSection("downloads");
  }

  /**
   * Search downloads
   */
  function searchDownloads(query: string) {
    state.downloadsSearchQuery = query;
    P.renderSection("downloads");
  }

  /**
   * Filter requests
   */
  function filterRequests(filter: string) {
    state.requestsFilter = filter;
    P.saveView();
    state.requestsPage = 1;
    choose("requests", true);
  }

  function filterIssues(filter: string) {
    if (!filter || (filter !== "open" && filter !== "resolved")) return;
    if (state.issuesFilter === filter) return;
    state.issuesFilter = filter;
    P.saveView();
    state.issuesPage = 1;
    choose("issues", true);
  }

  /**
   * Next page
   */
  function nextPage() {
    if (state.requestsPage < state.requestsTotalPages) {
      state.requestsPage++;
      choose("requests");
    }
  }

  /**
   * Previous page
   */
  function prevPage() {
    if (state.requestsPage > 1) {
      state.requestsPage--;
      choose("requests");
    }
  }

  function nextIssuesPage() {
    if (state.issuesPage < state.issuesTotalPages) {
      state.issuesPage++;
      choose("issues");
    }
  }

  function prevIssuesPage() {
    if (state.issuesPage > 1) {
      state.issuesPage--;
      choose("issues");
    }
  }

  function nextHistoryPage() {
    if (state.historyPage < state.historyTotalPages) {
      state.historyPage++;
      choose("history");
    }
  }

  function prevHistoryPage() {
    if (state.historyPage > 1) {
      state.historyPage--;
      choose("history");
    }
  }

  P.filterDownloads = filterDownloads;
  P.searchDownloads = searchDownloads;
  P.filterRequests = filterRequests;
  P.filterIssues = filterIssues;
  P.nextPage = nextPage;
  P.prevPage = prevPage;
  P.nextIssuesPage = nextIssuesPage;
  P.prevIssuesPage = prevIssuesPage;
  P.nextHistoryPage = nextHistoryPage;
  P.prevHistoryPage = prevHistoryPage;

}
