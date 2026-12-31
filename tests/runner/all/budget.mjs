// Who may use how much of which machine: the one budget of a full run (tests/all.mjs). Every piece of work, a check, a
// test file or a single browser test, asks for its share of the cores of a host before it starts and gives it back when
// it ends, and every long-lived test process asks for the memory it will need. So a suite that ends early leaves its
// cores to the others, and no suite counts the cores for itself.
//
// What takes longest goes first: every ask says how many seconds are left of what it is part of, a check, or a suite's
// whole queue with all its processes at work, so the suites end together. Work is only held back while enough other work
// runs there: a host that is idle takes anything. Memory is divided by `reserve`, each suite's part of it as long as it has
// not ended, so that the first to ask does not get all of it; and what is really free (`spare`) must cover it too.
//
// How many cores this machine has for the run changes while other runs use it too (machine.py): `resize`. A piece of work
// that has begun is not stopped, so a run with fewer cores than before only starts nothing until it is down to them.
export class Budget {
  hosts = new Map();
  #waiting = [];
  #order = 0;
  #reserve;
  #onShort;
  #onUse;

  /** `onShort(ask)` hears of each process that has to wait for memory; `onUse()` when the work that runs or waits may be another. */
  constructor(reserve = {}, onShort = () => {}, onUse = () => {}) { this.#reserve = new Map(Object.entries(reserve)); this.#onShort = onShort; this.#onUse = onUse; }

  /** To be called now and then: other programs may have given memory back. */
  look() { this.#grant(); }

  /** The suite has ended: its part of the memory is for the others. */
  over(suite) { this.#reserve.delete(suite); this.#grant(); }

  addHost(name, { cores, mb, spare = () => Infinity }) { this.hosts.set(name, { name, cores, mb, spare, cpu: 0, memory: 0, running: 0, held: new Map() }); this.#grant(); }

  /** The host has more or fewer cores for this run from now on. */
  resize(name, cores) { this.hosts.get(name).cores = cores; this.#grant(); }

  /** The cores that are used on a host, and those that would be if it had enough of them. */
  use(name) {
    const { cpu } = this.hosts.get(name);
    return { use: cpu, want: this.#waiting.reduce((sum, ask) => ask.host === name ? sum + ask.cpu : sum, cpu) };
  }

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
   * `starts`: the work is only the start of one more process, which waits as long as one of the suite's that are there
   * has nothing to work with. `after`: the ask of the piece before this one, which ends with it: a process that has just
   * done something is waiting again before anybody can start another.
   */
  ask({ host, cpu = 0, mb = 0, seconds = 0, starts = false, suite, after }) {
    const { promise: granted, resolve } = Promise.withResolvers();
    const ask = { host, cpu, mb, seconds, starts, suite, granted, resolve, order: this.#order++, state: 'waiting' };
    ask.free = (more = false) => {
      const state = ask.state;
      ask.state = 'over';
      if (state === 'waiting') { this.#waiting.splice(this.#waiting.indexOf(ask), 1); resolve(false); }
      const on = this.hosts.get(host);
      if (state === 'running' && on === ask.on) { on.cpu -= cpu; on.memory -= mb; if (cpu) on.running--; if (mb) on.held.set(suite, on.held.get(suite) - mb); }
      if (state !== 'over' && !more) this.#grant();
    };
    after?.free(true);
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
    const ready = new Set();                // suites that have a process which waits for cores
    for (const ask of this.#waiting) if (ask.cpu && !ask.starts) ready.add(`${ask.host} ${ask.suite}`);
    for (const ask of [...this.#waiting]) {
      if (ask.starts && ready.has(`${ask.host} ${ask.suite}`)) continue;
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
    this.#onUse();
  }
}
