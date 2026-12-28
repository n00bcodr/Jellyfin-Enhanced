/**
 * The plugin's settings are one static object. A C# test that makes a plugin (ApiPluginFixture, or by itself) swaps them for every test that
 * runs beside it, and then one of those fails by chance. So its class says [Collection("Plugin singleton")]: those run alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const FIXTURE = 'ApiPluginFixture', ALONE = '[Collection("Plugin singleton")]';

/** The classes that stand for themselves in a file: name, attributes before it, and everything up to the next one. */
function classesOf(source) {
  const starts = [...source.matchAll(/^((?:\[.*\]\s*\n)*)(?:(?:public|internal|sealed|static|abstract|partial) )*class (\w+)/gm)];
  return starts.map((start, i) => ({ name: start[2], attributes: start[1], body: source.slice(start.index, starts[i + 1]?.index) }));
}

/** The test classes that make a plugin, themselves or through a helper, and do not run alone. */
function besideOthers(sources) {
  const classes = sources.flatMap(classesOf), hasTests = c => /\[(?:Fact|Theory)\b/.test(c.body);
  const makers = [FIXTURE], byItself = /\bnew (?:Plugin|JellyfinEnhanced)\(/;
  for (const maker of makers) for (const c of classes) if (!hasTests(c) && !makers.includes(c.name) && (new RegExp(`\\b${maker}\\b`).test(c.body) || byItself.test(c.body))) makers.push(c.name);
  const makes = new RegExp(`\\b(?:${makers.join('|')})\\b`);
  return classes.filter(c => hasTests(c) && (makes.test(c.body) || byItself.test(c.body)) && !c.attributes.includes(ALONE)).map(c => c.name);
}

test('a C# test class that makes a plugin runs alone', () => {
  const sources = readdirSync('tests/backend', { recursive: true }).filter(path => path.endsWith('.cs') && !/(?:^|[\\/])(?:bin|obj)[\\/]/.test(path)).map(path => readFileSync(`tests/backend/${path}`, 'utf8'));
  assert.ok(sources.some(source => source.includes(`class ${FIXTURE}`)), 'the plugin of the tests is still called this');
  assert.deepEqual(besideOthers(sources), [], `add ${ALONE} to them`);
});

test('one that makes it itself or through a helper is found, one that runs alone or makes none is not', () => {
  const fixture = `internal sealed class ${FIXTURE} : IDisposable\n{\n}\n`, helper = `internal sealed class Server\n{\n    private readonly ${FIXTURE} _plugin = new();\n}\n`;
  const tests = (name, body, attributes = '') => `${attributes}public class ${name}\n{\n    [Fact]\n    public void Test() { ${body} }\n}\n`;
  assert.deepEqual(besideOthers([fixture, helper, tests('Itself', `using var plugin = new ${FIXTURE}();`), tests('ThroughAHelper', 'using var server = new Server();'), tests('ByItself', '_ = new Plugin(paths, xml);'),
    tests('Alone', `using var plugin = new ${FIXTURE}();`, `${ALONE}\n`), tests('AloneToo', 'using var server = new Server();', `[Trait("a", "b")]\n${ALONE}\n`), tests('Without', 'Assert.True(true);')]),
  ['Itself', 'ThroughAHelper', 'ByItself']);
});
