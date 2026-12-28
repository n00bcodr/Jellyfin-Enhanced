// What a page can see of jsdom, written down as plain data. jsdom-parity.test.mjs makes these observations on the
// accelerated jsdom and, in a second process (this file as the main module, JE_STOCK_JSDOM=1), on jsdom as published,
// and compares the two. An observation must be deterministic: no dates, no randomness beyond the seeded generator.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './setup.mjs';
import { settle } from './clock.mjs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { bootGenerated, config, repo } from '../admin-config-page.mjs';

const pagesDirectory = join(repo, 'Jellyfin.Plugin.JellyfinEnhanced/PluginPages');
const quiet = () => new VirtualConsole();
const open = (html, options) => new JSDOM(html, { url: 'http://jf.test/web/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: quiet(), ...options }).window;
const attempt = action => { try { return action(); } catch (error) { return `${error.name}: ${error.message}`; } };
const digest = text => createHash('sha1').update(text).digest('hex');

/** Every node with its attributes and text, compactly: a difference in the tree shows even where the HTML is the same. */
function outline(root) {
  const lines = [], walker = (root.ownerDocument ?? root).createTreeWalker(root);
  for (let node = walker.currentNode; node; node = walker.nextNode()) {
    lines.push(`${node.nodeType} ${node.namespaceURI ?? ''} ${node.nodeName} ${node.nodeValue ?? ''} ${[...node.attributes ?? []].map(a => `${a.namespaceURI ?? ''}|${a.name}=${a.value}`).join(' ')} ${node.childNodes.length}`);
  }
  return lines;
}

/** Every selector written as a plain string in the product's sources. */
export function productSelectors() {
  const found = new Set();
  const read = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) read(path);
      else if (/\.ts$/.test(entry.name)) for (const [, , text] of readFileSync(path, 'utf8').matchAll(/\b(?:querySelector|querySelectorAll|closest|matches)(?:<[^>()]*>)?\(\s*(['"`])((?:(?!\1)[^\\$\n])+)\1/g)) found.add(text);
    }
  };
  read(join(repo, 'client/src'));
  return [...found].sort();
}

/** One selector of every form: those that differ only in the names in them are read the same way. */
const ofEachForm = selectors => [...new Map(selectors.map(selector => [selector.replace(/(?<!:)(?<![\w-])[a-z][\w-]*/gi, name => (/^[a-z]+$/.test(name) ? 'n' : 'N')), selector])).values()];

/** Selectors for each thing the fast engine reads itself, for each it hands to jsdom's, and for the errors. */
const SELECTORS = [
  '*', 'div', 'DIV', 'body *', 'html > body > *', '#a', '#missing', '#a#a', 'div#a.x', '.x', '.X', '.x.y', '.y.x', 'p.x, div .y', 'p , p', ':root', ':root > body', 'div > p', 'div>p', 'div p > span', 'p + p', 'p ~ p', 'p ~ span', 'h2 + p ~ p',
  '[class]', '[class="x y"]', '[class~=y]', '[class~=""]', '[data-k]', '[data-k="1"]', "[data-k='1']", '[data-k=one]', '[data-k^="o"]', '[data-k$="e"]', '[data-k*="n"]', '[data-k*=""]', '[lang|=en]', '[data-k="ONE" i]', '[type=TEXT]', '[type="text"]', '[data-k="ONE"]', '[DATA-K]',
  ':not(div)', 'div:not(.x)', ':not(.x):not(.y)', ':not(.x, .y)', ':is(p, span).x', ':where(.x) > *', 'div:has(> p)', 'div:has(span)', ':first-child', 'p:last-child', 'p:only-child', 'p:first-of-type', 'span:last-of-type', ':nth-child(2)', 'p:nth-child(2n+1)', 'li:nth-child(odd)', 'li:nth-last-child(2)', 'li:nth-of-type(2)', ':empty', 'div:empty',
  ':checked', 'option:checked', 'input:checked', ':disabled', ':enabled', 'input:disabled', 'fieldset :disabled', ':required', ':optional', ':read-only', ':focus', ':hover', ':active', ':link', 'a:any-link', ':target', ':placeholder-shown', ':scope', ':scope > p', ':defined',
  'svg', 'svg path', 'svg > PATH', 'linearGradient', 'lineargradient', 'svg .x', 'template', 'template *', '#\\31 0', '.a\\:b', '#a\\.b', '.\\31', '.ü', 'x-y', 'p::before', '::before',
  '', ' ', '>', 'p >', '> p', 'p,', ',p', '..x', '#', '[', '[x', '[x=', 'p:nope', 'p::nope', ':not()', ':not(', 'p:nth-child(x)', '!', 'p{', '1a', 'p  p', '\tp\n', 'p/**/',
];
const FIXTURE = `<h2>t</h2><div id="a" class="x"><p class="x y" data-k="1">1</p><p class="y">2<span class="x">s</span></p><p data-k="one" lang="en-GB">3</p></div>
<div id="b" class="  y   x "><span></span><p>only</p><div></div><!-- c --></div><div id="10" class="a:b 1 ü"><b id="a.b">b</b></div><div id="a">twice</div>
<ul><li>1<li class="X">2<li>3<li>4</ul><a href="#x" name="link">l</a><a>no</a><img name="pic"><form id="f" name="form1"><fieldset disabled><legend><input name="l"></legend><input type="text" value="v" required><textarea></textarea></fieldset>
<input type="checkbox" checked id="c1"><label for="c1">c</label><label>r<input type="radio" name="g" value="1" checked></label><input type="radio" name="g" value="2"><input type="radio" name="g" value="3"><select><option>1<option selected value="two">2<optgroup label="o" disabled><option>3</optgroup></select><button disabled>x</button><input placeholder="p"></form>
<table><tr><td>1<td>2</table><svg viewBox="0 0 1 1"><linearGradient id="g"/><path class="x" d="M0 0"/><foreignObject><p class="x">f</p></foreignObject></svg><template><p class="x">t</p></template><x-y class="x">c</x-y><p>a<b>b<p>c</b>d`;

function selections(window, selectors, { perElement = 0 } = {}) {
  const { document } = window, all = [...document.querySelectorAll('*')], order = new Map(all.map((element, i) => [element, i]));
  const at = element => (element === null ? null : order.get(element) ?? 'outside');
  const every = perElement ? Math.max(1, Math.floor(all.length / perElement)) : 0, sample = every ? all.filter((_, i) => i % every === 0) : [];
  return Object.fromEntries(selectors.map(selector => [selector, [
    attempt(() => { const found = [...document.querySelectorAll(selector)].map(at); return found.length > 40 ? digest(found.join()) : found.join(); }), attempt(() => at(document.querySelector(selector))),
    ...sample.map(element => attempt(() => `${element.matches(selector)} ${at(element.closest(selector))} ${element.querySelectorAll(selector).length}`)),
  ]]));
}

/** A small generator, so that both processes make the same changes. */
function seeded(seed) { return below => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % below; }; }

export const observations = {
  'the markup of every page the plugin serves': () => Object.fromEntries([
    ...readdirSync(pagesDirectory).filter(name => name.endsWith('.html')).map(name => join(pagesDirectory, name)), join(config, 'mediaTagsPage.html'), join(config, 'configPage.html'),
  ].map(path => {
    const markup = readFileSync(path, 'utf8'), window = open(markup), lines = outline(window.document);
    // The same markup set on an element of a page: another way through the parser.
    const holder = window.document.createElement('div');
    if (markup.length < 1e6) holder.innerHTML = markup;
    return [path.slice(repo.length), [lines.length, digest(lines.join('\n')), digest(window.document.documentElement.outerHTML), digest(outline(holder).join('\n'))]];
  })),

  'markup that needs correcting': () => {
    const window = open(FIXTURE), { document } = window;
    const pieces = ['', 'text', '<', '&amp;&lt;&nope;&#65;&nbsp;', '<p>a<p>b', '<b><i>x</b>y</i>', '<tr><td>1', '<table><tr><td>1</td></tr>x</table>', '<table><p>in</p></table>', '<li>a<li>b', '<option>1<option>2', '<select><div>x</div></select>', '<br></br>', '</p>', '<img src=a alt="b">', '<svg><circle/><title>t</title></svg><circle>', '<math><mi>x</mi></math>', '<template><td>1</td></template>', '<textarea>\n<p></textarea>', '<pre>\n\nx</pre>',
      '<script>var a = "</p>";</script>', '<style>a > b {}</style>', '<!-- c --><!doctype html><!-->', '<body class="z"><head><html lang="x">', '<a href=1><a href=2>', '<div a=1 a=2 A=3 b></div>', '<button><button>', '<form><form><input></form></form>', '<noscript><p>n</p></noscript>', '<iframe>x<p></iframe>', '<h1><h2>x', 'a\0b\r\nc', '<x-y><z></x-y>', '<p title="a&quot;b\'c">', '<input value="1"><input type=hidden>', '<frameset>', '<plaintext>x</p>'];
    return [digest(outline(document).join('\n')), window.document.body.innerHTML, ...pieces.flatMap(piece => ['div', 'table', 'tbody', 'tr', 'select', 'ul', 'p', 'template', 'textarea', 'title', 'script', 'pre'].map(name => {
      const element = document.createElement(name);
      element.innerHTML = piece;
      const twice = document.createElement(name);
      twice.innerHTML = piece;
      if (twice.innerHTML !== element.innerHTML) throw new Error(`parsed twice differently: ${piece}`);
      return `${name}: ${element.innerHTML} ${outline(element.content ?? element).length}`;
    })), (document.body.insertAdjacentHTML('afterbegin', '<i>1</i><tr>'), document.body.insertAdjacentHTML('beforeend', '<i>2</i>'), document.body.innerHTML.length)];
  },

  'selectors of every form the product uses': () => {
    const window = open(readFileSync(join(config, 'configPage.html'), 'utf8')), { body } = window.document;
    for (const heavy of body.querySelectorAll('script, style')) heavy.remove();
    body.insertAdjacentHTML('beforeend', FIXTURE);
    return [selections(window, ofEachForm(productSelectors()), { perElement: 4 })];
  },

  'selectors of every form': () => {
    const window = open(FIXTURE), first = selections(window, SELECTORS, { perElement: 25 });
    window.document.querySelector('fieldset').disabled = false;
    window.document.querySelector('[value="3"]').checked = true;
    window.document.querySelector('[value="3"]').focus();
    window.document.getElementById('a').id = 'z';
    window.document.getElementById('b').className = 'x';
    const detached = window.document.createElement('div'), fragment = window.document.createDocumentFragment();
    detached.innerHTML = fragment.appendChild(window.document.createElement('section')).innerHTML = FIXTURE;
    const within = root => SELECTORS.map(selector => attempt(() => [...root.querySelectorAll(selector)].map(e => e.nodeName + e.id).join()));
    const xml = new window.DOMParser().parseFromString('<Root><Item ID="1" id="a" class="x"/><item/></Root>', 'text/xml');
    // The last element loses a class or an attribute and is moved to the front; then another element, or that one again, gets the key: still document order.
    const movedOrder = () => {
      const out = [];
      for (const [markup, sel, drop, add] of [
        ['<!doctype html><div id=r><p id=a class=c><p id=y><p id=b class=c><p id=z class=c></div>', '.c', z => z.classList.remove('c'), y => y.classList.add('c')],
        ['<!doctype html><div id=r><p id=a data-k=on><p id=y><p id=b data-k=on><p id=z data-k=on></div>', '[data-k]', z => z.removeAttribute('data-k'), y => y.setAttribute('data-k', 'on')],
        ['<!doctype html><div id=r><p id=a data-k=on><p id=y><p id=b data-k=on><p id=z data-k=on></div>', '[data-k="on"]', z => z.removeAttribute('data-k'), y => y.setAttribute('data-k', 'on')],
      ]) for (const who of ['y', 'z']) {
        const w = open(markup), { document: d } = w;
        const r = d.getElementById('r'), y = d.getElementById(who), z = d.getElementById('z');
        const ids = () => [[...d.querySelectorAll(sel)].map(e => e.id).join(), d.querySelector(sel)?.id ?? null];
        const s1 = ids();
        drop(z);
        r.prepend(z);
        const s2 = ids();
        add(y);
        const s3 = ids();
        out.push([sel, who, s1, s2, s3]);
      }
      return out;
    };
    return [first, selections(window, SELECTORS), within(detached), within(fragment), within(xml), within(open('<!-- quirks --><p id="A" class="X x">q</p>'.replace('<!--', '<p></p><!--')).document), movedOrder()];
  },

  'random changes to a page': async (seed = 7, changes = 1500) => {
    const window = open(FIXTURE), { document } = window, pick = seeded(seed), log = [];
    const nodes = [...document.body.querySelectorAll('*')];
    const live = [document.getElementsByClassName('x'), document.getElementsByTagName('p'), document.getElementsByName('g'), document.forms, document.getElementById('f').elements, document.getElementById('b').childNodes, document.getElementById('b').children, document.querySelector('select').options];
    const observer = new window.MutationObserver(list => { for (const r of list) log.push(`${r.type} ${name(r.target)} +${[...r.addedNodes].map(name)} -${[...r.removedNodes].map(name)} ${name(r.previousSibling)} ${name(r.nextSibling)} ${r.attributeName} ${r.oldValue}`); });
    const known = new Map();
    const name = node => { if (!node) return '-'; if (!known.has(node)) known.set(node, `${node.nodeName}${known.size}`); return known.get(node); };
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
    const range = document.createRange(), iterator = document.createNodeIterator(document.body);
    const one = () => nodes[pick(nodes.length)];
    const steps = [
      () => one().appendChild(one()), () => one().insertBefore(one(), one()), () => { const e = one(); e.insertBefore(one(), e.childNodes[pick(3)] ?? null); }, () => one().remove(), () => one().removeChild(one()), () => one().before(one(), 'text'), () => one().replaceWith(one()),
      () => one().replaceChildren(one(), one()), () => { document.body.append(one()); }, () => { one().className = ['x', 'y', 'x y', '', 'z  x'][pick(5)]; }, () => one().classList.toggle('y'), () => { one().id = ['a', 'b', 'c1', ''][pick(4)]; }, () => one().removeAttribute(['id', 'class', 'name', 'style'][pick(4)]),
      () => one().setAttribute('name', ['g', 'pic', 'form1'][pick(3)]), () => { one().textContent = 't'; }, () => { const e = document.createElement(['p', 'li', 'input', 'span', 'option'][pick(5)]); e.className = 'x'; nodes.push(e); one().append(e); }, () => { const e = one(); if (e.childElementCount < 3) e.innerHTML = '<p class="x">n<b>b</b></p>'; },
      () => { const f = document.createDocumentFragment(); f.append(one(), one()); one().appendChild(f); }, () => { nodes.push(one().cloneNode(true)); }, () => range.setStart(one(), 0), () => { const e = one(); range.setEnd(e, e.childNodes.length); }, () => { const e = one(); range.selectNode(e); }, () => { if (pick(4) === 0) range.deleteContents(); }, () => one().focus?.(), () => one().blur?.(),
      () => { iterator.nextNode(); }, () => { one().style.color = ['red', 'blue', ''][pick(3)]; }, () => { const e = one(); if (e.type === 'radio') e.checked = true; }, () => one().normalize(), () => { document.body.innerHTML.length; },
    ];
    for (let i = 0; i < changes; i++) {
      const what = pick(steps.length);
      const failed = attempt(() => { steps[what](); });
      const state = [failed ?? '', name(range.startContainer), range.startOffset, name(range.endContainer), range.endOffset, name(iterator.referenceNode), name(document.activeElement)];
      if (i % 10 === 0) state.push(...live.map(list => list.length), live.map(list => name(list[0])), ...['.x', '#a', '#a .x', 'p > b', '.x + *', 'input:checked', 'p:nth-child(2)', 'form *'].map(s => [...document.querySelectorAll(s)].map(name).join('.')), name(document.getElementById('a')), [].concat(window.form1 ?? [], window.pic ?? []).length, [...(document.querySelector('label')?.control?.labels ?? [])].map(name), one().compareDocumentPosition(one()), one().contains(one()), one().isEqualNode(one()));
      log.push(`${i} ${what} ${state.join(' ')}`);
      if (i % 500 === 0) await settle(0);
      if (document.body.childElementCount < 3) document.body.append(...nodes.slice(0, 20));
    }
    await settle(0);
    return [log.length, ...Array.from({ length: Math.ceil(log.length / 200) }, (_, i) => digest(log.slice(i * 200, i * 200 + 200).join('\n'))), document.body.innerHTML];
  },

  'computed styles and inline styles': () => {
    const css = readFileSync(join(config, 'jeAdmin.css'), 'utf8');
    const window = open(`<style>${css}</style><style>.x { color: red; margin: 1px 2px; display: flex } #a { color: blue !important } p.y { visibility: hidden; font: 12px/1 serif; background: url(a.png) no-repeat red } @media (min-width: 1px) { .x { color: green } } p:hover { color: pink } .x::before { content: "a" } .x:nope { color: grey }</style>` + FIXTURE + '<div class="jea-layout"><button class="jea-tab active">t</button><div class="jea-card"><input type="checkbox"><span class="hidden">h</span></div></div>');
    const { document } = window, all = [...document.body.querySelectorAll('*')].filter((element, i) => i % 3 === 0 || element.matches('.x, .y, .hidden, .jea-tab'));
    const read = () => all.map(element => { const style = window.getComputedStyle(element); return `${style.length} ${style.cssText} ${style.display}|${style.visibility}|${style.color}|${style.getPropertyValue('margin-left')}`; });
    const first = read();
    const element = document.querySelector('.y'), { style } = element, texts = [];
    const observer = new window.MutationObserver(() => {});
    observer.observe(element, { attributes: true, attributeOldValue: true });
    for (const change of [
      () => { style.color = 'RED'; }, () => { style.color = 'nonsense(1'; }, () => { style.color = 'red'; }, () => { style.setProperty('color', 'red', 'important'); }, () => { style.setProperty('--a', ' 1 '); }, () => { style.margin = '1px 2px 3px'; }, () => { style.marginLeft = '5px'; }, () => { style.border = '1px solid #fff'; }, () => { style.borderColor = 'rgba(0,0,0,.5)'; },
      () => { style.width = '10'; }, () => { style.width = 0; }, () => { style.width = 'calc(1px + 2%)'; }, () => { style.removeProperty('margin'); }, () => { style.cssText = 'top:1px;;left:2PX;bad;color:blue!important'; }, () => { element.setAttribute('style', 'height: 1em; height: x'); }, () => { style.height = ''; }, () => { style.background = 'red url(x) top'; }, () => { style.flex = '1 1 0'; }, () => { style.display = 'none'; }, () => { element.removeAttribute('style'); }, () => { style.opacity = 0.5; }, () => { style.zIndex = null; },
    ]) texts.push([attempt(change), style.cssText, style.length, Array.from(style).join(), element.getAttribute('style'), observer.takeRecords().length, window.getComputedStyle(element).display]);
    window.getComputedStyle(element).cssText;
    // A sheet belongs to its document, also when another one had the same text.
    const other = open(`<style>.x { color: red }</style><p class="x">1`), same = open(`<style>.x { color: red }</style><p class="x">1`);
    other.document.styleSheets[0].insertRule('.x { color: blue }', 1);
    other.document.styleSheets[0].cssRules[0].style.margin = '3px';
    const rules = w => [...w.document.styleSheets[0].cssRules].map(rule => rule.cssText).concat(w.getComputedStyle(w.document.querySelector('.x')).cssText);
    // Sheet own keys and parentStyleSheet back-pointers must match stock cssom before and after reading cssRules.
    const inspected = open('<style>.x { color: red } @media screen { .y { color: blue } }</style>');
    const sh = inspected.document.styleSheets[0];
    const sheetOwnBefore = [Object.keys(sh), Object.getOwnPropertyNames(sh), Object.hasOwn(sh, '_jeMaster'), Object.hasOwn(sh, 'insertRule'), Object.hasOwn(sh, 'deleteRule')];
    const parentMatches = [...sh.cssRules].map(r => r.parentStyleSheet === sh);
    const mediaChildMatches = sh.cssRules[1].cssRules[0].parentStyleSheet === sh;
    const sheetOwnAfter = [Object.keys(sh), Object.getOwnPropertyNames(sh), Object.hasOwn(sh, '_jeMaster'), Object.hasOwn(sh, 'insertRule'), Object.hasOwn(sh, 'deleteRule')];
    document.querySelector('style').remove();
    return [first, texts, rules(other), rules(same), read(), [...document.styleSheets].map(sheet => [...sheet.cssRules].map(rule => rule.cssText)), sheetOwnBefore, parentMatches, mediaChildMatches, sheetOwnAfter];
  },

  'attributes, dataset and labels': () => {
    const window = open(FIXTURE), { document } = window, element = document.getElementById('a'), out = [];
    const see = value => out.push(attempt(value));
    element.setAttribute('Data-Some-Thing', '1'); element.dataset.otherThing = 2; element.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', 'u'); element.setAttributeNS(null, 'MiXed', 'm');
    see(() => JSON.stringify(element.dataset)); see(() => element.dataset.someThing); see(() => element.dataset.none === undefined); see(() => 'otherThing' in element.dataset); see(() => { element.dataset['a-b'] = 1; }); see(() => delete element.dataset.otherThing); see(() => element.outerHTML);
    see(() => element.getAttribute('XLINK:HREF')); see(() => element.getAttributeNS('http://www.w3.org/1999/xlink', 'href')); see(() => element.getAttribute('mixed')); see(() => element.hasAttribute('xlink:href')); see(() => element.attributes.length); see(() => element.attributes.id.value); see(() => element.getAttributeNames().join());
    see(() => { const attribute = element.getAttributeNode('id'); element.removeAttributeNode(attribute); attribute.value = 'moved'; document.getElementById('b').setAttributeNode(attribute); return [document.getElementById('moved').className, document.getElementById('b')].join(); });
    see(() => element.toggleAttribute('hidden')); see(() => element.hidden); see(() => { element.setAttribute('1x', ''); }); see(() => document.createAttribute('Q').name);
    const [box, label] = [document.getElementById('c1'), document.querySelector('label')];
    see(() => label.control === box); see(() => box.labels.length); see(() => { label.htmlFor = 'nothing'; return `${label.control} ${box.labels.length}`; }); see(() => { document.body.append(Object.assign(document.createElement('label'), { htmlFor: 'c1' })); return box.labels.length; });
    see(() => { label.htmlFor = 'c1'; label.click(); return box.checked; });
    const radios = [...document.querySelectorAll('[type=radio]')];
    see(() => { radios[1].click(); return radios.map(r => r.checked).join(); }); see(() => { radios[2].checked = true; return radios.map(r => r.checked).join(); }); see(() => { radios[0].name = 'other'; radios[0].checked = true; return radios.map(r => r.checked).join(); }); see(() => { document.getElementById('f').reset(); return radios.map(r => r.checked).join(); });
    see(() => document.querySelector('select').value); see(() => { document.querySelector('select').value = '1'; return document.querySelector('select').selectedIndex; }); see(() => window.form1 === document.getElementById('f')); see(() => window.c1 === box); see(() => window.pic.nodeName); see(() => String(window.nothing));
    return out;
  },

  'the interfaces of a window': async () => {
    const window = open('<div id="a"></div><z-pre k="1"></z-pre>'), out = [];
    const see = code => out.push(`${code} => ${attempt(() => String(window.eval(code)).slice(0, 300))}`);
    // MutationObserver microtask order vs Promise.resolve: unwatched mutation -> promise -> watched mutation must still deliver observer first.
    {
      const moWin = open('<!doctype html><div id="u"></div><div id="w"></div>');
      const order = [];
      const mo = new moWin.MutationObserver(() => order.push('observer'));
      mo.observe(moWin.document.getElementById('w'), { attributes: true });
      moWin.document.getElementById('u').setAttribute('data-a', '1');
      Promise.resolve().then(() => order.push('promise'));
      moWin.document.getElementById('w').setAttribute('data-b', '2');
      await Promise.resolve();
      await Promise.resolve();
      out.push(`mo-promise-order => ${order.join(',')}`);
      moWin.close();
    }
    out.push(Object.getOwnPropertyNames(window).sort().join());
    for (const code of [
      'class Pre extends HTMLElement { connectedCallback() { this.log = (this.log || "") + "c"; } disconnectedCallback() { this.log = (this.log || "") + "d"; } attributeChangedCallback(...a) { this.log = (this.log || "") + "a:" + a.join(); } static observedAttributes = ["k"]; }; customElements.define("z-pre", Pre); const pre = document.querySelector("z-pre"); pre.remove(); pre.log',
      'Object.keys(window).join()', 'Event.name', 'window.Event === Event', 'new KeyboardEvent("x") instanceof Event', 'Object.getPrototypeOf(WheelEvent) === MouseEvent', 'Object.getPrototypeOf(HTMLDivElement).name', 'document.getElementById("a") instanceof HTMLDivElement', 'document.getElementById("a").constructor === HTMLDivElement', 'Object.prototype.toString.call(document.body)',
      'new DOMException("a", "b") instanceof Error', 'NodeFilter.SHOW_TEXT', 'new Image(3).width', 'Image.prototype === HTMLImageElement.prototype', 'new Option("a", "b").value', 'HTMLDocument === Document', 'window.hasOwnProperty("Event")', 'JSON.stringify(Object.getOwnPropertyDescriptor(window, "Event"))', 'new Audio("a").src', 'JSON.stringify(Object.getOwnPropertyDescriptor(window, "Audio"))', 'Object.getOwnPropertyNames(HTMLInputElement.prototype).join()', 'Object.getOwnPropertyNames(Node).join()',
      'window.MutationObserver = 5; MutationObserver', 'MouseEvent = class Foo {}; MouseEvent.name', 'new WheelEvent("a") instanceof MouseEvent', 'delete window.Node; typeof Node', 'HTMLElement.prototype.focus = function () { return 7; }; document.createElement("p").focus()', 'typeof structuredClone', 'new Date().getTimezoneOffset()', 'Date.name + Date.length', 'typeof Date()', 'new Date(2020, 1).getTime()', 'new Date() instanceof Date', '({}).toString.call(new Date())', 'typeof performance.now()',
      'class X extends HTMLElement { connectedCallback() { this.on = (this.on ?? 0) + 1; } disconnectedCallback() { this.off = true; } attributeChangedCallback(...a) { this.seen = a.join(); } static observedAttributes = ["k"]; }; customElements.define("x-y", X); document.body.innerHTML = "<x-y k=1></x-y>"; const made = document.body.firstChild; made instanceof X', 'made.on + made.seen', 'made.remove(); made.off', 'document.body.append(made); made.on',
      'const host = document.createElement("div"); document.body.append(host); const shadow = host.attachShadow({ mode: "open" }); shadow.innerHTML = "<p class=x>1</p><slot></slot>"; host.innerHTML = "<b>2</b>"; shadow.querySelector("slot").assignedNodes().length', 'shadow.querySelectorAll(".x").length + document.querySelectorAll(".x").length', 'shadow.querySelector("p").getRootNode() === shadow', 'shadow.querySelector(":host") + ""', 'host.remove(); shadow.querySelector("p").isConnected',
    ]) see(code);
    // What windows.cjs shares between windows or defines on demand: handler properties and XPath.
    for (const other of [open('<p>a<b>c</b></p>'), open('')]) for (const code of [
      'onclick', 'window.n = 0; window.onclick = function () { n += this === window ? 1 : 100; }; dispatchEvent(new Event("click")); n', 'onresize = () => { n += 10; }; dispatchEvent(new Event("resize")); n', 'onclick === window.onclick', 'onclick = 5; onclick', 'onresize = null; dispatchEvent(new Event("resize")); n', 'onerror = (...all) => { n = all.length; }; dispatchEvent(new ErrorEvent("error", { message: "m" })); n', 'typeof onbeforeunload', 'delete window.onload; "onload" in window', 'JSON.stringify(Object.getOwnPropertyDescriptor(window, "onblur"))',
      'document.evaluate("//b", document, null, XPathResult.STRING_TYPE, null).stringValue', 'XPathException.name + typeof XPathEvaluator + typeof XPathExpression', 'Object.getOwnPropertyNames(Document.prototype).sort().join()', 'typeof document.createExpression("//p").evaluate',
    ]) out.push(`${code} => ${attempt(() => String(other.eval(code)).slice(0, 5000))}`);
    // What is made when a page first reads it, and addresses, which are parsed once: each reader has its own.
    for (const own of [open(''), open('', { url: 'http://[::1]:8096/web/?a=1#b' })]) for (const code of [
      'navigator === window.navigator && navigator instanceof Navigator', 'navigator.userAgent + navigator.language + navigator.plugins.length', 'screen.width + "x" + screen.height + (screen === screen)', 'performance === performance && performance.timeOrigin > 0 && performance.now() >= 0',
      'crypto.getRandomValues(new Uint8Array(4)).length + String(crypto)', '[locationbar, menubar, personalbar, scrollbars, statusbar, toolbar].map(bar => bar.visible + String(bar) + (bar === locationbar)).join()', 'typeof external.AddSearchProvider + String(external)',
      '["navigator", "screen", "crypto", "performance", "external", "toolbar"].map(name => { const { get, set, ...rest } = Object.getOwnPropertyDescriptor(window, name); return name + get.name + typeof set + JSON.stringify(rest); }).join()',
      'screen = 5; screen + typeof Object.getOwnPropertyDescriptor(window, "screen").value', 'navigator = 5; typeof navigator', 'toolbar = 1; toolbar + String(menubar)',
      'const first = new URL(location.href), second = new URL(location.href); first.pathname = "/x/y"; first.searchParams.append("c", "2"); first.host = "other:1"; first.hash = ""; [first.href, second.href, second.host, location.href, document.URL].join()',
      'new URL("../z?q", location.href).href + new URL("mailto:a@b").href + new URL("mailto:a@b").pathname', 'history.replaceState(null, "", "#/n"); location.href + new URL(location.href).hash', 'new URL("http://")', 'new URL("http://")', 'String(URL.canParse("nope")) + URL.canParse("http://a")',
    ]) out.push(`${code} => ${attempt(() => String(own.eval(code)).slice(0, 5000))}`);
    // After shadow trees and custom elements have been used, jsdom's own steps run for them; the page still behaves.
    const later = open(FIXTURE);
    later.document.getElementById('a').append(later.document.getElementById('b'));
    out.push(later.document.body.innerHTML, later.document.querySelectorAll('#a .x').length);
    // Events: order, bubbling, once, and handlers set as attributes and properties.
    const events = open('<div id="o"><p id="i"><b>x</b></p></div>', { runScripts: 'dangerously' }), heard = [];
    events.heard = heard;
    for (const id of ['o', 'i']) for (const capture of [true, false]) events.document.getElementById(id).addEventListener('click', event => heard.push(`${id}${capture}${event.eventPhase}`), { capture, once: capture });
    events.document.getElementById('i').onclick = () => { heard.push('property'); return false; };
    events.document.getElementById('o').setAttribute('onclick', 'heard.push("attribute " + event.defaultPrevented)');
    for (let i = 0; i < 2; i++) events.document.querySelector('b').click();
    out.push(heard.join(), String(events.document.getElementById('o').onclick), String(events.document.getElementById('i').onfocus));
    return out;
  },
};

/** Too slow on the published jsdom for every run (about 20 CPU seconds): made with JE_JSDOM_PARITY=full. */
const thorough = {
  'the running admin page, and every selector on it': async () => {
    const page = bootGenerated();
    await page.ready(); page.show(); await settle(200);
    const seen = [page.logged, digest(outline(page.document).join('\n')), selections(page.window, productSelectors())];
    page.close();
    return seen;
  },
  'random changes to a page, forty times': async () => {
    const seen = [];
    for (let seed = 1; seed <= 40; seed++) seen.push(await observations['random changes to a page'](seed * 7919));
    return seen;
  },
};
if (process.env.JE_JSDOM_PARITY === 'full') Object.assign(observations, thorough);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const seen = {};
  for (const [name, observe] of Object.entries(observations)) seen[name] = await observe();
  process.stdout.write(JSON.stringify(seen), () => process.exit(0));
}
