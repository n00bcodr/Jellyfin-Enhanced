(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/downloads/status.ts
  var ALL_TAB = "all";
  function statusKey(status) {
    const key = String(status || "unknown").toLowerCase();
    return key === ALL_TAB ? "status-all" : key;
  }

  // client/src/features/downloads/actions.ts
  function install(deps) {
    const { P } = deps;
    const life = export02(deps);
    if (life.installed.has("actions")) return;
    life.installed.add("actions");
    const state = P.state;
    const read = { requests: () => P.fetchRequests(), issues: () => P.fetchIssues(), history: () => P.fetchHistory() };
    function choose(list, newFilter = false) {
      const lease = life.capture();
      P.showChosen(list, newFilter);
      void read[list]().then(() => {
        if (!lease.current()) return;
        P.show(lease, list);
        P.prepareNext(list);
      });
    }
    function filterDownloads(status) {
      state.downloadsActiveTab = status === ALL_TAB ? ALL_TAB : statusKey(status);
      state.downloadsSearchQuery = "";
      P.renderSection("downloads");
    }
    function searchDownloads(query) {
      state.downloadsSearchQuery = query;
      P.renderSection("downloads");
    }
    function filterRequests(filter) {
      state.requestsFilter = filter;
      P.saveView();
      state.requestsPage = 1;
      choose("requests", true);
    }
    function filterIssues(filter) {
      if (!filter || filter !== "open" && filter !== "resolved") return;
      if (state.issuesFilter === filter) return;
      state.issuesFilter = filter;
      P.saveView();
      state.issuesPage = 1;
      choose("issues", true);
    }
    function nextPage() {
      if (state.requestsPage < state.requestsTotalPages) {
        state.requestsPage++;
        choose("requests");
      }
    }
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

  // client/src/features/downloads/actions-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-actions.js.map
