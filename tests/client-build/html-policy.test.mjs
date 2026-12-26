// What the builder admits and refuses in typed HTML pages: template markup, marker placement, manifests, paths, embedding.
// (html-build.test.mjs covers the pages it builds.)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { buildClient, discoverHtmlEntries, repositoryRoot } from '../../scripts/client-build.mjs';
import { defaultTemplate, fixture, outputPath, plugin, scriptTexts } from './helpers/html-fixture.mjs';
import { runScript as runCommand } from './helpers/run-script.mjs';

/** Hashes every file in a tree, for proving that a mode changed nothing at all. */
function snapshot(root) {
  const files = {};
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else files[relative(root, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  visit(root);
  return files;
}

test('stale templates, dependencies, outputs and provenance fail check without any write, then recover', async t => {
  const f = fixture(t, { source: 'import { value } from "./dependency";\ndocument.title = value;\n' });
  f.put('client/src/dependency.ts', 'export const value: string = "one";\n');
  f.put(`${plugin}/js/legacy.js`, '// legacy\n');
  await assert.rejects(buildClient({ root: f.root, check: true }), /Stale or missing[\s\S]*Page\.html/);
  assert.equal(existsSync(f.output), false, 'a missing page is reported, not generated');
  await buildClient({ root: f.root });
  assert.equal((await buildClient({ root: f.root, check: true })).changed, 0);
  const good = snapshot(f.root);
  const page = f.read();
  const ledger = readFileSync(join(f.root, 'client/generated-manifest.json'), 'utf8');

  const stale = async (mutate, expected) => {
    mutate();
    const changed = snapshot(f.root);
    await assert.rejects(buildClient({ root: f.root, check: true }), expected);
    assert.deepEqual(snapshot(f.root), changed, 'check mode writes nothing');
  };
  await stale(() => f.template(`${defaultTemplate}<p>new</p>\n`), /Page\.html/);
  await buildClient({ root: f.root });
  assert.notEqual(f.read(), page);
  f.template(defaultTemplate);
  await buildClient({ root: f.root });
  assert.deepEqual(snapshot(f.root), good, 'restoring sources restores every byte');

  await stale(() => f.put('client/src/dependency.ts', 'export const value: string = "two";\n'), /Page\.html/);
  await buildClient({ root: f.root });
  assert.match(scriptTexts(f.read())[0], /"two"/);
  f.put('client/src/dependency.ts', 'export const value: string = "one";\n');
  await buildClient({ root: f.root });

  // A comment changes no code, but the embedded TypeScript and provenance must not go stale.
  await stale(() => f.put('client/src/dependency.ts', '// note\nexport const value: string = "one";\n'), /Page\.html/);
  f.put('client/src/dependency.ts', 'export const value: string = "one";\n');

  await stale(() => writeFileSync(f.output, page.replace('</script>', '</script><script>alert(1)</script>')), /Page\.html/);
  await stale(() => rmSync(f.output), /Page\.html/);
  await stale(() => writeFileSync(f.output, ''), /Page\.html/);
  writeFileSync(f.output, page);
  await stale(() => writeFileSync(join(f.root, 'client/generated-manifest.json'), ledger.replace(/"templateSha256": "[0-9a-f]{6}/, '"templateSha256": "000000')), /generated-manifest/);
  await stale(() => rmSync(join(f.root, 'client/generated-manifest.json')), /generated-manifest/);
  await buildClient({ root: f.root });
  assert.deepEqual(snapshot(f.root), good);
  await stale(() => rmSync(join(f.root, 'client/src/dependency.ts')), /dependency|resolve/);
  f.put('client/src/dependency.ts', 'export const value: string = "one";\n');
  await stale(() => rmSync(join(f.root, 'client/html/pages/page.html')), /missing HTML template/);
  f.template(defaultTemplate);
  await buildClient({ root: f.root, check: true });
  assert.equal(readFileSync(join(f.root, plugin, 'js/legacy.js'), 'utf8'), '// legacy\n');
});

test('a retired page fails as an orphan until its output is explicitly removed', async t => {
  const f = fixture(t);
  await buildClient({ root: f.root });
  rmSync(join(f.root, 'client/html'), { recursive: true });
  rmSync(join(f.root, 'client/html-entries'), { recursive: true });
  await assert.rejects(buildClient({ root: f.root, check: true }), /Orphan generated/);
  await assert.rejects(buildClient({ root: f.root }), /Orphan generated/);
  rmSync(f.output);
  await assert.rejects(buildClient({ root: f.root }), /Orphan generated[^]*client\/html-maps\/PluginPages\/Page\.html\.main\.js\.map/);
  rmSync(join(f.root, 'client/html-maps'), { recursive: true });
  await buildClient({ root: f.root });
  assert.equal('html' in f.ledger(), false);
});

test('the builder takes no validation lock, so it runs inside verify:rewrite', async t => {
  const f = fixture(t);
  await buildClient({ root: f.root });
  const hasFlock = spawnSync('flock', ['--version']).status === 0;
  assert.ok(hasFlock, 'flock is a documented prerequisite');
  cpSync(join(repositoryRoot, 'scripts'), join(f.root, 'scripts'), { recursive: true, filter: source => !source.includes('__pycache__') });
  symlinkSync(join(repositoryRoot, 'node_modules'), join(f.root, 'node_modules'), 'dir');
  const lock = join(f.root, 'validation.lock');
  const clientLock = join(f.root, 'client.lock');
  writeFileSync(lock, '');
  writeFileSync(clientLock, '');
  const held = spawnSync('flock', [lock, 'flock', clientLock, process.execPath, 'scripts/client-build.mjs', '--check'], {
    cwd: f.root,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, JE_VALIDATION_LOCK: lock },
  });
  assert.equal(held.status, 0, held.stdout + held.stderr);
  f.template(`${defaultTemplate}<p>new</p>\n`);
  const stale = await runCommand(join(f.root, 'scripts/client-build.mjs'), ['--check']);
  assert.equal(stale.status, 1, 'the exit code is what stops MSBuild');
  assert.match(stale.stderr, /Stale or missing[\s\S]*Page\.html/);
  for (const file of ['scripts/client-build.mjs', 'scripts/client/html-entries.mjs']) {
    assert.doesNotMatch(readFileSync(join(repositoryRoot, file), 'utf8'), /flock|child_process|je-v12/);
  }
  // The one process the builder starts is the type checker (scripts/typecheck-tool.mjs), which takes no lock either.
  assert.doesNotMatch(readFileSync(join(repositoryRoot, 'scripts/typecheck-tool.mjs'), 'utf8'), /flock|je-v12/);
});

const rejectedMarkers = [
  ['missing', '<p>no marker</p>', /missing marker/],
  ['empty template', '', /missing marker/],
  ['duplicate', '<!-- JE_TYPED_SCRIPT:main --><!-- JE_TYPED_SCRIPT:main -->', /duplicate marker main/],
  ['unmapped', '<!-- JE_TYPED_SCRIPT:main --><!-- JE_TYPED_SCRIPT:extra -->', /unmapped marker extra/],
  ['no spaces', '<!--JE_TYPED_SCRIPT:main-->', /malformed typed script marker/],
  ['extra space', '<!--  JE_TYPED_SCRIPT:main -->', /malformed typed script marker/],
  ['lowercase keyword', '<!-- je_typed_script:main -->', /malformed typed script marker/],
  ['uppercase name', '<!-- JE_TYPED_SCRIPT:Main -->', /malformed typed script marker/],
  ['bare mention', '<p>JE_TYPED_SCRIPT</p><!-- JE_TYPED_SCRIPT:main -->', /malformed typed script marker/],
  ['attribute', '<div title="<!-- JE_TYPED_SCRIPT:main -->"></div>', /not a markup comment/],
  ['textarea', '<textarea><!-- JE_TYPED_SCRIPT:main --></textarea>', /not a markup comment/],
  ['style', '<style><!-- JE_TYPED_SCRIPT:main --></style>', /not a markup comment/],
  ['title', '<title><!-- JE_TYPED_SCRIPT:main --></title>', /not a markup comment/],
  ['xmp', '<xmp><!-- JE_TYPED_SCRIPT:main --></xmp>', /not a markup comment/],
  ['iframe body', '<iframe><!-- JE_TYPED_SCRIPT:main --></iframe>', /not a markup comment/],
  ['template', '<template><!-- JE_TYPED_SCRIPT:main --></template>', /not a markup comment/],
  ['nested comment', '<!-- outer <!-- JE_TYPED_SCRIPT:main --> -->', /not a markup comment|rewrites/],
  ['after plaintext', '<plaintext><!-- JE_TYPED_SCRIPT:main -->', /not a markup comment/],
  ['frameset position', '<!DOCTYPE html><html><frameset><!-- JE_TYPED_SCRIPT:main --></frameset></html>', /<frameset> is not allowed|parsed scripts/],
  ['outside the Jellyfin page', '<div data-role="page"></div><!-- JE_TYPED_SCRIPT:main -->', /outside div\[data-role="page"\]/],
  ['before the Jellyfin page', '<!-- JE_TYPED_SCRIPT:main --><div data-role="page"></div>', /outside div\[data-role="page"\]/],
  ['outside the first page', '<div data-role="page"></div><div data-role="page"><!-- JE_TYPED_SCRIPT:main --></div>', /outside div\[data-role="page"\]/],
  ['end tag comment follows', '<!-- JE_TYPED_SCRIPT:main -->-->', /rewrites/],
  ['start comment precedes', '<!--<!-- JE_TYPED_SCRIPT:main -->', /not a markup comment|comments must not/],
];

for (const [name, template, message] of rejectedMarkers) {
  test(`rejects marker placement: ${name}`, async t => {
    const f = fixture(t, { template });
    await assert.rejects(buildClient({ root: f.root }), message);
    assert.equal(existsSync(f.output), false);
  });
}

test('rejects template bytes that cannot round-trip', async t => {
  for (const [bytes, message] of [
    [Buffer.from([0x3c, 0x70, 0x3e, 0xff]), /not valid UTF-8/],
    [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<!-- JE_TYPED_SCRIPT:main -->')]), /byte order mark/],
    [Buffer.from('<!-- JE_TYPED_SCRIPT:main -->\0'), /NUL/],
  ]) {
    const f = fixture(t);
    f.template(bytes);
    await assert.rejects(discoverHtmlEntries(f.root), message);
  }
});

const page = (template = 'client/html/pages/page.html', scripts = { main: 'client/src/page.ts' }) => ({ template, scripts });
const rejectedManifests = [
  ['invalid JSON', '{', /Invalid HTML manifest/],
  ['array', '[]', /Invalid HTML manifest/],
  ['null', 'null', /Invalid HTML manifest/],
  ['empty object', '{}', /Invalid HTML manifest/],
  ['string page', { [outputPath]: 'client/html/pages/page.html' }, /must be \{ template, scripts \}/],
  ['array page', { [outputPath]: [] }, /must be \{ template, scripts \}/],
  ['unknown page key', { [outputPath]: { ...page(), attributes: { nonce: 'x' } } }, /exactly template and scripts/],
  ['missing scripts', { [outputPath]: { template: 'client/html/pages/page.html' } }, /exactly template and scripts/],
  ['empty scripts', { [outputPath]: page(undefined, {}) }, /non-empty marker-to-source/],
  ['array scripts', { [outputPath]: page(undefined, ['client/src/page.ts']) }, /non-empty marker-to-source/],
  ['non-string source', { [outputPath]: page(undefined, { main: 3 }) }, /relative/],
  ['non-string template', { [outputPath]: { template: 3, scripts: { main: 'client/src/page.ts' } } }, /relative/],
  ['bad marker name', { [outputPath]: page(undefined, { 'Main Script': 'client/src/page.ts' }) }, /invalid marker name/],
  ['proto marker name', '{"PluginPages/Page.html":{"template":"client/html/pages/page.html","scripts":{"__proto__":"client/src/page.ts"}}}', /invalid marker name/],
  ['duplicate output key', '{"PluginPages/Page.html":{"template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts"}},"PluginPages/Page.html":{"template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts"}}}', /Duplicate key/],
  ['escaped duplicate output key', '{"PluginPages/Page.html":{"template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts"}},"PluginPages/\\u0050age.html":{"template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts"}}}', /Duplicate key/],
  ['duplicate script key', '{"PluginPages/Page.html":{"template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts","main":"client/src/page.ts"}}}', /Duplicate key/],
  ['duplicate page property', '{"PluginPages/Page.html":{"template":"client/html/pages/page.html","template":"client/html/pages/page.html","scripts":{"main":"client/src/page.ts"}}}', /Duplicate key/],
  ['output traversal', { '../escape.html': page() }, /relative/],
  ['output absolute', { '/tmp/escape.html': page() }, /relative/],
  ['output alias', { 'PluginPages/../Page.html': page() }, /relative/],
  ['output double slash', { 'PluginPages//Page.html': page() }, /relative/],
  ['output backslash', { 'PluginPages\\Page.html': page() }, /relative/],
  ['output drive', { 'C:/Page.html': page() }, /relative/],
  ['output suffix', { 'PluginPages/Page.htm': page() }, /relative/],
  ['output hyphen directory', { 'Plugin-Pages/Page.html': page() }, /cannot round-trip/],
  ['output culture suffix', { 'PluginPages/Page.en.html': page() }, /cannot round-trip/],
  ['output culture region suffix', { 'PluginPages/Page.zh-Hans.html': page() }, /cannot round-trip/],
  ['output numeric directory', { '1Pages/Page.html': page() }, /cannot round-trip/],
  ['output uppercase extension', { 'PluginPages/Page.HTML': page() }, /relative/],
  ['template traversal', { [outputPath]: page('client/html/../page.html') }, /relative/],
  ['template absolute', { [outputPath]: page('/tmp/page.html') }, /relative/],
  ['template outside directory', { [outputPath]: page('client/src/page.html') }, /must be under client\/html/],
  ['template prefix lookalike', { [outputPath]: page('client/html-other/page.html') }, /must be under client\/html/],
  ['template missing', { [outputPath]: page('client/html/pages/absent.html') }, /missing HTML template/],
  ['template extension', { [outputPath]: page('client/html/pages/page.txt') }, /relative/],
  ['source traversal', { [outputPath]: page(undefined, { main: 'client/src/../page.ts' }) }, /relative/],
  ['source outside client/src', { [outputPath]: page(undefined, { main: 'scripts/page.ts' }) }, /executable/],
  ['source declaration', { [outputPath]: page(undefined, { main: 'client/src/types.d.ts' }) }, /executable/],
  ['source javascript', { [outputPath]: page(undefined, { main: 'client/src/page.js' }) }, /relative/],
  ['source missing', { [outputPath]: page(undefined, { main: 'client/src/absent.ts' }) }, /missing TypeScript entry/],
  ['not embedded', { 'PluginPages/Unlisted.html': page() }, /not an unconditional EmbeddedResource/],
];

for (const [name, value, message] of rejectedManifests) {
  test(`rejects HTML manifest: ${name}`, async t => {
    const f = fixture(t);
    f.manifest(value);
    await assert.rejects(discoverHtmlEntries(f.root), message);
  });
}

test('schema and builder agree on path and marker shapes', () => {
  const schema = JSON.parse(readFileSync(join(repositoryRoot, 'client/html-entry-manifest.schema.json'), 'utf8'));
  const output = new RegExp(schema.propertyNames.pattern);
  const { template, scripts } = schema.additionalProperties.properties;
  assert.deepEqual(schema.additionalProperties.required.sort(), ['scripts', 'template']);
  assert.equal(schema.additionalProperties.additionalProperties, false);
  for (const value of ['PluginPages/CalendarPage.html', 'Configuration/configPage.html']) assert.ok(output.test(value), value);
  for (const value of ['Plugin-Pages/Page.html', 'PluginPages/Page.en.html', '../Page.html', 'PluginPages/Page.js']) assert.equal(output.test(value), false, value);
  assert.ok(new RegExp(template.pattern).test('client/html/admin-config/configPage.html'));
  assert.equal(new RegExp(template.pattern).test('client/src/page.html'), false);
  assert.ok(new RegExp(scripts.propertyNames.pattern).test('main'));
  assert.equal(new RegExp(scripts.propertyNames.pattern).test('__proto__'), false);
  assert.ok(new RegExp(scripts.additionalProperties.pattern).test('client/src/pages/entry.ts'));
});

test('rejects output and resource collisions across manifests and shared templates', async t => {
  for (const alias of ['PluginPages/PAGE.html', 'PluginPages.Page.html']) {
    const f = fixture(t);
    f.put('client/html/pages/other.html', '<!-- JE_TYPED_SCRIPT:main -->');
    f.put('client/html-entries/other.json', JSON.stringify({ [alias]: page('client/html/pages/other.html') }));
    await assert.rejects(discoverHtmlEntries(f.root), /Duplicate output\/resource|cannot round-trip/);
  }
  const shared = fixture(t);
  shared.put('client/html-entries/other.json', JSON.stringify({ 'PluginPages/Other.html': page() }));
  await assert.rejects(discoverHtmlEntries(shared.root), /Duplicate template/);
  const caseAlias = fixture(t);
  caseAlias.put('client/html/pages/PAGE.html', '<!-- JE_TYPED_SCRIPT:main -->');
  caseAlias.put('client/html-entries/other.json', JSON.stringify({ 'PluginPages/Other.html': page('client/html/pages/PAGE.html') }));
  await assert.rejects(discoverHtmlEntries(caseAlias.root), /Duplicate template/);
});

test('rejects symlinks at every HTML path, including ones no manifest names', async t => {
  const outside = mkdtempSync(join(tmpdir(), 'je-html-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'page.html'), '<!-- JE_TYPED_SCRIPT:main -->');
  mkdirSync(join(outside, 'pages'));
  writeFileSync(join(outside, 'pages/page.html'), '<!-- JE_TYPED_SCRIPT:main -->');

  const leaf = fixture(t);
  rmSync(join(leaf.root, 'client/html/pages/page.html'));
  symlinkSync(join(outside, 'page.html'), join(leaf.root, 'client/html/pages/page.html'));
  await assert.rejects(discoverHtmlEntries(leaf.root), /Symlink/);

  const ancestor = fixture(t);
  rmSync(join(ancestor.root, 'client/html/pages'), { recursive: true });
  symlinkSync(join(outside, 'pages'), join(ancestor.root, 'client/html/pages'), 'dir');
  await assert.rejects(discoverHtmlEntries(ancestor.root), /Symlink/);

  const directory = fixture(t);
  rmSync(join(directory.root, 'client/html'), { recursive: true });
  symlinkSync(outside, join(directory.root, 'client/html'), 'dir');
  await assert.rejects(discoverHtmlEntries(directory.root), /Symlink/);

  const manifest = fixture(t);
  writeFileSync(join(outside, 'pages.json'), '{}');
  rmSync(join(manifest.root, 'client/html-entries/pages.json'));
  symlinkSync(join(outside, 'pages.json'), join(manifest.root, 'client/html-entries/pages.json'));
  await assert.rejects(discoverHtmlEntries(manifest.root), /Symlink/);

  const unreferenced = fixture(t);
  symlinkSync(join(outside, 'page.html'), join(unreferenced.root, 'client/html/pages/extra.html'));
  await assert.rejects(discoverHtmlEntries(unreferenced.root), /Symlink/);

  const dangling = fixture(t);
  rmSync(join(dangling.root, 'client/html'), { recursive: true });
  rmSync(join(dangling.root, 'client/html-entries'), { recursive: true });
  symlinkSync(join(outside, 'absent'), join(dangling.root, 'client/html'), 'dir');
  await assert.rejects(discoverHtmlEntries(dangling.root), /Symlink/);

  const output = fixture(t);
  symlinkSync(outside, join(output.root, plugin, 'PluginPages'), 'dir');
  await assert.rejects(discoverHtmlEntries(output.root), /Symlink/);
  await assert.rejects(buildClient({ root: output.root }), /Symlink/);
  assert.equal(existsSync(join(outside, 'Page.html')), false);
});

test('rejects unmapped templates and nested manifests instead of ignoring them', async t => {
  const orphan = fixture(t);
  orphan.put('client/html/pages/staged.html', '<p>staged</p>');
  await assert.rejects(discoverHtmlEntries(orphan.root), /Unmapped file under client\/html/);
  const stray = fixture(t);
  stray.put('client/html/pages/notes.txt', 'notes');
  await assert.rejects(discoverHtmlEntries(stray.root), /Unmapped file/);
  const withoutManifests = fixture(t);
  rmSync(join(withoutManifests.root, 'client/html-entries'), { recursive: true });
  await assert.rejects(buildClient({ root: withoutManifests.root, check: true }), /Unmapped file/);
  const nested = fixture(t);
  nested.put('client/html-entries/group/pages.json', '{}');
  await assert.rejects(discoverHtmlEntries(nested.root), /directly under/);
});
const resourceCasesR2 = [
  ['child logical name', '<EmbeddedResource Include="PluginPages/Page.html"><LogicalName>Wrong</LogicalName></EmbeddedResource>'],
  ['child manifest name', '<EmbeddedResource Include="PluginPages/Page.html"><ManifestResourceName>Wrong</ManifestResourceName></EmbeddedResource>'],
  ['conditional metadata', '<EmbeddedResource Include="PluginPages/Page.html"><LogicalName Condition="true">Wrong</LogicalName></EmbeddedResource>'],
  ['attribute metadata', '<EmbeddedResource Include="PluginPages/Page.html" LogicalName="Wrong"/>'],
  ['exact remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="PluginPages/Page.html"/>'],
  ['glob remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="PluginPages/**/*.html"/>'],
  ['question remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="PluginPages/Pag?.html"/>'],
  ['relative remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="./PluginPages/Page.html"/>'],
  ['parent remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="Other/../PluginPages/Page.html"/>'],
  ['escaped remove', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Remove="PluginPages/%50age.html"/>'],
  ['updated metadata', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Update="PluginPages/*.html"><LogicalName>Wrong</LogicalName></EmbeddedResource>'],
  ['duplicate include', '<EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Include="PluginPages/Page.html"/>'],
  ['conditional include', '<EmbeddedResource Include="PluginPages/Page.html" Condition="false"/>'],
];
for (const [name, items] of resourceCasesR2) {
  test('R2 embedding rejects ' + name, async t => {
    const f = fixture(t);
    f.put(plugin + '/JellyfinEnhanced.csproj', '<Project><ItemGroup>' + items + '</ItemGroup></Project>');
    await assert.rejects(discoverHtmlEntries(f.root), /not an unconditional EmbeddedResource/);
  });
}
test('R2 embedding rejects conditional ancestors and default resource metadata', async t => {
  const f = fixture(t);
  for (const xml of [
    '<Project><ItemGroup Condition="false"><EmbeddedResource Include="PluginPages/Page.html"/></ItemGroup></Project>',
    '<Project><Choose><When Condition="false"><ItemGroup><EmbeddedResource Include="PluginPages/Page.html"/></ItemGroup></When></Choose></Project>',
    '<Project><ItemDefinitionGroup><EmbeddedResource><LogicalName>Wrong</LogicalName></EmbeddedResource></ItemDefinitionGroup><ItemGroup><EmbeddedResource Include="PluginPages/Page.html"/></ItemGroup></Project>',
  ]) {
    f.put(plugin + '/JellyfinEnhanced.csproj', xml);
    await assert.rejects(discoverHtmlEntries(f.root), /not an unconditional EmbeddedResource/);
  }
});
test('R2 embedding preserves ordinary pages and unrelated resource operations', async t => {
  const f = fixture(t);
  f.put(plugin + '/JellyfinEnhanced.csproj', '<Project><ItemGroup><EmbeddedResource Include="PluginPages/Page.html"/><EmbeddedResource Include="PluginPages/Other.html"><LogicalName>Other</LogicalName></EmbeddedResource><EmbeddedResource Update="Data/*.json"/><EmbeddedResource Remove="PluginPages/Other.html"/></ItemGroup></Project>');
  await assert.doesNotReject(discoverHtmlEntries(f.root));
});
