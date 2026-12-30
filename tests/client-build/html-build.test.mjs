import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContext, Script } from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildClient, changedByHand, checkSourcePolicy, discoverEntries, discoverHtmlEntries, generatedFrom, repositoryRoot, whatWasKept } from '../../scripts/client-build.mjs';
import { renderPage } from '../../scripts/client/html-entries.mjs';
import { defaultTemplate, fixture, outputPath, plugin, scriptTexts, translateHtml } from './helpers/html-fixture.mjs';

/** Runs script text like jQuery's DOMEval does: a new script holding only that text. */
function runScript(text, sandbox = {}) {
  const context = createContext({ console, ...sandbox });
  new Script(text, { filename: 'inline.js' }).runInContext(context);
  return context;
}

/** Finds the generated position of a token and resolves it to its TypeScript position. */
function resolve(text, map, token) {
  const index = text.indexOf(token);
  assert.notEqual(index, -1, token);
  const before = text.slice(0, index).split('\n');
  const entry = new SourceMap(map).findEntry(before.length - 1, before.at(-1).length);
  return { line: entry.originalLine, column: entry.originalColumn, source: entry.originalSource, generatedColumn: entry.generatedColumn, textColumn: before.at(-1).length };
}

test('replaces the marker with a classic IIFE and keeps every surrounding template byte', async t => {
  const template = '<!DOCTYPE html>\r\n<div data-role="page"  class=\'x\'>\n  <p title="&amp;">caf\u00e9 \u2717 \u{1F3AC}</p>  \n\n\n\t<b>\ttab</b>\n    <!-- JE_TYPED_SCRIPT:main -->  \n\n\n\t<!-- ordinary\tcomment --> \n</div>\n\n';
  const f = fixture(t, { template });
  await buildClient({ root: f.root });
  const html = f.read();
  const marker = '<!-- JE_TYPED_SCRIPT:main -->';
  const [before, after] = template.split(marker);
  assert.ok(html.startsWith(`${before}<script>\n`));
  assert.ok(html.endsWith(`\n</script>${after}`));
  const [text] = scriptTexts(html);
  const sandbox = { document: { title: '' } };
  const context = runScript(text, sandbox);
  assert.equal(context.document.title, 'typed page');
  assert.equal(Object.keys(context).includes('page'), false, 'no module global');
  const leaked = runScript(`${text}\nglobalThis.sloppy = (function () { return this !== undefined; })();`, sandbox);
  assert.equal(leaked.sloppy, true, 'strict mode must not leak into a later script body');
});

test('a generated file that somebody edited is told with its source and kept before it is written again', async t => {
  const f = fixture(t), path = `${plugin}/${outputPath}`, map = `client/html-maps/${outputPath}.main.js.map`;
  assert.equal((await buildClient({ root: f.root })).edited, undefined, 'the first build finds nothing of anybody');
  const built = f.read();
  const source = 'client/html/pages/page.html and client/src/page.ts';
  assert.equal(generatedFrom(f.ledger(), path), source);
  assert.equal(generatedFrom(f.ledger(), map), source);
  assert.equal(generatedFrom(f.ledger(), 'client/src/page.ts'), null);
  assert.equal(generatedFrom({ outputs: { [`${plugin}/old/js/plugin.js`]: '' }, entries: [] }, `${plugin}/old/js/plugin.js`), 'client/src/bootstrap/loader/old-entry.ts');

  f.template('<p>new</p><!-- JE_TYPED_SCRIPT:main -->');                // its source changed, itself not: nothing to keep
  assert.equal((await buildClient({ root: f.root })).edited, undefined);
  f.template(defaultTemplate);
  await buildClient({ root: f.root });

  f.put(path, `${built}<p>mine</p>`);
  f.put(map, '{}');
  assert.deepEqual(changedByHand(f.root, [path, map, 'client/src/page.ts', 'gone.js']), [{ path, source }]);
  await assert.rejects(buildClient({ root: f.root, check: true }), /Stale or missing/);
  assert.equal(existsSync(join(f.root, 'artifacts')), false, 'a check writes nothing');
  const result = await buildClient({ root: f.root });
  assert.equal(f.read(), built);
  assert.match(result.kept, /^artifacts\/edited\/\d{17}$/);
  assert.equal(readFileSync(join(f.root, result.kept, path), 'utf8'), `${built}<p>mine</p>`);
  assert.deepEqual(whatWasKept(result), [`${path} was changed by hand or by a merge, but it is generated from ${source}: edit it there. It is written again; the changed one is in ${result.kept}/${path}`]);
  assert.deepEqual(whatWasKept({}), []);
  assert.deepEqual(whatWasKept({ kept: 'k', edited: Array.from({ length: 5 }, () => ({ path: 'a', source: 'b' })) }).slice(3), ['2 more generated files were changed too; they are in k/']);
});

test('several markers keep template order regardless of manifest order, with distinct sources', async t => {
  const template = '\n\t<!-- JE_TYPED_SCRIPT:second --> \n\n\t<i>1</i>  \n\n <!-- JE_TYPED_SCRIPT:first -->\t\n\n';
  const f = fixture(t, {
    template,
    scripts: { first: 'client/src/first.ts', second: 'client/src/second.ts' },
  });
  f.put('client/src/first.ts', '(globalThis as unknown as { order: string[] }).order.push("first");\n');
  f.put('client/src/second.ts', '(globalThis as unknown as { order: string[] }).order.push("second");\n');
  await buildClient({ root: f.root });
  assert.equal(f.read().replace(/<script>[\s\S]*?<\/script>/g, '*'), template.replace(/<!--.*?-->/g, '*'), 'the markup is unchanged');
  const order = [];
  for (const text of scriptTexts(f.read())) runScript(text, { order });
  assert.deepEqual(order, ['second', 'first']);
  assert.deepEqual(f.ledger().html[0].scripts.map(script => [script.name, script.scriptIndex]), [['second', 0], ['first', 1]]);
});

// Every value is produced and read back at runtime, so this is a behavior comparison with the
// TypeScript semantics and not only a search for the absence of a string.
const hazardSource = String.raw`
type Sink = { out: Record<string, unknown> };
const { out } = globalThis as unknown as Sink;
const value = 7;
const tag = (strings: TemplateStringsArray, ...values: unknown[]) => strings.raw.join("|") + values.join(",");
class Both { toString() { return "text"; } valueOf() { return 1; } }
out.endTag = "</script>";
out.upperTag = "</SCRIPT >";
out.mixedTag = "</ScRiPt\t>";
out.comment = "<!--";
out.doubleEscape = "<!-- <script>";
out.placeholder = "\${notAKey}";
out.template = ${'`'}a${'$'}{value}b</script>${'$'}{value}<!-- c \${literal}${'`'};
out.noSubstitution = ${'`'}</script><!--\${x}${'`'};
out.tagged = tag${'`'}x</script>\n${'$'}{value}<!--${'`'};
out.raw = String.raw${'`'}\n</script>${'$'}{value}${'`'};
out.stringify = ${'`'}${'$'}{new Both()}${'`'};
out.nested = ${'`'}${'$'}{[1, 2].map(n => ${'`'}<${'$'}{n}>${'`'}).join("")}${'`'};
out.regexClass = /[</script]+/.test("/");
out.regexClassUpper = /[</SCRIPT]+/.test("S") && /[</ScRiPt]/.test("/");
out.regexComment = /<!--/.test("<!--");
out.regexPlaceholder = /[$]\{/.test("\${");
out.regexUnicode = /<!--[</script]/u.test("<!--s");
out.regexClassPlaceholder = /[${'$'}{]+/.test("{");
out.unicode = "\u2717 caf\u00e9 \u{1F3AC} \u2028";
out.controls = "\x01\x02\x7f";
out.regexRawClass = "a\u2013b\u2014c".split(/[RAWDASHES]+/).join("");
out.regexEscapedRaw = /[ESCAPEDDASH]/.test("\u2013") && !/[ESCAPEDDASH]/.test("\\");
out.regexAstral = /RAWAPPLE+/u.test("\u{1F34E}");
out.regexEscapedBackslash = /\\RAWDASH/.test("\\\u2013");
out.nulAndCr = "\0\r";
// </script> <!-- <script> \${comment} \u2717
/* a block </script> comment */
/*! legal </script> <!-- <script> \${legal} \u2717 */
out.afterComments = true;
const caf\u00e9 = "identifier";
out.identifier = caf\u00e9;
`.replaceAll('\\u2717 */', '\u2717 */').replaceAll('\\u2717\n', '\u2717\n')
  .replaceAll('RAWDASHES', '\u2013\u2014').replaceAll('ESCAPEDDASH', '\\\u2013').replaceAll('RAWAPPLE', '\u{1F34E}').replaceAll('RAWDASH', '\u2013');
const hazardExpected = {
  endTag: '</script>',
  upperTag: '</SCRIPT >',
  mixedTag: '</ScRiPt\t>',
  comment: '<!--',
  doubleEscape: '<!-- <script>',
  placeholder: '${notAKey}',
  template: 'a7b</script>7<!-- c ${literal}',
  noSubstitution: '</script><!--${x}',
  tagged: 'x</script>\\n|<!--7',
  raw: '\\n</script>7',
  stringify: 'text',
  nested: '<1><2>',
  regexClass: true,
  regexClassUpper: true,
  regexComment: true,
  regexPlaceholder: true,
  regexUnicode: true,
  regexClassPlaceholder: true,
  unicode: '\u2717 caf\u00e9 \u{1F3AC} \u2028',
  controls: '\x01\x02\x7f',
  regexRawClass: 'abc',
  regexEscapedRaw: true,
  regexAstral: true,
  regexEscapedBackslash: true,
  nulAndCr: '\0\r',
  afterComments: true,
  identifier: 'identifier',
};

test('hazardous source survives the HTML parser and Jellyfin page loader with exact runtime values', async t => {
  const f = fixture(t, { source: hazardSource });
  await buildClient({ root: f.root });
  const html = f.read();
  assert.equal(html, translateHtml(html), 'translateHtml has nothing to rewrite');
  const texts = scriptTexts(html);
  assert.equal(texts.length, 1);
  assert.doesNotMatch(texts[0], /<\/script|<!--|\$\{/i);
  assert.match(texts[0], /^[\t\n\x20-\x7e]*$/, 'ASCII only, so decoding cannot change it');
  const out = {};
  runScript(texts[0], { out });
  assert.deepEqual({ ...out }, hazardExpected);
  // The document parser agrees with the fragment parser on the raw-text boundary.
  const dom = new JSDOM(html);
  const after = dom.window.document.querySelector('p');
  assert.equal(after?.textContent, 'after', 'markup after the script stays markup');
  assert.equal(dom.window.document.querySelector('script').textContent, texts[0]);
  dom.window.close();
});

test('control: without template lowering, translateHtml corrupts the same script', async t => {
  const { build } = await import('esbuild');
  const result = await build({ stdin: { contents: 'const v = 2; document.title = `a${v}b${[1].map(n => { return n; })}`;', loader: 'ts' }, write: false, format: 'iife', target: 'es2020' });
  const emitted = result.outputFiles[0].text;
  assert.notEqual(translateHtml(`<script>${emitted}</script>`), `<script>${emitted}</script>`, 'unlowered template literals are rewritten');
  const f = fixture(t, { source: 'const v = 2;\ndocument.title = `a${v}b${[1].map(n => { return n; })}`;\n' });
  await buildClient({ root: f.root });
  const sandbox = { document: { title: '' } };
  runScript(scriptTexts(f.read())[0], sandbox);
  assert.equal(sandbox.document.title, 'a2b1');
});

test('fails closed instead of guessing where no equivalent rewrite exists', async t => {
  const lookbehind = fixture(t, { source: 'document.title = String(/(?<!--)x/.test("x"));\n' });
  await assert.rejects(buildClient({ root: lookbehind.root }), /lookbehind/);
  assert.equal(existsSync(lookbehind.output), false);
  const literalLookbehind = fixture(t, { source: 'document.title = String(/(?<!-{2})x/.test("x"));\n' });
  await buildClient({ root: literalLookbehind.root });
  const sandbox = { document: { title: '' } };
  runScript(scriptTexts(literalLookbehind.read())[0], sandbox);
  assert.equal(sandbox.document.title, 'true');
});

test('source maps resolve through wrapper lines, hazard escapes and template offsets', async t => {
  const source = [
    'import { helper } from "./helper";',
    'const first = "</script>" + "<!-- ${one}"; const target = helper(first);',
    'document.title = "<!--" + "${two}" + target; function reachedAfterEscapes() { return "</script>"; }',
    'reachedAfterEscapes();',
    '',
  ].join('\n');
  const f = fixture(t, { source });
  f.put('client/src/helper.ts', 'export function helper(value: string): string {\n  return value;\n}\n');
  await buildClient({ root: f.root });
  const text = scriptTexts(f.read())[0];
  const entryPosition = resolve(text, f.map(), 'reachedAfterEscapes() {');
  assert.equal(entryPosition.source, 'client/src/page.ts');
  assert.deepEqual([entryPosition.line, entryPosition.column], [2, source.split('\n')[2].indexOf('reachedAfterEscapes')]);
  const helperPosition = resolve(text, f.map(), 'helper(value)');
  assert.equal(helperPosition.source, 'client/src/helper.ts');
  assert.equal(helperPosition.line, 0);
  const lastCall = resolve(text, f.map(), 'reachedAfterEscapes();');
  assert.deepEqual([lastCall.line, lastCall.column], [3, 0]);
  // findEntry returns the nearest earlier segment, which hides a wrong generated column,
  // so a token after escapes on its own generated line must have a segment exactly there.
  const afterEscapes = resolve(text, f.map(), 'target;');
  assert.equal(afterEscapes.generatedColumn, afterEscapes.textColumn);
  assert.deepEqual([afterEscapes.line, afterEscapes.column], [2, source.split('\n')[2].indexOf('target;')]);
  const map = f.map();
  assert.deepEqual(map.sources, ['client/src/helper.ts', 'client/src/page.ts']);
  assert.equal(map.file, `${outputPath}#main`);
  assert.equal(map.sourcesContent[1], source);
  assert.ok(map.mappings.startsWith(';'), 'the line after <script> holds no code');
});

test('a thrown error resolves to its TypeScript position, past escapes on the same generated line', async t => {
  const thrower = 'const parts = ["</script><!--${x}", /[\u2013\u2014]/.source, stop()];';
  const f = fixture(t, { source: `function stop(): string {\n  throw new Error("stop");\n}\n${thrower}\ndocument.title = parts.join();\n` });
  await buildClient({ root: f.root });
  const text = scriptTexts(f.read())[0];
  const error = (() => {
    try {
      runScript(text, { Error });
    } catch (caught) {
      return caught;
    }
    throw new Error('expected a throw');
  })();
  const frames = [...error.stack.matchAll(/inline\.js:(\d+):(\d+)/g)];
  assert.equal(frames.length, 4, 'stop, the entry and both wrapper IIFEs');
  const map = new SourceMap(f.map());
  const at = frame => map.findEntry(Number(frame[1]) - 1, Number(frame[2]) - 1);
  assert.deepEqual([at(frames[0]).originalLine, at(frames[0]).originalColumn], [1, '  throw '.length], 'the throw site, with no escape before it');
  const call = at(frames[1]);
  assert.equal(call.generatedColumn, Number(frames[1][2]) - 1, 'a segment sits exactly at the call, past the escapes');
  assert.equal(call.originalSource, 'client/src/page.ts');
  assert.deepEqual([call.originalLine, call.originalColumn], [3, thrower.indexOf('stop()')]);
});

test('script text and map are identical wherever the template places the marker', async t => {
  const a = fixture(t, { template: '<!-- JE_TYPED_SCRIPT:main -->' });
  const b = fixture(t, { template: '<div>\n\n<pre>\n\n</pre>\n\t\t      <!-- JE_TYPED_SCRIPT:main --></div>\n' });
  await buildClient({ root: a.root });
  await buildClient({ root: b.root });
  const [textA] = scriptTexts(a.read());
  const [textB] = scriptTexts(b.read());
  assert.equal(textA, textB);
  assert.deepEqual(a.map(), b.map(), 'the map is relative to the script text, which is what Jellyfin evaluates');
  // Document-parser positions differ only by whole lines: code columns never include the indent.
  assert.match(textB, /^\n\(\(\) => \{\n/);
  assert.equal(new SourceMap(b.map()).findEntry(0, 0).originalSource, undefined);
});

test('the page carries its code only: the source map is a file of its own that nothing served names', async t => {
  const f = fixture(t, { source: 'const closing = "</script><!-- ${x}";\ndocument.title = closing;\n// </script>\n' });
  await buildClient({ root: f.root });
  assert.doesNotMatch(f.read(), /sourceMappingURL|base64/);
  assert.ok(f.map().sourcesContent[0].includes('</script><!-- ${x}'), 'embedded TypeScript keeps the original text');
  const path = `client/html-maps/${outputPath}.main.js.map`;
  assert.equal(f.ledger().outputs[path], createHash('sha256').update(readFileSync(join(f.root, path))).digest('hex'), 'a generated file, checked as the others are');
});

test('the finished page is reparsed, so a script that escapes its element cannot be written', () => {
  const text = 'a </script><script>untyped()</script><script>b';
  const page = {
    output: outputPath,
    manifest: 'client/html-entries/pages.json',
    template: 'client/html/pages/page.html',
    templateBytes: Buffer.from(defaultTemplate),
    text: defaultTemplate,
    markers: [{ name: 'main', start: defaultTemplate.indexOf('<!--'), end: defaultTemplate.indexOf('-->') + 3 }],
  };
  assert.throws(() => renderPage(page, [{ name: 'main', source: 'client/src/page.ts', text, inputs: {} }]), /parsed scripts do not match/);
  assert.throws(() => renderPage(page, [{ name: 'main', source: 'client/src/page.ts', text: 'a </SCRIPT>', inputs: {} }]), /parsed scripts do not match/);
  assert.equal(renderPage(page, [{ name: 'main', source: 'client/src/page.ts', text: 'a', inputs: {} }]).ledger.scripts.length, 1);
});

const rejectedMarkup = [
  ['plain script', '<script>alert(1)</script>', /<script> is not allowed/],
  ['empty script', '<script></script>', /<script> is not allowed/],
  ['external script', '<script src="/x.js"></script>', /<script> is not allowed/],
  ['uppercase script', '<SCRIPT>alert(1)</SCRIPT>', /<script> is not allowed/],
  ['slash attribute script', '<script/x>alert(1)</script/x>', /<script> is not allowed/],
  ['module script', '<script type="module">alert(1)</script>', /<script> is not allowed/],
  ['text/javascript', '<script type="text/javascript">alert(1)</script>', /<script> is not allowed/],
  ['data script', '<script type="application/json">{}</script>', /<script> is not allowed/],
  ['marker body script', '<script>// JE</script>', /<script> is not allowed/],
  ['script in template', '<template><script>alert(1)</script></template>', /<script> is not allowed/],
  ['script in nested template', '<template><div><template><script>1</script></template></div></template>', /<script> is not allowed/],
  ['script in table', '<table><script>alert(1)</script></table>', /<script> is not allowed/],
  ['script in select', '<select><script>alert(1)</script></select>', /<script> is not allowed/],
  ['svg script', '<svg><script>alert(1)</script></svg>', /<svg> is not allowed/],
  ['math script', '<math><annotation-xml encoding="text/html"><script>alert(1)</script></annotation-xml></math>', /<math> is not allowed/],
  ['noscript', '<noscript><img src=x onerror=alert(1)></noscript>', /<noscript> is not allowed/],
  ['commented script Jellyfin re-activates', '<!--<script>alert(1)</script>-->', /comments must not contain script/],
  ['spaced commented script', '<!-- <script>alert(1)</script> -->', /comments must not contain script/],
  ['bogus comment script', '<?x <script>alert(1)</script>', /<\/?script|<script> is not allowed|comments must not contain/],
  ['inline event handler', '<div onclick="alert(1)"></div>', /inline event handler onclick/],
  ['uppercase event handler', '<img src=x ONERROR=alert(1)>', /inline event handler onerror/],
  ['slash separated handler', '<img/src="x"/onerror=alert(1)>', /inline event handler onerror/],
  ['handler in template', '<template><img src=x onerror=alert(1)></template>', /inline event handler onerror/],
  ['javascript href', '<a href="javascript:alert(1)">x</a>', /executable URL in href/],
  ['entity javascript href', '<a href="java&#115;cript:alert(1)">x</a>', /executable URL in href/],
  ['tab javascript href', '<a href="java\tscript:alert(1)">x</a>', /executable URL in href/],
  ['leading space javascript href', '<a href=" \x01javascript:alert(1)">x</a>', /executable URL in href/],
  ['uppercase javascript', '<a href="JAVASCRIPT:alert(1)">x</a>', /executable URL in href/],
  ['form action', '<form action="javascript:alert(1)"></form>', /executable URL in action/],
  ['button formaction', '<button formaction="javascript:alert(1)"></button>', /executable URL in formaction/],
  ['iframe javascript src', '<iframe src="javascript:alert(1)"></iframe>', /executable URL in src/],
  ['iframe data src', '<iframe src="data:text/html,<script>alert(1)</script>"></iframe>', /executable URL in src/],
  ['iframe srcdoc', '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>', /srcdoc/],
  ['object', '<object data="/x.html"></object>', /<object> is not allowed/],
  ['embed', '<embed src="/x.svg">', /<embed> is not allowed/],
  ['base', '<base href="https://example.invalid/">', /<base> is not allowed/],
  ['meta refresh', '<meta http-equiv="refresh" content="0;url=/x">', /http-equiv/],
  ['module preload', '<link rel="modulepreload" href="/x.js">', /<link rel="stylesheet">/],
  ['translated placeholder in markup', '<p>${Label}</p>', /translateHtml/],
  ['unbalanced placeholder in style', '<style>a::before { content: "${"; }</style>', /translateHtml/],
];

// The policy runs before the build modes part. One case of each kind of markup still goes through all three, the other
// spellings of that kind through one.
const kinds = new Set();
for (const [name, markup, message] of rejectedMarkup) {
  const kind = `${message} ${markup.includes('<template>')} ${markup.includes('data:')}`, modes = kinds.has(kind) ? [{}] : [{ check: true }, { typecheckOnly: true }, {}];
  kinds.add(kind);
  test(`rejects template markup: ${name}`, async t => {
    const f = fixture(t, { template: `${markup}\n<!-- JE_TYPED_SCRIPT:main -->\n` });
    await assert.rejects(discoverHtmlEntries(f.root), message);
    for (const mode of modes) await assert.rejects(buildClient({ root: f.root, ...mode }), message);
    assert.equal(existsSync(f.output), false);
  });
}

test('the marker checks use the parser: inert script-like text in real markup is accepted', async t => {
  const f = fixture(t, { template: '<pre>&lt;script&gt;alert(1)&lt;/script&gt;</pre><textarea><script>inert</script></textarea>\n<style>a::before { content: "<script>"; }</style>\n<a href="/web/index.html">ok</a><img src="data:image/png;base64,AA==" alt="">\n<!-- JE_TYPED_SCRIPT:main -->' });
  await buildClient({ root: f.root });
  assert.equal(scriptTexts(f.read()).length, 1);
});

test('an existing but empty HTML tree needs no fake entry and leaves the ledger JS-only', async t => {
  const f = fixture(t);
  rmSync(join(f.root, 'client/html'), { recursive: true });
  rmSync(join(f.root, 'client/html-entries/pages.json'));
  const result = await buildClient({ root: f.root });
  assert.equal(result.html, 0);
  assert.equal('html' in f.ledger(), false);
});

test('strict policies apply to HTML entries and their dependencies equally', async t => {
  for (const [source, message] of [
    ['const value: any = 1;\ndocument.title = String(value);\n', /Explicit any/],
    ['// @ts-nocheck\nconst value: string = 1;\n', /@ts-nocheck/],
    ['// @ts-ignore\nconst value: string = 1;\ndocument.title = value;\n', /suppression/],
    ['const value: string = 1;\ndocument.title = value;\n', /not assignable/],
    ['await Promise.resolve();\nexport {};\n', /Top-level await/],
  ]) {
    const f = fixture(t, { source });
    f.put(`${plugin}/${outputPath}`, '<p>runnable legacy</p>');
    await assert.rejects(buildClient({ root: f.root }), message);
    assert.equal(f.read(), '<p>runnable legacy</p>');
  }
  const dependency = fixture(t, { source: 'import { value } from "./dependency";\ndocument.title = value;\n' });
  dependency.put('client/src/dependency.ts', 'const bad: number = "x";\nexport const value = String(bad);\n');
  await assert.rejects(buildClient({ root: dependency.root }), /not assignable/);
  const javascript = fixture(t, { source: 'import { value } from "./legacy";\ndocument.title = value;\n' });
  javascript.put('client/src/legacy.d.ts', 'export declare const value: string;\n');
  javascript.put('client/src/legacy.js', 'export const value = "untyped";\n');
  await assert.rejects(buildClient({ root: javascript.root }), /checked TypeScript under client\/src/);
  const excluded = fixture(t);
  excluded.put('client/tsconfig.json', JSON.stringify({ ...JSON.parse(readFileSync(join(repositoryRoot, 'client/tsconfig.json'), 'utf8')), exclude: ['src/page.ts'] }));
  excluded.put('client/src/other.ts', 'export {};\n');
  await assert.rejects(buildClient({ root: excluded.root }), /excluded from type checking/);
});

test('provenance names and hashes the template, every TypeScript input and the output', async t => {
  const f = fixture(t, { source: 'import { value } from "./dependency";\ndocument.title = value;\n' });
  f.put('client/src/dependency.ts', 'export const value: string = "one";\n');
  await buildClient({ root: f.root });
  const hash = path => createHash('sha256').update(readFileSync(join(f.root, path))).digest('hex');
  const ledger = f.ledger();
  assert.deepEqual(Object.keys(ledger), ['version', 'tools', 'entries', 'html', 'outputs']);
  const [entry] = ledger.html;
  const [text] = scriptTexts(f.read());
  assert.deepEqual(entry, {
    output: outputPath,
    manifest: 'client/html-entries/pages.json',
    template: 'client/html/pages/page.html',
    templateSha256: hash('client/html/pages/page.html'),
    outputSha256: hash(`${plugin}/${outputPath}`),
    scripts: [{
      name: 'main',
      scriptIndex: 0,
      source: 'client/src/page.ts',
      sha256: createHash('sha256').update(text).digest('hex'),
      inputs: { 'client/src/dependency.ts': hash('client/src/dependency.ts'), 'client/src/page.ts': hash('client/src/page.ts') },
    }],
  });
  assert.equal(ledger.outputs[`${plugin}/${outputPath}`], entry.outputSha256);
});

test('page and provenance bytes reproduce across checkouts, with no checkout path in them', async t => {
  const a = fixture(t, { source: hazardSource });
  const b = fixture(t, { source: hazardSource });
  await buildClient({ root: a.root });
  await buildClient({ root: b.root });
  await buildClient({ root: a.root });
  for (const path of [`${plugin}/${outputPath}`, `client/html-maps/${outputPath}.main.js.map`, 'client/generated-manifest.json']) {
    assert.deepEqual(readFileSync(join(a.root, path)), readFileSync(join(b.root, path)), path);
  }
  const map = a.map();
  assert.ok(map.sources.every(source => source.startsWith('client/src/')));
  assert.equal(JSON.stringify(map).includes(a.root), false);
  assert.equal(a.read().includes(a.root), false);
});

test('adding an HTML page leaves JavaScript entries and their artifacts byte-identical', async t => {
  const f = fixture(t);
  f.put('client/src/entry.ts', 'document.title = `</script> ${"x"}`;\n');
  f.put('client/entries/core.json', JSON.stringify({ 'js/core/entry.js': 'client/src/entry.ts' }));
  const without = fixture(t);
  without.put('client/src/entry.ts', 'document.title = `</script> ${"x"}`;\n');
  without.put('client/src/page.ts', 'document.title = "typed page";\n');
  without.put('client/entries/core.json', JSON.stringify({ 'js/core/entry.js': 'client/src/entry.ts' }));
  rmSync(join(without.root, 'client/html'), { recursive: true });
  rmSync(join(without.root, 'client/html-entries'), { recursive: true });
  await buildClient({ root: f.root });
  await buildClient({ root: without.root });
  for (const path of [`${plugin}/js/core/entry.js`, `${plugin}/js/core/entry.js.map`]) {
    assert.deepEqual(readFileSync(join(f.root, path)), readFileSync(join(without.root, path)), path);
  }
  assert.match(readFileSync(join(f.root, plugin, 'js/core/entry.js'), 'utf8'), /`/, 'JS entries keep their existing template literals');
  assert.deepEqual(discoverEntries(f.root), [{ output: 'js/core/entry.js', source: 'client/src/entry.ts', manifest: 'client/entries/core.json' }]);
  assert.doesNotThrow(() => checkSourcePolicy(f.root));
});
