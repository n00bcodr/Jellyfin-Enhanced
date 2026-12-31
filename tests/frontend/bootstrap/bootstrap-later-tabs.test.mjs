import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, TAB_MODULES, until } from '../helpers/loader-harness.mjs';

// Home opened straight at a tab JE adds (client/src/bootstrap/loader/early.ts, letLaterTabsWait). Modelled on Jellyfin 12:
// maintabsmanager.js writes its bar with its own two tabs, has it upgraded, and selects the tab the address names, all in one
// task; emby-tabs.js keeps its functions on the prototype every bar shares.
function tabBar(window) {
  const { document, CustomEvent } = window, active = 'emby-tab-button-active', selected = [];
  const shared = Object.create(window.HTMLDivElement.prototype);
  shared.selectedIndex = function (index) {
    if (index == null) return this.selectedTabIndex || 0;
    const before = this.selectedTabIndex, button = this.querySelectorAll('.emby-tab-button')[index];
    this.selectedTabIndex = index;
    if (before !== index) this.querySelector(`.${active}`)?.classList.remove(active);
    button.classList.add(active); // Not there: "Cannot read properties of undefined (reading 'classList')".
    selected.push(index);
    this.dispatchEvent(new CustomEvent('beforetabchange', { detail: { selectedTabIndex: index } }));
    document.querySelectorAll('.tabContent').forEach((panel, i) => panel.classList.toggle('is-active', i === index));
    return undefined;
  };
  // webcomponents.js makes what stands inside an element with it, and says whether that is on the page: a list hears its cards only then.
  const menus = [], openMenu = ({ target }) => menus.push(target.closest('.card').dataset.id);
  const upgrade = (root, attached) => {
    root.querySelectorAll('[is="emby-tabs"]').forEach(bar => Object.setPrototypeOf(bar, shared));
    if (attached) root.querySelectorAll('[is="emby-itemscontainer"]').forEach(list => list.addEventListener('click', openMenu));
  };
  window.CustomElements = { upgradeSubtree: upgrade };
  return { selected, menus, upgrade, makeBar(index) {
    const header = document.querySelector('header');
    header.innerHTML = `<div is="emby-tabs"><div class="emby-tabs-slider"><button class="emby-tab-button" data-index="0"></button><button class="emby-tab-button" data-index="1"></button></div></div>`;
    window.CustomElements.upgradeSubtree(header);
    const bar = header.firstElementChild;
    bar.addEventListener('click', event => bar.selectedIndex(Number(event.target.dataset.index)));
    bar.selectedIndex(index);
    return bar;
  } };
}

function open(t, hash, publicConfig = {}) {
  let bars;
  const page = bootLoader(t, { manifest: TAB_MODULES, groups: [], real: TAB_MODULES, publicConfig, url: `http://jellyfin.test/web/index.html${hash}`,
    beforeLoader: window => { bars = tabBar(window); },
    html: '<header></header><main><div class="page" id="indexPage"><div class="tabContent pageTabContent" data-index="0"></div><div class="tabContent pageTabContent" data-index="1"></div></div></main>' });
  return Object.assign(page, bars, { document: page.window.document });
}

test("Home opened at one of JE's tabs: Jellyfin does not fail over a tab that is not there yet, and it is selected once it is", async t => {
  const page = open(t, '#/home?tab=2&jeTab=activity', { ActivityFeedEnabled: true, ActivityFeedUseNativeTab: true });
  page.window.CustomElements.upgradeSubtree(page.document.querySelector('main')); // Anything else before the bar.
  const bar = page.makeBar(2);
  assert.equal(bar.selectedIndex(), 2, 'the bar notes it, as Jellyfin does');
  assert.deepEqual(page.selected, []);
  assert.equal(page.window.CustomElements.upgradeSubtree, page.upgrade, "Jellyfin's function is its own again");

  await page.booted();
  await until(() => page.document.querySelector('.tabContent.is-active .jellyfinenhanced.activity'));
  assert.deepEqual([...page.document.querySelectorAll('.emby-tab-button-active')].map(button => button.id), ['je-native-tab-btn-activity']);
  assert.deepEqual(page.selected, [2]);

  // Home made anew: another bar of the same kind.
  assert.doesNotThrow(() => page.makeBar(2));
});

for (const [where, onPage, menus] of [['on the page', true, ['film']], ['not on the page yet', false, []]]) {
  test(`JE opened at a title's page, not at Home: the ⋮ of a card in a list that Jellyfin makes ${where} opens ${menus.length ? 'its menu' : 'nothing'}`, t => {
    const page = open(t, '#/details?id=film'), main = page.document.querySelector('main');
    main.innerHTML = '<div is="emby-scroller"><div is="emby-itemscontainer"><div class="card" data-id="film"><button data-action="menu"></button></div></div></div>';
    page.window.CustomElements.upgradeSubtree(main.firstElementChild, onPage);
    main.querySelector('button').click();
    assert.deepEqual(page.menus, menus);
  });
}

test("Jellyfin's own tabs are selected as before", t => {
  const page = open(t, '#/home?tab=1');
  assert.deepEqual([page.makeBar(1).selectedIndex(), page.selected], [1, [1]]);
});

test('an old link to a page whose tab is gone opens Home, not another tab that has its number now, and Back does not lead to it', async t => {
  const page = open(t, '#/home?tab=2&jeTab=activity', { ActivityFeedEnabled: false, ActivityFeedUseNativeTab: true, CalendarPageEnabled: true, CalendarUseNativeTab: true });
  const { history, location } = page.window, entries = history.length;
  page.makeBar(2);
  await page.booted();
  await until(() => page.document.getElementById('je-native-tab-btn-calendar'));
  assert.deepEqual([location.hash, history.length, page.selected], ['#/home', entries, [0]]);
  assert.equal(page.document.querySelector('.tabContent.is-active').dataset.index, '0');
});

test('a link whose tab is gone moves nobody who looks at another tab of Home', async t => {
  const page = open(t, '#/home?tab=2&jeTab=activity', { ActivityFeedEnabled: false });
  page.makeBar(1);
  await page.booted();
  assert.deepEqual([page.window.location.hash, page.selected], ['#/home?tab=2&jeTab=activity', [1]]);
});
