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

  // client/generated-shared/stub/client/src/features/spoiler-guard/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/spoiler-guard/host");
  var export0 = /* @__PURE__ */ sharedExport(shared, "spoilerHost");

  // client/src/features/spoiler-guard/image-refresh.ts
  var { internal } = export0();
  var imagePath = /\/Items\/([a-f0-9-]+)\/Images\//i;
  internal.bustSpoilerImageUrl = function(url, cacheBuster, concerned) {
    if (typeof url !== "string" || !url || !imagePath.test(url)) return url;
    if (concerned && !concerned(internal.normalizeId(imagePath.exec(url)?.[1]), /[?&]tag=([^&]*)/i.exec(url)?.[1] ?? "")) return url;
    const cleaned = url.replace(/([?&])_sbcb=\d+&?/g, "$1").replace(/[?&]$/, "");
    return `${cleaned}${cleaned.includes("?") ? "&" : "?"}${cacheBuster}`;
  };
  function whenLoaded(url, then) {
    const picture = new Image();
    picture.onload = picture.onerror = then;
    picture.src = url;
  }
  var waiting = /* @__PURE__ */ new WeakMap();
  function whenShown(element, then) {
    waiting.get(element)?.disconnect();
    const shown = new MutationObserver(() => {
      if (element.hasAttribute("data-src")) return;
      shown.disconnect();
      then();
    });
    waiting.set(element, shown);
    shown.observe(element, { attributes: true, attributeFilter: ["data-src"] });
  }
  internal.refreshSpoilerableImages = function(concerned, stays, again) {
    const at = again?.at ?? Date.now(), cacheBuster = `_sbcb=${at}`, root = again?.around ?? document;
    const bust = (url) => internal.bustSpoilerImageUrl(url, cacheBuster, concerned);
    root.querySelectorAll('img[src*="/Items/"], img[srcset*="/Items/"]').forEach(function(img) {
      const src = img.getAttribute("src") || "";
      if (imagePath.test(src) && bust(src) !== src) img.setAttribute("src", bust(src));
      const srcset = img.getAttribute("srcset");
      if (srcset && imagePath.test(srcset)) {
        img.setAttribute("srcset", srcset.replace(
          /([^\s,]+)(?=\s*[\d.]+[wx]|\s*,|\s*$)/g,
          (url) => imagePath.test(url) ? bust(url) : url
        ));
      }
    });
    root.querySelectorAll('[data-src*="/Items/"]').forEach(function(element) {
      const src = element.getAttribute("data-src") || "";
      if (bust(src) === src) return;
      element.setAttribute("data-src", bust(src));
      if (element.classList.contains("lazy-hidden")) whenShown(element, () => {
        internal.refreshSpoilerableImages(concerned, stays, { around: element.parentElement ?? element, at });
      });
    });
    root.querySelectorAll('source[srcset*="/Items/"]').forEach(function(source) {
      const srcset = source.getAttribute("srcset") || "";
      if (imagePath.test(srcset)) {
        source.setAttribute("srcset", srcset.replace(
          /([^\s,]+)(?=\s*[\d.]+[wx]|\s*,|\s*$)/g,
          (url) => imagePath.test(url) ? bust(url) : url
        ));
      }
    });
    root.querySelectorAll('[style*="/Items/"]').forEach(function(element) {
      const style = element.getAttribute("style") || "";
      if (!imagePath.test(style)) return;
      let from = "", to = "";
      const next = style.replace(/url\((["']?)([^"')]+)\1\)/gi, (_match, quote, url) => {
        from = url;
        to = bust(url);
        return `url(${quote}${to}${quote})`;
      });
      const put = () => {
        if (element.getAttribute("style") === style) element.setAttribute("style", next);
      };
      if (next !== style && stays?.(internal.normalizeId(imagePath.exec(from)?.[1]))) whenLoaded(to, put);
      else if (next !== style) put();
    });
  };
})();
})();
//# sourceMappingURL=image-refresh.js.map
