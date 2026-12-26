// W1-W4: no new test that waits for time, measures it, sets itself a limit a busy machine reaches, or is left out without
// a word (waits.mjs). Ratcheted by waits-guard-baseline.json.
import test from 'node:test';
import { guard } from './guards.mjs';
import { assertClean, assertPlantedFails, assertRatchet } from './harness.mjs';

const g = guard('waits-guard');
const SPEC = 'tests/browser/planted.spec.cjs', NODE = 'tests/frontend/planted.test.mjs', CSHARP = 'tests/backend/PlantedTests.cs';
const fails = (file, text, keys) => assertPlantedFails(g, g.scan({ [file]: text }), keys, file);
const passes = (file, text) => assertClean(g, g.scan({ [file]: text }), file);

test('no new test waits for time (ratchet)', t => {
  assertRatchet(t, g, g.scan(g.project()));
});

test('self-test: sleeps, measured durations and short limits in a browser spec fail', () => {
  fails(SPEC, `
    const { setTimeout: pause } = require('node:timers/promises');
    async function opened(page) { await page.waitForTimeout(300); }
    async function closed(page) { await page.evaluate(() => new Promise(done => { setTimeout(done, 200); })); }
    async function drawn() { await pause(50); }
    const quick = async (page) => { const from = Date.now(); await page.click('a'); expect(Date.now() - from).toBeLessThan(500); };
    const soon = async (page) => { await expect(page.locator('a')).toBeVisible({ timeout: 2_000 }); };
    const slow = () => { test.slow(); };`,
  ['W1-sleep opened', 'W1-sleep closed', 'W1-sleep drawn', 'W2-measure quick', 'W3-limit soon', 'W3-limit slow']);
  // The clock in a function of the file's own, and both readings kept first.
  fails(SPEC, `
    const now = () => performance.now();
    const own = from => now() - from;
    const kept = async (page) => { const from = Date.now(); await page.click('a'); const to = Date.now(); expect(to - from).toBeLessThan(500); };`,
  ['W2-measure own', 'W2-measure kept']);
  fails('tests/client-build/planted.test.mjs', `const build = () => spawnSync('node', ['build.mjs'], { timeout: 5000 });`, ['W3-limit build']);
});

test('self-test: a test alone or left out without a reason fails, here and under the virtual clock', () => {
  for (const file of [SPEC, NODE]) {
    fails(file, `test.only('a', () => {});`, ['W4-skip (module)']);
    fails(file, `test.skip('a', () => {});`, ['W4-skip (module)']);
    fails(file, `test('a', { skip: true }, () => {});`, ['W4-skip (module)']);
    fails(file, `test('a', { timeout: 500 }, () => {});`, ['W3-limit (module)']);
    fails(file, `const skip = process.platform === 'win32'; test('a', { skip }, () => {});`, ['W4-skip (module)']);
    fails(file, `let missing = false; try { await import('x'); } catch { missing = true; } test('a', { skip: missing }, () => {});`, ['W4-skip (module)']);
    fails(file, `const timeout = 500; test('a', { timeout }, () => {});`, ['W3-limit (module)']);
    // What the condition compares with is no reason.
    fails(file, `test('a', { skip: process.platform === 'win32' }, () => {});`, ['W4-skip (module)']);
    fails(file, `test('a', async (_, info) => { test.skip(info.project.name !== 'chromium'); });`, ['W4-skip (module)']);
  }
  fails(NODE, `import { real } from './helpers/runtime/clock.mjs'; const rest = () => new Promise(done => real.setTimeout(done, 5));`, ['W1-sleep rest']);
  fails(NODE, `test('a', async () => { const from = real.now(); await build(); const to = real.now(); assert.ok(to - from < 50); });`, ['W2-measure (module)']);
  // The tests of the clock itself may measure it; alone or left out they may not be.
  fails('tests/frontend/helpers/runtime/planted.test.mjs', `test.only('a', () => { assert.ok(real.now() - before < 5); });`, ['W4-skip (module)']);
});

test('self-test: sleeps, stopwatches and short limits in a C# test fail', () => {
  fails(CSHARP, `
public sealed class PlantedTests
{
    [Fact(Timeout = 500)]
    public void Sleeps() { Start(); Thread.Sleep(50); }
    public async Task Delays() => await Task.Delay(TimeSpan.FromMilliseconds(50));
    private static (int, int) Measures() { var watch = Stopwatch.StartNew(); return (1, 2); }
    [Fact]
    public async Task Hurries() { await done.Task.WaitAsync(TimeSpan.FromSeconds(5)); gate.Wait(1000); }
    public void Meets() => Assert.True(start.SignalAndWait(TimeSpan.FromSeconds(10)));
    public async Task Lives() => await Task.Delay(50, lifetime.Token);
    public void Lasts() { var from = DateTime.UtcNow; Start(); Assert.True(DateTime.UtcNow - from < Limit); }
    public void Compares() { var wait = Waited(); Assert.True(wait.Elapsed < Limit); Assert.True(Limit >= wait.Elapsed); }
    public void Asks() { Assert.True((Waited()).Elapsed < Limit); Assert.True(500 > watch.ElapsedMilliseconds); }
}`, ['W3-limit PlantedTests', 'W1-sleep Sleeps', 'W1-sleep Delays', 'W2-measure Measures', 'W3-limit Hurries', 'W3-limit Meets', 'W1-sleep Lives', 'W2-measure Lasts', 'W2-measure Compares', 'W2-measure Asks']);
});

test('self-test: waiting for the thing itself passes', () => {
  passes(SPEC, `
    const NO_BROWSER = 'no browser at ' + path;
    test('a', async ({ page }, info) => {
      test.skip(info.project.name !== 'chromium', 'one browser is enough');
      test.skip(!found, NO_BROWSER);
      await page.clock.runFor(300);
      await expect(page.locator('a')).toBeVisible({ timeout: 30000 });
      await expect.poll(() => page.evaluate(() => window.count)).toBe(3);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.evaluate(() => { const DAY = 24 * 60 * 60 * 1000; window.entry = { at: Date.now() - 3 * DAY, now: performance.now() }; });
      setTimeout(() => page.close(), 5);
    });`);
  passes(NODE, `
    import { setTimeout as later } from 'node:timers/promises';
    const skip = !there && 'the menu is not there', off = false;
    test('b', { skip }, () => {});
    let gone = false; try { await import('x'); } catch { gone = 'x is not installed'; gone = 'left out: ' + gone; } test('d', { skip: gone }, () => {});
    test('c', { skip: off }, () => { const from = Date.now(); clock.skip(50); const to = Date.now(); assert.equal(to - from, 50); });
    const now = () => Date.now(), hourAgo = () => now() - 3600000, since = from => now() - from;
    test('a', { skip: !there && 'the menu is not there' }, async () => { await later(300); await new Promise(done => setTimeout(done, 5000)); for (const end = Date.now() + 5; Date.now() < end;) await later(1); });`);
  passes(CSHARP, `
public sealed class PlantedTests
{
    // Thread.Sleep(50) would do here too.
    [Fact(Skip = "needs a real server")]
    public async Task Waits()
    {
        await Task.Delay(Timeout.Infinite, ct);
        await Task.Delay(TimeSpan.FromSeconds(3), clock, ct);
        await done.Task.WaitAsync(TimeSpan.FromSeconds(3), gate.Clock);
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(3), _clock);
        Assert.InRange((deadline - DateTimeOffset.UtcNow).TotalMinutes, 55, 65);
        await done.Task.WaitAsync(Until.Hang);
        await done.Task.WaitAsync(ct);
        Assert.False(done.Task.Wait(0));
        Console.WriteLine(runs.Select(run => run.Elapsed));
        Assert.Equal("Thread.Sleep(50)", string.Join(",", names));
        clock.Advance(TimeSpan.FromSeconds(5));
    }
}`);
});
