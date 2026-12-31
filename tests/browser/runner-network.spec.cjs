// The suite's own runner, not Jellyfin Enhanced: its Chromium must not hear of changes to this machine's network
// (runner/still.cjs), or a docker network that comes or goes costs a test one of its page's scripts.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { canBeStill, whatBroke } = require('./runner/still.cjs');

/** All processes under `top`, by the parent that each one names. */
function below(top) {
  const parents = new Map(fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(pid => { try { return [pid, fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ')[1]]; } catch { return [pid]; /* it has ended */ } }));
  const isBelow = pid => { const parent = parents.get(pid); return parent !== undefined && (parent === String(top) || isBelow(parent)); };
  return [...parents.keys()].filter(isBelow);
}
const socketsOf = pid => { try { return fs.readdirSync(`/proc/${pid}/fd`).map(fd => { try { return fs.readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/)?.[1]; } catch { return undefined; } }).filter(Boolean); } catch { return []; } };

test('Chromium hears of network changes only where nothing can keep them from it', { tag: '@chromium-only' }, async ({ page, baseURL }) => {
  expect(whatBroke()).toBeUndefined();
  const kept = Boolean(process.env.JE_BROWSER_RUNNER) && canBeStill();   // Playwright Test starts its browsers itself, as they always start
  await page.goto(baseURL);    // its network process is up
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  if (process.platform !== 'linux') { expect(kept).toBe(false); return; }   // nothing there says who listens
  const browser = below(process.pid);
  expect(browser.flatMap(socketsOf).length).toBeGreaterThan(0);
  const news = new Set(fs.readFileSync('/proc/net/netlink', 'utf8').split('\n').slice(1).map(line => line.trim().split(/\s+/)).filter(row => row[1] === '0').map(row => row.at(-1)));
  expect(browser.filter(pid => socketsOf(pid).some(socket => news.has(socket))).length > 0).toBe(!kept);
});
