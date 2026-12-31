(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function featureContext(feature, core, slots) {
    const shared2 = core.core?.featureContext;
    if (typeof shared2 !== "function") {
      throw new Error(`${feature}: JE.core.featureContext is missing; core/ui-kit.js must load before feature scripts`);
    }
    return shared2(feature, core, slots);
  }
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/src/features/seerr/host-details.ts
  function bridge() {
    const host = window;
    if (!host.JellyfinEnhanced) throw new Error("Seerr details loaded before Jellyfin Enhanced");
    return host.JellyfinEnhanced;
  }
  function apiClient() {
    const host = window;
    if (!host.ApiClient) throw new Error("Jellyfin ApiClient unavailable");
    return host.ApiClient;
  }
  var detailsContexts = /* @__PURE__ */ new WeakMap();
  function seerrDetailsContext(JE2) {
    let ctx = detailsContexts.get(JE2);
    if (!ctx) {
      ctx = featureContext("seerr", JE2, {
        internalSlots: ["moreInfoModal", "seerrAsked"],
        internalsObject: () => JE2.internals ?? (JE2.internals = {})
      });
      detailsContexts.set(JE2, ctx);
    }
    return ctx;
  }
  function moreInfoRegistry(JE2) {
    const own = seerrDetailsContext(JE2).own;
    return own.moreInfoModal ?? (own.moreInfoModal = { state: { currentModal: null } });
  }
  function sibling(registry, key) {
    const value = registry[key];
    if (value === void 0) throw new Error(`More Info loader dependency missing: ${key}`);
    return value;
  }
  var SEERR_LOG = "🪼 Jellyfin Enhanced:";

  // client/src/features/seerr/details/domain/json.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function record(value) {
    return isRecord(value) ? value : null;
  }
  function str(value) {
    return typeof value === "string" ? value : void 0;
  }
  function filled(value) {
    return typeof value === "string" && value.length > 0 ? value : null;
  }
  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : void 0;
  }
  function idText(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return filled(value);
  }
  function detailOf(event) {
    return event instanceof CustomEvent ? record(event.detail) : null;
  }

  // client/src/features/seerr/details/domain/media.ts
  function parseMediaType(value) {
    return value === "movie" || value === "tv" ? value : null;
  }
  function tmdbIdOf(details) {
    return num(details.id) ?? idText(details.id) ?? "";
  }
  function titleOf(details, mediaType) {
    return str(mediaType === "movie" ? details.title : details.name) ?? "";
  }
  function openingDetails(known, tmdbId, mediaType) {
    if (!isRecord(known) || String(known.id) !== String(tmdbId) || !titleOf(known, mediaType)) return null;
    const seed = {};
    for (const key of ["id", "title", "name", "releaseDate", "firstAirDate", "jeYear", "posterPath"]) if (known[key] !== void 0) seed[key] = known[key];
    if (isRecord(known.mediaInfo)) seed.mediaInfo = { ...known.mediaInfo };
    return seed;
  }
  function ownMediaInfo(details) {
    if (isRecord(details.mediaInfo)) return details.mediaInfo;
    const info = {};
    details.mediaInfo = info;
    return info;
  }
  function clearPhantom4k(details, available, unknown) {
    const info = isRecord(details) ? record(details.mediaInfo) : null;
    if (!info || info.status4k !== available) return;
    const distinct = filled(info.jellyfinMediaId4k) && info.jellyfinMediaId4k !== info.jellyfinMediaId;
    if (!distinct) info.status4k = unknown;
  }
  var CLIENT_FIELDS = /* @__PURE__ */ new Set(["ratings"]);
  function replaceDetails(details, fresh) {
    for (const key of Object.keys(details)) {
      if (!CLIENT_FIELDS.has(key) && !(key in fresh)) delete details[key];
    }
    Object.assign(details, fresh);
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

  // client/generated-shared/stub/client/src/features/seerr/core/status.ts
  var shared = /* @__PURE__ */ sharedModule("features/seerr/core/status");
  var export1 = /* @__PURE__ */ sharedExport(shared, "MEDIA");
  var export9 = /* @__PURE__ */ sharedExport(shared, "isRequestable");

  // client/src/features/seerr/core/ask.ts
  var MEDIA_ASKED = "jellyseerr-media-asked";

  // client/src/features/seerr/details/moreinfo/scope.ts
  function createModalScope() {
    const controller = new AbortController();
    const disposers = /* @__PURE__ */ new Set();
    return {
      signal: controller.signal,
      requests: 0,
      onDispose(callback) {
        if (controller.signal.aborted) callback();
        else disposers.add(callback);
      },
      dispose() {
        controller.abort();
        for (const dispose of [...disposers]) dispose();
        disposers.clear();
      }
    };
  }
  function isLive(state2, modal) {
    return modal !== null && state2.currentModal === modal && modal._isClosing !== true;
  }

  // client/src/features/seerr/details/moreinfo/focus.ts
  var FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
  function focusFirstAction(modal) {
    if (modal.querySelector(".je-phone, .je-tv-clip")) return;
    (modal.querySelector(".je-more-info-actions button:not([disabled])") ?? modal.querySelector(".modal-close"))?.focus();
  }
  function leaveFocus(modal) {
    if (modal.querySelector(".je-phone, .je-tv-clip")) return;
    const close2 = bridge().core?.ui?.isTvLayout?.() ? modal.querySelector(".modal-close") : null;
    (close2 ?? modal).focus({ preventScroll: true });
  }
  var kindOf = (control) => `${control.classList[0] ?? ""} ${control.dataset.request4k ?? ""}`;
  function holdFocus(modal) {
    const held = document.activeElement;
    if (!(held instanceof HTMLElement) || held === modal || !modal.contains(held)) return () => false;
    const kind = kindOf(held);
    const alike = () => Array.from(modal.querySelectorAll(FOCUSABLE)).filter((control) => kindOf(control) === kind);
    const nth = alike().indexOf(held);
    return () => {
      if (document.activeElement === held) return true;
      const again = alike()[nth];
      if (again) again.focus({ preventScroll: true });
      else leaveFocus(modal);
      return true;
    };
  }

  // client/src/core/ui/tv-back.ts
  function isTvBackKey(event) {
    const key = "key" in event ? event.key : void 0;
    const code = "keyCode" in event ? event.keyCode : void 0;
    return code !== 229 && (key === "Escape" || key === "BrowserBack" || key === "GoBack" || code === 27 || code === 10009 || code === 461);
  }

  // client/src/features/seerr/details/moreinfo/child-dialog.ts
  var activeChild = null;
  function dismissChildDialog(focus) {
    if (!activeChild) return false;
    activeChild.dismiss(focus);
    return true;
  }
  function canOpenChildDialog(JE2, internal2, modal) {
    return !activeChild && internal2.state.currentModal === modal && !modal._isClosing && JE2.core?.ui?.isTvLayout?.() === true && !document.body.classList.contains("jellyseerr-modal-is-open");
  }
  function openChildDialog(JE2, { modal, panel, opener, onKey: onKey2, onDismiss }) {
    const overlay = modal.querySelector(".modal-overlay");
    const display = overlay?.style.display ?? "";
    const owner = {
      dismiss(focus = opener) {
        if (activeChild !== owner) return;
        activeChild = null;
        window.removeEventListener("keydown", handleKey, true);
        window.removeEventListener("pagehide", leave);
        window.removeEventListener("hashchange", leave);
        onDismiss?.();
        panel.remove();
        if (overlay) overlay.style.display = display;
        if (focus) pressOnce();
        if (focus?.isConnected) focus.focus({ preventScroll: focus === opener });
        else if (focus) focusFirstAction(modal);
      }
    };
    const leave = () => owner.dismiss(null);
    const handleKey = (event) => {
      event.stopImmediatePropagation();
      if (!isTvBackKey(event)) {
        onKey2(event);
        return;
      }
      event.preventDefault();
      JE2.core?.ui?.swallowTvBack?.();
      owner.dismiss();
    };
    activeChild = owner;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    if (overlay) overlay.style.display = "none";
    modal.appendChild(panel);
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("pagehide", leave);
    window.addEventListener("hashchange", leave);
    return owner;
  }
  function isActivateKey(event) {
    return event.key === "Enter" || event.key === " " || event.keyCode === 13;
  }

  // client/src/features/seerr/details/moreinfo/qr-code.ts
  var LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };
  var MODE_8BIT_BYTE = 1 << 2;
  var PAD0 = 236;
  var PAD1 = 17;
  function stringToBytes(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) bytes.push(s.charCodeAt(i) & 255);
    return bytes;
  }
  var EXP_TABLE = new Array(256).fill(0);
  var LOG_TABLE = new Array(256).fill(0);
  for (let i = 0; i < 8; i += 1) EXP_TABLE[i] = 1 << i;
  for (let i = 8; i < 256; i += 1) EXP_TABLE[i] = (EXP_TABLE[i - 4] ?? 0) ^ (EXP_TABLE[i - 5] ?? 0) ^ (EXP_TABLE[i - 6] ?? 0) ^ (EXP_TABLE[i - 8] ?? 0);
  for (let i = 0; i < 255; i += 1) LOG_TABLE[EXP_TABLE[i] ?? 0] = i;
  function glog(n) {
    if (n < 1) throw new Error(`glog(${n})`);
    return LOG_TABLE[n] ?? 0;
  }
  function gexp(n) {
    while (n < 0) n += 255;
    while (n >= 256) n -= 255;
    return EXP_TABLE[n] ?? 0;
  }
  var Polynomial = class _Polynomial {
    constructor(num2, shift) {
      let offset = 0;
      while (offset < num2.length && num2[offset] === 0) offset += 1;
      this.num = new Array(num2.length - offset + shift).fill(0);
      for (let i = 0; i < num2.length - offset; i += 1) this.num[i] = num2[i + offset] ?? 0;
    }
    getAt(index) {
      return this.num[index] ?? 0;
    }
    getLength() {
      return this.num.length;
    }
    multiply(e) {
      const num2 = new Array(this.getLength() + e.getLength() - 1).fill(0);
      for (let i = 0; i < this.getLength(); i += 1) {
        for (let j = 0; j < e.getLength(); j += 1) {
          num2[i + j] = (num2[i + j] ?? 0) ^ gexp(glog(this.getAt(i)) + glog(e.getAt(j)));
        }
      }
      return new _Polynomial(num2, 0);
    }
    mod(e) {
      let current = this;
      while (current.getLength() - e.getLength() >= 0) {
        const ratio = glog(current.getAt(0)) - glog(e.getAt(0));
        const num2 = current.num.slice();
        for (let i = 0; i < e.getLength(); i += 1) num2[i] = (num2[i] ?? 0) ^ gexp(glog(e.getAt(i)) + ratio);
        current = new _Polynomial(num2, 0);
      }
      return current;
    }
  };
  var BitBuffer = class {
    constructor() {
      this.buffer = [];
      this.length = 0;
    }
    put(num2, length) {
      for (let i = 0; i < length; i += 1) this.putBit((num2 >>> length - i - 1 & 1) === 1);
    }
    getLengthInBits() {
      return this.length;
    }
    putBit(bit) {
      const index = Math.floor(this.length / 8);
      if (this.buffer.length <= index) this.buffer.push(0);
      if (bit) this.buffer[index] = (this.buffer[index] ?? 0) | 128 >>> this.length % 8;
      this.length += 1;
    }
  };
  var G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
  var G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
  var G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
  function bchDigit(data) {
    let digit = 0;
    while (data !== 0) {
      digit += 1;
      data >>>= 1;
    }
    return digit;
  }
  function bchTypeInfo(data) {
    let d = data << 10;
    while (bchDigit(d) - bchDigit(G15) >= 0) d ^= G15 << bchDigit(d) - bchDigit(G15);
    return (data << 10 | d) ^ G15_MASK;
  }
  function bchTypeNumber(data) {
    let d = data << 12;
    while (bchDigit(d) - bchDigit(G18) >= 0) d ^= G18 << bchDigit(d) - bchDigit(G18);
    return data << 12 | d;
  }
  function maskFunction(maskPattern) {
    switch (maskPattern) {
      case 0:
        return (i, j) => (i + j) % 2 === 0;
      case 1:
        return (i) => i % 2 === 0;
      case 2:
        return (_i, j) => j % 3 === 0;
      case 3:
        return (i, j) => (i + j) % 3 === 0;
      case 4:
        return (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
      case 5:
        return (i, j) => i * j % 2 + i * j % 3 === 0;
      case 6:
        return (i, j) => (i * j % 2 + i * j % 3) % 2 === 0;
      case 7:
        return (i, j) => (i * j % 3 + (i + j) % 2) % 2 === 0;
      default:
        throw new Error(`bad maskPattern:${maskPattern}`);
    }
  }
  function errorCorrectPolynomial(errorCorrectLength) {
    let a = new Polynomial([1], 0);
    for (let i = 0; i < errorCorrectLength; i += 1) a = a.multiply(new Polynomial([1, gexp(i)], 0));
    return a;
  }
  function lengthInBits(type) {
    if (1 <= type && type < 10) return 8;
    if (type < 41) return 16;
    throw new Error(`type:${type}`);
  }
  function rsBlocks(typeNumber, level) {
    const column = [1, 0, 3, 2].indexOf(level);
    const rsBlock = column < 0 ? void 0 : RS_BLOCK_TABLE[(typeNumber - 1) * 4 + column];
    if (!rsBlock) throw new Error(`bad rs block @ typeNumber:${typeNumber}/errorCorrectionLevel:${level}`);
    const list = [];
    for (let i = 0; i < rsBlock.length / 3; i += 1) {
      const count = rsBlock[i * 3] ?? 0;
      const totalCount = rsBlock[i * 3 + 1] ?? 0;
      const dataCount = rsBlock[i * 3 + 2] ?? 0;
      for (let j = 0; j < count; j += 1) list.push({ totalCount, dataCount });
    }
    return list;
  }
  function lostPoint(code) {
    const moduleCount = code.getModuleCount();
    let points = 0;
    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount; col += 1) {
        let sameCount = 0;
        const dark = code.isDark(row, col);
        for (let r = -1; r <= 1; r += 1) {
          if (row + r < 0 || moduleCount <= row + r) continue;
          for (let c = -1; c <= 1; c += 1) {
            if (col + c < 0 || moduleCount <= col + c) continue;
            if (r === 0 && c === 0) continue;
            if (dark === code.isDark(row + r, col + c)) sameCount += 1;
          }
        }
        if (sameCount > 5) points += 3 + sameCount - 5;
      }
    }
    for (let row = 0; row < moduleCount - 1; row += 1) {
      for (let col = 0; col < moduleCount - 1; col += 1) {
        let count = 0;
        if (code.isDark(row, col)) count += 1;
        if (code.isDark(row + 1, col)) count += 1;
        if (code.isDark(row, col + 1)) count += 1;
        if (code.isDark(row + 1, col + 1)) count += 1;
        if (count === 0 || count === 4) points += 3;
      }
    }
    const finderLike = (at) => at(0) && !at(1) && at(2) && at(3) && at(4) && !at(5) && at(6);
    for (let row = 0; row < moduleCount; row += 1) {
      for (let col = 0; col < moduleCount - 6; col += 1) {
        if (finderLike((k) => code.isDark(row, col + k))) points += 40;
      }
    }
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row = 0; row < moduleCount - 6; row += 1) {
        if (finderLike((k) => code.isDark(row + k, col))) points += 40;
      }
    }
    let darkCount = 0;
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row = 0; row < moduleCount; row += 1) {
        if (code.isDark(row, col)) darkCount += 1;
      }
    }
    return points + Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5 * 10;
  }
  function createBytes(buffer, blocks) {
    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    const dcdata = [];
    const ecdata = [];
    for (const block of blocks) {
      const dcCount = block.dataCount;
      const ecCount = block.totalCount - dcCount;
      maxDcCount = Math.max(maxDcCount, dcCount);
      maxEcCount = Math.max(maxEcCount, ecCount);
      const dc = new Array(dcCount).fill(0);
      for (let i = 0; i < dc.length; i += 1) dc[i] = 255 & (buffer.buffer[i + offset] ?? 0);
      offset += dcCount;
      const rsPoly = errorCorrectPolynomial(ecCount);
      const modPoly = new Polynomial(dc, rsPoly.getLength() - 1).mod(rsPoly);
      const ec = new Array(rsPoly.getLength() - 1).fill(0);
      for (let i = 0; i < ec.length; i += 1) {
        const modIndex = i + modPoly.getLength() - ec.length;
        ec[i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
      }
      dcdata.push(dc);
      ecdata.push(ec);
    }
    const data = [];
    for (let i = 0; i < maxDcCount; i += 1) {
      for (const dc of dcdata) if (i < dc.length) data.push(dc[i] ?? 0);
    }
    for (let i = 0; i < maxEcCount; i += 1) {
      for (const ec of ecdata) if (i < ec.length) data.push(ec[i] ?? 0);
    }
    return data;
  }
  function createData(typeNumber, level, dataList) {
    const blocks = rsBlocks(typeNumber, level);
    const buffer = new BitBuffer();
    for (const bytes of dataList) {
      buffer.put(MODE_8BIT_BYTE, 4);
      buffer.put(bytes.length, lengthInBits(typeNumber));
      for (const byte of bytes) buffer.put(byte, 8);
    }
    const totalDataCount = blocks.reduce((sum, block) => sum + block.dataCount, 0);
    if (buffer.getLengthInBits() > totalDataCount * 8) {
      throw new Error(`code length overflow. (${buffer.getLengthInBits()}>${totalDataCount * 8})`);
    }
    if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) buffer.put(0, 4);
    while (buffer.getLengthInBits() % 8 !== 0) buffer.putBit(false);
    for (; ; ) {
      if (buffer.getLengthInBits() >= totalDataCount * 8) break;
      buffer.put(PAD0, 8);
      if (buffer.getLengthInBits() >= totalDataCount * 8) break;
      buffer.put(PAD1, 8);
    }
    return createBytes(buffer, blocks);
  }
  function qrcode(typeNumber, errorCorrectionLevel) {
    let type = typeNumber;
    const level = LEVEL_BITS[errorCorrectionLevel];
    let modules = [];
    let moduleCount = 0;
    let dataCache = null;
    const dataList = [];
    const set = (row, col, value) => {
      const line = modules[row];
      if (line) line[col] = value;
    };
    const get = (row, col) => modules[row]?.[col] ?? null;
    function setupPositionProbePattern(row, col) {
      for (let r = -1; r <= 7; r += 1) {
        if (row + r <= -1 || moduleCount <= row + r) continue;
        for (let c = -1; c <= 7; c += 1) {
          if (col + c <= -1 || moduleCount <= col + c) continue;
          set(row + r, col + c, 0 <= r && r <= 6 && (c === 0 || c === 6) || 0 <= c && c <= 6 && (r === 0 || r === 6) || 2 <= r && r <= 4 && 2 <= c && c <= 4);
        }
      }
    }
    function setupTimingPattern() {
      for (let r = 8; r < moduleCount - 8; r += 1) if (get(r, 6) === null) set(r, 6, r % 2 === 0);
      for (let c = 8; c < moduleCount - 8; c += 1) if (get(6, c) === null) set(6, c, c % 2 === 0);
    }
    function setupPositionAdjustPattern() {
      const pos = PATTERN_POSITION_TABLE[type - 1] ?? [];
      for (const row of pos) {
        for (const col of pos) {
          if (get(row, col) !== null) continue;
          for (let r = -2; r <= 2; r += 1) {
            for (let c = -2; c <= 2; c += 1) set(row + r, col + c, r === -2 || r === 2 || c === -2 || c === 2 || r === 0 && c === 0);
          }
        }
      }
    }
    function setupTypeNumber(test) {
      const bits = bchTypeNumber(type);
      for (let i = 0; i < 18; i += 1) set(Math.floor(i / 3), i % 3 + moduleCount - 8 - 3, !test && (bits >> i & 1) === 1);
      for (let i = 0; i < 18; i += 1) set(i % 3 + moduleCount - 8 - 3, Math.floor(i / 3), !test && (bits >> i & 1) === 1);
    }
    function setupTypeInfo(test, maskPattern) {
      const bits = bchTypeInfo(level << 3 | maskPattern);
      for (let i = 0; i < 15; i += 1) {
        const mod = !test && (bits >> i & 1) === 1;
        if (i < 6) set(i, 8, mod);
        else if (i < 8) set(i + 1, 8, mod);
        else set(moduleCount - 15 + i, 8, mod);
      }
      for (let i = 0; i < 15; i += 1) {
        const mod = !test && (bits >> i & 1) === 1;
        if (i < 8) set(8, moduleCount - i - 1, mod);
        else if (i < 9) set(8, 15 - i - 1 + 1, mod);
        else set(8, 15 - i - 1, mod);
      }
      set(moduleCount - 8, 8, !test);
    }
    function mapData(data, maskPattern) {
      let inc = -1;
      let row = moduleCount - 1;
      let bitIndex = 7;
      let byteIndex = 0;
      const mask = maskFunction(maskPattern);
      for (let col = moduleCount - 1; col > 0; col -= 2) {
        if (col === 6) col -= 1;
        for (; ; ) {
          for (let c = 0; c < 2; c += 1) {
            if (get(row, col - c) !== null) continue;
            let dark = byteIndex < data.length ? ((data[byteIndex] ?? 0) >>> bitIndex & 1) === 1 : false;
            if (mask(row, col - c)) dark = !dark;
            set(row, col - c, dark);
            bitIndex -= 1;
            if (bitIndex === -1) {
              byteIndex += 1;
              bitIndex = 7;
            }
          }
          row += inc;
          if (row < 0 || moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    }
    function makeImpl(test, maskPattern) {
      moduleCount = type * 4 + 17;
      modules = Array.from({ length: moduleCount }, () => new Array(moduleCount).fill(null));
      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(moduleCount - 7, 0);
      setupPositionProbePattern(0, moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);
      if (type >= 7) setupTypeNumber(test);
      dataCache ?? (dataCache = createData(type, level, dataList));
      mapData(dataCache, maskPattern);
    }
    const code = {
      addData(data, mode) {
        if (mode && mode !== "Byte") throw new Error("Expected byte mode");
        dataList.push(stringToBytes(data));
        dataCache = null;
      },
      isDark(row, col) {
        if (row < 0 || moduleCount <= row || col < 0 || moduleCount <= col) throw new Error(`${row},${col}`);
        return get(row, col) === true;
      },
      getModuleCount() {
        return moduleCount;
      },
      make() {
        if (type < 1) {
          let candidate = 1;
          for (; candidate < 40; candidate++) {
            const blocks = rsBlocks(candidate, level);
            const bits = dataList.reduce((sum, bytes) => sum + 4 + lengthInBits(candidate) + bytes.length * 8, 0);
            if (bits <= blocks.reduce((sum, block) => sum + block.dataCount, 0) * 8) break;
          }
          type = candidate;
        }
        let minLostPoint = 0;
        let pattern = 0;
        for (let i = 0; i < 8; i += 1) {
          makeImpl(true, i);
          const points = lostPoint(code);
          if (i === 0 || minLostPoint > points) {
            minLostPoint = points;
            pattern = i;
          }
        }
        makeImpl(false, pattern);
      }
    };
    return code;
  }
  var PATTERN_POSITION_TABLE = [
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
    [6, 28, 50, 72, 94],
    [6, 26, 50, 74, 98],
    [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110],
    [6, 30, 58, 86, 114],
    [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122],
    [6, 30, 54, 78, 102, 126],
    [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134],
    [6, 34, 60, 86, 112, 138],
    [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150],
    [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158],
    [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166],
    [6, 30, 58, 86, 114, 142, 170]
  ];
  var RS_BLOCK_TABLE = [
    /*  1 */
    [1, 26, 19],
    [1, 26, 16],
    [1, 26, 13],
    [1, 26, 9],
    /*  2 */
    [1, 44, 34],
    [1, 44, 28],
    [1, 44, 22],
    [1, 44, 16],
    /*  3 */
    [1, 70, 55],
    [1, 70, 44],
    [2, 35, 17],
    [2, 35, 13],
    /*  4 */
    [1, 100, 80],
    [2, 50, 32],
    [2, 50, 24],
    [4, 25, 9],
    /*  5 */
    [1, 134, 108],
    [2, 67, 43],
    [2, 33, 15, 2, 34, 16],
    [2, 33, 11, 2, 34, 12],
    /*  6 */
    [2, 86, 68],
    [4, 43, 27],
    [4, 43, 19],
    [4, 43, 15],
    /*  7 */
    [2, 98, 78],
    [4, 49, 31],
    [2, 32, 14, 4, 33, 15],
    [4, 39, 13, 1, 40, 14],
    /*  8 */
    [2, 121, 97],
    [2, 60, 38, 2, 61, 39],
    [4, 40, 18, 2, 41, 19],
    [4, 40, 14, 2, 41, 15],
    /*  9 */
    [2, 146, 116],
    [3, 58, 36, 2, 59, 37],
    [4, 36, 16, 4, 37, 17],
    [4, 36, 12, 4, 37, 13],
    /* 10 */
    [2, 86, 68, 2, 87, 69],
    [4, 69, 43, 1, 70, 44],
    [6, 43, 19, 2, 44, 20],
    [6, 43, 15, 2, 44, 16],
    /* 11 */
    [4, 101, 81],
    [1, 80, 50, 4, 81, 51],
    [4, 50, 22, 4, 51, 23],
    [3, 36, 12, 8, 37, 13],
    /* 12 */
    [2, 116, 92, 2, 117, 93],
    [6, 58, 36, 2, 59, 37],
    [4, 46, 20, 6, 47, 21],
    [7, 42, 14, 4, 43, 15],
    /* 13 */
    [4, 133, 107],
    [8, 59, 37, 1, 60, 38],
    [8, 44, 20, 4, 45, 21],
    [12, 33, 11, 4, 34, 12],
    /* 14 */
    [3, 145, 115, 1, 146, 116],
    [4, 64, 40, 5, 65, 41],
    [11, 36, 16, 5, 37, 17],
    [11, 36, 12, 5, 37, 13],
    /* 15 */
    [5, 109, 87, 1, 110, 88],
    [5, 65, 41, 5, 66, 42],
    [5, 54, 24, 7, 55, 25],
    [11, 36, 12, 7, 37, 13],
    /* 16 */
    [5, 122, 98, 1, 123, 99],
    [7, 73, 45, 3, 74, 46],
    [15, 43, 19, 2, 44, 20],
    [3, 45, 15, 13, 46, 16],
    /* 17 */
    [1, 135, 107, 5, 136, 108],
    [10, 74, 46, 1, 75, 47],
    [1, 50, 22, 15, 51, 23],
    [2, 42, 14, 17, 43, 15],
    /* 18 */
    [5, 150, 120, 1, 151, 121],
    [9, 69, 43, 4, 70, 44],
    [17, 50, 22, 1, 51, 23],
    [2, 42, 14, 19, 43, 15],
    /* 19 */
    [3, 141, 113, 4, 142, 114],
    [3, 70, 44, 11, 71, 45],
    [17, 47, 21, 4, 48, 22],
    [9, 39, 13, 16, 40, 14],
    /* 20 */
    [3, 135, 107, 5, 136, 108],
    [3, 67, 41, 13, 68, 42],
    [15, 54, 24, 5, 55, 25],
    [15, 43, 15, 10, 44, 16],
    /* 21 */
    [4, 144, 116, 4, 145, 117],
    [17, 68, 42],
    [17, 50, 22, 6, 51, 23],
    [19, 46, 16, 6, 47, 17],
    /* 22 */
    [2, 139, 111, 7, 140, 112],
    [17, 74, 46],
    [7, 54, 24, 16, 55, 25],
    [34, 37, 13],
    /* 23 */
    [4, 151, 121, 5, 152, 122],
    [4, 75, 47, 14, 76, 48],
    [11, 54, 24, 14, 55, 25],
    [16, 45, 15, 14, 46, 16],
    /* 24 */
    [6, 147, 117, 4, 148, 118],
    [6, 73, 45, 14, 74, 46],
    [11, 54, 24, 16, 55, 25],
    [30, 46, 16, 2, 47, 17],
    /* 25 */
    [8, 132, 106, 4, 133, 107],
    [8, 75, 47, 13, 76, 48],
    [7, 54, 24, 22, 55, 25],
    [22, 45, 15, 13, 46, 16],
    /* 26 */
    [10, 142, 114, 2, 143, 115],
    [19, 74, 46, 4, 75, 47],
    [28, 50, 22, 6, 51, 23],
    [33, 46, 16, 4, 47, 17],
    /* 27 */
    [8, 152, 122, 4, 153, 123],
    [22, 73, 45, 3, 74, 46],
    [8, 53, 23, 26, 54, 24],
    [12, 45, 15, 28, 46, 16],
    /* 28 */
    [3, 147, 117, 10, 148, 118],
    [3, 73, 45, 23, 74, 46],
    [4, 54, 24, 31, 55, 25],
    [11, 45, 15, 31, 46, 16],
    /* 29 */
    [7, 146, 116, 7, 147, 117],
    [21, 73, 45, 7, 74, 46],
    [1, 53, 23, 37, 54, 24],
    [19, 45, 15, 26, 46, 16],
    /* 30 */
    [5, 145, 115, 10, 146, 116],
    [19, 75, 47, 10, 76, 48],
    [15, 54, 24, 25, 55, 25],
    [23, 45, 15, 25, 46, 16],
    /* 31 */
    [13, 145, 115, 3, 146, 116],
    [2, 74, 46, 29, 75, 47],
    [42, 54, 24, 1, 55, 25],
    [23, 45, 15, 28, 46, 16],
    /* 32 */
    [17, 145, 115],
    [10, 74, 46, 23, 75, 47],
    [10, 54, 24, 35, 55, 25],
    [19, 45, 15, 35, 46, 16],
    /* 33 */
    [17, 145, 115, 1, 146, 116],
    [14, 74, 46, 21, 75, 47],
    [29, 54, 24, 19, 55, 25],
    [11, 45, 15, 46, 46, 16],
    /* 34 */
    [13, 145, 115, 6, 146, 116],
    [14, 74, 46, 23, 75, 47],
    [44, 54, 24, 7, 55, 25],
    [59, 46, 16, 1, 47, 17],
    /* 35 */
    [12, 151, 121, 7, 152, 122],
    [12, 75, 47, 26, 76, 48],
    [39, 54, 24, 14, 55, 25],
    [22, 45, 15, 41, 46, 16],
    /* 36 */
    [6, 151, 121, 14, 152, 122],
    [6, 75, 47, 34, 76, 48],
    [46, 54, 24, 10, 55, 25],
    [2, 45, 15, 64, 46, 16],
    /* 37 */
    [17, 152, 122, 4, 153, 123],
    [29, 74, 46, 14, 75, 47],
    [49, 54, 24, 10, 55, 25],
    [24, 45, 15, 46, 46, 16],
    /* 38 */
    [4, 152, 122, 18, 153, 123],
    [13, 74, 46, 32, 75, 47],
    [48, 54, 24, 14, 55, 25],
    [42, 45, 15, 32, 46, 16],
    /* 39 */
    [20, 147, 117, 4, 148, 118],
    [40, 75, 47, 7, 76, 48],
    [43, 54, 24, 22, 55, 25],
    [10, 45, 15, 67, 46, 16],
    /* 40 */
    [19, 148, 118, 6, 149, 119],
    [18, 75, 47, 31, 76, 48],
    [34, 54, 24, 34, 55, 25],
    [20, 45, 15, 61, 46, 16]
  ];

  // client/src/features/seerr/details/moreinfo/phone-qr.ts
  var QUIET_ZONE = 4;
  function drawCode(url, label) {
    const code = qrcode(0, "M");
    code.addData(url, "Byte");
    code.make();
    const count = code.getModuleCount();
    const limit = Math.min(446, window.innerWidth - 64, window.innerHeight * 0.62);
    const step = Math.max(1, Math.floor(limit / (count + QUIET_ZONE * 2)));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = (count + QUIET_ZONE * 2) * step;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#000";
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < count; x++) {
        if (code.isDark(y, x)) context.fillRect((x + QUIET_ZONE) * step, (y + QUIET_ZONE) * step, step, step);
      }
    }
    canvas.setAttribute("aria-label", label);
    return canvas;
  }
  function showPhone(JE2, internal2, modal, tile) {
    if (!canOpenChildDialog(JE2, internal2, modal)) return;
    const url = tile.dataset.qr ?? "";
    const provider = internal2.phoneProvider?.(url);
    if (!provider || tile.getAttribute("aria-label") !== internal2.phoneLabel?.(provider)) return;
    const t = (key, fallback = "") => JE2.t?.(key) || fallback;
    const panel = document.createElement("section");
    panel.className = "je-phone";
    panel.setAttribute("aria-label", provider);
    const add = (tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      panel.appendChild(node);
      return node;
    };
    add("strong", provider);
    const hint = add("div", t("tv_phone_scan"));
    try {
      panel.appendChild(drawCode(url, t("tv_phone_code").replace("{provider}", provider)));
    } catch {
      hint.textContent = t("tv_phone_unavailable");
    }
    add("small", new URL(url).hostname);
    const close2 = add("button", t("awards_close", "Close"));
    close2.type = "button";
    const dialog = openChildDialog(JE2, {
      modal,
      panel,
      opener: tile,
      onKey(event) {
        event.preventDefault();
        if (!event.repeat && isActivateKey(event)) dialog.dismiss();
      }
    });
    close2.addEventListener("click", () => dialog.dismiss());
    close2.focus();
  }

  // client/src/features/seerr/details/domain/links.ts
  function isYouTubeVideoId(value) {
    return typeof value === "string" && /^[A-Za-z0-9_-]{11}$/.test(value);
  }

  // client/src/features/seerr/details/moreinfo/youtube-embed.ts
  var EMBED_ORIGIN = "https://www.youtube-nocookie.com";
  var SANDBOX = "allow-scripts allow-same-origin";
  var LISTEN_RETRY_MS = 250;
  var MAX_LISTEN_ATTEMPTS = 480;
  var SUBSCRIPTIONS = ["onStateChange", "onError", "onAutoplayBlocked"];
  var PLAYER_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 };
  function embedUrl(videoId) {
    const params = new URLSearchParams({ enablejsapi: "1", controls: "1", playsinline: "1", fs: "0", loop: "0" });
    if (/^https?:/.test(location.origin)) params.set("origin", location.origin);
    return `${EMBED_ORIGIN}/embed/${videoId}?${params.toString()}`;
  }
  function createFrame(videoId, title) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", SANDBOX);
    frame.setAttribute("allow", "autoplay; encrypted-media");
    frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    frame.title = title;
    frame.tabIndex = -1;
    frame.src = embedUrl(videoId);
    return frame;
  }
  function decodeMessage(data) {
    if (typeof data !== "string") return null;
    try {
      return record(JSON.parse(data));
    } catch {
      return null;
    }
  }
  function createYouTubeEmbed(host, videoId, title, events) {
    if (!isYouTubeVideoId(videoId)) throw new Error("Not a YouTube video id");
    const frame = createFrame(videoId, title);
    const playback = { state: void 0, position: void 0, duration: void 0 };
    let answered = false;
    let attempts = 0;
    let retry;
    const send = (message) => frame.contentWindow?.postMessage(JSON.stringify(message), EMBED_ORIGIN);
    const command = (func, args = []) => send({ event: "command", func, args });
    const listen2 = () => {
      window.clearTimeout(retry);
      if (answered || attempts >= MAX_LISTEN_ATTEMPTS) return;
      attempts++;
      send({ event: "listening" });
      retry = window.setTimeout(listen2, LISTEN_RETRY_MS);
    };
    const reportState = (state2) => {
      if (state2 === void 0) return;
      playback.state = state2;
      events.onState(state2);
    };
    const readPlayback = (info) => {
      playback.position = num(info?.currentTime) ?? playback.position;
      playback.duration = num(info?.duration) ?? playback.duration;
      reportState(num(info?.playerState));
    };
    const onMessage = (event) => {
      if (event.origin !== EMBED_ORIGIN || !event.source || event.source !== frame.contentWindow) return;
      const message = decodeMessage(event.data);
      if (!message) return;
      if (!answered) {
        answered = true;
        window.clearTimeout(retry);
        for (const name of SUBSCRIPTIONS) command("addEventListener", [name]);
      }
      switch (str(message.event)) {
        case "onReady":
          events.onReady();
          break;
        case "onStateChange":
          reportState(num(message.info));
          break;
        case "onError":
          events.onError(num(message.info));
          break;
        case "onAutoplayBlocked":
          events.onAutoplayBlocked();
          break;
        case "initialDelivery":
        case "infoDelivery":
          readPlayback(record(message.info));
          break;
      }
    };
    window.addEventListener("message", onMessage);
    frame.addEventListener("load", listen2);
    host.appendChild(frame);
    return {
      play: () => command("playVideo"),
      pause: () => command("pauseVideo"),
      playback: () => ({ ...playback }),
      destroy() {
        window.clearTimeout(retry);
        window.removeEventListener("message", onMessage);
        frame.removeEventListener("load", listen2);
        frame.remove();
      }
    };
  }

  // client/src/features/seerr/details/moreinfo/trailer-end.ts
  var SAMPLE_MS = 500;
  var DURATION_SLACK = 0.25;
  var EDGE = 2;
  var STEADY_SAMPLES = 2;
  var MAX_IDLE_SAMPLES = 6;
  function createEndDetector() {
    let lastState;
    let lastPosition;
    let referenceDuration;
    let progress = 0;
    let idle = 0;
    const reset = () => {
      lastPosition = void 0;
      referenceDuration = void 0;
      progress = 0;
      idle = 0;
    };
    return {
      reset,
      sample({ state: state2, position, duration }) {
        if (state2 === PLAYER_STATE.ENDED) return true;
        const active = state2 === PLAYER_STATE.PLAYING || state2 === PLAYER_STATE.BUFFERING;
        const usable = active && position !== void 0 && position >= 0 && duration !== void 0 && duration > EDGE && position <= duration + DURATION_SLACK;
        if (!usable) {
          reset();
          lastState = state2;
          return false;
        }
        const stable = referenceDuration !== void 0 && Math.abs(duration - referenceDuration) <= DURATION_SLACK;
        if (stable && lastPosition !== void 0) {
          const moved = position - lastPosition;
          if (progress >= STEADY_SAMPLES && idle <= MAX_IDLE_SAMPLES && lastPosition >= duration - EDGE && position <= EDGE && moved < -1.5) return true;
          if (moved < -0.05 || moved > 1.5) {
            progress = 0;
            idle = 0;
          } else if (moved >= 0.05 && (state2 === PLAYER_STATE.PLAYING || lastState === PLAYER_STATE.PLAYING)) {
            progress = Math.min(progress + 1, STEADY_SAMPLES);
            idle = 0;
          } else if (++idle > MAX_IDLE_SAMPLES) {
            progress = 0;
          }
        } else {
          progress = 0;
          idle = 0;
        }
        lastState = state2;
        lastPosition = position;
        if (!stable) referenceDuration = duration;
        return false;
      }
    };
  }
  function watchForEnd(playback, onEnd) {
    const detector = createEndDetector();
    let stopped = false;
    const stop = () => {
      stopped = true;
      window.clearInterval(timer);
    };
    const timer = window.setInterval(() => {
      if (stopped || !detector.sample(playback())) return;
      stop();
      onEnd();
    }, SAMPLE_MS);
    return { reset: () => detector.reset(), stop };
  }

  // client/src/features/seerr/details/moreinfo/trailer-preference.ts
  var STORAGE_KEY = "JE_tv_clip_auto_next";
  var MAX_REMEMBERED = 20;
  var chosen = /* @__PURE__ */ new Map();
  function autoNextPreference(JE2) {
    const key = JE2.session?.userScopedKey?.(STORAGE_KEY) ?? `${STORAGE_KEY}:${apiClient().getCurrentUserId() || "anonymous"}`;
    return {
      get() {
        const known = chosen.get(key);
        if (known !== void 0) return known;
        try {
          return localStorage.getItem(key) !== "false";
        } catch {
          return true;
        }
      },
      set(enabled) {
        if (chosen.size >= MAX_REMEMBERED) chosen.clear();
        chosen.set(key, enabled);
        try {
          localStorage.setItem(key, String(enabled));
        } catch {
        }
      }
    };
  }

  // client/src/features/seerr/details/moreinfo/trailer-view.ts
  var PREVIOUS_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 5h2v14H6zm3 7 9-7v14z"/></svg>';
  var NEXT_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM6 5l9 7-9 7z"/></svg>';
  function button(className) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    return element;
  }
  function iconButton(className, label, icon) {
    const element = button(className);
    element.title = label;
    element.setAttribute("aria-label", label);
    element.innerHTML = icon;
    return element;
  }
  function createTrailerView(t, withNavigation) {
    const panel = document.createElement("section");
    panel.className = "je-tv-clip";
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    const screen = document.createElement("div");
    screen.className = "je-clip-screen";
    const controls = document.createElement("div");
    controls.className = "je-clip-controls";
    const play = button("je-clip-play");
    const close2 = button("je-clip-close");
    close2.textContent = t("awards_close") || "Close";
    let navigation = null;
    if (withNavigation) {
      const previous = iconButton("je-clip-prev", t("tv_clip_previous"), PREVIOUS_ICON);
      const next = iconButton("je-clip-next", t("tv_clip_next"), NEXT_ICON);
      const autoNext = document.createElement("input");
      autoNext.type = "checkbox";
      const label = document.createElement("label");
      label.append(autoNext, document.createTextNode(t("tv_clip_auto_next")));
      controls.append(previous, play, next, label, close2);
      navigation = { previous, next, autoNext };
    } else {
      controls.append(play, close2);
    }
    panel.append(status, screen, controls);
    const focused = () => {
      const active = document.activeElement;
      return active instanceof HTMLElement && controls.contains(active) ? active : null;
    };
    const view = {
      panel,
      screen,
      play,
      close: close2,
      navigation,
      setTitle: (title) => panel.setAttribute("aria-label", title),
      setStatus: (text) => {
        status.textContent = text;
      },
      setPlaying: (playing) => {
        play.textContent = t(playing ? "tv_clip_pause" : "tv_clip_play");
      },
      setPosition(first, last) {
        if (!navigation) return;
        const active = focused();
        navigation.previous.disabled = first;
        navigation.next.disabled = last;
        if (active === navigation.previous && first || active === navigation.next && last) close2.focus();
      },
      leaveScreen() {
        if (screen.contains(document.activeElement)) close2.focus();
      },
      moveFocus(step) {
        const items = Array.from(controls.querySelectorAll("button:not(:disabled), input:not(:disabled)"));
        const active = focused();
        const from = active ? items.indexOf(active) : -1;
        const to = from < 0 ? step > 0 ? 0 : items.length - 1 : (from + step + items.length) % items.length;
        items[to]?.focus();
      },
      activateFocused: () => focused()?.click(),
      showFailure(message, other) {
        screen.hidden = true;
        status.textContent = message;
        controls.textContent = "";
        controls.appendChild(close2);
        close2.focus();
        if (!other) return;
        const action = button("je-clip-other");
        action.textContent = other.label;
        action.addEventListener("click", () => other.run());
        controls.prepend(action);
        action.focus();
      }
    };
    view.setPlaying(false);
    return view;
  }

  // client/src/features/seerr/details/moreinfo/trailer-player.ts
  var START_TIMEOUT_MS = 15e3;
  var MIN_WIDTH = 240;
  var MIN_HEIGHT = 380;
  var EMBEDDING_DENIED = [101, 150];
  function isSomethingPlaying() {
    return document.querySelector(".youtubePlayerContainer") !== null || Array.from(document.querySelectorAll("video, audio")).some((media) => !media.paused && !media.ended);
  }
  function openTrailer(JE2, internal2, modal, tile) {
    if (!canOpenChildDialog(JE2, internal2, modal)) return;
    const trailers = Array.from(modal.querySelectorAll("button.trailer-item")).flatMap((element) => isYouTubeVideoId(element.dataset.video) ? [{ element, videoId: element.dataset.video, title: element.title || "YouTube" }] : []);
    let index = trailers.findIndex((trailer) => trailer.element === tile);
    if (index < 0) return;
    const t = (key) => JE2.t?.(key) ?? "";
    const autoNext = autoNextPreference(JE2);
    const view = createTrailerView(t, trailers.length > 1);
    let player = null;
    let endWatch = null;
    let startTimer;
    let blurTimer;
    let started = false;
    let playing = false;
    let completed = false;
    let closed = false;
    const stop = () => {
      window.clearTimeout(startTimer);
      endWatch?.stop();
      endWatch = null;
      player?.destroy();
      player = null;
    };
    const close2 = () => {
      closed = true;
      window.clearTimeout(blurTimer);
      window.removeEventListener("blur", reclaimFocus);
      stop();
    };
    const fail = (key) => {
      if (closed) return;
      close2();
      const other = trailers.find((_, at) => at !== index);
      view.showFailure(t(key), other ? { label: t("tv_clip_other"), run: () => dialog.dismiss(other.element) } : null);
    };
    const expectStart = () => {
      window.clearTimeout(startTimer);
      startTimer = window.setTimeout(() => fail("tv_clip_unavailable"), START_TIMEOUT_MS);
    };
    const settle = (isPlaying, status = "") => {
      window.clearTimeout(startTimer);
      playing = isPlaying;
      view.play.disabled = false;
      view.setStatus(status);
      view.setPlaying(playing);
    };
    const play = () => {
      expectStart();
      player?.play();
    };
    const finish = () => {
      completed = true;
      stop();
      settle(false);
      if (view.navigation?.autoNext.checked && index + 1 < trailers.length) show(index + 1);
    };
    function onReady() {
      const current = player;
      if (!current) return;
      endWatch ?? (endWatch = watchForEnd(current.playback, finish));
      if (started) return;
      if (isSomethingPlaying()) {
        fail("tv_clip_busy");
        return;
      }
      started = true;
      view.play.disabled = false;
      play();
    }
    function onState(state2) {
      if (state2 === PLAYER_STATE.ENDED) {
        finish();
      } else if (state2 === PLAYER_STATE.PLAYING) {
        started = true;
        settle(true);
      } else if (state2 === PLAYER_STATE.PAUSED) {
        endWatch?.reset();
        settle(false);
      }
    }
    function show(to) {
      const trailer = trailers[to];
      if (closed || !trailer) return;
      stop();
      index = to;
      started = playing = completed = false;
      if (document.activeElement === view.play) view.close.focus();
      view.play.disabled = true;
      view.setTitle(trailer.title);
      view.setStatus(t("tv_clip_loading"));
      view.setPlaying(false);
      view.setPosition(to === 0, to === trailers.length - 1);
      if (isSomethingPlaying()) {
        fail("tv_clip_busy");
        return;
      }
      if (window.innerWidth < MIN_WIDTH || window.innerHeight < MIN_HEIGHT) {
        fail("tv_clip_unavailable");
        return;
      }
      expectStart();
      player = createYouTubeEmbed(view.screen, trailer.videoId, trailer.title, {
        onReady,
        onState,
        onError: (code) => fail(EMBEDDING_DENIED.includes(code) ? "tv_clip_denied" : "tv_clip_unavailable"),
        onAutoplayBlocked: () => settle(false, t("tv_clip_blocked"))
      });
    }
    function reclaimFocus() {
      window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(view.leaveScreen, 0);
    }
    function onKey2(event) {
      const key = event.key;
      if (isActivateKey(event)) {
        event.preventDefault();
        if (!event.repeat) view.activateFocused();
      } else if (key === "Tab" || typeof key === "string" && key.startsWith("Arrow")) {
        event.preventDefault();
        view.moveFocus(key === "Tab" && event.shiftKey || key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1);
      }
    }
    view.play.addEventListener("click", () => {
      if (completed) {
        show(index);
      } else if (playing) {
        endWatch?.reset();
        player?.pause();
      } else {
        play();
      }
    });
    view.close.addEventListener("click", () => dialog.dismiss());
    if (view.navigation) {
      const { previous, next, autoNext: checkbox } = view.navigation;
      previous.addEventListener("click", () => show(index - 1));
      next.addEventListener("click", () => show(index + 1));
      checkbox.checked = autoNext.get();
      checkbox.addEventListener("change", () => autoNext.set(checkbox.checked));
    }
    const dialog = openChildDialog(JE2, { modal, panel: view.panel, opener: tile, onKey: onKey2, onDismiss: close2 });
    window.addEventListener("blur", reclaimFocus);
    view.close.focus();
    show(index);
  }

  // client/src/features/shared/open-title.ts
  var pressed = null;
  function followTitleButton(event, href) {
    const host = window;
    const second = event instanceof MouseEvent && event.detail > 1 && pressed === event.currentTarget;
    pressed = event.currentTarget;
    if (!second && host.Emby?.Page?.lastPath !== href.slice(2)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event instanceof MouseEvent && event.detail > 1) return;
    window.location.hash = href;
  }

  // client/src/features/seerr/details/moreinfo/init-entry.ts
  var JE = bridge();
  var internal = moreInfoRegistry(JE);
  var { state } = internal;
  var logPrefix = `${SEERR_LOG} Jellyseerr More Info:`;
  var moreInfoModal = JE.jellyseerrMoreInfo ?? (JE.jellyseerrMoreInfo = {});
  var DIALOG_OPEN_CLASS = "jellyseerr-modal-is-open";
  var STUDIOS_TOGGLE = ".je-more-info-studios-toggle";
  var SCROLLERS = [".modal-content", ".je-more-info-right-panel"];
  var EXIT_MS = 300;
  var sayFailed = (error) => sibling(internal, "showError")(JE.t?.("jellyseerr_modal_load_failed") ?? "", error);
  var openGeneration = 0;
  var historyEntryActive = false;
  var HISTORY_KEY = "jeMoreInfo";
  var historyToken = "";
  var shown = null;
  var isGuarded = (data) => data.jeSpoilerGuard === true;
  var followed = 0;
  var restoreFocus = null;
  var isTitle = (value) => isRecord(value) && value.id != null;
  var dialogOpen = () => document.body.classList.contains(DIALOG_OPEN_CLASS);
  var keyOf = (event) => "key" in event ? event.key : void 0;
  function askDetails(tmdbId, mediaType) {
    const withRequests = mediaType === "movie" ? JE.jellyseerrAPI?.requestsFromNow?.() : void 0;
    return { answer: sibling(internal, "fetchMediaDetails")(tmdbId, mediaType), now: (answer) => withRequests && isRecord(answer) ? withRequests([answer])[0] : answer };
  }
  async function open(tmdbId, rawType, known) {
    dismissChildDialog(null);
    pressOnce();
    const generation = ++openGeneration;
    if (!state.currentModal || state.currentModal._isClosing) restoreFocus = JE.core?.ui?.rememberFocus?.() ?? null;
    const mediaType = parseMediaType(rawType);
    if (!mediaType) {
      console.warn(`${logPrefix} Unknown media type ${rawType} for TMDB ID ${tmdbId}`);
      sayFailed();
      return;
    }
    let opening = null;
    const failed = (error) => {
      if (opening && isLive(state, opening)) dismissModal();
      sayFailed(error);
    };
    try {
      const { answer, now } = askDetails(tmdbId, mediaType);
      void JE.jellyseerrAPI?.checkUserStatus?.();
      const region = JE.pluginConfig?.ElsewhereUseSeerrRegion && JE.pluginConfig.JellyseerrEnabled ? JE.jellyseerrAPI?.getStreamingRegion?.() : void 0;
      const seed = openingDetails(known, tmdbId, mediaType);
      if (seed) opening = showModal(seed, mediaType, true);
      const [read] = await Promise.all([answer, region]);
      if (generation !== openGeneration) return;
      const fresh = now(read);
      if (!isTitle(fresh)) {
        failed();
        return;
      }
      const data = seed ?? fresh;
      if (seed) replaceDetails(seed, fresh);
      const modal = showModal(data, mediaType, false, opening);
      backfillSeasons(data, mediaType);
      const guarded = isGuarded(data);
      sibling(internal, "fetchRatings")(tmdbId, mediaType, data, modal._scope?.signal).then((ratings) => {
        if (!isLive(state, modal) || shown?.guarded !== guarded) return;
        if (String(modal.dataset.tmdbId) !== String(data.id) || modal.dataset.mediaType !== mediaType) return;
        sibling(internal, "placeRatings")(modal, data, mediaType, ratings);
      }).catch((error) => console.error(`${logPrefix} Failed to fetch ratings for TMDB ID ${tmdbId}:`, error));
    } catch (error) {
      if (generation !== openGeneration) return;
      console.error("Error opening more info modal:", error);
      failed(error);
    }
  }
  function backfillSeasons(data, mediaType) {
    if (mediaType === "tv" && Array.isArray(data.seasons) && data.seasons.some((season) => isRecord(season) && Number(season.episodeCount) > 0 && (!season.airDate || !season.posterPath))) {
      void sibling(internal, "backfillSeasonMetadata")(tmdbIdOf(data), data);
    }
  }
  async function refreshModalData(data, mediaType, modal, button2) {
    if (!isLive(state, modal)) return;
    const before = followed;
    const idle = () => {
      button2.classList.remove("loading");
      button2.disabled = false;
    };
    try {
      button2.classList.add("loading");
      button2.disabled = true;
      const { answer, now } = askDetails(tmdbIdOf(data), mediaType), fresh = now(await answer);
      if (!isLive(state, modal)) return;
      if (!isTitle(fresh)) {
        sayFailed();
        idle();
        return;
      }
      idle();
      if (before !== followed) return;
      replaceDetails(data, fresh);
      sibling(internal, "renderActions")(data, mediaType, modal);
      if (mediaType === "tv") void sibling(internal, "enrichSeasonCardsWithJellyfinLinks")(data, modal, { refresh: true });
    } catch (error) {
      if (!isLive(state, modal)) return;
      console.error("Error refreshing modal data:", error);
      sayFailed(error);
      idle();
    }
  }
  function refreshAfterRequest(data, mediaType, modal) {
    const markRequested = (is4k) => {
      const info = ownMediaInfo(data);
      const copy = is4k ? "status4k" : "status";
      if (export9(num(info[copy]))) info[copy] = export1.PENDING;
    };
    return async (event) => {
      const detail = detailOf(event);
      if (!detail?.tmdbId || String(detail.tmdbId) !== String(data.id)) return;
      if (mediaType === "movie" && (detail.mediaType !== "movie" || (modal._scope?.requests ?? 0) > 0)) return;
      const unsure = detail.step === "unsure";
      try {
        const { answer, now } = askDetails(tmdbIdOf(data), mediaType), fresh = now(await answer);
        if (!isLive(state, modal)) return;
        if (isRecord(fresh) && fresh.mediaInfo) data.mediaInfo = fresh.mediaInfo;
        else if (!unsure) markRequested(detail.is4k === true);
      } catch {
        if (!isLive(state, modal) || unsure) return;
        markRequested(detail.is4k === true);
      }
      sibling(internal, "renderActions")(data, mediaType, modal);
      if (mediaType === "tv") void sibling(internal, "enrichSeasonCardsWithJellyfinLinks")(data, modal);
    };
  }
  function wireButtons(modal, data, mediaType) {
    modal.addEventListener("click", (event) => {
      const button2 = event.target instanceof Element ? event.target.closest("button[data-qr], button.trailer-item[data-video]") : null;
      if (!button2) return;
      event.preventDefault();
      event.stopPropagation();
      if (button2.dataset.qr !== void 0) showPhone(JE, internal, modal, button2);
      else openTrailer(JE, internal, modal, button2);
    });
    modal.addEventListener("click", (event) => {
      const studios = event.target instanceof Element ? event.target.closest(STUDIOS_TOGGLE) : null;
      if (!studios) return;
      pressOnce();
      sibling(internal, "toggleStudios")(studios);
      if (JE.core?.ui?.isTvLayout?.()) studios.scrollIntoView?.({ block: "nearest" });
    });
    modal.addEventListener("click", (event) => {
      if (event.target === modal || event.target instanceof Element && event.target.classList.contains("modal-overlay")) dismissModal();
    });
    modal.addEventListener("click", (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#!/details?"]') : null;
      if (link && (event.detail > 1 || link.matches("[is]"))) followTitleButton(event, link.getAttribute("href") ?? "");
    }, true);
    const silent = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const refreshButton = modal.querySelector(".modal-refresh");
    refreshButton?.addEventListener("click", (event) => {
      silent(event);
      void refreshModalData(data, mediaType, modal, refreshButton);
    });
    modal.querySelector(".modal-close")?.addEventListener("click", (event) => {
      silent(event);
      dismissModal();
    });
    modal.addEventListener("click", (event) => {
      const collectionButton = event.target instanceof Element ? event.target.closest(".je-collection-card-button") : null;
      if (!collectionButton) return;
      silent(event);
      if (!isLive(state, modal)) return;
      const id = parseInt(collectionButton.dataset.collectionId ?? "", 10);
      const name = collectionButton.dataset.collectionName;
      if (id && name) JE.jellyseerrUI?.showCollectionRequestModal?.(id, name);
    });
  }
  function listen(scope, type, listener, capture = false) {
    document.addEventListener(type, listener, capture);
    scope.onDispose(() => document.removeEventListener(type, listener, capture));
  }
  function fillModal(modal, full, data, mediaType) {
    const poster = modal.querySelector(".header-poster img");
    const newPoster = full.querySelector(".header-poster img");
    if (poster && newPoster && poster.src === newPoster.src) newPoster.replaceWith(poster);
    const allStudios = modal.querySelector(`${STUDIOS_TOGGLE}[aria-expanded="true"]`) !== null;
    const giveBack = holdFocus(modal), opening = modal.hasAttribute("aria-busy");
    const places = SCROLLERS.map((part) => modal.querySelector(part)?.scrollTop ?? 0);
    for (const part of [".modal-backdrop", ".modal-content"]) {
      const next = full.querySelector(part);
      if (next) modal.querySelector(part)?.replaceWith(next);
    }
    const studios = allStudios ? modal.querySelector(STUDIOS_TOGGLE) : null;
    if (studios) sibling(internal, "toggleStudios")(studios);
    modal.removeAttribute("aria-busy");
    const refreshButton = modal.querySelector(".modal-refresh");
    if (refreshButton) refreshButton.disabled = false;
    for (const button2 of [".modal-refresh", ".modal-close"]) for (const name of ["aria-label", "title"]) {
      const words = full.querySelector(button2)?.getAttribute(name);
      if (words) modal.querySelector(button2)?.setAttribute(name, words);
    }
    nameModal(modal);
    drawState(modal, data, mediaType, giveBack);
    SCROLLERS.forEach((part, index) => {
      const box = places[index] ? modal.querySelector(part) : null;
      if (box) box.scrollTop = places[index] ?? 0;
    });
    if (giveBack()) return modal;
    if (opening && JE.core?.ui?.isTvLayout?.() && (document.activeElement === modal || !modal.contains(document.activeElement))) focusFirstAction(modal);
    else if (document.activeElement === document.body) leaveFocus(modal);
    return modal;
  }
  function nameModal(modal) {
    const title = modal.querySelector(".title")?.textContent?.trim();
    if (title) modal.setAttribute("aria-label", title);
  }
  function drawState(modal, data, mediaType, giveBack) {
    sibling(internal, "renderActions")(data, mediaType, modal, giveBack);
    if (mediaType === "tv") void sibling(internal, "enrichSeasonCardsWithJellyfinLinks")(data, modal);
  }
  function showModal(data, mediaType, opening = false, opened = null) {
    const modal = document.createElement("div");
    const html = sibling(internal, "buildModalContent")(data, mediaType, opening);
    modal.innerHTML = html;
    shown = { modal: opened ?? modal, data, mediaType, html, guarded: isGuarded(data) };
    if (opened) return fillModal(opened, modal, data, mediaType);
    closeCurrentModal();
    const scope = createModalScope();
    modal._scope = scope;
    modal.className = "je-more-info-modal";
    modal.dataset.tmdbId = String(data.id ?? "");
    modal.dataset.mediaType = mediaType;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("data-je-own-keys", "");
    modal.tabIndex = -1;
    nameModal(modal);
    wireButtons(modal, data, mediaType);
    document.body.appendChild(modal);
    state.currentModal = modal;
    if (!historyEntryActive) {
      historyToken = `${Date.now()}:${openGeneration}`;
      history.pushState({ [HISTORY_KEY]: historyToken }, "", location.href);
      historyEntryActive = true;
    }
    listen(scope, "keydown", (event) => {
      if (!isTvBackKey(event) || dialogOpen()) return;
      if (event.target instanceof Element && event.target.closest(".dialogContainer")) return;
      event.preventDefault();
      JE.core?.ui?.swallowTvBack?.();
      dismissModal();
    });
    listen(scope, "keydown", (event) => trapDirectionalFocus(event, modal), true);
    listen(scope, "keydown", (event) => {
      if (!(event instanceof KeyboardEvent) || event.key !== "Tab" || !isLive(state, modal) || dialogOpen()) return;
      if (modal.querySelector(".je-phone, .je-tv-clip") || document.activeElement?.closest(".dialogContainer")) return;
      keepTabInside(event, modal);
    }, true);
    if (opening) {
      const media = JE.seerrStatus?.MEDIA;
      if (media) clearPhantom4k(data, media.AVAILABLE, media.UNKNOWN);
      sibling(internal, "renderOpening")(data, modal);
      const refreshButton = modal.querySelector(".modal-refresh");
      if (refreshButton) refreshButton.disabled = true;
      modal.setAttribute("aria-busy", "true");
    } else drawState(modal, data, mediaType, holdFocus(modal));
    const onRequested = refreshAfterRequest(data, mediaType, modal);
    listen(scope, mediaType === "tv" ? "jellyseerr-tv-requested" : "jellyseerr-media-requested", (event) => {
      void onRequested(event);
    });
    listen(scope, MEDIA_ASKED, (event) => {
      const { step, status, is4k, ...title } = event.detail;
      if (title.tmdbId !== String(data.id) || title.mediaType !== mediaType || !isLive(state, modal)) return;
      if (step === "unsure") {
        void onRequested(event);
        return;
      }
      if (mediaType === "tv") {
        if (step === "asked") sibling(internal, "showAsked")(data, mediaType, modal);
        if (step !== "undone") return;
      }
      if (step === "made" && status) ownMediaInfo(data)[is4k ? "status4k" : "status"] = status;
      sibling(internal, "renderActions")(data, mediaType, modal);
    });
    setTimeout(() => {
      if (isLive(state, modal)) modal.classList.add("active");
    }, 10);
    setTimeout(() => {
      if (!isLive(state, modal)) return;
      if (JE.core?.ui?.isTvLayout?.() && !modal.hasAttribute("aria-busy")) focusFirstAction(modal);
      else if (!modal.contains(document.activeElement) && !dialogOpen()) modal.focus({ preventScroll: true });
    }, 60);
    return modal;
  }
  async function follow(change) {
    const open2 = shown;
    if (!open2 || !isLive(state, open2.modal)) return;
    const { modal, data, mediaType } = open2;
    if (!JE.pluginConfig?.JellyseerrEnabled) {
      dismissChildDialog(null);
      dismissModal();
      return;
    }
    if (modal.hasAttribute("aria-busy")) return moreInfoModal.open?.(tmdbIdOf(data), mediaType, data);
    const region = JE.pluginConfig.ElsewhereUseSeerrRegion ? JE.jellyseerrAPI?.getStreamingRegion?.() : void 0;
    try {
      const { answer, now } = change.answers ? askDetails(tmdbIdOf(data), mediaType) : { answer: data, now: (title) => title };
      const [read] = await Promise.all([answer, region]), fresh = now(read);
      if (shown !== open2 || !isLive(state, modal)) return;
      if (!isTitle(fresh)) {
        dismissModal();
        return;
      }
      if (fresh !== data) {
        replaceDetails(data, fresh);
        followed++;
      }
    } catch {
      return;
    }
    const guarded = isGuarded(data), switched = guarded !== open2.guarded || guarded && change.answers;
    if (switched) delete data.ratings;
    const { ratings: _later, ...rest } = data;
    const html = sibling(internal, "buildModalContent")(rest, mediaType);
    if (html === open2.html && !switched) {
      drawState(modal, data, mediaType);
      return;
    }
    showModal(data, mediaType, false, modal);
    shown = { modal, data, mediaType, html, guarded };
    backfillSeasons(data, mediaType);
    if (!switched) return;
    const ratings = await sibling(internal, "fetchRatings")(tmdbIdOf(data), mediaType, data, modal._scope?.signal).catch(() => null);
    if (shown?.data === data && isLive(state, modal) && shown.guarded === guarded) sibling(internal, "placeRatings")(modal, data, mediaType, ratings);
  }
  function dismissModal() {
    if (dismissChildDialog()) return;
    const entry = historyEntryActive;
    close(true);
    if (entry) history.back();
  }
  var DIRECTIONS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  var controlsOf = (modal) => Array.from(modal.querySelectorAll(FOCUSABLE)).filter((element) => element.getClientRects().length > 0);
  function keepTabInside(event, modal) {
    const active = document.activeElement, items = controlsOf(modal), at = items.findIndex((item) => item === active);
    const target = event.shiftKey ? at < 1 && items[items.length - 1] : (at === items.length - 1 || !modal.contains(active)) && items[0];
    if (!target) return;
    event.preventDefault();
    target.focus();
  }
  function trapDirectionalFocus(event, modal) {
    const key = keyOf(event);
    const direction = typeof key === "string" ? DIRECTIONS[key] : void 0;
    if (!direction || !isLive(state, modal)) return;
    if (dialogOpen()) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
    event.preventDefault();
    event.stopPropagation();
    const items = controlsOf(modal);
    if (!items.length) return;
    if (!active || active === modal || !modal.contains(active)) {
      items[0]?.focus();
      return;
    }
    const from = active.getBoundingClientRect();
    const fromX = from.left + from.width / 2;
    const fromY = from.top + from.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const element of items) {
      if (element === active) continue;
      const rect = element.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - fromX;
      const dy = rect.top + rect.height / 2 - fromY;
      const along = direction === "up" ? -dy : direction === "down" ? dy : direction === "left" ? -dx : dx;
      if (along <= 1) continue;
      const across = direction === "up" || direction === "down" ? Math.abs(dx) : Math.abs(dy);
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = element;
      }
    }
    best?.focus();
  }
  function closeCurrentModal() {
    dismissChildDialog(null);
    const closing = state.currentModal;
    if (!closing || closing._isClosing) return;
    closing._isClosing = true;
    closing._scope?.dispose();
    closing.classList.remove("active");
    setTimeout(() => {
      closing.remove();
      if (state.currentModal === closing) state.currentModal = null;
      document.dispatchEvent(new CustomEvent("jellyseerr-more-info-closed"));
    }, EXIT_MS);
  }
  function close(restore) {
    openGeneration++;
    historyEntryActive = false;
    closeCurrentModal();
    if (restore) restoreFocus?.();
    restoreFocus = null;
  }
  moreInfoModal.open = open;
  internal.qrcode = qrcode;
  moreInfoModal.close = () => close(true);
  var onStep = (event) => {
    if (dismissChildDialog()) {
      if (historyEntryActive) history.pushState({ [HISTORY_KEY]: historyToken }, "", location.href);
      return;
    }
    if (!historyEntryActive) return;
    if (dialogOpen()) return;
    const landed = "state" in event ? event.state : null;
    if (isRecord(landed) && landed[HISTORY_KEY] === historyToken) return;
    close(true);
  };
  window.addEventListener("popstate", onStep);
  JE.core?.lifecycle?.register("seerr-more-info").addListener(window, "je:popstate", onStep);
  JE.session?.onUserChange?.("jellyseerr-more-info", () => close(false));
  JE.live?.feature({
    name: "seerr-more-info",
    answers: true,
    words: true,
    documents: ["elsewhere"],
    config: ["JellyseerrEnabled", "JellyseerrEnable4KRequests", "JellyseerrEnable4KTvRequests", "JellyseerrShowQuotaInfo", "ElsewhereUseSeerrRegion", "DEFAULT_REGION", "ColoredRatingsEnabled"],
    // Not under a dialog, a trailer or a QR code over it, nor while a request it sent is on its way.
    busy: () => !!JE.pluginConfig?.JellyseerrEnabled && !!state.currentModal && (dialogOpen() || !!seerrDetailsContext(JE).own.seerrAsked?.length || !!state.currentModal.querySelector(".je-phone, .je-tv-clip")),
    apply: (change) => {
      void follow(change);
    }
  });
  document.addEventListener("viewshow", () => close(false));
  if (internal.checkForUnrequestedSeasons) moreInfoModal.checkForUnrequestedSeasons = internal.checkForUnrequestedSeasons;
})();
})();
//# sourceMappingURL=more-info-modal-init.js.map
