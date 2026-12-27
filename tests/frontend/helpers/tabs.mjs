/** `BroadcastChannel` for pages that are tabs of one browser: hand the same one to each (`globals`). Delivers in the call, a copy each. */
export function tabsOfOneBrowser() {
  const open = new Set();
  return class {
    constructor(name) { this.name = name; open.add(this); }
    postMessage(data) { for (const tab of [...open]) if (tab !== this && tab.name === this.name) tab.onmessage?.({ data: structuredClone(data) }); }
    close() { open.delete(this); }
    static get open() { return open.size; }
  };
}
