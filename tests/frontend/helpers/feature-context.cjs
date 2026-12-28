// canopy K1: the shared featureContext (client/src/host/context.ts publishFeatureContext), compiled from source once
// per process (and cached on disk across workers keyed by input content hashes). In production core/ui-kit.js publishes
// it on JE.core before any feature script runs. Tests that load feature scripts without that provider (the jsdom
// harness, Playwright specs with their own JE fixture) evaluate this script after setting window.JellyfinEnhanced: it
// publishes the same function on JE.core (creating JE.core if absent).
// CommonJS so both the ESM jsdom helpers and the CommonJS Playwright specs can use it.
const { createHash } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve, sep } = require('node:path');

const root = resolve(__dirname, '../../..');
const CACHE_FILE = join(root, 'node_modules/.cache/je-test-feature-context.json');
const BUILD_OPTIONS = { bundle: true, write: false, format: 'iife', target: 'es2020', logLevel: 'silent' };
const TSCONFIG_FILES = ['client/tsconfig.json', 'tsconfig.json'];

// canopy K1b: client/shared-modules.json. Each listed module ships in one component script (its provider), which
// publishes it on JE.core.sharedModules; later scripts read that copy. Tests that load a consumer without its provider
// get the same module, compiled from source (the whole module, as the provider ships it), published the same way.
const manifestText = readFileSync(resolve(root, 'client/shared-modules.json'), 'utf8');
const sharedManifest = JSON.parse(manifestText).modules;
/** [{ id, source, provider }] with provider relative to js/, as harness.load() paths are. */
const sharedModules = Object.entries(sharedManifest).map(([source, provider]) => ({
  id: source.slice('client/src/'.length, -'.ts'.length), source, provider: provider.slice('js/'.length),
}));

const sha256 = data => createHash('sha256').update(data).digest('hex');
const esbuildVersion = () => require('esbuild/package.json').version;
const readTsconfigHashes = () => Object.fromEntries(TSCONFIG_FILES.map(file => {
  const abs = resolve(root, file);
  return [file, existsSync(abs) ? sha256(readFileSync(abs)) : null];
}));
const currentConfigKey = () => sha256(JSON.stringify({
  esbuildVersion: esbuildVersion(),
  manifestHash: sha256(manifestText),
  buildOptions: BUILD_OPTIONS,
  tsconfigs: readTsconfigHashes(),
  helperHash: sha256(readFileSync(__filename)),
}));
let cachedBundle = null;

function readDiskCache(configKey) {
  try {
    const data = JSON.parse(readFileSync(CACHE_FILE, 'utf8'));
    if (data.configKey !== configKey) return null;
    if (typeof data.featureContext !== 'string' || typeof data.allShared !== 'string' || !data.byId || !data.inputs) return null;
    for (const [file, hash] of Object.entries(data.inputs)) {
      if (sha256(readFileSync(resolve(root, file))) !== hash) return null;
    }
    return data;
  } catch {
    return null;
  }
}

function writeDiskCache(data) {
  if (!existsSync(join(root, 'node_modules'))) return;
  const tmp = `${CACHE_FILE}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    mkdirSync(dirname(CACHE_FILE), { recursive: true });
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, CACHE_FILE);
  } catch {
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
  }
}

function loadBundle() {
  if (cachedBundle) return cachedBundle;
  const configKey = currentConfigKey();
  const fromDisk = readDiskCache(configKey);
  if (fromDisk) return (cachedBundle = fromDisk);

  const { buildSync } = require('esbuild');
  const stage = realpathSync(mkdtempSync(join(tmpdir(), 'je-test-ctx-')));
  try {
    const contextImport = JSON.stringify(resolve(root, 'client/src/host/context'));
    const entryPoints = {};
    const writeEntry = (name, code) => {
      const file = join(stage, `${name}.ts`);
      writeFileSync(file, code);
      entryPoints[name] = file;
    };
    writeEntry('feature-context',
      `import { publishFeatureContext } from ${contextImport};\n`
      + `const je = (window as { JellyfinEnhanced?: { core?: object } }).JellyfinEnhanced;\n`
      + `if (je) publishFeatureContext(je.core ??= {});\n`);
    writeEntry('all-shared',
      `import { publishSharedModules } from ${contextImport};\n`
      + sharedModules.map((module, i) => `import * as shared${i} from ${JSON.stringify(resolve(root, module.source))};\n`).join('')
      + `publishSharedModules({ ${sharedModules.map((module, i) => `${JSON.stringify(module.id)}: shared${i}`).join(', ')} });\n`);
    for (let i = 0; i < sharedModules.length; i++) {
      const module = sharedModules[i];
      writeEntry(`m${i}`,
        `import { publishSharedModules } from ${contextImport};\n`
        + `import * as shared0 from ${JSON.stringify(resolve(root, module.source))};\n`
        + `publishSharedModules({ ${JSON.stringify(module.id)}: shared0 });\n`);
    }
    const result = buildSync({
      absWorkingDir: root, entryPoints, outdir: join(stage, 'out'),
      ...BUILD_OPTIONS, metafile: true,
    });
    const outDir = join(stage, 'out');
    const byOut = new Map(result.outputFiles.map(file => [file.path.slice(outDir.length + 1), file.text]));
    const byId = {};
    for (let i = 0; i < sharedModules.length; i++) byId[sharedModules[i].id] = byOut.get(`m${i}.js`);
    const inputs = {};
    for (const input of Object.keys(result.metafile.inputs)) {
      const abs = resolve(root, input);
      if (abs.startsWith(stage + sep)) continue;
      inputs[input] = sha256(readFileSync(abs));
    }
    const built = {
      configKey,
      inputs,
      featureContext: byOut.get('feature-context.js'),
      allShared: byOut.get('all-shared.js'),
      byId,
    };
    writeDiskCache(built);
    return (cachedBundle = built);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** The installer script's source text. */
function featureContextInstaller() {
  return loadBundle().featureContext;
}

const installers = new Map();

/** The installer script for these shared modules: each module's namespace, published on JE.core.sharedModules. */
function sharedModulesInstaller(modules = sharedModules) {
  const bundle = loadBundle();
  if (modules === sharedModules) return bundle.allShared;
  if (modules.length === 1 && Object.hasOwn(bundle.byId, modules[0].id)) return bundle.byId[modules[0].id];
  if (modules.every(module => Object.hasOwn(bundle.byId, module.id))) {
    const key = modules.map(module => module.id).join('\n');
    if (!installers.has(key)) installers.set(key, modules.map(module => bundle.byId[module.id]).join('\n'));
    return installers.get(key);
  }
  const key = modules.map(module => module.id).join('\n');
  if (!installers.has(key)) {
    const { buildSync } = require('esbuild');
    installers.set(key, buildSync({
      absWorkingDir: root, ...BUILD_OPTIONS,
      stdin: {
        resolveDir: root, sourcefile: 'je-test-shared-modules.ts', loader: 'ts',
        contents: "import { publishSharedModules } from './client/src/host/context';\n"
          + modules.map((module, i) => `import * as shared${i} from './${module.source}';\n`).join('')
          + `publishSharedModules({ ${modules.map((module, i) => `${JSON.stringify(module.id)}: shared${i}`).join(', ')} });\n`,
      },
    }).outputFiles[0].text);
  }
  return installers.get(key);
}

// Feature modules (and shared feature hosts) carry the featureContext delegate, whose error names the slot.
const read = new Map();
/** The shared modules whose ids appear in a script's source: looked up once per source. */
function modulesNamedIn(source) {
  if (!read.has(source)) read.set(source, sharedModules.filter(module => source.includes(JSON.stringify(module.id))));
  return read.get(source);
}
const usesFeatureContext = code => code.includes('JE.core.featureContext is missing');

/**
 * Before running the component script js/`path` (its `source`) in a realm, publish there what its providers publish in
 * production and is not there yet: the shared modules its stubs read (their ids appear in `source`; a provider publishes
 * its own) and featureContext, if the script or one of those modules needs it. `run(code)` evaluates in that realm
 * (jsdom window.eval, vm.runInContext). When `window` is provided, its bridge is inspected directly instead of running
 * four vm probes on every load.
 * Fixtures may reuse one JE.core object across test realms; a module another realm published reads that realm's
 * window, so such copies are dropped first (in production there is one realm).
 */
function provideSharedRuntime(run, source, path, { featureContext = true, shared = true } = {}, window = null) {
  let registry, hasFeatureContext;
  if (window) {
    const je = window.JellyfinEnhanced;
    if (typeof je !== 'object' || je === null) return;
    const own = window.Object.prototype;
    registry = je.core && je.core.sharedModules;
    if (registry) for (const id of Object.keys(registry)) if (Object.getPrototypeOf(registry[id]) !== own) delete registry[id];
    hasFeatureContext = () => typeof (je.core && je.core.featureContext) === 'function';
  } else {
    if (!run('typeof window.JellyfinEnhanced === "object" && window.JellyfinEnhanced !== null')) return;
    const own = run('Object.getPrototypeOf({})');
    registry = run('window.JellyfinEnhanced.core && window.JellyfinEnhanced.core.sharedModules');
    if (registry) for (const id of Object.keys(registry)) if (Object.getPrototypeOf(registry[id]) !== own) delete registry[id];
    hasFeatureContext = () => run('typeof (window.JellyfinEnhanced.core && window.JellyfinEnhanced.core.featureContext) === "function"');
  }
  const missing = shared ? modulesNamedIn(source).filter(module => module.provider !== path && !registry?.[module.id]) : [];
  const missingInstallers = missing.map(module => sharedModulesInstaller([module]));
  if (featureContext && (usesFeatureContext(source) || missingInstallers.some(usesFeatureContext)) && !hasFeatureContext()) {
    run(featureContextInstaller());
  }
  for (const installer of missingInstallers) run(installer);
}

/**
 * Playwright: publish featureContext and every shared module in `page` (after the spec has set
 * window.JellyfinEnhanced, before its feature scripts). A provider the spec also loads keeps these copies.
 */
async function provideFeatureContext(page) {
  await page.addScriptTag({ content: featureContextInstaller() });
  await page.addScriptTag({ content: sharedModulesInstaller() });
}

module.exports = { featureContextInstaller, provideFeatureContext, provideSharedRuntime, sharedModules, sharedModulesInstaller };
