(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id2) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id2];
    if (!namespace) throw new Error(`${id2} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/downloads/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/downloads/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "downloadsHost");

  // client/src/core/live.ts
  var KEEP_MS = 36 * 36e5;
  var PAGES = "JE_pages";

  // client/src/core/kept-pages.ts
  var MOST_OF_ONE = 3e5;
  var MOST_OF_ALL = 12e5;
  var MOST = 40;
  var WRITE_MS = 3e4;
  var PATIENCE_MS = 1e3;
  var INTERNAL = /^(?:path|\w*folder|\w*token|apiKey|profileName|settings|executionError|requestsError)$/i;
  var ADDRESS = /:\/\/|\S@\S+\.\S/;
  var PICTURE = /^(?:poster|backdrop)Url$/;
  var writable = (key, value) => INTERNAL.test(key) || typeof value === "string" && (PICTURE.test(key) ? !value.startsWith("https://") : ADDRESS.test(value)) ? void 0 : value;
  var isEntry = (value) => typeof value === "object" && value !== null && typeof value.question === "string" && typeof value.owner === "string" && typeof value.at === "number" && typeof value.text === "string";
  function noted() {
    try {
      const [whose = "", , ...forgotten] = localStorage.getItem(PAGES)?.split("\n") ?? [];
      return { whose, forgotten };
    } catch {
      return { whose: "", forgotten: [] };
    }
  }
  function createKnown(live, { owner }) {
    const entries = /* @__PURE__ */ new Map();
    const unwritten = /* @__PURE__ */ new Set();
    const written = /* @__PURE__ */ new Set();
    let turn = 0;
    const stale = [];
    let over = !owner || !window.indexedDB;
    let opened = false;
    let timer, database, ready;
    const counts = () => !over && live.kept.known === known;
    const use = (mode, work) => (database ?? (database = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(PAGES, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("answers", { keyPath: "question" });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          database = void 0;
          request.result.close();
        };
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error);
      };
    }))).then((db) => new Promise((resolve, reject) => {
      const transaction = db.transaction("answers", mode);
      work(transaction.objectStore("answers"));
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error);
      };
    })).catch((error) => {
      database = void 0;
      console.debug("🪼 Jellyfin Enhanced: This browser does not keep what pages showed:", error);
    });
    function note(forgotten = []) {
      try {
        localStorage.setItem(PAGES, [owner, Date.now(), ...forgotten].join("\n"));
      } catch {
        over = true;
      }
    }
    const startingWith = (beginning) => window.IDBKeyRange.bound(beginning, `${beginning}￿`);
    function heed(forgotten) {
      for (const beginning of forgotten) for (const question of [...entries.keys()]) if (question.startsWith(beginning)) {
        entries.delete(question);
        unwritten.add(question);
      }
    }
    function write() {
      clearTimeout(timer);
      timer = void 0;
      if (!unwritten.size || !counts()) return;
      const { whose, forgotten } = noted();
      if (whose !== owner) over = true;
      else {
        heed(forgotten);
        note();
      }
      if (over) {
        entries.clear();
        return;
      }
      const questions = [...unwritten], held = questions.map((question) => entries.get(question));
      unwritten.clear();
      void use("readwrite", (store) => {
        questions.forEach((question, index) => {
          const entry = held[index];
          if (entry) store.put(entry);
          else store.delete(question);
        });
      });
      questions.forEach((question, index) => {
        if (held[index]) written.add(question);
        else written.delete(question);
      });
    }
    function plan() {
      const soon = [...unwritten].some((question) => !written.has(question));
      if (timer !== void 0 && !soon) return;
      clearTimeout(timer);
      timer = setTimeout(write, soon ? 500 : WRITE_MS);
    }
    function keep(question, value) {
      const text3 = JSON.stringify(value, writable), before = entries.get(question);
      entries.delete(question);
      if (text3.length <= MOST_OF_ONE) entries.set(question, { question, owner, at: Date.now(), text: text3 });
      let size = [...entries.values()].reduce((sum, entry) => sum + entry.text.length, 0);
      for (const [oldest, entry] of entries) {
        if (entries.size <= MOST && size <= MOST_OF_ALL) break;
        entries.delete(oldest);
        unwritten.add(oldest);
        size -= entry.text.length;
      }
      unwritten.add(question);
      if (before?.text !== text3) plan();
    }
    function join(found) {
      const isKept = (entry) => isEntry(entry) && entry.owner === owner && entry.at <= Date.now() && Date.now() - entry.at < KEEP_MS;
      const newer = [...entries.values()];
      entries.clear();
      for (const entry of found.filter(isKept).sort((a, b) => a.at - b.at)) entries.set(entry.question, entry);
      heed(stale);
      for (const entry of newer) {
        entries.delete(entry.question);
        entries.set(entry.question, entry);
      }
      for (const value of found) if (isEntry(value)) {
        written.add(value.question);
        if (!entries.has(value.question)) unwritten.add(value.question);
      }
      if (unwritten.size) plan();
    }
    function open() {
      if (opened || !counts()) return;
      opened = true;
      document.addEventListener("visibilitychange", left);
      const { whose, forgotten } = noted();
      note(whose === owner ? forgotten : []);
      if (over) return;
      if (whose !== owner) {
        window.indexedDB.deleteDatabase(PAGES);
        return;
      }
      const reading = use(forgotten.length ? "readwrite" : "readonly", (store) => {
        for (const beginning of forgotten) store.delete(startingWith(beginning));
        const all = store.getAll();
        all.onsuccess = () => {
          if (counts()) join(all.result);
        };
      }).then(() => {
        const now = noted();
        if (forgotten.length && counts() && now.whose === owner) note(now.forgotten.filter((beginning) => !forgotten.includes(beginning)));
      });
      ready = Promise.race([reading, new Promise((resolve) => {
        setTimeout(resolve, PATIENCE_MS);
      })]).then(() => {
        ready = void 0;
      });
    }
    function left() {
      if (live.kept.known !== known) document.removeEventListener("visibilitychange", left);
      if (document.visibilityState !== "hidden") return;
      write();
      void database?.then((db) => {
        db.close();
      }).catch(() => {
      });
      database = void 0;
    }
    const known = {
      get ready() {
        open();
        return ready;
      },
      last(question, within = KEEP_MS) {
        open();
        const entry = counts() ? entries.get(question) : void 0;
        if (!entry || Date.now() - entry.at >= Math.min(within, KEEP_MS)) return void 0;
        return { value: JSON.parse(entry.text), at: entry.at };
      },
      asks(question) {
        open();
        const asked = turn;
        return (value) => {
          if (asked === turn && counts()) keep(question, value);
        };
      },
      forget(beginning) {
        turn++;
        stale.push(beginning);
        for (const question of [...entries.keys(), ...written]) if (question.startsWith(beginning)) {
          entries.delete(question);
          written.delete(question);
        }
        if (!counts() || noted().whose !== owner) return;
        void use("readwrite", (store) => {
          store.delete(startingWith(beginning));
        });
      }
    };
    if (noted().whose === owner) (window.requestIdleCallback ?? setTimeout)(open);
    return known;
  }
  function keptPages(live) {
    var _a;
    return live && ((_a = live.kept).known ?? (_a.known = createKnown(live, live.kept)));
  }

  // client/src/features/downloads/validation.ts
  function record(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }
  function response(v) {
    if (!record(v)) throw new Error("Invalid downloads response");
    return v;
  }
  function text(v) {
    if (v == null) return void 0;
    if (typeof v !== "string") throw new Error("Invalid text");
    return v;
  }
  function number(v) {
    if (v == null) return void 0;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Invalid number");
    return v;
  }
  function id(v) {
    return typeof v === "string" ? v : number(v);
  }
  function boolean(v) {
    if (v == null) return void 0;
    if (typeof v !== "boolean") throw new Error("Invalid boolean");
    return v;
  }
  function readItems(v) {
    if (v == null) return [];
    if (!Array.isArray(v)) throw new Error("Invalid items");
    return v.map((x) => {
      const r = response(x);
      return {
        title: text(r.title),
        subtitle: text(r.subtitle),
        source: text(r.source),
        instanceName: text(r.instanceName),
        status: text(r.status),
        mediaStatus: text(r.mediaStatus),
        requestStatus: number(r.requestStatus),
        posterUrl: text(r.posterUrl),
        jellyfinMediaId: text(r.jellyfinMediaId),
        timeRemaining: text(r.timeRemaining),
        type: text(r.type),
        requestedBy: text(r.requestedBy),
        requestedByAvatar: text(r.requestedByAvatar),
        createdAt: text(r.createdAt),
        date: text(r.date),
        nextAirDate: text(r.nextAirDate),
        digitalReleaseDate: text(r.digitalReleaseDate),
        theatricalReleaseDate: text(r.theatricalReleaseDate),
        eventType: text(r.eventType),
        progress: number(r.progress),
        seasonNumber: number(r.seasonNumber),
        episodeNumber: number(r.episodeNumber),
        totalSize: number(r.totalSize),
        sizeRemaining: number(r.sizeRemaining),
        year: number(r.year),
        tmdbId: number(r.tmdbId),
        tvdbId: number(r.tvdbId),
        episodeCount: number(r.episodeCount),
        importedCount: number(r.importedCount),
        id: id(r.id),
        instanceId: id(r.instanceId),
        is4k: boolean(r.is4k),
        isOrphaned: boolean(r.isOrphaned),
        isComingSoon: boolean(r.isComingSoon),
        canRemove: boolean(r.canRemove),
        untitled: boolean(r.untitled)
      };
    });
  }
  function readMedia(v, depth = 0) {
    const r = response(v);
    return {
      id: number(r.id),
      tmdbId: number(r.tmdbId),
      title: text(r.title),
      name: text(r.name),
      originalTitle: text(r.originalTitle),
      originalName: text(r.originalName),
      posterPath: text(r.posterPath),
      poster_path: text(r.poster_path),
      backdropPath: text(r.backdropPath),
      backdrop_path: text(r.backdrop_path),
      posterUrl: text(r.posterUrl),
      releaseDate: text(r.releaseDate),
      release_date: text(r.release_date),
      firstAirDate: text(r.firstAirDate),
      first_air_date: text(r.first_air_date),
      mediaType: text(r.mediaType),
      jellyfinMediaId: r.jellyfinMediaIdHidden === true ? void 0 : text(r.jellyfinMediaId),
      jellyfinMediaId4k: r.jellyfinMediaId4kHidden === true ? void 0 : text(r.jellyfinMediaId4k),
      jellyfinMediaId4K: text(r.jellyfinMediaId4K),
      mediaInfo: r.mediaInfo != null && depth < 2 ? readMedia(r.mediaInfo, depth + 1) : void 0,
      mediaInfo4k: r.mediaInfo4k != null && depth < 2 ? readMedia(r.mediaInfo4k, depth + 1) : void 0,
      mediaInfo4K: r.mediaInfo4K != null && depth < 2 ? readMedia(r.mediaInfo4K, depth + 1) : void 0
    };
  }
  function readIssues(v) {
    if (!Array.isArray(v)) throw new Error("Invalid issues");
    return v.map((x) => {
      const r = response(x);
      const user = r.createdBy == null ? {} : response(r.createdBy);
      return { id: id(r.id), media: r.media == null ? void 0 : readMedia(r.media), mediaType: text(r.mediaType), type: text(r.type), tmdbId: number(r.tmdbId), issueType: number(r.issueType), problemType: number(r.problemType), status: id(r.status), createdAt: text(r.createdAt), message: text(r.message), createdBy: { jellyfinUsername: text(user.jellyfinUsername), displayName: text(user.displayName), username: text(user.username), email: text(user.email), avatar: text(user.avatar) }, comments: Array.isArray(r.comments) ? r.comments.map((c) => ({ message: text(response(c).message) })) : [] };
    });
  }
  function pages(v) {
    const n = number(v);
    return n === void 0 ? 1 : Math.max(1, Math.floor(n));
  }

  // client/src/features/downloads/active-container.ts
  var CONTAINER_ID = "je-downloads-container";
  function standaloneContainer(state) {
    if (!state.pageVisible) return null;
    const page = document.getElementById("je-downloads-page");
    return page && !page.classList.contains("hide") ? page.querySelector(`#${CONTAINER_ID}`) : null;
  }
  function tabContainer(state) {
    const tab = state._customTabContainer;
    return tab && document.contains(tab) && !window.location.hash.includes("userpluginsettings") ? tab : null;
  }
  function activeContainer(state) {
    return standaloneContainer(state) ?? tabContainer(state) ?? document.getElementById(CONTAINER_ID);
  }

  // client/generated-shared/stub/client/src/features/downloads/runtime.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/downloads/runtime");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "runtime");

  // client/src/features/downloads/answers.ts
  var KEEP_MS2 = 30 * 6e4;
  var FRESH_MS = 1e4;
  var RECENT_MS = 30 * 6e4;
  var MOST2 = 40;
  var isAnswer = (value) => typeof value === "object" && value !== null;
  var isOlder = (value) => isAnswer(value) && value.older === true;
  var isWhole = (value) => isAnswer(value) && value.older !== true && value.partial !== true && !(Array.isArray(value.errors) && value.errors.length);
  var PAGE = "requests ";
  function createAnswers(identity, kept = () => void 0) {
    const known = /* @__PURE__ */ new Map();
    const ahead = /* @__PURE__ */ new Map();
    let version = 0;
    function keeper(question) {
      const keep = kept()?.asks(PAGE + question.key);
      return (value) => {
        if (keep && isWhole(value)) keep(value);
      };
    }
    function before(question) {
      const last = kept()?.last(PAGE + question.key, question.within);
      return last && isAnswer(last.value) ? { value: { ...last.value, older: true }, at: last.at } : void 0;
    }
    async function ask(question, read) {
      const asked = version, owner = identity(), keep = question.completes ? void 0 : keeper(question);
      const value = await read();
      keep?.(value);
      if (asked === version && owner.current() && !isOlder(value)) {
        known.delete(question.key);
        known.set(question.key, { value, at: Date.now(), owner });
        for (const oldest of known.keys()) {
          if (known.size <= MOST2) break;
          known.delete(oldest);
        }
      }
      return value;
    }
    function start(question, opening, anew) {
      const now = () => ask(question, () => question.read(anew));
      if (!opening || anew || !question.last) return { earlier: Promise.resolve(), answer: now() };
      const first = ask(question, () => question.last());
      return { earlier: first.then((value) => isOlder(value) ? value : void 0, () => void 0), answer: first.then((value) => isOlder(value) ? now() : value) };
    }
    function waiting(key) {
      const entry = ahead.get(key);
      return entry && entry.owner.current() && Date.now() - entry.at < FRESH_MS ? entry : void 0;
    }
    return {
      /** The user is about to need this: ask now, unless that has just been done. `opening`: see `take`. */
      prepare(question, opening) {
        const { key } = question;
        if (waiting(key)) return;
        const entry = { ...start(question, opening), at: Date.now(), owner: identity() };
        ahead.set(key, entry);
        entry.answer.catch(() => {
          if (ahead.get(key) === entry) ahead.delete(key);
        });
      },
      /**
       * The answer prepared for this question, or a new one. `anew`: neither prepared nor shared with a read under way.
       * @param opening - Nothing is on screen for this question yet: called with an older answer to show until then, if there
       * is one: at once with what the browser kept, then with what the server was told last.
       */
      take(question, anew = false, opening) {
        const last = opening && before(question);
        if (last) try {
          opening(last.value, last.at);
        } catch {
        }
        const recent = !!last && Date.now() - last.at < RECENT_MS;
        const reading = (anew ? void 0 : waiting(question.key)) ?? start(question, !!opening && !recent, anew);
        ahead.delete(question.key);
        if (opening && !recent) reading.earlier.then((older) => {
          if (older !== void 0) opening(older);
        }).catch(() => {
        });
        return reading.answer;
      },
      /** What the server last said to this question and when, if that may still be shown. */
      last(question) {
        const entry = known.get(question.key);
        return entry && entry.owner.current() && Date.now() - entry.at < KEEP_MS2 ? entry : void 0;
      },
      before,
      keeper,
      /** The server refused what begins like this: nothing that was said to it before is shown again. */
      refused(beginning) {
        version++;
        for (const answers of [known, ahead]) for (const key of [...answers.keys()]) if (key.startsWith(beginning)) answers.delete(key);
        kept()?.forget(PAGE + beginning);
      },
      /** The user changed what the lists say: what the browser kept of them goes as well. */
      acted() {
        this.forget();
        kept()?.forget(PAGE);
      },
      /** Drops every answer: another user, or an action or the Spoiler Guard changed what they say. */
      forget() {
        version++;
        known.clear();
        ahead.clear();
      }
    };
  }

  // client/src/core/ui/escape-html.ts
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  // client/src/core/answer-first.ts
  var FAILURE_MS = 6e3;
  function createAnswerFirst(say, report, stillSaving = () => void 0) {
    const lines = /* @__PURE__ */ new Map();
    let told = 0;
    function attempt(step) {
      try {
        step();
      } catch (error) {
        report(error);
      }
    }
    const givesState = ({ press }) => press.state !== void 0;
    function both({ takeBack: later }, { takeBack: earlier }) {
      return () => {
        attempt(later);
        attempt(earlier);
      };
    }
    function forget() {
      lines.clear();
      told = 0;
    }
    async function send(key, line) {
      while (lines.get(key) === line) {
        const [entry] = line;
        if (!entry) {
          lines.delete(key);
          return;
        }
        const { press } = entry, saved = press.own ? stillSaving(forget) : void 0;
        try {
          const answer = await press.send();
          if (lines.get(key) !== line) return;
          line.shift();
          attempt(() => {
            press.done?.(answer);
          });
          saved?.();
        } catch (error) {
          if (lines.get(key) !== line) return;
          line.shift();
          const next = givesState(entry) && line.find(givesState);
          if (next) {
            next.takeBack = both(next, entry);
            saved?.();
            continue;
          }
          told = Date.now() + FAILURE_MS;
          attempt(entry.takeBack);
          attempt(() => {
            const text3 = press.failed(error);
            if (text3 !== "") saved?.(Object(error));
            if (text3) say(text3);
          });
          saved?.();
        }
      }
    }
    return {
      press(press) {
        const running = lines.get(press.key), line = running ?? [];
        const before = line.filter(givesState).pop();
        if (before && before.press.state === press.state) return;
        const entry = { press, takeBack() {
        } };
        line.push(entry);
        lines.set(press.key, line);
        try {
          entry.takeBack = press.show();
        } catch (error) {
          line.pop();
          if (!running) lines.delete(press.key);
          throw error;
        }
        if (givesState(entry) && before && before !== line[0] && before === line[line.length - 2]) {
          line.splice(-2, 1);
          entry.takeBack = both(entry, before);
          const sent = line.slice(0, -1).filter(givesState).pop();
          if (sent && sent.press.state === press.state) {
            line.pop();
            sent.takeBack = both(entry, sent);
          }
        }
        if (!running) void send(press.key, line);
      },
      unconfirmed: (key) => lines.get(key)?.filter(givesState).pop()?.press.state,
      busy: () => lines.size > 0 || Date.now() < told,
      forget
    };
  }
  function answerFirst(JE) {
    const core = JE.core ?? (JE.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text3) => {
        JE.toast?.(escapeHtml(text3), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE.stillSaving?.(callOff)
    );
    JE.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/features/downloads/decisions.ts
  var NEXT_STATUS = { approve: "Approved", decline: "Declined" };
  function decided(item, decision) {
    if (decision === "unsure") return { ...item, unsure: true };
    return { ...item, requestStatus: decision === "approve" ? 2 : 3, mediaStatus: item.mediaStatus === "Pending" ? NEXT_STATUS[decision] : item.mediaStatus };
  }
  function withDecisions(items, decisions) {
    if (!decisions?.size) return items;
    return items.flatMap((item) => {
      const made = decisions.get(String(item.id)) ?? [];
      if (made.some(({ decision }) => decision === "remove")) return [];
      return [made.reduce((now, { decision }) => decided(now, decision), item)];
    });
  }

  // client/src/features/shared/seerr-failure.ts
  function property(value, key) {
    if (typeof value !== "object" || value === null) return void 0;
    const found = Reflect.get(value, key);
    return found;
  }
  var text2 = (value) => typeof value === "string" && value ? value : null;
  function errorStatus(error) {
    const status = property(error, "status");
    return typeof status === "number" ? status : null;
  }
  function errorBody(error) {
    const body = property(error, "responseJSON");
    const outcome = property(body, "requestOutcome");
    return {
      message: text2(property(body, "message")),
      code: text2(property(body, "code")),
      requestOutcome: outcome === "unknown" || outcome === "rejected" || outcome === "not_sent" ? outcome : null
    };
  }
  function mayHaveGoneThrough(error) {
    const { requestOutcome } = errorBody(error);
    if (requestOutcome !== null) return requestOutcome === "unknown";
    const status = errorStatus(error);
    return status === null || status >= 500;
  }
  var seerrHasChanged = (error) => errorBody(error).code === "seerr_changed";
  var fromDatabase = (mark) => typeof mark === "string" && mark ? { headers: { "X-JE-Seerr": mark } } : {};

  // client/src/features/downloads/request-outcome.ts
  var ACTION_TIMEOUT_MS = 9e4;
  function describeFailure(error, translate, failed, withReason = false) {
    if (mayHaveGoneThrough(error)) {
      return { unknown: true, text: translate?.("requests_action_outcome_unknown") || "Couldn't confirm the result. The action may have gone through. Refresh to check." };
    }
    if (seerrHasChanged(error)) return { unknown: false, text: translate?.("seerr_changed") || errorBody(error).message || failed };
    return { unknown: false, text: withReason && errorBody(error).message || failed };
  }

  // client/src/features/downloads/requests-changed.ts
  var REQUESTS_CHANGED = "je:requests-changed";
  function announceRequestsChanged(shown) {
    document.dispatchEvent(new CustomEvent(REQUESTS_CHANGED, shown === void 0 ? void 0 : { detail: { shown } }));
  }
  function createRequestsVisibility(state, listen, onReturn) {
    const pageShown = () => (activeContainer(state)?.getClientRects().length || 0) > 0;
    let loadedInBackground = false;
    listen(document, "visibilitychange", () => {
      if (document.hidden || !loadedInBackground) return;
      loadedInBackground = false;
      if (pageShown()) onReturn();
    });
    return {
      reset() {
        loadedInBackground = false;
      },
      loaded(announce) {
        const shown = !document.hidden && pageShown();
        loadedInBackground = document.hidden;
        if (announce) announceRequestsChanged(shown);
      }
    };
  }
  var WAITING_CHANGED = "je:requests-waiting";
  function announceWaiting(step) {
    document.dispatchEvent(new CustomEvent(WAITING_CHANGED, { detail: step }));
  }

  // client/src/features/shared/idle-control.ts
  var isIdle = (control) => control.getAttribute("aria-disabled") === "true";

  // client/src/features/downloads/request-actions.ts
  function createRequestActions(deps, list) {
    const { JE, P, host, ctx } = deps;
    const { state } = P;
    const life = export02(deps);
    const logPrefix = "🪼 Jellyfin Enhanced: Requests Page:";
    const decisions = state.decisions ?? (state.decisions = /* @__PURE__ */ new Map());
    const chosen = /* @__PURE__ */ new Map();
    let owed = false;
    let taken = 0;
    const uncounted = /* @__PURE__ */ new Set();
    const keyOf = (requestId) => `request:${requestId}`;
    const shown = (requestId) => withDecisions(state.requests, decisions).find((item) => String(item.id) === requestId);
    const failureText = (action) => (action === "approve" ? JE.t?.("requests_approve_failed") : JE.t?.("requests_decline_failed")) || "Could not update the request";
    function requestOf(btn) {
      const requestId = btn.getAttribute("data-request-id");
      return requestId && /^\d+$/.test(requestId) && btn.isConnected && !btn.disabled && !isIdle(btn) ? requestId : void 0;
    }
    const databaseOf = (btn) => btn.closest(".je-request-card")?.dataset.seerr;
    function draw() {
      const active = document.activeElement, card = active?.closest(".je-request-card"), grid = card?.parentElement;
      const place = card && grid ? Array.from(grid.children).indexOf(card) : -1;
      P.renderSection("requests");
      if (!grid || active?.isConnected) return;
      const there = card?.isConnected ? card : grid.isConnected ? grid.children[Math.min(place, grid.children.length - 1)] : void 0;
      const next = there?.querySelector("a[href], .je-request-watch-btn, .je-request-options-btn") ?? there ?? activeContainer(state)?.querySelector(".je-requests-section .je-requests-tab.active");
      if (next && next === there) next.tabIndex = -1;
      next?.focus({ preventScroll: true });
    }
    function decide(requestId, decision) {
      const mine = { decision }, made = decisions.get(requestId) ?? [];
      decisions.set(requestId, [...made, mine]);
      return (settled) => {
        const now = decisions.get(requestId) ?? [], at = now.indexOf(mine);
        if (at < 0) return;
        if (settled) mine.settled = ++taken;
        keep(requestId, settled ? now.slice(at) : now.filter((other) => other !== mine));
      };
    }
    function keep(requestId, left) {
      if (left.length) decisions.set(requestId, left);
      else decisions.delete(requestId);
    }
    function uncount(requestId) {
      if (uncounted.has(requestId) || shown(requestId)?.requestStatus !== 1) return;
      uncounted.add(requestId);
      announceWaiting("decided");
    }
    function counted(requestId, step) {
      if (uncounted.delete(requestId)) announceWaiting(step);
    }
    async function readTruth(lease) {
      if (!owed || [...decisions.keys()].some((id2) => answerFirst(JE).unconfirmed(keyOf(id2)) !== void 0)) return;
      owed = false;
      if (!lease.current()) return;
      await list.readAnew();
      list.draw(lease);
    }
    function ended() {
      JE.core.api.manager?.clearCacheMatching?.("/arr/requests?");
      list.outdated();
      announceRequestsChanged();
    }
    function press(requestId, decision, lease, failed, send, { withReason = false, done } = {}) {
      let settle = () => {
      };
      const decided2 = (by) => {
        if (opening?.requestId === requestId) opening.decided += by;
      };
      const drawLater = () => {
        list.draw(life.capture());
      };
      answerFirst(JE).press({
        key: keyOf(requestId),
        state: decision,
        send,
        show() {
          uncount(requestId);
          settle = decide(requestId, decision);
          decided2(1);
          draw();
          return () => {
            settle(false);
            decided2(-1);
            counted(requestId, "undone");
            drawLater();
          };
        },
        done() {
          settle(true);
          counted(requestId, "settled");
          owed = true;
          ended();
          done?.();
          void readTruth(lease);
        },
        failed(error) {
          console.error(`${logPrefix} Failed to ${decision} request ${requestId}:`, error);
          ended();
          if (seerrHasChanged(error)) owed = true;
          const failure = describeFailure(error, JE.t, failed, withReason);
          if (failure.unknown) {
            const known = decide(requestId, "unsure");
            decided2(1);
            owed = false;
            drawLater();
            void list.readAnew().finally(() => {
              known(false);
              drawLater();
            });
          } else void readTruth(lease);
          return failure.text;
        }
      });
    }
    const call = (path, method, database, body) => () => JE.core.api.plugin(`/arr/requests/${path}`, { method, ...body ? { body } : {}, skipRetry: true, timeoutMs: ACTION_TIMEOUT_MS, ...fromDatabase(database) });
    function refused(lease, text3) {
      if (!lease.current() || list.owner()) return false;
      JE.toast?.(JE.escapeHtml(text3), 4e3, { failed: true });
      draw();
      return true;
    }
    function handleRequestAction(btn, action) {
      const requestId = requestOf(btn);
      if (!requestId || action !== "approve" && action !== "decline") return;
      JE.session?.checkNow?.("requests-action");
      const lease = life.capture();
      if (refused(lease, failureText(action)) || !lease.current() || !list.owner()?.current()) return;
      if (!state.canApproveRequests || shown(requestId)?.requestStatus !== 1) {
        JE.toast?.(JE.escapeHtml(failureText(action)), 4e3, { failed: true });
        return;
      }
      press(requestId, action, lease, failureText(action), call(`${requestId}/${action}`, "POST", databaseOf(btn)));
    }
    const wholeNumber = (value) => typeof value === "number" && Number.isInteger(value) ? value : void 0;
    async function isAnimeRequest(item) {
      if (item?.type !== "tv" || !item.tmdbId) return false;
      const details = await ctx.peer("jellyseerrAPI")?.fetchTvShowDetails?.(item.tmdbId).catch(() => null);
      return ctx.peer("jellyseerrModal")?.isAnimeMedia?.(details) === true;
    }
    const loadDialog = async () => {
      await ctx.peer("jellyseerrModal")?.ensureLoaded?.();
      const dialog = ctx.peer("jellyseerrModal"), seerr = ctx.peer("jellyseerrAPI");
      const { create, createAdvancedOptionsHTML, populateAdvancedOptions, readAdvancedOptions } = dialog ?? {};
      if (!create || !createAdvancedOptionsHTML || !populateAdvancedOptions || !readAdvancedOptions || !seerr?.fetchAdvancedRequestData) {
        throw new Error("The Seerr request dialog is not available");
      }
      return {
        create: create.bind(dialog),
        html: createAdvancedOptionsHTML.bind(dialog),
        fill: populateAdvancedOptions.bind(dialog),
        read: readAdvancedOptions.bind(dialog),
        servers: seerr.fetchAdvancedRequestData.bind(seerr),
        /** Asks what this account may do in Seerr, which `mayNameUser` goes by. */
        rights: () => seerr.checkUserStatus?.({ again: true }).catch(() => null),
        mayNameUser: () => !!seerr.canSetRequestUser?.()
      };
    };
    let opening;
    async function handleApproveWithOptions(btn) {
      const requestId = requestOf(btn);
      if (!requestId) return;
      JE.session?.checkNow?.("requests-action");
      const lease = life.capture();
      const pending = () => lease.current() && !!list.owner()?.current() && state.canApproveRequests && shown(requestId)?.requestStatus === 1;
      if (refused(lease, failureText("approve")) || !pending()) return;
      const turn = { requestId, decided: 0 };
      opening = turn;
      const passed = () => {
        if (!turn.decided && lease.here()) JE.toast?.(JE.escapeHtml(failureText("approve")), 4e3, { failed: true });
      };
      const database = databaseOf(btn), choice = `${requestId}@${database ?? ""}`;
      const item = shown(requestId), likely = item?.type === "tv" ? "tv" : "movie";
      const words = { title: JE.t?.("requests_approve_with_options") || "Approve with options", subtitle: btn.getAttribute("data-request-title") || "", buttonText: JE.t?.("requests_approve") || "Approve" };
      let standIn, left = false;
      try {
        const asked = JE.core.api.plugin(`/arr/requests/${requestId}/options`, { timeoutMs: ACTION_TIMEOUT_MS, ...fromDatabase(database) });
        asked.catch(() => {
        });
        const dialog = await loadDialog();
        if (turn !== opening) return;
        if (!pending()) {
          passed();
          return;
        }
        const waiting = dialog.create({ ...words, bodyHtml: "", loading: true, onSave() {
        }, onClose() {
          left = true;
        } });
        standIn = waiting;
        waiting.show();
        const [options, anime, servers, status] = await Promise.all([asked, isAnimeRequest(item), dialog.servers(likely), dialog.rights()]);
        const current = response(options), mediaType = current.type === "tv" ? "tv" : "movie";
        const lists = mediaType === likely ? servers : await dialog.servers(mediaType);
        const advanced = record(lists) ? { ...record(status) ? { seerr: status.seerr } : {}, ...lists } : {};
        if (left) return;
        if (!pending()) {
          waiting.close?.();
          passed();
          return;
        }
        const isAnime = mediaType === "tv" && anime;
        const { seerr } = advanced, listed = Array.isArray(advanced.servers) ? advanced.servers : [];
        const serverOf = (id2) => {
          const server = listed.find((one) => record(one) && one.id === id2 && !one.unread);
          return record(server) ? server.key ?? server.name : null;
        };
        const instance = dialog.create({
          ...words,
          bodyHtml: dialog.html("req", { showUser: dialog.mayNameUser(), isAnime }),
          onSave: (modalEl, _button, closeFn) => {
            const settings = dialog.read(modalEl, "req");
            if (!settings) {
              JE.toast?.(JE.t?.("jellyseerr_modal_toast_options_missing"), 3e3);
              return;
            }
            closeFn();
            if (!pending()) {
              passed();
              return;
            }
            const body = { ...settings };
            if (body.userId === current.userId) delete body.userId;
            const person = modalEl.querySelector("#req-user option:checked")?.textContent;
            chosen.set(choice, { ...body, server: serverOf(body.serverId), person });
            press(requestId, "approve", lease, failureText("approve"), call(`${requestId}/approve`, "POST", database, body), { withReason: true, done: () => {
              chosen.delete(choice);
            } });
          }
        });
        instance.show(waiting);
        const former = chosen.get(choice), earlier = former?.seerr === seerr ? former : void 0, whole = earlier?.profileId !== void 0;
        const there = whole ? serverOf(earlier.serverId) : null, again = there !== null && there === earlier?.server;
        const wanted = { ...current, ...again ? earlier : {}, userId: earlier?.userId ?? current.userId };
        const serverId = wholeNumber(wanted.serverId);
        const profileId = wholeNumber(wanted.profileId);
        const requestedFor = earlier?.userId !== void 0 && typeof earlier.person === "string" ? { jellyfinUserId: null, name: earlier.person } : void 0;
        const rootFolder = typeof wanted.rootFolder === "string" && wanted.rootFolder ? wanted.rootFolder : void 0;
        const tags = Array.isArray(wanted.tags) ? wanted.tags.filter((tag) => typeof tag === "number") : void 0;
        dialog.fill(
          instance.modalElement,
          advanced,
          "req",
          current.is4k === true,
          { serverId, profileId, rootFolder, tags, userId: wholeNumber(wanted.userId), requestedFor },
          { isAnime }
        );
        const filled = dialog.read(instance.modalElement, "req");
        if (whole && there === null && !(record(filled) && filled.profileId === void 0)) {
          JE.toast?.(JE.escapeHtml(JE.t?.("jellyseerr_err_load_server_options") || "Could not load the request options"), 3e3, { failed: true });
        }
      } catch (err) {
        console.error(`${logPrefix} Could not open approve options for request ${requestId}:`, err);
        if (left) return;
        standIn?.close?.();
        const unread = JE.t?.("jellyseerr_err_load_server_options") || "Could not load the request options";
        if (lease.here()) JE.toast?.(JE.escapeHtml(seerrHasChanged(err) ? describeFailure(err, JE.t, unread).text : unread), 4e3, { failed: true });
        if (seerrHasChanged(err)) {
          owed = true;
          void readTruth(lease);
        }
      }
    }
    function confirmRemoval(text3, title) {
      return new Promise((resolve) => {
        const dashboard = host.Dashboard;
        if (dashboard && typeof dashboard.confirm === "function") {
          try {
            dashboard.confirm(text3, title, (ok) => resolve(!!ok));
            return;
          } catch (err) {
            console.warn(`${logPrefix} Dashboard.confirm threw, falling back:`, err);
          }
        }
        resolve(host.confirm(title ? `${title}

${text3}` : text3));
      });
    }
    async function handleRemoveRequest(btn) {
      const requestId = requestOf(btn);
      if (!requestId) return;
      JE.session?.checkNow?.("requests-remove");
      const lease = life.capture();
      const removable = () => lease.current() && !!list.owner()?.current() && shown(requestId)?.canRemove === true;
      const failed = JE.t?.("requests_remove_request_failed") || "Could not remove the request";
      if (refused(lease, failed) || !removable()) return;
      const title = btn.getAttribute("data-request-title") || "", database = databaseOf(btn);
      const dialogTitle = JE.t?.("requests_remove_request") || "Remove request";
      const question = (JE.t?.("requests_remove_request_confirm") || 'Remove the request for "{title}"? The media itself is not deleted.').replace("{title}", () => title);
      const held = document.activeElement === btn, yes = await confirmRemoval(question, dialogTitle);
      if (held && btn.isConnected && document.activeElement === document.body) btn.focus({ preventScroll: true });
      if (!yes) return;
      if (!removable()) {
        if (lease.here()) JE.toast?.(JE.escapeHtml(failed), 4e3, { failed: true });
        return;
      }
      press(requestId, "remove", lease, failed, call(requestId, "DELETE", database), {
        done: () => {
          JE.toast?.(JE.escapeHtml(JE.t?.("requests_remove_request_success") || "Request removed"), 3e3);
        }
      });
    }
    return {
      handleRequestAction,
      handleApproveWithOptions,
      handleRemoveRequest,
      prepareOptions() {
        void loadDialog().catch(() => {
        });
      },
      /** A list is asked for. Returns what to call when it is shown: it knows of every decision that Seerr had taken by now. */
      listAsked() {
        const known = taken;
        return () => {
          for (const [id2, made] of [...decisions]) keep(id2, made.filter(({ settled }) => settled === void 0 || settled > known));
        };
      },
      /** Another user: nothing of what the one before decided stays. */
      forgetDecisions() {
        decisions.clear();
        uncounted.clear();
        chosen.clear();
        owed = false;
        opening = void 0;
      }
    };
  }

  // client/src/features/downloads/known-requests.ts
  function knownRows(last) {
    const rows = [];
    let first, page = 1;
    for (; ; page++) {
      const answer = last(page);
      if (!record(answer) || !Array.isArray(answer.requests)) break;
      first ?? (first = answer);
      rows.push(...answer.requests.filter(record));
    }
    return first && { rows, first, whole: page > (typeof first.totalPages === "number" ? first.totalPages : 1) };
  }
  var onItsWay = (row) => row.requestStatus === 2 && row.isOrphaned !== true && !["Available", "Deleted", "Blocklisted"].includes(String(row.mediaStatus));
  var UNDER = {
    pending: (row) => row.requestStatus === 1,
    processing: (row) => onItsWay(row) && row.isComingSoon !== true,
    available: (row) => (row.requestStatus === 2 || row.requestStatus === 5) && row.mediaStatus === "Available"
  };
  function requestsUnder(filter, page, size, last) {
    const fits = Object.prototype.hasOwnProperty.call(UNDER, filter) ? UNDER[filter] : void 0, known = fits && knownRows(last);
    if (!fits || !known) return void 0;
    const rows = known.rows.filter(fits), requests = rows.slice((page - 1) * size, page * size);
    if (!requests.length) return void 0;
    return { ...known.first, requests, totalPages: Math.max(page, Math.ceil(rows.length / size)), partial: !known.whole && requests.length < size, older: true };
  }

  // client/src/features/shared/unchecked-titles.ts
  function isUncheckedTitles(error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "titles_unchecked";
  }
  function uncheckedTitlesText(translate) {
    return translate?.("titles_unchecked") || "Some titles are hidden because they couldn't be checked against your parental limits.";
  }

  // client/src/features/shared/untold-failures.ts
  function isUntoldFailure(error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "sources_unavailable";
  }

  // client/src/features/shared/last-shown.ts
  function isAway(error) {
    const status = errorStatus(error);
    return status === null || status === 408 || status === 429 || status >= 500;
  }
  function outlasts(kept, error, at) {
    return at > 0 && isAway(error) && !(kept && at < kept.since);
  }

  // client/src/features/downloads/data.ts
  var buttonWith = (mark) => ["approve", "decline", "remove", "options"].map((name) => `.je-request-${name}-btn:not([data-older])${mark}`).join(", ");
  var POINTED_AT = buttonWith(":hover");
  var FOCUSED = buttonWith(":focus");
  var QUEUE_MS = 10 * 6e4;
  var SECTIONS = ["downloads", "requests", "issues", "history"];
  var ASKED = { downloads: "/arr/queue", requests: "/arr/requests", issues: "issues ", history: "/arr/history" };
  function install(deps) {
    const { JE, P, host, getApi } = deps;
    const life = export02(deps);
    if (life.installed.has("data")) return;
    life.installed.add("data");
    keptPages(JE.live);
    const renderPage = (...args) => P.renderPage(...args);
    const logPrefix = "🪼 Jellyfin Enhanced: Requests Page:";
    let requestsOwner;
    let readAt = 0;
    let outdated = false;
    let issuesRefused = false;
    const givenAt = { downloads: 0, requests: 0, issues: 0, history: 0 };
    let viewRestored = false;
    const state = {
      downloads: [],
      requests: [],
      requestsPage: 1,
      requestsTotalPages: 1,
      requestsFilter: "all",
      canApproveRequests: false,
      issues: [],
      issuesPage: 1,
      issuesTotalPages: 1,
      issuesError: false,
      issuesFilter: "open",
      history: [],
      historyVisible: true,
      historyPage: 1,
      historyTotalPages: 1,
      isLoading: false,
      pollTimer: null,
      pageVisible: false,
      previousPage: null,
      locationSignature: null,
      locationUnsubscribe: null,
      downloadsActiveTab: "all",
      downloadsSearchQuery: "",
      downloadsSearchVisible: false,
      _customTabContainer: null,
      unread: new Set(SECTIONS),
      notUpdated: /* @__PURE__ */ new Set(),
      placeholders: {}
    };
    P.state = state;
    const answers = createAnswers(life.captureIdentity, () => keptPages(JE.live));
    function markUnread(section) {
      state[`${section}Error`] = false;
      state.notUpdated?.delete(section);
      state.unread?.add(section);
    }
    function resetLists() {
      answers.forget();
      requestsOwner = void 0;
      visibility.reset();
      Object.assign(state, {
        downloads: [],
        requests: [],
        issues: [],
        history: [],
        canApproveRequests: false,
        requestsPage: 1,
        requestsTotalPages: 1,
        issuesPage: 1,
        issuesTotalPages: 1,
        historyPage: 1,
        historyTotalPages: 1,
        downloadsUnchecked: false,
        historyUnchecked: false,
        placeholders: {}
      });
      SECTIONS.forEach(markUnread);
    }
    const unsubscribeSession = JE.session?.onUserChange("requests-page", () => {
      life.invalidate();
      forgetDecisions();
      issuesRefused = state.issuesPermissionDenied = state.requestsNoAccount = false;
      resetLists();
      _toastedDownloadsErrors.clear();
      forgetIssueMedia();
      state.downloadsActiveTab = "all";
      state.downloadsSearchQuery = "";
      state.downloadsSearchVisible = false;
      state.requestsFilter = "all";
      state.issuesFilter = "open";
      viewRestored = false;
      for (const node of document.querySelectorAll("#je-downloads-container, #je-downloads-container-tab")) node.replaceChildren();
      if (P.renderPage && (state.pageVisible || state._customTabMode || state._pluginPageVisible)) P.renderPage();
    });
    if (typeof unsubscribeSession === "function") life.cleanup(() => unsubscribeSession());
    life.listen(window, "je:spoiler-state-changed", () => {
      outdated = true;
      answers.forget();
      forgetIssueMedia();
    });
    let issueMediaCache = /* @__PURE__ */ new Map();
    let issueMediaOfBefore = /* @__PURE__ */ new Map();
    function forgetIssueMedia() {
      issueMediaCache = /* @__PURE__ */ new Map();
      issueMediaOfBefore = /* @__PURE__ */ new Map();
    }
    function shows(section) {
      const config = JE.pluginConfig;
      const arr = config?.ShowDownloadsInRequests !== false;
      if (section === "downloads") return arr;
      if (section === "history") return arr && !!config?.DownloadsShowHistory;
      return !!config?.JellyseerrEnabled && (section === "requests" || !!config.DownloadsPageShowIssues && !issuesRefused);
    }
    const get = (path) => ({
      key: path,
      read: (anew) => JE.core.api.plugin(path, anew ? { skipCache: true } : void 0),
      last: () => JE.core.api.plugin(`${path}${path.includes("?") ? "&" : "?"}last=true`)
    });
    function opening(section, lease, put) {
      if (!state.unread?.has(section)) return void 0;
      return (older, at) => {
        if (lease.current()) {
          put(response(older));
          said(section, at);
          show(lease, section);
        }
      };
    }
    function said(section, at = Date.now()) {
      givenAt[section] = at;
      state.notUpdated?.delete(section);
    }
    function outlives(section, error) {
      if (state.unread?.has(section) || state[`${section}Error`] || section === "requests" && (state.requestsPartial || state.requestsNoAccount)) return false;
      return outlasts(JE.live?.kept, error, givenAt[section]);
    }
    function stays(section, error) {
      if (!isAway(error)) answers.refused(ASKED[section]);
      if (!outlives(section, error)) return false;
      (state.notUpdated ?? (state.notUpdated = /* @__PURE__ */ new Set())).add(section);
      return true;
    }
    function question(section, page, filter) {
      if (section === "downloads") return { ...get("/arr/queue"), within: QUEUE_MS };
      const take = state[`${section}PageSize`] ?? getPageSize(section);
      const skip = ((page ?? state[`${section}Page`]) - 1) * take;
      if (section === "history") return get(`/arr/history?${new URLSearchParams({ take: String(take), skip: String(skip) }).toString()}`);
      if (section === "requests") {
        const chosen = filter ?? state.requestsFilter;
        return get(`/arr/requests?${new URLSearchParams({ take: String(take), skip: String(skip), filter: chosen === "all" ? "" : chosen }).toString()}`);
      }
      const query = { take, skip, filter: filter ?? (state.issuesFilter || "open"), sort: "added" };
      return {
        key: `issues ${JSON.stringify(query)}`,
        completes: true,
        // with the titles, which Seerr's list lacks
        read: () => getApi().ajax({
          type: "GET",
          url: getApi().getUrl("/JellyfinEnhanced/jellyseerr/issue", query),
          dataType: "json",
          headers: { "X-Jellyfin-User-Id": getApi().getCurrentUserId() }
        })
      };
    }
    function failed(list, error) {
      console.error(`${logPrefix} Failed to fetch ${list}:`, error);
      state.signedOut = errorStatus(error) === 401;
    }
    async function fetchDownloads(done) {
      const lease = life.capture("downloads");
      if (!lease.current()) return null;
      try {
        const data = response(await answers.take(question("downloads"), false, opening("downloads", lease, showDownloads)));
        if (!lease.current()) return null;
        showDownloads(data);
        said("downloads");
        surfaceDownloadsErrors(data.errors);
        return data;
      } catch (error) {
        failed("downloads", error);
        if (lease.current() && !stays("downloads", error)) {
          state.downloads = [];
          state.downloadsError = true;
          state.unread?.delete("downloads");
        }
        return null;
      } finally {
        done?.(lease);
      }
    }
    function showDownloads(data) {
      const errors = failures(data);
      state.signedOut = false;
      state.downloads = readItems(data.items);
      state.unread?.delete("downloads");
      state.downloadsUnchecked = errors.some(isUncheckedTitles);
      state.downloadsError = state.downloads.length === 0 && errors.length > 0 && !state.downloadsUnchecked;
    }
    const _toastedDownloadsErrors = /* @__PURE__ */ new Set();
    function surfaceDownloadsErrors(errors) {
      if (!Array.isArray(errors) || errors.length === 0) {
        _toastedDownloadsErrors.clear();
        return;
      }
      const seenThisTick = /* @__PURE__ */ new Set();
      errors.forEach(function(value) {
        const err = response(value);
        const key = (err.source || "") + "|" + (err.instanceName || "") + "|" + (err.reason || "");
        seenThisTick.add(key);
        if (_toastedDownloadsErrors.has(key)) return;
        _toastedDownloadsErrors.add(key);
        const sentence = isUncheckedTitles(value) ? uncheckedTitlesText(JE.t) : isUntoldFailure(value) ? JE.t?.("downloads_unavailable") || "Some downloads can't be shown right now. Your administrator can see why." : null;
        if (typeof JE?.toast === "function") {
          JE.toast(
            sentence !== null ? JE.escapeHtml(sentence) : JE.t("downloads_queue_failed", {
              source: JE.escapeHtml(err.source || "Arr"),
              name: JE.escapeHtml(err.instanceName || JE.t("requests_unknown")),
              reason: JE.escapeHtml(err.reason)
            }),
            void 0,
            { failed: true }
          );
        }
        console.warn(sentence !== null ? `${logPrefix} ${err.reason}` : `${logPrefix} ${err.source || "Arr"} queue "${err.instanceName}" error: ${err.reason}`);
      });
      Array.from(_toastedDownloadsErrors).forEach(function(k) {
        if (!seenThisTick.has(k)) _toastedDownloadsErrors.delete(k);
      });
    }
    const PAGED_LISTS = {
      requests: { grid: ".je-requests-grid", sizeKey: "requestsPageSize", max: 200 },
      issues: { grid: ".je-issues-grid", sizeKey: "issuesPageSize", max: 200 },
      history: { grid: ".je-history-grid", sizeKey: "historyPageSize", max: 48 }
    };
    let seenColumns;
    function getPageSize(list) {
      const { grid: selector, max } = PAGED_LISTS[list];
      const grid = document.querySelector(selector);
      const tracks = grid ? getComputedStyle(grid).gridTemplateColumns : "none";
      if (tracks !== "none" && !tracks.includes("(")) seenColumns = { width: window.innerWidth, columns: tracks.split(" ").length };
      const columns = seenColumns?.width === window.innerWidth ? seenColumns.columns : Math.max(1, Math.floor((window.innerWidth * 0.94 + 16) / 356));
      const rows = Math.min(Math.max(4, Math.ceil(12 / columns)), Math.floor(max / columns));
      return Math.min(max, columns * Math.max(1, rows));
    }
    const refetchers = { requests: () => fetchRequests(), issues: () => fetchIssues(), history: () => fetchHistory() };
    let pageSizeResizeTimer;
    life.cleanup(() => clearTimeout(pageSizeResizeTimer));
    life.listen(window, "resize", () => {
      const resizeLease = life.capture();
      clearTimeout(pageSizeResizeTimer);
      pageSizeResizeTimer = setTimeout(() => {
        if (!resizeLease.current()) return;
        const lease = resizeLease;
        const stale = ["requests", "issues", "history"].filter((list) => {
          const { grid, sizeKey } = PAGED_LISTS[list];
          return state[sizeKey] && document.querySelector(grid) && getPageSize(list) !== state[sizeKey];
        });
        if (stale.length) Promise.all(stale.map((list) => refetchers[list]())).then(() => {
          stale.forEach((list) => show(lease, list));
        });
      }, 250);
    });
    const visibility = createRequestsVisibility(state, (t, type, fn) => life.listen(t, type, fn), () => {
      const lease = life.capture();
      void fetchRequests().then(() => {
        show(lease, "requests");
      });
    });
    function fitPage(list) {
      const { sizeKey } = PAGED_LISTS[list];
      const pageSize = getPageSize(list);
      if (pageSize === state[sizeKey]) return;
      state[sizeKey] = pageSize;
      state[`${list}Page`] = 1;
    }
    function pastTheEnd(list, totalPages) {
      const page = `${list}Page`;
      if (state[page] <= totalPages) return false;
      state[page] = totalPages;
      return true;
    }
    async function fetchRequests({ again = false, fresh = false } = {}, done) {
      const lease = life.capture("requests");
      if (!lease.current()) return null;
      try {
        fitPage("requests");
        const seen = listAsked();
        const data = response(await answers.take(question("requests"), fresh || again, opening("requests", lease, showRequests)));
        if (!lease.current()) return null;
        if (pastTheEnd("requests", pages(data.totalPages)) && !again) return await fetchRequests({ again: true, fresh }, done);
        showRequests(data);
        said("requests");
        if (!state.requestsOlder) seen();
        visibility.loaded(!fresh);
        return data;
      } catch (error) {
        const noAccount = errorStatus(error) === 404;
        if (!noAccount) failed("requests", error);
        if (lease.current() && !stays("requests", error)) {
          requestsOwner = void 0;
          state.requests = [];
          state.requestsError = !noAccount;
          state.requestsNoAccount = noAccount;
          state.canApproveRequests = false;
          state.unread?.delete("requests");
        }
        return null;
      } finally {
        done?.(lease);
      }
    }
    function showRequests(data) {
      state.requests = readItems(data.requests);
      state.requestsError = state.requestsNoAccount = false;
      state.requestsTotalPages = pages(data.totalPages);
      state.canApproveRequests = data.canApproveRequests === true;
      state.requestsDatabase = typeof data.seerrDatabase === "string" ? data.seerrDatabase : void 0;
      state.requestsOlder = data.older === true;
      state.requestsPartial = data.partial === true;
      requestsOwner = state.requestsOlder ? void 0 : life.captureIdentity();
      state.unread?.delete("requests");
    }
    function getIssueMediaType(issue) {
      const media = issue?.media || {};
      return (media.mediaType || issue?.mediaType || issue?.type || "").toLowerCase();
    }
    function getIssueTmdbId(issue) {
      const media = issue?.media || {};
      return media.tmdbId || issue?.tmdbId || null;
    }
    function applyIssueMediaDetails(issue, details, mediaType) {
      if (!details || !issue) return issue;
      const title = details.title || details.name || details.originalTitle || details.originalName;
      const posterPath = details.posterPath || details.poster_path || null;
      const releaseDate = details.releaseDate || details.release_date || null;
      const firstAirDate = details.firstAirDate || details.first_air_date || null;
      const tmdbId = details.id || details.tmdbId || getIssueTmdbId(issue);
      const mediaInfo = details.mediaInfo || details.mediaInfo4k || details.mediaInfo4K || null;
      issue.media = {
        ...issue.media || {},
        title: title || issue.media?.title,
        name: details.name || issue.media?.name,
        originalTitle: details.originalTitle || issue.media?.originalTitle,
        originalName: details.originalName || issue.media?.originalName,
        posterPath: posterPath || issue.media?.posterPath,
        backdropPath: details.backdropPath || details.backdrop_path || issue.media?.backdropPath,
        releaseDate: releaseDate || issue.media?.releaseDate,
        firstAirDate: firstAirDate || issue.media?.firstAirDate,
        tmdbId: tmdbId || issue.media?.tmdbId,
        mediaType: mediaType || issue.media?.mediaType,
        mediaInfo: mediaInfo || issue.media?.mediaInfo
      };
      return issue;
    }
    async function fetchIssueMediaDetails(mediaType, tmdbId) {
      if (mediaType !== "tv" && mediaType !== "movie" || !tmdbId || !Number.isSafeInteger(tmdbId) || tmdbId < 1) return null;
      const cacheKey = `${mediaType}:${tmdbId}`;
      if (issueMediaCache.has(cacheKey)) return issueMediaCache.get(cacheKey);
      const path = mediaType === "tv" ? `/JellyfinEnhanced/jellyseerr/tv/${tmdbId}` : `/JellyfinEnhanced/jellyseerr/movie/${tmdbId}`;
      const lease = life.capture(), cache = issueMediaCache;
      try {
        const data = response(await getApi().ajax({
          type: "GET",
          url: getApi().getUrl(path),
          dataType: "json",
          headers: { "X-Jellyfin-User-Id": getApi().getCurrentUserId() }
        }));
        const media = readMedia(data);
        if (lease.current()) {
          if (cache.size >= 200) {
            const oldest = cache.keys().next().value;
            if (oldest !== void 0) cache.delete(oldest);
          }
          cache.set(cacheKey, media);
        }
        return media;
      } catch (error) {
        console.warn(`${logPrefix} Failed to fetch issue media details:`, error);
        return null;
      }
    }
    async function fetchIssues(again = false, done) {
      const lease = life.capture("issues");
      if (!lease.current()) return null;
      if (!JE.pluginConfig?.JellyseerrEnabled || !JE.pluginConfig?.DownloadsPageShowIssues) {
        state.issues = [];
        state.issuesTotalPages = 1;
        state.issuesError = false;
        return null;
      }
      if (issuesRefused) return null;
      try {
        fitPage("issues");
        const asked = question("issues"), keep = answers.keeper(asked);
        const data = response(await answers.take(asked, again, opening("issues", lease, showIssues)));
        if (!lease.current()) return null;
        if (pastTheEnd("issues", issuePages(data)) && !again) return await fetchIssues(true, done);
        showIssues(data);
        said("issues");
        await fillIssues(lease);
        if (!lease.current()) return null;
        keep({ pageInfo: data.pageInfo, totalPages: data.totalPages, results: state.issues });
        return data;
      } catch (error) {
        const refused = errorStatus(error) === 403 || errorBody(error).code === "unlinked";
        if (!refused) failed("issues", error);
        if (!lease.current()) return null;
        if (stays("issues", error)) return null;
        state.issues = [];
        state.issuesTotalPages = 1;
        state.issuesError = !refused;
        state.unread?.delete("issues");
        if (refused) {
          issuesRefused = true;
          leaveOutIssues(true);
        }
        return null;
      } finally {
        done?.(lease);
      }
    }
    const issuePages = (data) => pages(record(data.pageInfo) ? data.pageInfo.pages : data.totalPages);
    const issueKey = (issue) => `${getIssueMediaType(issue)}:${getIssueTmdbId(issue)}`;
    const given = (media) => Object.fromEntries(Object.entries(media ?? {}).filter(([, value]) => value !== void 0));
    function showIssues(data) {
      state.issues = readIssues(data.results).map((issue) => {
        const mediaType = getIssueMediaType(issue), key = issueKey(issue);
        if (issueMediaCache.has(key)) return applyIssueMediaDetails(issue, issueMediaCache.get(key), mediaType);
        if (data.older === true && issue.media?.title) issueMediaOfBefore.set(key, issue.media);
        const before = issueMediaOfBefore.get(key);
        return before ? { ...issue, media: { ...before, ...given(issue.media) } } : { ...issue, untitled: true };
      });
      state.issuesTotalPages = issuePages(data);
      state.issuesError = false;
      state.unread?.delete("issues");
      leaveOutIssues(false);
    }
    async function fillIssues(lease) {
      const open = state.issues.filter((issue) => !issueMediaCache.has(issueKey(issue)));
      if (open.some((issue) => issue.untitled)) show(lease, "issues");
      let drawing;
      await Promise.all(open.map(async (issue) => {
        const mediaType = getIssueMediaType(issue);
        const details = await fetchIssueMediaDetails(mediaType, getIssueTmdbId(issue));
        if (!lease.current()) return;
        delete issue.untitled;
        applyIssueMediaDetails(issue, details, mediaType);
        drawing ?? (drawing = setTimeout(() => {
          drawing = void 0;
          show(lease, "issues");
        }, 100));
      }));
      clearTimeout(drawing);
    }
    async function fetchHistory(again = false, done) {
      if (!JE.pluginConfig?.DownloadsShowHistory) {
        state.history = [];
        state.historyVisible = false;
        return null;
      }
      const lease = life.capture("history");
      if (!lease.current()) return null;
      try {
        fitPage("history");
        const data = response(await answers.take(question("history"), again, opening("history", lease, showHistory)));
        if (!lease.current()) return null;
        if (pastTheEnd("history", historyPages(data)) && !again) return await fetchHistory(true, done);
        showHistory(data);
        said("history");
        return data;
      } catch (error) {
        failed("history", error);
        if (lease.current() && !stays("history", error)) {
          state.history = [];
          state.historyError = true;
          state.historyUnchecked = false;
          state.unread?.delete("history");
        }
        return null;
      } finally {
        done?.(lease);
      }
    }
    const failures = (data) => Array.isArray(data.errors) ? data.errors : [];
    const historyPages = (data) => Math.max(pages(data.totalPages), failures(data).length > 0 ? state.historyPage : 1);
    function showHistory(data) {
      const errors = failures(data);
      state.signedOut = false;
      state.history = readItems(data.items);
      state.historyError = state.history.length === 0 && errors.length > 0;
      state.historyUnchecked = errors.length > 0 && errors.every(isUncheckedTitles);
      state.historyVisible = data.visible !== false;
      state.historyTotalPages = historyPages(data);
      state.unread?.delete("history");
    }
    const showAnswer = { requests: showRequests, issues: showIssues, history: showHistory };
    const knownRequests = () => requestsUnder(
      state.requestsFilter,
      state.requestsPage,
      state.requestsPageSize ?? getPageSize("requests"),
      (page) => answers.last(question("requests", page, "all"))?.value
    );
    function showChosen(list, newFilter) {
      const asked = question(list), all = list === "requests" ? knownRequests() : void 0, before = answers.before(asked);
      const known = answers.last(asked) ?? (all?.partial ? before : void 0) ?? (all && { value: all, at: void 0 }) ?? before, were = state[list].length;
      if (known !== void 0) {
        showAnswer[list](response(known.value));
        said(list, known.at);
        if (list === "requests") (state.placeholders ?? (state.placeholders = {})).requests = Math.max(1, were - state.requests.length);
      } else {
        (state.placeholders ?? (state.placeholders = {}))[list] = were;
        state[list] = [];
        if (newFilter) state[`${list}TotalPages`] = 1;
        markUnread(list);
      }
      P.renderSection(list);
    }
    function prepareChoice(list, page, filter, opening2 = true) {
      const next = question(list, page, filter);
      if (answers.last(next) === void 0) answers.prepare(next, opening2);
    }
    function prepareNext(...lists) {
      for (const list of lists) {
        const next = state[`${list}Page`] + 1;
        if (shows(list) && next <= state[`${list}TotalPages`]) prepareChoice(list, next, void 0, false);
      }
    }
    const REQUEST_FILTERS = ["all", "pending", "processing", "comingsoon", "available"];
    const ISSUE_FILTERS = ["open", "resolved"];
    const viewKey = () => `je-requests-view:${host.ApiClient?.getCurrentUserId?.() || ""}`;
    const isOld = () => readAt > 0 && Date.now() - readAt > KEEP_MS2;
    function beginVisit() {
      restoreView();
      if (!outdated && !isOld()) {
        for (const section of state.notUpdated ?? []) if (Date.now() - givenAt[section] > KEEP_MS2) {
          state[section] = [];
          markUnread(section);
        }
        return;
      }
      readAt = 0;
      outdated = false;
      resetLists();
    }
    function prepare() {
      beginVisit();
      for (const section of SECTIONS) {
        if (!shows(section)) continue;
        if (section !== "downloads") fitPage(section);
        answers.prepare(question(section), state.unread?.has(section) === true);
      }
    }
    function restoreView() {
      if (viewRestored) return;
      viewRestored = true;
      try {
        const saved = JSON.parse(localStorage.getItem(viewKey()) || "{}");
        if (!record(saved)) return;
        if (typeof saved.requestsFilter === "string" && REQUEST_FILTERS.includes(saved.requestsFilter)) state.requestsFilter = saved.requestsFilter;
        if (typeof saved.issuesFilter === "string" && ISSUE_FILTERS.includes(saved.issuesFilter)) state.issuesFilter = saved.issuesFilter;
        state.issuesPermissionDenied = saved.noIssues === true;
      } catch (_) {
      }
    }
    function saveView() {
      try {
        localStorage.setItem(viewKey(), JSON.stringify({ requestsFilter: state.requestsFilter, issuesFilter: state.issuesFilter, ...state.issuesPermissionDenied ? { noIssues: true } : {} }));
      } catch (_) {
      }
    }
    function leaveOutIssues(out) {
      if (!!state.issuesPermissionDenied === out) return;
      state.issuesPermissionDenied = out;
      saveView();
    }
    let usesKeys = true;
    let touchedAt = 0;
    const isTouch = (event) => event.pointerType === "touch";
    life.listen(host, "pointerdown", (event) => {
      usesKeys = false;
      touchedAt = isTouch(event) ? Date.now() : 0;
    }, true);
    life.listen(host, "pointermove", (event) => {
      if (!isTouch(event)) touchedAt = 0;
    }, true);
    life.listen(host, "keydown", (event) => {
      const { key, ctrlKey, altKey, metaKey } = event;
      if (key === "Tab" && !ctrlKey && !altKey && !metaKey || JE.core.ui.isTvLayout()) usesKeys = true;
    }, true);
    const isLeftover = () => touchedAt > 0 && Date.now() - touchedAt > 2e3;
    const isRestedOn = () => !!document.querySelector(POINTED_AT) && !isLeftover() || usesKeys && !!document.querySelector(FOCUSED);
    let stopWaiting;
    life.cleanup(() => stopWaiting?.());
    function show(lease, section, tries = 60) {
      if (!lease.current()) return;
      const waited = !!stopWaiting;
      stopWaiting?.();
      stopWaiting = void 0;
      if (!isRestedOn()) {
        if (section && !waited) P.renderSection(section);
        else renderPage();
        return;
      }
      const lookIn = (left) => {
        const timer = setTimeout(() => {
          show(lease, void 0, left);
        }, 1e3);
        stopWaiting = () => {
          clearTimeout(timer);
        };
      };
      if (tries > 0) {
        lookIn(tries - 1);
        return;
      }
      const LEFT = ["mouseout", "focusout", "pointerdown"];
      const moved = () => {
        stopWaiting?.();
        lookIn(60);
      };
      for (const event of LEFT) document.addEventListener(event, moved);
      stopWaiting = () => {
        for (const event of LEFT) document.removeEventListener(event, moved);
      };
    }
    async function loadAllData(sections = SECTIONS) {
      const lease = life.capture("load");
      if (!lease.current()) return;
      if (outdated || isOld()) sections = SECTIONS;
      if (outdated) beginVisit();
      else restoreView();
      state.isLoading = true;
      if (state.unread?.has("requests") || !activeContainer(state)?.hasChildNodes()) renderPage();
      else if (state.unread?.size) show(life.capture());
      const read = {
        downloads: fetchDownloads,
        requests: (done) => fetchRequests({}, done),
        issues: (done) => fetchIssues(false, done),
        history: (done) => fetchHistory(false, done)
      };
      await Promise.all(sections.filter(shows).map((section) => read[section]((drawn) => {
        show(drawn, section);
      })));
      if (!lease.current()) return;
      state.isLoading = false;
      readAt = Date.now();
      prepareNext("requests", "issues", "history");
    }
    const IN_ANSWERS = ["DownloadsFilterByUserRequests", "DownloadsHistoryAdminOnly", "JellyseerrEnabled"];
    function takeOver(change, shown) {
      const anew = change.answers || IN_ANSWERS.some((name) => change.config.has(name));
      if (anew) {
        issuesRefused = false;
        answers.forget();
        life.invalidate();
        if (change.answers || change.config.has("DownloadsFilterByUserRequests") || change.config.has("JellyseerrEnabled")) {
          requestsOwner = void 0;
          state.requestsOlder = "live";
        }
        if (!shown) outdated = true;
      }
      for (const section of SECTIONS) if (!shows(section)) {
        state[section] = [];
        markUnread(section);
      }
      if (change.answers || change.config.has("ArrLinksEnabled")) P.renewLinks();
      if (!shown) return;
      renderPage();
      const wanted = anew ? SECTIONS : SECTIONS.filter((section) => shows(section) && state.unread?.has(section));
      if (wanted.length) void loadAllData(wanted);
    }
    function retry() {
      for (const section of SECTIONS) {
        if (state[`${section}Error`]) markUnread(section);
      }
      return loadAllData();
    }
    const { forgetDecisions, listAsked, ...actions } = createRequestActions(deps, {
      owner: () => requestsOwner,
      outdated: () => {
        answers.acted();
      },
      readAnew: () => fetchRequests({ fresh: true }),
      draw: (lease) => {
        show(lease, "requests");
      }
    });
    P.clearAvatarObjectUrlCache = JE.helpers.clearAvatarObjectUrlCache;
    P.hydrateAvatarImages = JE.helpers.hydrateAvatarImages;
    P.fetchRequests = fetchRequests;
    P.fetchIssues = fetchIssues;
    P.fetchHistory = fetchHistory;
    P.getIssueMediaType = getIssueMediaType;
    P.getIssueTmdbId = getIssueTmdbId;
    P.loadAllData = () => loadAllData();
    P.beginVisit = beginVisit;
    P.takeOver = takeOver;
    P.forget = resetLists;
    P.prepare = prepare;
    P.prepareChoice = prepareChoice;
    P.prepareNext = prepareNext;
    P.showChosen = showChosen;
    P.show = show;
    P.retry = retry;
    P.saveView = saveView;
    Object.assign(P, actions);
  }

  // client/src/features/downloads/data-entry.ts
  install(export0());
})();
})();
//# sourceMappingURL=requests-page-data.js.map
