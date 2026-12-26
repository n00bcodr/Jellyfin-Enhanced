// Resolves a test's fixtures the way Playwright Test does: by the names its function destructures, each set up once
// per test (or once per slot when its scope is 'worker'), torn down in reverse, an extended fixture receiving the one it
// overrides.
const cache = new WeakMap();
/** The property names of a function's first, destructured parameter. */
function names(fn) {
  if (cache.has(fn)) return cache.get(fn);
  const source = fn.toString();
  const open = source.indexOf('(');
  let out = [];
  if (open >= 0) {
    const rest = source.slice(open + 1).trimStart();
    if (rest.startsWith('{')) {
      const inner = rest.slice(1, rest.indexOf('}'));
      if (/[{[=]|\.\.\./.test(inner)) throw new Error(`fixture parameters must be plain names: ${source.slice(0, 80)}`);
      out = inner.split(',').map(part => part.split(':')[0].trim()).filter(Boolean);
    } else if (!rest.startsWith(')') && !rest.startsWith('_')) throw new Error(`the first parameter must destructure fixtures: ${source.slice(0, 80)}`);
  }
  cache.set(fn, out);
  return out;
}

const lifetime = () => ({ ready: new Map(), teardown: [] });    // fixture -> value, and how to undo it
/** Runs every teardown, newest first; returns their errors. */
async function end({ ready, teardown }) {
  const errors = [];
  while (teardown.length) { try { await teardown.pop()(); } catch (e) { errors.push(e); } }
  ready.clear();
  return errors;
}

/** `layers`: fixture objects, base first. `worker`: the lifetime of the slot's worker-scoped fixtures. */
function scope(layers, info, worker) {
  const mine = lifetime();
  const isWorker = (name, depth) => { for (; depth >= 0; depth--) { const f = layers[depth][name]; if (Array.isArray(f)) return f[1]?.scope === 'worker'; } return false; };
  const find = (name, below) => {
    for (let depth = below - 1; depth >= 0; depth--) if (Object.hasOwn(layers[depth], name)) return depth;
    throw new Error(`Test has unknown parameter "${name}"`);
  };
  async function value(name, below) {
    const depth = find(name, below);
    let fixture = layers[depth][name];
    if (Array.isArray(fixture)) [fixture] = fixture;
    if (typeof fixture !== 'function') return fixture;
    const { ready, teardown } = isWorker(name, depth) ? worker : mine;
    if (ready.has(fixture)) return ready.get(fixture);
    // Inside its own override a name means the fixture it overrides; every other name means the topmost one.
    const deps = {};
    for (const dep of names(fixture)) deps[dep] = await value(dep, dep === name ? depth : layers.length);
    let provided, finish, failed;
    const got = new Promise((resolve, reject) => { provided = resolve; failed = reject; });
    const release = new Promise(resolve => { finish = resolve; });
    let used = false;
    const done = (async () => fixture(deps, async v => { used = true; provided(v); await release; }, info))();
    done.then(() => { if (!used) failed(new Error(`fixture "${name}" did not call use()`)); }, failed);
    done.catch(() => {});
    const result = await got;
    ready.set(fixture, result);
    teardown.push(async () => { finish(); await done; });
    return result;
  }
  return {
    async args(fn) { const out = {}; for (const name of names(fn)) out[name] = await value(name, layers.length); return out; },
    async auto() { for (const [i, layer] of layers.entries()) for (const [name, f] of Object.entries(layer)) if (Array.isArray(f) && f[1]?.auto) await value(name, i + 1); },
    close: () => end(mine),
  };
}
module.exports = { end, lifetime, scope };
