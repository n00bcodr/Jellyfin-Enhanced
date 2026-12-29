// Which files of some folders have changed: a look at all of them, and the moment to look.
import { readdirSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';

export class Tree {
  #root; #folders; #seen; #watchers = new Map(); #tell;

  constructor(root, folders) {
    this.#root = root;
    this.#folders = folders;
    this.#seen = this.#scan();
  }

  /** The files that are new, different or gone since the last look, relative to the root with /. */
  look() {
    const before = this.#seen, now = this.#seen = this.#scan();
    if (this.#tell) this.#attend();
    return [...new Set([...before.files.keys(), ...now.files.keys()])].filter(path => before.files.get(path) !== now.files.get(path));
  }

  /** Calls `tell` whenever something may have changed. A look says what. */
  watch(tell) {
    this.#tell = tell;
    this.#attend();
  }

  close() {
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
  }

  #scan() {
    const files = new Map(), folders = new Set();
    const walk = folder => {
      let entries;
      try { entries = readdirSync(join(this.#root, folder), { withFileTypes: true }); } catch { return; }   // gone while we look
      folders.add(folder);
      for (const entry of entries) {
        const path = `${folder}/${entry.name}`;
        if (entry.isDirectory()) { if (!['bin', 'obj'].includes(entry.name)) walk(path); continue; }
        try { const { mtimeMs, size } = statSync(join(this.#root, path)); files.set(path, `${mtimeMs} ${size}`); } catch { /* gone too */ }
      }
    };
    this.#folders.forEach(walk);
    return { files, folders };
  }

  /** Linux watches single folders, the others whole trees. A folder and not its files, so an editor that puts a new file in the old one's place is seen. */
  #attend() {
    const recursive = process.platform !== 'linux', wanted = recursive ? new Set(this.#folders) : this.#seen.folders;
    for (const [folder, watcher] of this.#watchers) if (!wanted.has(folder)) { watcher.close(); this.#watchers.delete(folder); }
    for (const folder of wanted) {
      if (this.#watchers.has(folder)) continue;
      let watcher;
      try { watcher = watch(join(this.#root, folder), { recursive }, () => this.#tell()); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      watcher.on('error', () => { watcher.close(); this.#watchers.delete(folder); this.#tell(); });
      this.#watchers.set(folder, watcher);
    }
  }
}
