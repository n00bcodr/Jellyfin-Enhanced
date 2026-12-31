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

  // client/generated-shared/stub/client/src/features/details-providers/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/details-providers/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "api");
  var export1 = /* @__PURE__ */ sharedExport(shared, "bridge");
  var export2 = /* @__PURE__ */ sharedExport(shared, "browserTranslator");
  var export3 = /* @__PURE__ */ sharedExport(shared, "currentUserId");
  var export4 = /* @__PURE__ */ sharedExport(shared, "dashboard");
  var export5 = /* @__PURE__ */ sharedExport(shared, "detailsContext");

  // client/src/features/shared/live-feature.ts
  function liveFeature(JE2, feature) {
    let started = false;
    return JE2.live?.switched(feature) ?? (() => {
      if (started || !feature.enabled()) return;
      started = true;
      feature.start(() => void 0);
    });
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
            const text = press.failed(error);
            if (text !== "") saved?.(Object(error));
            if (text) say(text);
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
  function answerFirst(JE2) {
    const core = JE2.core ?? (JE2.core = {});
    if (core.answerFirst) return core.answerFirst;
    const { press, forget, ...rest } = createAnswerFirst(
      (text) => {
        JE2.toast?.(escapeHtml(text), FAILURE_MS, { failed: true });
      },
      (error) => {
        console.error("🪼 Jellyfin Enhanced: after a press:", error);
      },
      (callOff) => JE2.stillSaving?.(callOff)
    );
    JE2.session?.onUserChange?.("answer-first", forget);
    return core.answerFirst = {
      ...rest,
      press(what) {
        JE2.session?.checkNow?.("answer-first");
        press(what);
      }
    };
  }

  // client/src/features/shared/keyed-rows.ts
  function drawRows(parent, rows, drawn = /* @__PURE__ */ new Map()) {
    const now = /* @__PURE__ */ new Map();
    for (const row of rows) {
      let key = row.key;
      while (now.has(key)) key += "+";
      const kept = drawn.get(key);
      if (kept) row.touch?.(kept);
      now.set(key, kept ?? row.make());
    }
    const wanted = new Set(now.values());
    for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
    let next = parent.firstChild;
    for (const row of wanted) {
      if (row === next) next = next.nextSibling;
      else parent.insertBefore(row, next);
    }
    return now;
  }

  // client/src/features/shared/pressed-changes.ts
  function pressedChanges() {
    let all = [];
    return {
      /** What was changed, in the order of the presses. */
      list: () => all.map((made) => made.change),
      add(change) {
        const made = { change, agreed: false };
        all.push(made);
        return { agreed() {
          made.agreed = true;
        }, drop() {
          all = all.filter((other) => other !== made);
        } };
      },
      /** A list is asked for now. To be called when it is there: forgets what it knows, except what `stays`. */
      asking() {
        const known = new Set(all.filter((made) => made.agreed));
        return (stays = () => false) => {
          all = all.filter((made) => !known.has(made) || stays(made.change));
        };
      },
      clear() {
        all = [];
      }
    };
  }

  // client/generated-shared/stub/client/src/features/details-providers/page.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/details-providers/page");
  var export02 = /* @__PURE__ */ sharedExport(shared2, "detailsLease");
  var export12 = /* @__PURE__ */ sharedExport(shared2, "hashItemId");
  var export22 = /* @__PURE__ */ sharedExport(shared2, "lookupDetailsItem");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "sessionLease");
  var export6 = /* @__PURE__ */ sharedExport(shared2, "visibleDetailPage");

  // client/generated-shared/stub/client/src/features/details-providers/wire.ts
  var shared3 = /* @__PURE__ */ sharedModule("features/details-providers/wire");
  var export03 = /* @__PURE__ */ sharedExport(shared3, "bool");
  var export13 = /* @__PURE__ */ sharedExport(shared3, "decodeDetailsItem");
  var export42 = /* @__PURE__ */ sharedExport(shared3, "errorShape");
  var export53 = /* @__PURE__ */ sharedExport(shared3, "field");
  var export7 = /* @__PURE__ */ sharedExport(shared3, "isRecord");
  var export8 = /* @__PURE__ */ sharedExport(shared3, "list");
  var export9 = /* @__PURE__ */ sharedExport(shared3, "num");
  var export11 = /* @__PURE__ */ sharedExport(shared3, "str");
  var export132 = /* @__PURE__ */ sharedExport(shared3, "text");

  // client/src/features/details-providers/series-ids.ts
  async function lookupSeriesIds(helpers, itemId, seriesId, userId) {
    const Tmdb = export11(await export5(export1("Details page")).own.features?.knownAhead?.(itemId, "seriesTmdb"));
    return Tmdb ? { ProviderIds: { Tmdb } } : export22(helpers, seriesId, true, userId);
  }

  // client/generated-shared/stub/client/src/features/shared/details-drawn.ts
  var shared4 = /* @__PURE__ */ sharedModule("features/shared/details-drawn");
  var export32 = /* @__PURE__ */ sharedExport(shared4, "onDetailsDrawn");

  // client/generated-shared/stub/client/src/features/details-providers/links.ts
  var shared5 = /* @__PURE__ */ sharedModule("features/details-providers/links");
  var export23 = /* @__PURE__ */ sharedExport(shared5, "pathSegment");

  // client/src/features/shared/host.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Jellyfin Enhanced must initialize first");
    return host.JellyfinEnhanced;
  }

  // client/src/features/shared/date-locale.ts
  var dateLocale = () => bridge().core?.mediaLanguage?.dateLocale?.();
  var shortDate = (date) => date.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

  // client/src/features/details-providers/review-domain.ts
  function hasWatched(item) {
    if (item?.Type === "Season") return (item.PlayedPercentage ?? 0) > 0 || item.Played === true;
    return (item?.Type === "Movie" || item?.Type === "Episode") && item.Played === true;
  }
  function htmlToMarkdown(value) {
    let out = String(value).replace(/<(https?:\/\/[^\s<>]+)>/gi, "$1").replace(/<a\s[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)").replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "**$2**").replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "*$2*").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>\s*<p[^>]*>/gi, "\n\n");
    let previous;
    do {
      previous = out;
      out = out.replace(/<\/?[a-z][^>]*>/gi, "");
    } while (out !== previous);
    return out;
  }
  function toPlainText(value) {
    return htmlToMarkdown(value).replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, "$1").replace(/https?:\/\/[^\s<>"]+/g, "").replace(/(\*\*|__|~~|\*|`)/g, "").replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, "$1$2").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
  }
  function extractLinks(value) {
    const links = [];
    for (const match of htmlToMarkdown(value).matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
      if (match[1] !== void 0 && match[2] !== void 0) links.push({ label: match[1], url: match[2] });
    }
    return links;
  }
  function relink(translated, links, labels) {
    if (labels.length !== links.length) return translated;
    let out = translated;
    const linked = [];
    links.forEach((link, i) => {
      const lower = out.toLowerCase();
      const label = [link.label, labels[i] || ""].map((l) => l.trim().replace(/[[\]]/g, "")).find((l) => l && lower.includes(l.toLowerCase()));
      if (!label) return;
      const at = lower.indexOf(label.toLowerCase());
      linked.push(`[${out.substr(at, label.length)}](${link.url})`);
      out = `${out.slice(0, at)}${linked.length - 1}${out.slice(at + label.length)}`;
    });
    return out.replace(/\u0001(\d+)\u0002/g, (_match, n) => linked[Number(n)] ?? "");
  }
  function parseMarkdown(value, escapeHtml2) {
    if (!value) return "";
    let html = escapeHtml2(htmlToMarkdown(value));
    let marker = "\0JE";
    while (html.includes(marker)) marker += "J";
    const protectedHtml = [];
    const protect = (content) => `${marker}${protectedHtml.push(content) - 1}\0`;
    const emphasize = (text) => text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/__(.+?)__/g, "<strong>$1</strong>").replace(/\*(.+?)\*/g, "<em>$1</em>").replace(/_(.+?)_/g, "<em>$1</em>").replace(/~~(.+?)~~/g, "<del>$1</del>");
    const anchor = (label, url) => `<a is="emby-linkbutton" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    html = html.replace(
      /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/(?:(?!&(?:quot|lt|gt);)[^\s<])+)/gi,
      (_match, code, label, url, plainUrl) => {
        if (code !== void 0) return protect(`<code>${code}</code>`);
        if (label !== void 0 && url !== void 0) return protect(anchor(emphasize(label), url));
        const raw = plainUrl ?? "";
        const trimmed = raw.replace(/(?:&#0*39;|&amp;|[.,;!?)])+$/, "");
        return protect(anchor(trimmed, trimmed)) + raw.slice(trimmed.length);
      }
    );
    html = emphasize(html);
    const lines = html.split(/\r?\n/);
    const processed = [];
    let inBlockquote = false;
    let blockquoteLines = [];
    let inList = false;
    let listItems = [];
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (trimmedLine.startsWith("&gt; ")) {
        if (!inBlockquote) {
          inBlockquote = true;
          blockquoteLines = [];
        }
        blockquoteLines.push(trimmedLine.substring(5));
        continue;
      } else if (inBlockquote) {
        processed.push("<blockquote>" + blockquoteLines.join("<br>") + "</blockquote>");
        inBlockquote = false;
        blockquoteLines = [];
      }
      if (/^[-*]\s+/.test(trimmedLine)) {
        if (!inList) {
          inList = true;
          listItems = [];
        }
        listItems.push("<li>" + trimmedLine.substring(2) + "</li>");
        continue;
      } else if (inList) {
        processed.push("<ul>" + listItems.join("") + "</ul>");
        inList = false;
        listItems = [];
      }
      const heading = /^(#{1,6})\s/.exec(trimmedLine);
      if (heading?.[1]) {
        const level = /^#+/.exec(trimmedLine)?.[0].length ?? heading[1].length;
        processed.push(`<h${level}>${trimmedLine.substring(level + 1)}</h${level}>`);
        continue;
      }
      if (/^([-*]){3,}$/.test(trimmedLine)) {
        processed.push("<hr>");
        continue;
      }
      processed.push(trimmedLine ? line : "<br>");
    }
    if (inBlockquote) processed.push("<blockquote>" + blockquoteLines.join("<br>") + "</blockquote>");
    if (inList) processed.push("<ul>" + listItems.join("") + "</ul>");
    return protectedHtml.reduce((text, content, index) => text.split(`${marker}${index}\0`).join(content), processed.join(""));
  }
  var STAR_POLYGON = '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';
  function starIconHtml(fillFraction) {
    const pct = Math.round(Math.max(0, Math.min(1, fillFraction)) * 100);
    return `<span class="je-star-icon" aria-hidden="true">
                <svg class="je-star-icon-base" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
                <svg class="je-star-icon-fill" style="clip-path: inset(0 ${100 - pct}% 0 0);" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${STAR_POLYGON}</svg>
            </span>`;
  }
  function renderUserStarRating(rating) {
    if (!rating) return "";
    const stars = Array.from({ length: 5 }, (_, index) => starIconHtml(Math.max(0, Math.min(1, rating - index)))).join("");
    return `<span class="je-user-star-rating" role="img" aria-label="${escapeHtml(rating)}/5">${stars}</span>`;
  }
  function reviewDate(value) {
    return value ? shortDate(new Date(value)) : "";
  }
  function decodeTmdbReviews(value) {
    return export8(export53(value, "results")).filter(export7).map((review) => ({
      author: export11(review.author),
      created_at: export11(review.created_at),
      content: export11(review.content),
      // Rendered into markup: only a finite number is a rating.
      rating: export9(export53(review.author_details, "rating")) ?? null,
      url: export11(review.url)
    }));
  }
  function decodeAnilistReviews(value) {
    return export8(export53(value, "Reviews")).filter(export7).map((review) => {
      const content = export11(review.Content);
      const summary = export11(review.Summary);
      const score = export9(review.Score);
      return {
        source: "anilist",
        author: export132(review.Author),
        created_at: export11(review.CreatedAt),
        content: summary ? `**${summary}**

${content}` : content,
        rating: score ? Number((score / 10).toFixed(1)) : null,
        url: export11(review.Url)
      };
    });
  }
  function decodeUserReviews(value) {
    return export8(export53(value, "reviews")).filter(export7).map((review) => ({
      userId: export11(review.userId) ?? "",
      userName: export11(review.userName),
      content: export11(review.content),
      rating: export9(review.rating) ?? null,
      createdAt: export11(review.createdAt),
      updatedAt: export11(review.updatedAt)
    }));
  }
  var sameUser = (a, b) => a.replace(/-/g, "").toLowerCase() === b.replace(/-/g, "").toLowerCase();
  var reviewOf = (reviews, userId) => reviews.find((review) => review.userId === userId) ?? reviews.find((review) => sameUser(review.userId, userId)) ?? null;
  function withReview(reviews, userId, review) {
    const own = reviewOf(reviews, userId);
    if (!review) return reviews.filter((other) => other !== own);
    return own ? reviews.map((other) => other === own ? review : other) : [...reviews, review];
  }
  function averageUserRating(reviews) {
    const rated = reviews.filter((review) => !!review.rating);
    if (rated.length === 0) return null;
    const raw = rated.reduce((sum, review) => sum + review.rating, 0) / rated.length * 2;
    return { display: Number.isInteger(raw) ? `${raw}` : `${raw.toFixed(1)}`, count: rated.length };
  }
  function translationTargets(language) {
    const [base, region] = language.split("-");
    const code = (base || "").toLowerCase();
    if (!code || code === "en") return null;
    const traditional = code === "zh" && /^(tw|hk|mo)$/i.test(region || "");
    return { server: traditional ? "zt" : code, browser: traditional ? "zh-Hant" : code };
  }
  function interpolate(template, params) {
    let out = template;
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        out = out.replace(new RegExp(`\\{${key}\\}`, "g"), () => String(value));
      }
    }
    return out;
  }
  function memoUntilFailure(load) {
    let pending = null;
    return () => {
      if (pending) return pending;
      const current = pending = load();
      current.catch(() => {
        if (pending === current) pending = null;
      });
      return current;
    };
  }
  function outsideReviews(services, places = 10) {
    const share = Math.ceil(places / services), first = [], over = [];
    let answered = 0;
    return {
      take(reviews) {
        first.push(...(reviews ?? []).slice(0, share));
        over.push(...(reviews ?? []).slice(share));
        if (++answered === services) first.push(...over.splice(0));
      },
      shown: () => first.slice(0, places),
      /** How many there are, or null while a service has yet to answer. */
      count: () => answered >= services ? first.length : null
    };
  }

  // client/src/features/details-providers/review-browser-translator.ts
  async function browserCanTranslate(target) {
    try {
      const translator = export2();
      if (!window.isSecureContext || !translator) return false;
      return await translator.availability({ sourceLanguage: "en", targetLanguage: target }) !== "unavailable";
    } catch {
      return false;
    }
  }
  var inUse = /* @__PURE__ */ new Map();
  async function translateInBrowser(value, target) {
    const factory = export2();
    if (!factory) throw new Error("Browser translator unavailable");
    const shared6 = inUse.get(target) ?? { users: 0, made: factory.create({ sourceLanguage: "en", targetLanguage: target }) };
    inUse.set(target, shared6);
    shared6.users++;
    try {
      const translator = await shared6.made;
      const lines = [];
      for (const line of value.split("\n")) lines.push(line.trim() ? await translator.translate(line) : line);
      return lines.join("\n");
    } finally {
      if (--shared6.users === 0) {
        inUse.delete(target);
        void shared6.made.then((translator) => {
          translator.destroy?.();
        }, () => {
        });
      }
    }
  }

  // client/src/features/details-providers/review-dialogs.ts
  function jeConfirm(logPrefix, message, title) {
    return new Promise((resolve) => {
      const host = export4();
      if (host && typeof host.confirm === "function") {
        try {
          host.confirm(message, title, resolve);
          return;
        } catch (err) {
          console.warn(`${logPrefix} Dashboard.confirm threw, falling back:`, err);
        }
      }
      resolve(window.confirm(title ? `${title}

${message}` : message));
    });
  }
  function jeAlert(logPrefix, message, title, closed) {
    const host = export4();
    if (host && typeof host.alert === "function") {
      try {
        host.alert({ title: title || "", message: message || "", callback: closed });
        return;
      } catch (err) {
        console.warn(`${logPrefix} Dashboard.alert threw, falling back:`, err);
      }
    }
    window.alert(title ? `${title}

${message}` : message);
    closed();
  }

  // client/src/features/details-providers/review-stars.ts
  var STEPS = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 };
  function bindStarPicker(form, rating, changed) {
    const stars = form.querySelectorAll(".je-star-btn");
    const label = form.querySelector(".je-star-label");
    const starValue = (star) => parseInt(star.dataset.value ?? "0", 10);
    const setFill = (value) => {
      stars.forEach((star) => {
        const pct = Math.round(Math.max(0, Math.min(1, value - (starValue(star) - 1))) * 100);
        const fillSvg = star.querySelector(".je-star-icon-fill");
        if (fillSvg) fillSvg.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
      });
    };
    const update = (value) => {
      rating = value;
      changed(value);
      setFill(value);
      if (label) label.textContent = value > 0 ? `${value}/5` : "";
    };
    const valueForPointer = (star, clientX) => {
      const rect = star.getBoundingClientRect();
      return clientX - rect.left < rect.width / 2 ? starValue(star) - 0.5 : starValue(star);
    };
    update(rating);
    stars.forEach((star) => {
      star.addEventListener("click", (event) => update(event.detail === 0 ? starValue(star) : valueForPointer(star, event.clientX)));
      star.addEventListener("mousemove", (event) => setFill(valueForPointer(star, event.clientX)));
      star.addEventListener("mouseleave", () => setFill(rating));
    });
    form.querySelector(".je-star-clear-btn")?.addEventListener("click", () => update(0));
    form.querySelector(".je-review-star-picker")?.addEventListener("keydown", (event) => {
      if (!(event instanceof KeyboardEvent) || event.ctrlKey || event.altKey || event.metaKey || document.documentElement.classList.contains("layout-tv")) return;
      const step = STEPS[event.key];
      if (!step) return;
      event.preventDefault();
      update(Math.max(0, Math.min(5, rating + step)));
    });
  }

  // client/src/features/details-providers/review-form.ts
  function createReviewForm({ t, escapeHtml: escapeHtml2 }, { start, adding, unsaved, above }, onSave, onCancel) {
    const form = document.createElement("div");
    form.className = "je-review-form";
    let currentRating = start?.rating || 0;
    form.innerHTML = `
            ${!adding ? "" : `<h4 class="je-review-form-title">${t("reviews_add")}</h4>`}
            <div class="je-review-star-picker" role="radiogroup">
                ${[1, 2, 3, 4, 5].map((n) => `<button class="je-star-btn" data-value="${n}" type="button" aria-label="${escapeHtml2(t("reviews_stars", { count: n }))}">${starIconHtml(0)}</button>`).join("")}
                <button class="je-star-clear-btn" type="button" aria-label="${escapeHtml2(t("reviews_stars", { count: 0 }))}"><span class="material-icons" aria-hidden="true">close</span></button>
                <span class="je-star-label" aria-live="polite"></span>
            </div>
            <textarea class="je-review-textarea" maxlength="2000" aria-label="${escapeHtml2(t("reviews_add"))}">${escapeHtml2(start?.content || "")}</textarea>
            <div class="je-review-char-counter"><span class="je-review-char-count">${start?.content?.length || 0}</span>/2000</div>
            <div class="je-review-form-btns">
                <button class="je-review-btn je-review-submit-btn" type="button" title="${escapeHtml2(t("elsewhere_settings_save"))}"><span class="material-icons" aria-hidden="true">save</span></button>
                <button class="je-review-btn je-review-cancel-btn" type="button" title="${escapeHtml2(t("elsewhere_settings_cancel"))}"><span class="material-icons" aria-hidden="true">close</span></button>
            </div>
            <div class="je-review-form-error" aria-live="polite"></div>
        `;
    const required = (selector) => {
      const found = form.querySelector(selector);
      if (!found) throw new Error(`Review form is missing ${selector}`);
      return found;
    };
    const textarea = required(".je-review-textarea");
    const charCount = required(".je-review-char-count");
    const submitBtn = required(".je-review-submit-btn");
    const cancelBtn = required(".je-review-cancel-btn");
    const errorEl = required(".je-review-form-error");
    bindStarPicker(form, currentRating, (value) => {
      currentRating = value;
    });
    textarea.addEventListener("input", () => {
      charCount.textContent = String(textarea.value.length);
    });
    if (unsaved) errorEl.textContent = t("reviews_form_error_save");
    submitBtn.addEventListener("click", () => {
      const content = textarea.value.trim();
      if (!content && !currentRating) {
        errorEl.textContent = t("reviews_form_error_empty");
        return;
      }
      onSave({ content, rating: currentRating || null });
    });
    cancelBtn.addEventListener("click", onCancel);
    if (above) form.prepend(above);
    return form;
  }

  // client/src/core/ui/held-key.ts
  var isPressKey = (event) => event.key === "Enter" || event.key === " " || event.code === "Space" || event.keyCode === 13 || event.keyCode === 195;
  function pressOnce() {
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", letGo, true);
  }
  function letGo() {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", letGo, true);
  }
  function onKey(event) {
    if (!event.repeat) {
      letGo();
      return;
    }
    if (!isPressKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // client/src/features/details-providers/review-place.ts
  function placeReviews(contextPage, section, logPrefix) {
    const place = contextPage.querySelector(".tmdb-reviews-section");
    if (place?.open) section.setAttribute("open", "");
    const held = place?.contains(document.activeElement) ? document.activeElement : null, at = place && held ? like(place, held).indexOf(held) : -1;
    const above = place || contextPage.querySelector(".je-ddd-section") || contextPage.querySelector(".streaming-lookup-container") || contextPage.querySelector(".itemExternalLinks") || contextPage.querySelector(".tagline");
    if (above) above.after(section);
    else console.error(`${logPrefix} Could not find a suitable anchor to insert reviews.`);
    place?.remove();
    const same = held && like(section, held)[at];
    if (same instanceof HTMLElement) same.focus({ preventScroll: true });
    else if (held) focusReviews(section);
  }
  var like = (root, control) => [...root.querySelectorAll(control.tagName)].filter((other) => other.className === control.className && other.getAttribute("href") === control.getAttribute("href"));
  function focusReviews(section) {
    for (const control of [".je-review-newer", ".je-review-submit-btn", ".je-review-edit-btn", ".je-review-write-btn", "summary"]) {
      const found = section?.querySelector(control);
      if (found) {
        found.focus({ preventScroll: true });
        return;
      }
    }
  }
  function holdPlace(section) {
    const held = document.activeElement;
    return held && section.contains(held) ? () => {
      if (!held.isConnected) focusReviews(section);
    } : () => {
    };
  }
  function writeText(text, html) {
    const isHeld = text.contains(document.activeElement);
    text.innerHTML = html;
    if (!isHeld) return;
    pressOnce();
    (text.querySelector(".tmdb-review-toggle") ?? text.parentElement?.querySelector(".je-review-translate"))?.focus({ preventScroll: text.classList.contains("expanded") });
  }
  var WAYS = { 38: -1, 40: 1, 138: -1, 139: 1, 203: -1, 204: 1, 211: -1, 212: 1 };
  function readOn(event) {
    const text = event.target instanceof Element ? event.target.closest(".layout-tv .tmdb-review-text.expanded")?.firstElementChild : null;
    const way = WAYS[event.keyCode] ?? (event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0);
    if (!text || !way) return;
    const before = text.scrollTop;
    text.scrollTop += way * text.clientHeight * 0.75;
    if (text.scrollTop !== before) event.preventDefault();
  }

  // client/src/features/shared/saved-answer.ts
  var CONFLICT_LIMIT = 4;
  async function saveOnStored(save) {
    for (let refused = 0; ; refused++) {
      try {
        return await save(refused);
      } catch (error) {
        if (Object(error).status !== 409 || refused === CONFLICT_LIMIT) throw error;
      }
    }
  }

  // client/src/features/details-providers/review-saving.ts
  var reviewsPath = ({ tmdbKey, apiMediaType }, of = "") => `/reviews/${of}${apiMediaType}/${tmdbKey.split(":").map(export23).join(":")}`;
  var ReviewConflict = class extends Error {
    constructor(newer, draft) {
      super("The review changed in another tab or on another device");
      this.newer = newer;
      this.draft = draft;
    }
  };
  function originOf(seen, behind) {
    const known = { seen, stored: seen, tried: [] };
    return behind && !behind.leaves ? () => behind.leaves ?? known : () => known;
  }
  var afterFailure = (error, from, sent) => error instanceof ReviewConflict ? { ...from, stored: error.newer } : sent ? { ...from, tried: [...from.tried, sent] } : from;
  function onStored(draft, { seen, tried }, stored) {
    if (!stored && !seen) return draft;
    if (!stored) throw new ReviewConflict(null, draft);
    const text = stored.content ?? "", texts = [seen, ...tried].map((review) => review?.content ?? ""), wrote = texts.some((before) => before !== draft.content);
    const rated = [seen, ...tried].some((review) => (review?.rating || null) !== draft.rating);
    const made = { content: wrote ? draft.content : text, rating: rated ? draft.rating : stored.rating || null };
    if (wrote && text !== draft.content && !texts.includes(text) || !made.content && !made.rating) throw new ReviewConflict(stored, { content: draft.content, rating: made.rating });
    return made;
  }
  function saveReview(api, target, draft, from, read) {
    let { stored } = from;
    return saveOnStored(async (refused) => {
      if (refused) stored = await read();
      const made = onStored(draft, from, stored);
      const answer = await api.plugin(reviewsPath(target), { method: "POST", body: { ...made, madeFrom: stored ? stored.updatedAt : "" }, skipRetry: true });
      return { ...made, updatedAt: export11(export53(answer, "updatedAt")) };
    });
  }
  async function removeReview(api, target, { seen, stored }, author, read) {
    if (stored && (stored.content !== seen?.content || (stored.rating || null) !== (seen?.rating || null))) throw new ReviewConflict(stored, null);
    const headers = stored?.updatedAt ? { "X-JE-Made-From": stored.updatedAt } : {};
    try {
      await api.plugin(reviewsPath(target, author === null ? "" : `admin/${export23(author.replace(/-/g, ""))}/`), { method: "DELETE", headers, skipRetry: true });
    } catch (e) {
      const { status } = export42(e);
      if (status === 409) throw new ReviewConflict(await read(), null);
      if (author !== null && status === 404) throw new Error("No matching review to delete (it may have already been removed).");
      throw e;
    }
    return null;
  }

  // client/src/features/details-providers/review-styles.ts
  var REVIEWS_CSS = `
                .je-msym-rounded {
                    font-family: 'JE Material Symbols Rounded';
                    font-weight: normal;
                    font-style: normal;
                    line-height: 1;
                    letter-spacing: normal;
                    text-transform: none;
                    display: inline-block;
                    white-space: nowrap;
                    word-wrap: normal;
                    direction: ltr;
                    -webkit-font-feature-settings: 'liga';
                    font-feature-settings: 'liga';
                    -webkit-font-smoothing: antialiased;
                }
                /* Some themes style .detailSection as a grid, and a flex/grid
                   item's default min-width is auto — so this section's
                   horizontally-scrolling card row can report its full
                   unscrolled width as intrinsic size and blow out past the
                   viewport. width:100%+min-width:0 here and on the swipe
                   container below keep both pinned to the available width. */
                :root { --je-ink: var(--jf-palette-text-primaryChannel, 255 255 255); --je-ground: var(--jf-palette-common-backgroundChannel, 0 0 0); }
                .tmdb-reviews-section { margin: 2em 0 1em 0; display: flex !important; flex-direction: column; width: 100%; min-width: 0;}
                .tmdb-reviews-section summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; user-select: none; -webkit-user-select: none; -moz-user-select: none; -ms-user-select: none; -webkit-tap-highlight-color: transparent;}
                .tmdb-reviews-section summary::-webkit-details-marker { display: none; }
                .tmdb-reviews-section summary .expand-icon { color: rgba(var(--je-ink) / .8);transition: transform 0.2s ease-in-out;}
                .tmdb-reviews-section[open] summary .expand-icon { transform: rotate(180deg);}
                /* A closed section's buttons keep a size in Chromium: a TV remote is sent to them, cannot go there, and stands still. */
                .layout-tv .tmdb-reviews-section:not([open]) > :not(summary) { display: none; }
                .tmdb-review-swipe-container {
                    display: flex;
                    overflow-x: auto;
                    gap: 1.2em;
                    padding: 1em 0.5em;
                    scroll-snap-type: x mandatory;
                    width: 100%;
                    min-width: 0;
                }
                .tmdb-review-card {
                    flex: 0 0 85%;
                    max-width: 500px;
                    background: rgba(var(--je-ground) / 0.3);
                    border-radius: 8px;
                    border-left: 4px solid rgb(1, 180, 228);
                    padding: 1.5em;
                    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
                    scroll-snap-align: start;
                    display: flex;
                    flex-direction: column;
                }
                .je-anilist-review-card { border-left-color: rgb(61, 180, 242); }
                .je-review-source { color: rgb(1, 180, 228); display: inline-flex; align-items: center; gap: 0.3em; }
                .je-anilist-review-card .je-review-source { color: rgb(61, 180, 242); }
                .je-review-source-logo { width: 1.1em; height: 1.1em; border-radius: 3px; }
                .je-user-review-card {
                    border-left-color: rgb(94, 213, 95);
                    background: rgba(var(--je-ground) / 0.52);
                }
                @media (min-width: 768px) { .tmdb-review-card { flex-basis: 400px; } }
                .tmdb-review-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1em; }
                .je-user-review-header { align-items: center; gap: 0.75em; }
                .tmdb-review-author-info { display: flex; flex-direction: column; gap: 0.3em; flex: 1; }
                .tmdb-review-author { color: rgb(var(--je-ink)); font-size: 1.1em; font-weight: 600; }
                .tmdb-review-date { color: rgba(var(--je-ink) / .65); font-size: 0.9em; display: flex; align-items: center; gap: 0.4em; }
                .tmdb-review-rating { display: inline-flex; align-items: center; color: #ffd700; background: rgba(255, 215, 0, 0.1); padding: 0.2em 0.5em; border-radius: 4px; gap: 0.2em;}
                .je-user-review-rating {
                    white-space: nowrap;
                    background: rgba(94, 213, 95, 0.12);
                    color: #ffd700;
                }
                .je-user-star-rating { display: inline-flex; align-items: center; gap: 0.02em; }
                .je-star-icon { position: relative; display: inline-block; width: 1em; height: 1em; color: rgba(var(--je-ink) / 0.28); }
                .je-star-icon svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
                .je-star-icon-fill { color: #ffd700; }
                .je-user-star-rating .je-star-icon { width: 1.05em; height: 1.05em; vertical-align: middle; }
                .tmdb-review-content-wrapper { flex-grow: 1; line-height: 1.7; overflow-y: auto; color: rgb(var(--je-ink)); font-size: 0.95em; }
                .tmdb-review-text { word-wrap: break-word; }
                .tmdb-review-text strong { color: rgb(var(--je-ink)); font-weight: 600; }
                .tmdb-review-text em { font-style: italic; color: rgb(var(--je-ink)); }
                .tmdb-review-text del { text-decoration: line-through; opacity: 0.7; }
                .tmdb-review-text code { background: rgba(var(--je-ink) / 0.1); padding: 2px 6px; border-radius: 3px; font-family: monospace; font-size: 0.9em; color: #ffa500; }
                .tmdb-review-text blockquote { border-left: 3px solid rgb(1, 180, 228); padding-left: 1em; margin: 0.8em 0; color: rgba(var(--je-ink) / .65); font-style: italic; }
                .tmdb-review-text h1, .tmdb-review-text h2, .tmdb-review-text h3, .tmdb-review-text h4, .tmdb-review-text h5, .tmdb-review-text h6 { color: rgb(var(--je-ink)); margin: 0.8em 0 0.4em 0; font-weight: 600; }
                .tmdb-review-text h1 { font-size: 1.5em; }
                .tmdb-review-text h2 { font-size: 1.3em; }
                .tmdb-review-text h3 { font-size: 1.15em; }
                .tmdb-review-text h4, .tmdb-review-text h5, .tmdb-review-text h6 { font-size: 1.05em; }
                .tmdb-review-text ul, .tmdb-review-text ol { margin: 0.5em 0; padding-left: 1.5em; }
                .tmdb-review-text li { margin: 0.3em 0; }
                .tmdb-review-text hr { border: none; border-top: 1px solid rgba(var(--je-ink) / 0.2); margin: 1em 0; }
                .tmdb-review-text a { color: rgb(1, 180, 228); text-decoration: underline; }
                .tmdb-review-text a:hover { color: rgb(50, 200, 250); }
                /* emby-linkbutton gives links button padding, margin and weight, which breaks line spacing */
                .tmdb-review-text a[is="emby-linkbutton"] { display: inline !important; padding: 0 !important; margin: 0 !important; min-width: 0 !important; font-weight: inherit !important; vertical-align: baseline !important; }
                .tmdb-review-toggle, .je-review-translate { background: none; border: 0; padding: 0; font: inherit; }
                .tmdb-review-toggle { color: rgb(1, 180, 228); font-weight: bold; cursor: pointer; text-decoration: underline; margin-left: 0.3em; }
                /* A TV remote goes from button to button, past whatever is higher than the screen: there an opened text scrolls above its button (readOn). */
                .layout-tv .expanded > .je-review-body { display: block; max-height: 40vh; overflow-y: auto; }
                .layout-tv .expanded > .tmdb-review-toggle { margin: 0.5em 0.2em 0; }
                .je-review-translate { display: inline-flex; align-items: center; gap: 0.3em; margin-top: 0.5em; color: rgb(1, 180, 228); font-size: 0.9em; cursor: pointer; }
                .je-review-translate .je-msym-rounded { font-size: 1.3em; }
                .je-review-translate-label { text-decoration: underline; }

                /* User avatar */
                .je-user-avatar-wrapper { flex-shrink: 0; }
                .je-user-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; border: 2px solid rgb(94, 213, 95); display: block; }

                /* Action bar */
                .je-review-action-bar { padding: 0.5em 0.5em 0; display: flex; gap: 0.75em; } .je-review-unavailable { opacity: 0.75; font-size: 0.9em; }
                .je-user-review-actions { display: flex; gap: 0.5em; flex-shrink: 0; }

                /* Shared button style */
                .je-review-btn {
                    background: rgba(var(--je-ink) / 0.08);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    color: rgb(var(--je-ink));
                    cursor: pointer;
                    font-size: 0.85em;
                    padding: 0.35em 0.9em;
                    transition: background 0.15s;
                }
                .je-review-btn:hover { background: rgba(var(--je-ink) / 0.15); }
                .je-review-write-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-write-btn:hover { background: rgba(94, 213, 95, 0.15); }
                .je-review-edit-btn, .je-review-delete-btn, .je-review-submit-btn, .je-review-cancel-btn {
                    width: 2.4em;
                    height: 2.4em;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0;
                }
                .je-review-edit-btn .material-icons, .je-review-delete-btn .material-icons, .je-review-submit-btn .material-icons, .je-review-cancel-btn .material-icons, .je-star-clear-btn .material-icons { font-size: 18px; }
                .je-review-edit-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-delete-btn { border-color: rgb(244, 67, 54); color: rgb(244, 67, 54); }
                .je-review-delete-btn:hover { background: rgba(244, 67, 54, 0.15); }

                /* Inline review form */
                .je-review-form-placeholder { padding: 0 0.5em; }
                .je-review-form {
                    background: rgba(var(--je-ground) / 0.4);
                    border: 1px solid rgba(94, 213, 95, 0.4);
                    border-radius: 8px;
                    padding: 1.2em;
                    margin: 0.75em 0;
                    display: flex;
                    flex-direction: column;
                    gap: 0.75em;
                }
                .je-review-form > .tmdb-review-card { flex: none; max-width: none; }
                .je-review-form-title { margin: 0; font-size: 1em; color: rgb(var(--je-ink)); font-weight: 600; }
                .je-review-star-picker { display: flex; align-items: center; gap: 0.3em; }
                .je-star-btn {
                    display: inline-flex;
                    align-items: center;
                    background: none;
                    border: none;
                    cursor: pointer;
                    padding: 0;
                    line-height: 1;
                    transition: transform 0.1s;
                }
                .je-star-btn .je-star-icon { width: 1.6em; height: 1.6em; pointer-events: none; }
                .je-star-btn:hover { transform: scale(1.2); }
                .je-star-clear-btn {
                    background: rgba(var(--je-ink) / 0.08);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    cursor: pointer;
                    color: rgba(var(--je-ink) / 0.7);
                    width: 2.2em;
                    height: 2.2em;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0;
                }
                .je-star-clear-btn:hover { background: rgba(var(--je-ink) / 0.15); }
                .je-star-label { color: #ffd700; font-size: 0.9em; margin-left: 0.25em; min-width: 2.5em; }
                .je-review-textarea {
                    width: 100%;
                    min-height: 100px;
                    resize: vertical;
                    background: rgba(var(--je-ink) / 0.06);
                    border: 1px solid rgba(var(--je-ink) / 0.15);
                    border-radius: 6px;
                    color: rgb(var(--je-ink));
                    font-size: 0.95em;
                    padding: 0.6em 0.8em;
                    box-sizing: border-box;
                    font-family: inherit;
                    line-height: 1.5;
                }
                .je-review-textarea:focus { outline: none; border-color: rgb(94, 213, 95); }
                .je-review-char-counter { font-size: 0.8em; color: rgba(var(--je-ink) / 0.4); text-align: right; }
                .je-review-form-btns { display: flex; gap: 0.75em; }
                .je-review-submit-btn { border-color: rgb(94, 213, 95); color: rgb(94, 213, 95); }
                .je-review-submit-btn:hover { background: rgba(94, 213, 95, 0.15); }
                .je-review-submit-btn:disabled { opacity: 0.5; cursor: not-allowed; }
                .je-review-form-error { color: rgb(244, 67, 54); font-size: 0.85em; min-height: 1em; }

                /* Average user rating chip in item details */
                .je-avg-user-rating-chip .starIcon { color: #e91e8c !important; }
                /* Remove the padding coming from using critic rating container */
                .je-avg-user-rating-chip { padding-left: 0 !important; }
                /* Remove the % added by ElegantFin Theme */
                .mediaInfoCriticRating.mediaInfoItem.je-avg-user-rating-chip::after {
                    content: "";
                }
            `;

  // client/src/features/details-providers/review-viewer.ts
  async function fetchViewer() {
    const client = export0();
    let user = null;
    try {
      user = client.getCurrentUser ? await client.getCurrentUser() : null;
    } catch {
      user = null;
    }
    return {
      id: export11(export53(user, "Id")) || client.getCurrentUserId() || "",
      name: export11(export53(user, "Name")),
      isAdmin: export03(export53(export53(user, "Policy"), "IsAdministrator")) === true
    };
  }

  // client/src/features/details-providers/reviews.ts
  var JE = export1("Reviews");
  var ctx = export5(JE);
  var REVIEW_PREVIEW_LENGTH = 350;
  var withTmdb = () => !!(JE.pluginConfig.ShowReviews && JE.pluginConfig.TmdbEnabled);
  var withUsers = () => !!JE.pluginConfig.ShowUserReviews;
  var withAnilist = () => !!JE.pluginConfig.ShowAnilistReviews;
  function initializeReviewsScript(undo) {
    const logPrefix = "🪼 Jellyfin Enhanced: Reviews:";
    let renderedOwners = /* @__PURE__ */ new WeakMap();
    let pageLoads = /* @__PURE__ */ new WeakMap();
    const sections = /* @__PURE__ */ new WeakMap();
    const changes = pressedChanges();
    const unsaved = /* @__PURE__ */ new Map();
    const latest = /* @__PURE__ */ new Map();
    const leftOut = /* @__PURE__ */ new WeakSet();
    const removeAll = () => {
      changes.clear();
      unsaved.clear();
      latest.clear();
      document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip").forEach((section) => section.remove());
      renderedOwners = /* @__PURE__ */ new WeakMap();
      pageLoads = /* @__PURE__ */ new WeakMap();
    };
    undo(removeAll);
    undo(JE.session?.onUserChange("details-reviews", removeAll));
    const escapeHtml2 = (value) => JE.escapeHtml(value);
    const markdown = (value) => parseMarkdown(value, escapeHtml2);
    async function shouldSuppressForSpoilerMode(item, mediaType) {
      try {
        if (mediaType !== "Series" && mediaType !== "Movie" && mediaType !== "Season" && mediaType !== "Episode") return false;
        if (!JE.pluginConfig.SpoilerBlurEnabled || JE.pluginConfig.SpoilerStripReviews === false || hasWatched(item)) return false;
        if (!ctx.peer("spoilerBlur")) await JE.loader?.ensure?.(["spoiler-guard"]);
        const guard = ctx.peer("spoilerBlur");
        if (!guard) {
          console.warn(`${logPrefix} Spoiler Guard did not load; suppressing reviews fail-closed.`);
          return true;
        }
        if (typeof guard.whenLoaded === "function") await guard.whenLoaded();
        if (typeof guard.isLoadOk === "function" && !guard.isLoadOk()) {
          console.warn(`${logPrefix} Spoiler Guard state load failed; suppressing reviews fail-closed.`);
          return true;
        }
        if (typeof guard.getUserPrefs === "function") {
          const prefs = guard.getUserPrefs() || {};
          if (prefs.HideReviews === false) return false;
        }
        if (mediaType === "Movie") {
          if (typeof guard.isMovieInScope !== "function") throw new TypeError("Spoiler Guard movie scope unavailable");
          return await guard.isMovieInScope(item?.Id || "") && !((item?.MediaSources?.length ?? 0) > 1 && await guard.isMovieWatched?.(item?.Id || ""));
        }
        const seriesKey = mediaType === "Series" ? item?.Id || "" : item?.SeriesId || "";
        return !!(guard.isEnabledFor && guard.isEnabledFor(seriesKey));
      } catch (e) {
        console.warn(`${logPrefix} Spoiler Guard check failed; suppressing reviews:`, e);
        return true;
      }
    }
    function removeReviewsSection(page) {
      try {
        const root = page || export6() || document;
        root.querySelector(".tmdb-reviews-section")?.remove();
        root.querySelector(".je-avg-user-rating-chip")?.remove();
      } catch (e) {
        console.warn(`${logPrefix} removeReviewsSection failed:`, e);
      }
    }
    function fetchReviews(tmdbId, mediaType) {
      const apiMediaType = mediaType === "Series" ? "tv" : "movie";
      const id = export23(tmdbId);
      const path = `/${apiMediaType}/${id}/reviews?language=en-US&page=1`;
      const url = `${export0().getUrl(`/JellyfinEnhanced/tmdb/${apiMediaType}/${id}/reviews`)}?language=en-US&page=1`;
      return JE.core.api.fetch(url, { cacheKey: `tmdb:${path}` }).then(decodeTmdbReviews).catch((error) => {
        console.error(`${logPrefix} Failed to fetch reviews.`, error);
        return null;
      });
    }
    const anilistIdOf = (item) => parseInt(item?.ProviderIds?.AniList || item?.ProviderIds?.Anilist || "", 10) || 0;
    function fetchAnilistReviews(anilistId) {
      const query = `anilistId=${anilistId}`;
      return JE.core.api.fetch(`${export0().getUrl("/JellyfinEnhanced/anilist/reviews")}?${query}`, { cacheKey: `anilist:${query}` }).then(decodeAnilistReviews).catch((error) => {
        console.error(`${logPrefix} Failed to fetch AniList reviews.`, error);
        return null;
      });
    }
    function fetchExternalReviews(item, tmdbKey, mediaType) {
      if (mediaType !== "Movie" && mediaType !== "Series") return [];
      const anilistId = withAnilist() ? anilistIdOf(item) : 0;
      return [
        ...withTmdb() && tmdbKey ? [fetchReviews(tmdbKey.split(":")[0] ?? "", mediaType)] : [],
        ...anilistId ? [fetchAnilistReviews(anilistId)] : []
      ];
    }
    function fetchUserReviews(target) {
      return JE.core.api.plugin(reviewsPath(target), changes.list().some((change) => change.title === titleOf(target)) ? { skipCache: true } : void 0).then(decodeUserReviews).catch((err) => {
        console.error(`${logPrefix} Failed to fetch user reviews.`, err);
        return null;
      });
    }
    const tFallbackWarned = /* @__PURE__ */ new Set();
    function tWithFallback(key, fallback, params) {
      let result;
      try {
        result = JE.t(key, params);
      } catch (err) {
        console.warn(`${logPrefix} JE.t('${key}') threw, using fallback:`, err);
        result = null;
      }
      if (!result || result === key) {
        if (!tFallbackWarned.has(key)) {
          tFallbackWarned.add(key);
          console.warn(`${logPrefix} Missing translation key '${key}', using inline fallback.`);
        }
        return interpolate(fallback, params);
      }
      return result;
    }
    const toggleHtml = (key) => `<button type="button" class="tmdb-review-toggle">${JE.t(key)}</button>`;
    function previewHtml(content, expanded) {
      const long = content.length > REVIEW_PREVIEW_LENGTH;
      return `<span class="je-review-body">${markdown(long && !expanded ? content.substring(0, REVIEW_PREVIEW_LENGTH) : content)}</span>` + (long ? toggleHtml(expanded ? "reviews_read_less" : "reviews_read_more") : "");
    }
    function createReviewElement(review) {
      const reviewCard = document.createElement("div");
      reviewCard.className = "tmdb-review-card";
      const isAnilist = review.source === "anilist";
      if (isAnilist) reviewCard.classList.add("je-anilist-review-card");
      reviewCard.dataset.fullContent = review.content || "";
      const content = review.content || JE.t("reviews_no_text");
      const date = reviewDate(review.created_at);
      const ratingDisplay = review.rating ? `<span class="tmdb-review-rating">${JE.icon(JE.IconName.STAR)} ${review.rating}</span>` : "";
      reviewCard.innerHTML = `
                <div class="tmdb-review-header">
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${escapeHtml2(review.author || JE.t("reviews_anonymous"))}</strong>
                        <span class="tmdb-review-date">${escapeHtml2(date)}</span>
                    </div>
                    ${ratingDisplay}
                </div>
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>
            `;
      const url = review.url || "";
      const sourceUrl = isAnilist ? /^https:\/\/anilist\.co\//.test(url) ? url : "" : /^https:\/\/www\.themoviedb\.org\//.test(url) ? url : "";
      const tag = sourceUrl ? JE.helpers.createExternalLink(sourceUrl, { className: "je-review-source", resetStyle: true }) : Object.assign(document.createElement("span"), { className: "je-review-source" });
      const logo = document.createElement("img");
      logo.src = JE.cdn.url("mdblist-logos", isAnilist ? "anilist.png" : "tmdb.png");
      logo.alt = "";
      logo.className = "je-review-source-logo";
      logo.loading = "lazy";
      tag.append(logo, isAnilist ? "AniList" : "TMDB");
      const dateEl = reviewCard.querySelector(".tmdb-review-date");
      if (date) dateEl?.append(Object.assign(document.createElement("span"), { textContent: "·" }));
      dateEl?.append(tag);
      const textElement = reviewCard.querySelector(".tmdb-review-text");
      if (textElement) textElement.innerHTML = previewHtml(content, false);
      attachTranslateButton(reviewCard, review.content || "");
      return reviewCard;
    }
    function getTranslationTargets() {
      let language = "";
      try {
        language = localStorage.getItem(`${export3()}-language`) || "";
      } catch {
      }
      return translationTargets(language || document.documentElement.lang || "");
    }
    const askTranslationLanguages = () => memoUntilFailure(() => JE.core.api.plugin("/translate/languages", { skipRetry: true }).then((response) => export8(export53(response, "languages")).filter((code) => typeof code === "string")));
    let getTranslationLanguages = askTranslationLanguages();
    function translateFailedMessage(error) {
      const shape = export42(error);
      if (shape.status === 429 || shape.responseCode === "translation_rate_limited") {
        const seconds = shape.retryAfterSeconds;
        return seconds !== void 0 && seconds > 0 ? JE.t("reviews_translate_rate_limited_wait", { seconds }) : JE.t("reviews_translate_rate_limited");
      }
      if (shape.responseCode === "translation_refused") return JE.t("reviews_translate_refused");
      return JE.t("reviews_translate_failed");
    }
    function attachTranslateButton(card, original) {
      if (!JE.pluginConfig.ReviewTranslationEnabled || !original.trim()) return;
      const targets = getTranslationTargets();
      if (!targets) return;
      void Promise.all([
        browserCanTranslate(targets.browser),
        JE.pluginConfig.ReviewTranslationServer ? getTranslationLanguages().then((languages) => languages.includes(targets.server), (error) => {
          console.warn(`${logPrefix} Translation languages unavailable; asking again on the next render.`, error);
          return false;
        }) : false
      ]).then(([browserOk, serverOk]) => {
        if (!browserOk && !serverOk) return;
        const textElement = card.querySelector(".tmdb-review-text");
        const parent = textElement?.parentElement;
        if (!textElement || !parent) return;
        const button = Object.assign(document.createElement("button"), { type: "button", className: "je-review-translate" });
        const icon = Object.assign(document.createElement("span"), { className: "je-msym-rounded", textContent: "translate" });
        icon.setAttribute("aria-hidden", "true");
        const label = Object.assign(document.createElement("span"), { className: "je-review-translate-label" });
        button.append(icon, label);
        const setLabel = (key) => {
          label.textContent = JE.t(key);
        };
        setLabel("reviews_translate");
        parent.appendChild(button);
        const translateText = async (value) => {
          if (browserOk) {
            try {
              return await translateInBrowser(value, targets.browser);
            } catch (e) {
              if (!serverOk) throw e;
            }
          }
          const response = await JE.core.api.plugin("/translate", { method: "POST", body: { text: value, target: targets.server }, skipRetry: true });
          const translated = export11(export53(response, "text"));
          if (translated === void 0) throw new Error("Invalid translation response");
          return translated;
        };
        const translate = async () => {
          const links = extractLinks(original);
          const [body, labels] = await Promise.all([
            translateText(toPlainText(original)),
            links.length ? translateText(links.map((link) => link.label.replace(/\s+/g, " ")).join("\n")) : ""
          ]);
          return links.length ? relink(body, links, labels.split("\n")) : body;
        };
        const show = (full) => {
          writeText(textElement, previewHtml(full, textElement.classList.contains("expanded")));
        };
        let busy = false;
        button.addEventListener("click", async () => {
          pressOnce();
          if (busy) return;
          if (card.dataset.showTranslated === "1") {
            card.dataset.showTranslated = "0";
            show(original);
            setLabel("reviews_translate");
            return;
          }
          if (card.dataset.translatedContent === void 0) {
            busy = true;
            setLabel("reviews_translating");
            const samePerson = export52(JE.session);
            try {
              card.dataset.translatedContent = await translate();
            } catch (e) {
              setLabel("reviews_translate");
              if (samePerson()) JE.toast(translateFailedMessage(e), void 0, { failed: true });
              return;
            } finally {
              busy = false;
            }
          }
          card.dataset.showTranslated = "1";
          show(card.dataset.translatedContent ?? "");
          setLabel("reviews_show_original");
        });
      });
    }
    function createUserReviewElement(review, viewer, onEdit, onDelete) {
      const reviewCard = document.createElement("div");
      reviewCard.className = "tmdb-review-card je-user-review-card";
      const content = review.content || "";
      const date = reviewDate(review.updatedAt) || reviewDate(review.createdAt);
      const ratingDisplay = review.rating ? `<span class="tmdb-review-rating je-user-review-rating">${renderUserStarRating(review.rating)}</span>` : "";
      const avatarSrc = export0().getUrl("/UserImage", { userId: review.userId });
      const isOwn = sameUser(review.userId, viewer.id);
      const showModerationDelete = !isOwn && viewer.isAdmin;
      const editTitle = tWithFallback("reviews_edit", "Edit");
      const deleteTitle = tWithFallback("reviews_delete", "Delete");
      const adminDeleteTitle = tWithFallback("reviews_admin_delete", "Delete as admin");
      let actionButtons = "";
      if (isOwn) {
        actionButtons = `
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-edit-btn" title="${escapeHtml2(editTitle)}"><span class="material-icons" aria-hidden="true">edit</span></button>
                    <button class="je-review-btn je-review-delete-btn" title="${escapeHtml2(deleteTitle)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`;
      } else if (showModerationDelete) {
        actionButtons = `
                <div class="je-user-review-actions">
                    <button class="je-review-btn je-review-delete-btn je-review-admin-delete-btn" title="${escapeHtml2(adminDeleteTitle)}"><span class="material-icons" aria-hidden="true">delete</span></button>
                </div>`;
      }
      reviewCard.innerHTML = `
                <div class="tmdb-review-header je-user-review-header">
                    <div class="je-user-review-avatar-wrapper">
                        <img class="je-user-avatar" src="${escapeHtml2(avatarSrc)}" alt="">
                    </div>
                    <div class="tmdb-review-author-info">
                        <strong class="tmdb-review-author">${escapeHtml2(review.userName || JE.t("reviews_user"))}</strong>
                        <span class="tmdb-review-date">${escapeHtml2(date)}</span>
                    </div>
                    ${ratingDisplay}
                    ${actionButtons}
                </div>
                ${content.length > 0 ? `
                <div class="tmdb-review-content-wrapper">
                    <p class="tmdb-review-text"></p>
                </div>` : ""}
            `;
      const avatar = reviewCard.querySelector(".je-user-avatar");
      if (avatar) avatar.onerror = () => {
        avatar.style.display = "none";
      };
      const textElement = reviewCard.querySelector(".tmdb-review-text");
      if (textElement) textElement.innerHTML = previewHtml(content, false);
      reviewCard.dataset.fullContent = content;
      if (isOwn) {
        reviewCard.querySelector(".je-review-edit-btn")?.addEventListener("click", () => onEdit(review));
        reviewCard.querySelector(".je-review-delete-btn")?.addEventListener("click", () => onDelete(review));
      } else if (showModerationDelete) {
        reviewCard.querySelector(".je-review-admin-delete-btn")?.addEventListener("click", () => onDelete(review));
      }
      return reviewCard;
    }
    function createNewerElement(review) {
      const card = createUserReviewElement(review, { id: "", name: void 0, isAdmin: false }, () => {
      }, () => {
      }), text = card.querySelector(".tmdb-review-text");
      if (text) text.innerHTML = `<span class="je-review-body">${markdown(review.content || "")}</span>`;
      const read = text ?? card;
      read.tabIndex = 0;
      read.classList.add("je-review-newer", "focusable", "expanded");
      return card;
    }
    function insertAverageChip(contextPage, userReviews) {
      const average = averageUserRating(userReviews);
      contextPage.querySelector(".je-avg-user-rating-chip")?.remove();
      if (!average) return;
      const chip = document.createElement("div");
      chip.className = "mediaInfoCriticRating mediaInfoItem je-avg-user-rating-chip";
      chip.title = tWithFallback("reviews_avg_rating_tooltip", "Average rating from {count} user(s)", { count: average.count });
      chip.innerHTML = `<span class="je-msym-rounded starIcon" aria-hidden="true" style="color:#e91e8c;">person_heart</span>${escapeHtml2(average.display)}`;
      const anchor = contextPage.querySelector(".mediaInfoCriticRating") || contextPage.querySelector(".starRatingContainer");
      if (anchor?.parentNode) anchor.parentNode.insertBefore(chip, anchor.nextSibling);
      else contextPage.querySelector(".mediaInfoItems")?.appendChild(chip);
    }
    const reviewsTitle = (count) => `${JE.t("reviews_title", { count })} <i class="material-icons expand-icon" aria-hidden="true">expand_more</i>`;
    function showTitle(contextPage) {
      removeReviewsSection(contextPage);
      placeReviews(contextPage, Object.assign(document.createElement("details"), { className: "detailSection tmdb-reviews-section", innerHTML: `<summary class="sectionTitle focusable">${reviewsTitle("…")}</summary>` }), logPrefix);
    }
    const titleOf = ({ apiMediaType, tmdbKey }) => `${apiMediaType}:${tmdbKey}`, keyOf = (title, userId) => `review:${title}:${userId}`;
    const sectionsOf = (title) => [...document.querySelectorAll(".tmdb-reviews-section")].map((element) => sections.get(element)).filter((section) => section?.title === title);
    function changeReview(target, userId, review, from, send, failed) {
      const title = titleOf(target), key = keyOf(title, userId), press = {}, change = { title, userId, review };
      latest.set(key, press);
      const draw = () => {
        for (const section of sectionsOf(title)) section?.draw();
      };
      let made = null;
      answerFirst(JE).press({
        key,
        show() {
          made = changes.add(change);
          draw();
          return () => {
            made?.drop();
            draw();
          };
        },
        send: () => send(from()).catch((error) => {
          if (error instanceof ReviewConflict) {
            change.review = error.newer;
            made?.agreed();
            made = null;
          }
          throw error;
        }),
        done(saved) {
          press.leaves = { seen: review, stored: change.review = saved, tried: [] };
          made?.agreed();
          for (const section of sectionsOf(title)) if (section) section.users = withReview(section.users, userId, saved);
          if (saved?.content !== review?.content || saved?.rating !== review?.rating) draw();
          dropTagRating(target);
        },
        failed(error) {
          press.leaves = afterFailure(error, from(), review);
          return failed(error, latest.get(key) === press, press.leaves);
        }
      });
    }
    function dropTagRating({ tmdbKey }) {
      const invalidateTags = ctx.peer("invalidateUserReviewTagCache");
      if (typeof invalidateTags === "function") invalidateTags(tmdbKey);
    }
    function addReviewsToPage(outside, arrivals, fetched, contextPage, target, viewer) {
      const userReviewsFailed = fetched === null;
      const title = titleOf(target);
      const shownUsers = () => changes.list().reduce((users, change) => change.title === title ? withReview(users, change.userId, change.review) : users, section.users);
      const ownReview = () => reviewOf(shownUsers(), viewer.id);
      const begin = (userId) => originOf(reviewOf(shownUsers(), userId), latest.get(keyOf(title, userId)));
      const sameSession = export52(JE.session);
      let writing = originOf(null);
      let drawn;
      const reviewsSection = document.createElement("details");
      reviewsSection.className = "detailSection tmdb-reviews-section";
      const owner = export02(JE.session, export12() || "", contextPage);
      const current = () => reviewsSection.isConnected && owner.current();
      if (JE.currentSettings?.reviewsExpandedByDefault) reviewsSection.setAttribute("open", "");
      const summary = document.createElement("summary");
      summary.className = "sectionTitle focusable";
      reviewsSection.appendChild(summary);
      const actionBar = document.createElement("div");
      actionBar.className = "je-review-action-bar";
      if (userReviewsFailed) actionBar.appendChild(Object.assign(document.createElement("div"), {
        className: "je-review-unavailable",
        textContent: tWithFallback("reviews_user_unavailable", "User reviews couldn't be loaded. Leave this page and open it again to try once more.")
      }));
      const writeBtn = document.createElement("button");
      writeBtn.className = "je-review-btn je-review-write-btn";
      writeBtn.textContent = JE.t("reviews_add");
      reviewsSection.appendChild(actionBar);
      const formPlaceholder = document.createElement("div");
      formPlaceholder.className = "je-review-form-placeholder";
      reviewsSection.appendChild(formPlaceholder);
      const swipeContainer = document.createElement("div");
      swipeContainer.className = "tmdb-review-swipe-container";
      const closeForm = () => {
        formPlaceholder.replaceChildren();
        if (leftOut.delete(contextPage)) void refreshReviews(contextPage, "whole");
      };
      const openForm = (failed = false) => {
        if (!current()) return;
        const own = ownReview(), left = unsaved.get(title);
        writing = left?.from ?? begin(viewer.id);
        const form = createReviewForm(JE, { start: left?.draft ?? own, adding: !own, unsaved: failed, above: left?.newer ? createNewerElement(left.newer) : null }, (draft) => {
          if (current()) save(draft);
        }, () => {
          const focusAgain = holdPlace(reviewsSection);
          unsaved.delete(title);
          closeForm();
          focusAgain();
        });
        formPlaceholder.replaceChildren(form);
        reviewsSection.setAttribute("open", "");
        const newer = failed ? form.querySelector(".je-review-newer") : null;
        if (!failed || reviewsSection.contains(document.activeElement?.closest(".je-review-edit-btn, .je-review-write-btn") ?? null)) (newer ?? form.querySelector(failed ? ".je-review-submit-btn" : ".je-review-textarea"))?.focus({ preventScroll: failed && !newer });
      };
      const readAgain = (userId) => async () => {
        const stored = sameSession() ? await fetchUserReviews(target) : null;
        if (!stored) throw new Error("The newer review could not be read");
        return reviewOf(stored, userId);
      };
      const save = (draft) => {
        const own = ownReview(), now = (/* @__PURE__ */ new Date()).toISOString(), focusAgain = holdPlace(reviewsSection);
        const review = { userId: viewer.id, userName: own?.userName ?? viewer.name, ...draft, createdAt: own?.createdAt ?? now, updatedAt: now };
        unsaved.delete(title);
        closeForm();
        changeReview(
          target,
          viewer.id,
          review,
          writing,
          async (from) => ({ ...review, ...await saveReview(JE.core.api, target, draft, from, readAgain(viewer.id)) }),
          (error, isLast, from) => {
            console.warn(`${logPrefix} Review not saved:`, error);
            if (!isLast) return null;
            unsaved.set(title, error instanceof ReviewConflict ? { draft: error.draft ?? draft, from: originOf(error.newer), newer: error.newer } : { draft, from: () => from });
            for (const shown of sectionsOf(title)) shown?.writeAgain();
            return JE.t("reviews_form_error_save");
          }
        );
        focusAgain();
      };
      const deleteReview = async (review) => {
        if (!current()) return;
        const isOwn = sameUser(review.userId, viewer.id), from = begin(review.userId);
        const userName = review.userName || JE.t("reviews_user");
        const heading = isOwn ? tWithFallback("reviews_delete_title", "Delete review") : tWithFallback("reviews_admin_delete_title", "Delete review (admin)");
        const body = isOwn ? tWithFallback("reviews_delete_confirm", "Delete your review for this item?") : tWithFallback("reviews_admin_delete_confirm", "Delete this review by {user}? This cannot be undone.", { user: userName });
        if (!await jeConfirm(logPrefix, body, heading) || !current()) return;
        changeReview(
          target,
          review.userId,
          null,
          from,
          (origin) => removeReview(JE.core.api, target, origin, isOwn ? null : review.userId, readAgain(review.userId)),
          (error) => {
            console.error(`${logPrefix} Delete failed`, error);
            const errTitle = tWithFallback("reviews_delete_error_title", "Delete failed");
            const errBody = tWithFallback("reviews_delete_error_body", "Could not delete the review: {err}", { err: export42(error).message || "Unknown error" });
            jeAlert(logPrefix, errBody, errTitle, () => {
              if (document.activeElement === document.body) focusReviews(contextPage.querySelector(".tmdb-reviews-section"));
            });
            if (current()) void refreshReviews(contextPage);
            return null;
          }
        );
        if (!isOwn) return;
        const left = unsaved.get(title);
        writing = begin(viewer.id);
        if (left) Object.assign(left, { from: writing, newer: null });
        formPlaceholder.querySelector(".tmdb-review-card")?.remove();
        if (current()) writeBtn.focus({ preventScroll: true });
      };
      const section = {
        title,
        users: fetched ?? [],
        /** User reviews first (distinct border colour), then the outside services' in the order they came. A card that says the same stays. */
        draw() {
          const users = shownUsers(), focusAgain = holdPlace(reviewsSection);
          const canWrite = withUsers() && !!target.tmdbKey && !userReviewsFailed && !ownReview(), others = outside.count();
          if (!canWrite) writeBtn.remove();
          else if (!writeBtn.parentNode) actionBar.append(writeBtn);
          const count = reviewsTitle(others === null ? "…" : users.length + Number(others));
          if (summary.dataset.count !== count) summary.innerHTML = summary.dataset.count = count;
          drawn = drawRows(swipeContainer, [
            ...users.map((review) => ({ key: `user ${JSON.stringify(review)}`, make: () => createUserReviewElement(review, viewer, () => openForm(), deleteReview) })),
            ...outside.shown().map((review, i) => ({ key: `outside ${i}`, make: () => createReviewElement(review) }))
          ], drawn);
          focusAgain();
          if (reviewsSection.isConnected) insertAverageChip(contextPage, users);
        },
        writeAgain() {
          if (!formPlaceholder.firstChild) openForm(true);
        }
      };
      sections.set(reviewsSection, section);
      section.draw();
      for (const arrival of arrivals) void arrival.then(() => {
        if (sameSession() && reviewsSection.isConnected) section.draw();
      });
      reviewsSection.appendChild(swipeContainer);
      writeBtn.addEventListener("click", () => {
        if (formPlaceholder.querySelector(".je-review-form")) closeForm();
        else openForm();
      });
      swipeContainer.addEventListener("click", (event) => {
        const toggle = event.target;
        if (!(toggle instanceof Element) || !toggle.classList.contains("tmdb-review-toggle")) return;
        const textElement = toggle.parentElement;
        const card = textElement?.closest(".tmdb-review-card");
        if (!textElement || !card) return;
        const full = (card.dataset.showTranslated === "1" ? card.dataset.translatedContent : card.dataset.fullContent) || "";
        writeText(textElement, previewHtml(full, textElement.classList.toggle("expanded")));
      });
      reviewsSection.addEventListener("keydown", readOn);
      reviewsSection.addEventListener("toggle", () => {
        if (!current()) return;
        try {
          const settings = JE.currentSettings = JE.currentSettings || JE.loadSettings?.() || {};
          if (settings.reviewsExpandedByDefault !== reviewsSection.open) {
            settings.reviewsExpandedByDefault = reviewsSection.open;
            if (typeof JE.saveUserSettings === "function") JE.saveUserSettings("settings.json", settings);
          }
        } catch (err) {
          console.error(`${logPrefix} Failed to persist reviews expanded state`, err);
        }
      });
      placeReviews(contextPage, reviewsSection, logPrefix);
      insertAverageChip(contextPage, shownUsers());
    }
    async function resolveTarget(item, mediaType, seriesLookup) {
      if (!item) return null;
      if (mediaType === "Movie" || mediaType === "Series") {
        return { tmdbKey: item.ProviderIds.Tmdb || "", apiMediaType: mediaType === "Movie" ? "movie" : "tv" };
      }
      if (mediaType !== "Season" && mediaType !== "Episode") return null;
      let seriesTmdbId = item.SeriesProviderIds.Tmdb;
      if (!seriesTmdbId && item.SeriesId) {
        try {
          seriesTmdbId = (await seriesLookup(item.SeriesId))?.ProviderIds.Tmdb;
        } catch {
        }
      }
      if (!seriesTmdbId || item.IndexNumber == null) return null;
      if (mediaType === "Season") return { tmdbKey: `${seriesTmdbId}:s${item.IndexNumber}`, apiMediaType: "tv" };
      if (item.ParentIndexNumber == null) return null;
      return { tmdbKey: `${seriesTmdbId}:s${item.ParentIndexNumber}:e${item.IndexNumber}`, apiMediaType: "tv" };
    }
    async function loadInto(page, seriesLookup, again = false) {
      const itemId = export12();
      const userId = export3();
      if (!itemId || !userId) return;
      const lease = export02(JE.session, itemId, page);
      again || (again = pageLoads.get(page)?.again ?? false);
      const request = { again };
      pageLoads.set(page, request);
      const current = () => lease.current() && pageLoads.get(page) === request;
      const item = await export22(JE.helpers, itemId, true, userId);
      if (!current()) return;
      const mediaType = item?.Type;
      if (!item || !mediaType) {
        removeReviewsSection(page);
        renderedOwners.delete(page);
        return;
      }
      if (await shouldSuppressForSpoilerMode(item, mediaType)) {
        if (current()) {
          removeReviewsSection(page);
          renderedOwners.delete(page);
        }
        return;
      }
      if (!current()) return;
      if (!again && renderedOwners.get(page)?.current() && page.querySelector(".tmdb-reviews-section")) return;
      const target = await resolveTarget(item, mediaType, (seriesId) => seriesLookup(userId, seriesId, itemId));
      if (!target || !mediaType || !current()) return;
      const services = fetchExternalReviews(item, target.tmdbKey, mediaType), outside = outsideReviews(services.length);
      if (!target.tmdbKey && !services.length) {
        removeReviewsSection(page);
        renderedOwners.delete(page);
        return;
      }
      const arrivals = services.map((service) => service.then((reviews) => {
        outside.take(reviews);
      }));
      if (!again) showTitle(page);
      const known = changes.asking();
      const [userReviews, viewer] = await Promise.all([
        withUsers() && target.tmdbKey ? fetchUserReviews(target) : Promise.resolve([]),
        fetchViewer(),
        ...again === "whole" ? arrivals : []
      ]);
      if (!current()) return;
      request.again = false;
      if (again && page.querySelector(".je-review-form")) {
        leftOut.add(page);
        return;
      }
      if (userReviews) known((change) => change.title !== titleOf(target));
      addReviewsToPage(outside, arrivals, userReviews, page, target, viewer);
      if (userReviews) renderedOwners.set(page, { current: lease.current, item });
      else renderedOwners.delete(page);
      if (target.tmdbKey) dropTagRating(target);
    }
    async function refreshReviews(contextPage, again = "users") {
      try {
        await loadInto(export6() || contextPage, async (userId, seriesId) => export13(await export0().getItem(userId, seriesId)), again);
      } catch (err) {
        console.error(`${logPrefix} Failed to refresh reviews:`, err);
      }
    }
    async function processPage(visiblePage) {
      if (!visiblePage) return;
      if (!renderedOwners.get(visiblePage)?.current()) {
        removeReviewsSection(visiblePage);
        for (const known of [renderedOwners, pageLoads]) known.delete(visiblePage);
      }
      try {
        await loadInto(visiblePage, (userId, seriesId, itemId) => lookupSeriesIds(JE.helpers, itemId, seriesId, userId));
      } catch (error) {
        console.error(`${logPrefix} Error processing page:`, error);
      }
    }
    function clearHiddenPages() {
      const page = export6();
      for (const block of document.querySelectorAll(".tmdb-reviews-section, .je-avg-user-rating-chip")) if (!page?.contains(block)) block.remove();
      return page;
    }
    async function applyGuardChange() {
      const page = clearHiddenPages();
      if (!page) return;
      const shown = renderedOwners.get(page);
      if (shown?.current() && await shouldSuppressForSpoilerMode(shown.item, shown.item.Type) && renderedOwners.get(page) === shown) {
        removeReviewsSection(page);
        renderedOwners.delete(page);
      } else await processPage(export6());
    }
    const guardChanges = new AbortController();
    undo(() => {
      guardChanges.abort();
    });
    for (const change of ["je:spoiler-state-changed", "je:spoiler-watched-changed"]) window.addEventListener(change, () => {
      pageLoads = /* @__PURE__ */ new WeakMap();
      for (const kept of ["/reviews", "anilist:"]) JE.core.api.manager.clearCacheMatching(kept);
      setTimeout(() => {
        if (!guardChanges.signal.aborted) void applyGuardChange();
      }, 0);
    }, { signal: guardChanges.signal });
    function injectCss() {
      const styleId = "tmdb-reviews-enhanced-styles";
      if (document.getElementById(styleId)) return;
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = REVIEWS_CSS;
      document.head.appendChild(style);
      undo(() => {
        style.remove();
      });
    }
    injectCss();
    undo(export32(JE.helpers, (page) => {
      void processPage(page);
    }));
    return ({ config, settings, answers, words }) => {
      if (settings.has("reviewsExpandedByDefault")) for (const section of document.querySelectorAll(".tmdb-reviews-section")) section.open = !!JE.currentSettings?.reviewsExpandedByDefault;
      if (!config.size && !answers && !words) return;
      getTranslationLanguages = askTranslationLanguages();
      if (words) tFallbackWarned.clear();
      const page = clearHiddenPages();
      if (page) void refreshReviews(page, "whole");
    };
  }
  JE.initializeReviewsScript = liveFeature(JE, {
    name: "reviews",
    config: ["ShowReviews", "ShowUserReviews", "ShowAnilistReviews", "ReviewTranslation*"],
    settings: ["reviewsExpandedByDefault"],
    answers: true,
    words: true,
    enabled: () => withTmdb() || withUsers() || withAnilist(),
    // A review is being written.
    busy: () => !!document.querySelector(".je-review-form"),
    start: initializeReviewsScript
  });
})();
})();
//# sourceMappingURL=reviews.js.map
