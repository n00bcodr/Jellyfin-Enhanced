import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildClient } from '../../scripts/client-build.mjs';
import { tscRs } from '../../scripts/typecheck-tool.mjs';

// Every mutation is in a fixture; never alter the shared production tree (docs/rewrite/bootstrap-contracts.md).
//
// Starting dotnet and building the whole client are what cost time here, so neither is repeated:
// - one MSBuild process restores the contract tool and compiles it twice, from the real sources and from drifted ones;
//   the compiled tools then run directly, with the arguments of package.json's contracts:check / contracts:generate;
// - one MSBuild process builds and packs the real plugin project over a tree with a stale output, and verifies it over
//   the drifted fixture once that is built again (it waits for a named pipe, not for time);
// - the fixtures' client is the one that ships the contracts (client/entries/contracts.json and client/src/contracts),
//   built by the real builder. That all other client sources still accept the drifted contract is one type check, and
//   that every committed output is current is client:check's job.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const evidence = join(root, 'artifacts/rewrite-contract-build-boundary');
const plugin = 'Jellyfin.Plugin.JellyfinEnhanced';
const toolProject = 'tools/ClientContracts/ClientContracts.csproj';
const bootstrapScript = `${plugin}/js/contracts/bootstrap.js`;
const contracts = ['contracts/bootstrap.schema.json', 'client/src/contracts/generated.ts', 'client/src/contracts/schema.ts'];
mkdirSync(evidence, { recursive: true });
const workspace = mkdtempSync(join(evidence, 'fixture-'));
const fixture = join(workspace, 'checkout');
const stale = join(workspace, 'stale');

function copy(relative, to, from = root) {
  mkdirSync(dirname(join(to, relative)), { recursive: true });
  cpSync(join(from, relative), join(to, relative), { recursive: true,
    filter: source => !['bin', 'obj', 'node_modules'].includes(source.split('/').at(-1)) });
}
let count = 0;
/** Resolves to the output; `expected` is the exit code, or null when the output says what happened. */
function run(command, args, expected = 0, extraEnv = {}, cwd = fixture) {
  const log = join(workspace, `${String(++count).padStart(2, '0')}.log`);
  return new Promise((done, failed) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000,   // a hang guard only
      env: { ...process.env, DOTNET_PROCESSOR_COUNT: '2', DOTNET_TieredPGO: '0', ...extraEnv } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text; });
    child.on('error', failed);
    child.on('close', status => {
      writeFileSync(log, `$ ${command} ${args.join(' ')}\nexit: ${status}\n${output}`);
      try { if (expected !== null) assert.equal(status, expected, `${log}\n${output}`); done(output); } catch (error) { failed(error); }
    });
  });
}
/** The client that ships the contracts, with the real builder and MSBuild target, in `tree`. */
function contractClient(tree) {
  for (const relative of ['scripts/client-build.mjs', 'scripts/typecheck-tool.mjs', 'scripts/client', 'scripts/tag-data.mjs', 'scripts/generate-client-contracts.sh',
    'Directory.Build.targets', 'package.json', 'client/entries/contracts.json', 'client/src/contracts', `${plugin}/JellyfinEnhanced.csproj`]) copy(relative, tree);
  // The production options; only the checker's own lib.*.d.ts are not checked again in every small build.
  const tsconfig = JSON.parse(readFileSync(join(root, 'client/tsconfig.json'), 'utf8'));
  Object.assign(tsconfig.compilerOptions, { skipDefaultLibCheck: true, singleThreaded: true });
  writeFileSync(join(tree, 'client/tsconfig.json'), JSON.stringify(tsconfig));
  for (const output of Object.keys(JSON.parse(readFileSync(join(root, 'client/entries/contracts.json'), 'utf8')))) {
    copy(`${plugin}/${output}`, tree);
    copy(`${plugin}/${output}.map`, tree);
  }
  symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'), 'dir');
}
const makeStale = tree => writeFileSync(join(tree, bootstrapScript), `${readFileSync(join(tree, bootstrapScript), 'utf8')}\n// stale boundary fixture\n`);

// The tool project: its own files and the sources it links (not a second model definition).
const project = readFileSync(join(root, toolProject), 'utf8');
copy('tools/ClientContracts', fixture);
copy(contracts[0], fixture);
for (const match of project.matchAll(/Compile Include="\.\.\/\.\.\/([^"]+)"/g)) copy(match[1], fixture);

// Actual source drift, including naming, nullable and ignore metadata.
const dto = `${plugin}/Transport/BootstrapResponse.cs`;
const drifted = readFileSync(join(root, dto), 'utf8').replace('public sealed class BootstrapResponse\n{',
  `public sealed class BootstrapResponse\n{\n` +
  `    [System.Text.Json.Serialization.JsonPropertyName("boundary_probe")]\n` +
  `    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]\n` +
  `    public string? BoundaryProbe { get; init; }\n` +
  `    [System.Text.Json.Serialization.JsonIgnore]\n` +
  `    public string? HiddenBoundaryProbe { get; init; }\n`);
writeFileSync(join(workspace, 'drifted.cs'), drifted);

/**
 * What `dotnet run` does before it starts the tool (restore, then an incremental Release build), for the real sources
 * and again after the drift. The global property `Round` only makes the second a build of its own; analyzers and source
 * control queries do not change what is compiled.
 */
const tool = (targets, round) => `<MSBuild Projects="checkout/${toolProject}" Targets="${targets}" `
  + `Properties="Configuration=Release;RunAnalyzers=false;EnableSourceControlManagerQueries=false;Round=${round}" />`;
const keepTool = name => `<ItemGroup><${name} Include="checkout/artifacts/client-contracts/bin/ClientContracts/release/**" /></ItemGroup>
  <Copy SourceFiles="@(${name})" DestinationFolder="tool-${name}/%(RecursiveDir)" />`;
writeFileSync(join(workspace, 'tool.proj'), `<Project><Target Name="Tool">
  ${tool('Restore', 0)}
  ${tool('Build', 1)}
  ${keepTool('real')}
  <Copy SourceFiles="drifted.cs" DestinationFiles="checkout/${dto}" />
  <Touch Files="checkout/${dto}" />
  ${tool('Build', 2)}
  ${keepTool('drifted')}
</Target></Project>\n`);
const compiled = run('dotnet', ['msbuild', 'tool.proj', '-t:Tool', '-nologo', '-v:minimal'], 0, {}, workspace);
compiled.catch(() => {});   // reported by the tests, which await it

const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
const runTool = `dotnet run --project ${toolProject} --configuration Release -- `;
/** Runs `npm run contracts:<mode>` in `cwd` with a tool compiled above: the script's own arguments. */
async function contractsScript(mode, name, expected = 0, cwd = fixture) {
  const script = scripts[`contracts:${mode}`];
  assert.ok(script.startsWith(runTool), script);
  return run('dotnet', [join(workspace, `tool-${name}`, 'ClientContracts.dll'), ...script.slice(runTool.length).split(' ')], expected, {}, cwd);
}

test('the committed contracts are current (contracts:check on this checkout)', async () => {
  await compiled;
  await contractsScript('check', 'real', 0, root);
});

test('contract generation recovers independently while real client/build/pack guards remain enforced', async () => {
  assert.doesNotMatch(project, /ProjectReference/);
  assert.match(drifted, /BoundaryProbe/);

  // Use the real plugin project and root target. Build and pack both reject stale outputs before any loadable plugin is
  // compiled or packaged. This tree is current (the committed script is what the builder makes) but for one comment.
  contractClient(stale);
  await buildClient({ root: stale });
  assert.deepEqual(readFileSync(join(stale, bootstrapScript)), readFileSync(join(root, bootstrapScript)));
  makeStale(stale);
  const rebuiltPipe = join(workspace, 'rebuilt.pipe');
  assert.equal(spawnSync('mkfifo', [rebuiltPipe]).status, 0);
  // Open for reading too, so that neither this nor the write waits for MSBuild, which may have died before it reads.
  const rebuiltSignal = openSync(rebuiltPipe, 'r+');
  const invocations = [
    ['build', 'stale', 'Build', 'Configuration=Release'],            // dotnet build --no-restore -c Release
    ['pack', 'stale', 'Pack', 'Configuration=Release;_IsPacking=true'],   // dotnet pack --no-restore -c Release
    ['rebuilt', 'checkout', 'VerifyJellyfinEnhancedClient', ''],
  ];
  writeFileSync(join(workspace, 'plugin.proj'), `<Project><Target Name="Plugin">${invocations.map(([name, tree, target, properties]) => `
  ${name === 'rebuilt' ? '<Exec Command="read -r _ &lt; rebuilt.pipe" Timeout="300000" />' : ''}
  <Message Importance="high" Text="== ${name}" />
  <MSBuild Projects="${tree}/${plugin}/JellyfinEnhanced.csproj" Targets="${target}" Properties="${properties}" ContinueOnError="WarnAndContinue" />
  <Message Importance="high" Text="== ${name} succeeded: $(MSBuildLastTaskResult)" />`).join('')}
</Target></Project>\n`);
  const guards = run('dotnet', ['msbuild', 'plugin.proj', '-t:Plugin', '-nologo', '-v:minimal'], null, { NODE_COMPILE_CACHE: join(workspace, 'node-cache') }, workspace);
  const guardsEnded = guards.then(() => {}, () => {});   // the result is awaited below
  let rebuilt = false;
  try {
    const bytes = () => contracts.map(path => readFileSync(join(fixture, path), 'utf8'));
    contractClient(fixture);
    const initial = bytes();
    await compiled;
    await contractsScript('check', 'real');
    await contractsScript('generate', 'real');
    assert.deepEqual(bytes(), initial, 'tool-only compilation must preserve existing contract bytes');

    writeFileSync(join(fixture, contracts[0]), '{ broken schema');
    writeFileSync(join(fixture, contracts[1]), 'this is broken TypeScript !!!');
    writeFileSync(join(fixture, contracts[2]), 'this is also broken TypeScript !!!');
    const broken = bytes();
    assert.match(await contractsScript('check', 'drifted', 1), /Stale contract:/);
    assert.deepEqual(bytes(), broken, 'check must not repair stale files');
    await assert.rejects(buildClient({ root: fixture, check: true }), /client\/src\/contracts\/(generated|schema)\.ts\(\d+,\d+\): error TS/);
    await contractsScript('generate', 'drifted');
    const regenerated = bytes();
    const schema = JSON.parse(regenerated[0]).$defs.BootstrapResponse;
    assert.deepEqual(schema.properties.boundary_probe, { anyOf: [{ type: 'string' }, { type: 'null' }] });
    assert.ok(!schema.required.includes('boundary_probe'));
    assert.ok(!('HiddenBoundaryProbe' in schema.properties));
    assert.match(regenerated[1], /"boundary_probe"\?: string \| null;/);
    await contractsScript('generate', 'drifted');
    assert.deepEqual(bytes(), regenerated, 'generation must be byte deterministic');
    await contractsScript('check', 'drifted');
    await assert.rejects(buildClient({ root: fixture, check: true }), /Stale or missing generated client artifacts[\s\S]*js\/contracts\/bootstrap\.js/);
    // The command people run, `npm run client:build`, as package.json spells it; every other build here calls the builder.
    const [node, ...clientBuild] = scripts['client:build'].split(' ');
    assert.equal(node, 'node');
    assert.match(await run(process.execPath, clientBuild), /^Client: \d+ TypeScript sources checked; 1 mapped browser entries/);
    assert.equal((await buildClient({ root: fixture, check: true })).changed, 0);
    makeStale(fixture);
    await buildClient({ root: fixture });
    rebuilt = true;
  } finally {
    // Releases the MSBuild process: to verify the rebuilt fixture, or (after a failure) just to end.
    writeSync(rebuiltSignal, '\n');
    const closed = guardsEnded.then(() => closeSync(rebuiltSignal));
    if (!rebuilt) await closed;
  }

  await Promise.all([guards.then(checkGuards), checkWholeClient(), checkWrapper()]);
  for (const tree of [fixture, stale]) {
    assert.ok(!readdirSync(tree, { recursive: true }).some(file => /(?:^|\/)Jellyfin\.Plugin\.JellyfinEnhanced\.(?:dll|\d[^/]*\.nupkg)$/.test(file)),
      'neither the generator nor a rejected build may emit a plugin assembly');
  }
  // The logs and both trees stay as evidence; the copies of the tool are 20 MB each.
  for (const bulky of ['tool-real', 'tool-drifted', 'node-cache', 'checkout/artifacts']) rmSync(join(workspace, bulky), { recursive: true, force: true });
  console.log(`Boundary evidence: ${workspace}`);
});

function checkGuards(log) {
  const section = name => log.slice(log.indexOf(`== ${name}\n`), log.indexOf('\n', log.indexOf(`== ${name} succeeded:`)));
  for (const name of ['build', 'pack']) {
    assert.match(section(name), new RegExp(`== ${name} succeeded: false$`), log);
    assert.match(section(name), /Frontend verification failed/);
    assert.match(section(name), /Stale or missing generated client artifacts[^\n]*\n[^\n]*js\/contracts\/bootstrap\.js\n/);
  }
  assert.match(section('rebuilt'), /Client: \d+ TypeScript sources checked; 1 mapped browser entries[\s\S]*== rebuilt succeeded: true$/, log);
}

/** Every other client source type-checks against the drifted contract too. */
async function checkWholeClient() {
  const whole = mkdtempSync(join(tmpdir(), 'je-boundary-client-'));
  try {
    for (const path of ['client/tsconfig.json', 'client/src']) copy(path, whole);
    for (const path of contracts.slice(1)) copy(path, whole, fixture);
    await run(tscRs(), ['-p', join(whole, 'client/tsconfig.json'), '--pretty', 'false', '--skipDefaultLibCheck', '--checkers', '2'], 0, {}, whole);
  } finally { rmSync(whole, { recursive: true, force: true }); }
}

/**
 * Wrapper portability: override path and sibling default both work. The npm scripts deliberately do not acquire a
 * nested lock inside the combined verifier. `dotnet` is a stand-in that requires the wrapper's own `dotnet run` and the
 * held lock, then runs the tool compiled above.
 */
async function checkWrapper() {
  const bin = join(workspace, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'dotnet'), `#!/usr/bin/env bash
set -eu
[ "$1 $2 $3 $4 $5 $6" = "run --project $WRAPPER_ROOT/${toolProject} --configuration Release --" ] || { echo "unexpected: dotnet $*" >&2; exit 90; }
if flock --nonblock "$WRAPPER_LOCK" true; then echo "the validation lock is not held" >&2; exit 91; fi
exec "$WRAPPER_DOTNET" "$WRAPPER_TOOL" "\${@:7}"
`);
  chmodSync(join(bin, 'dotnet'), 0o755);
  const dotnet = process.env.PATH.split(delimiter).map(dir => join(dir, 'dotnet')).find(existsSync);
  const wrapper = (JE_VALIDATION_LOCK, lock) => run('bash', ['scripts/generate-client-contracts.sh', '--check'], 0, { JE_VALIDATION_LOCK,
    PATH: `${bin}${delimiter}${process.env.PATH}`, WRAPPER_ROOT: fixture, WRAPPER_LOCK: lock, WRAPPER_DOTNET: dotnet, WRAPPER_TOOL: join(workspace, 'tool-drifted/ClientContracts.dll') });
  const customLock = join(workspace, 'custom-validation.lock');
  const siblingLock = join(workspace, 'je-v12-validation.lock');
  await Promise.all([wrapper(customLock, customLock), wrapper('', siblingLock)]);
  assert.ok(existsSync(customLock));
  assert.ok(existsSync(siblingLock));
}
