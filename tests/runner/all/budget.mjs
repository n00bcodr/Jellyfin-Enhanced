// Who may use how much of which machine: the one budget of a full run (tests/all.mjs). Every piece of work, a check, a
// test file or a single browser test, asks for its share of the cores of a host before it starts and gives it back when
// it ends, and every long-lived test process asks for the memory it will need. So a suite that ends early leaves its
// cores to the others, and no suite counts the cores for itself.
//
// What takes longest goes first: every ask says how many seconds are left of what it is part of, a check, or a suite's
// whole queue with all its processes at work, so the suites end together. Work is only held back while enough other work
// runs there: a host that is idle takes anything. Memory is divided by `reserve`, each suite's part of it as long as it has
// not ended, so that the first to ask does not get all of it; and what is really free (`spare`) must cover it too.
export class Budget {
  hosts = new Map();
  #waiting = [];
  #order = 0;
  #reserve;

  /** `onShort(ask)` hears of each process that has to wait for memory. */
  constructor(reserve = {}, onShort = () => {}) { this.#reserve = new Map(Object.entries(reserve)); this.#onShort = onShort; }
  #onShort;

  /** To be called now and then: other programs may have given memory back. */
  look() { this.#grant(); }

  /** The suite has ended: its part of the memory is for the others. */
  over(suite) { this.#reserve.delete(suite); this.#grant(); }

  addHost(name, { cores, mb, spare = () => Infinity }) { this.hosts.set(name, { name, cores, mb, spare, cpu: 0, memory: 0, running: 0, held: new Map() }); this.#grant(); }

  /** The host is gone: what waits for it is refused, and what runs there no longer counts. */
  removeHost(name) {
    this.hosts.delete(name);
    const refused = this.#waiting.filter(ask => ask.host === name);
    this.#waiting = this.#waiting.filter(ask => ask.host !== name);
    for (const ask of refused) { ask.state = 'over'; ask.resolve(false); }
  }

  /**
   * Asks for `cpu` cores and `mb` of memory on `host`; `seconds`: see above. `granted` resolves to true when the
   * work may start and to false when `free` was called before that. What needs more memory than there is runs alone.
   */
  ask({ host, cpu = 0, mb = 0, seconds = 0, suite }) {
    const { promise: granted, resolve } = Promise.withResolvers();
    const ask = { host, cpu, mb, seconds, suite, granted, resolve, order: this.#order++, state: 'waiting' };
    ask.free = () => {
      const state = ask.state;
      ask.state = 'over';
      if (state === 'waiting') { this.#waiting.splice(this.#waiting.indexOf(ask), 1); resolve(false); this.#grant(); }
      if (state !== 'running') return;
      const on = this.hosts.get(host);
      if (on === ask.on) { on.cpu -= cpu; on.memory -= mb; if (cpu) on.running--; if (mb) on.held.set(suite, on.held.get(suite) - mb); }
      this.#grant();
    };
    this.#waiting.push(ask);
    if (this.hosts.has(host)) this.#grant(); else ask.free();
    return ask;
  }

  /** What the other suites may still ask for of the memory reserved for them. A check does not wait for it: it gives its memory back within seconds. */
  #kept(on, suite) {
    return !this.#reserve.has(suite) ? 0 : [...this.#reserve].reduce((sum, [name, part]) => name === suite ? sum : sum + Math.max(0, part * on.mb - (on.held.get(name) ?? 0)), 0);
  }

  #grant() {
    this.#waiting.sort((a, b) => b.seconds - a.seconds || a.order - b.order);
    const full = new Set();                 // hosts whose cores wait for the first in line: nothing overtakes it
    for (const ask of [...this.#waiting]) {
      const on = this.hosts.get(ask.host);
      if (ask.cpu && (full.has(on) || (on.running && on.cpu + ask.cpu > on.cores + 0.01))) { full.add(on); continue; }
      if (ask.mb && on.memory && (on.memory + ask.mb + this.#kept(on, ask.suite) > on.mb || on.spare() < ask.mb)) {
        if (!ask.short) { ask.short = true; this.#onShort(ask); }
        continue;
      }
      this.#waiting.splice(this.#waiting.indexOf(ask), 1);
      ask.state = 'running'; ask.on = on;
      on.cpu += ask.cpu; on.memory += ask.mb;
      if (ask.cpu) on.running++;
      if (ask.mb) on.held.set(ask.suite, (on.held.get(ask.suite) ?? 0) + ask.mb);
      ask.resolve(true);
    }
  }
}
