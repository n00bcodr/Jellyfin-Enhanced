// The client's scripts in the JavaScript of 2015 (ES5), for browsers that cannot read today's: TVs whose browser is older than
// Chromium 80, back to the 38 of LG's of 2016. One `?.` costs such a browser the whole script. The server sends these to nobody
// else (Features/Platform/Services/ClientScriptBundle.cs, "Old copy"), so every other browser gets the files it always got.
//
// They are made while the plugin is packed (scripts/pack-embedded.mjs), of the minified twins, and are not in the repository:
// only the loader is (old/js/plugin.js, scripts/client-build.mjs `oldLoader`), since it differs in more than its syntax. What a
// script asks of the browser is not made here: client/src/bootstrap/loader/old-engine.ts brings what such a browser lacks.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/** What the copies are made by: with another one of these they are made again. */
export const MADE_BY = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url)))
  .update(['esbuild', 'typescript'].map(name => require(`${name}/package.json`).version).join()).update(process.versions.unicode).digest('hex').slice(0, 16);

/** Whether this is the path of an old copy, `old/js/<path>`. */
export const isOldCopy = path => path.startsWith('old/');

/** What an old copy is made of: the loader's own file, else the minified twin. */
export const sourceOf = (pluginDirectory, path) => {
  const own = join(pluginDirectory, path);
  return readFileSync(existsSync(own) ? own : join(pluginDirectory, path.replace(/^old\//, 'min/')));
};

const unit = code => `\\u${code.toString(16).padStart(4, '0')}`;
const range = ([from, to]) => from === to ? unit(from) : `${unit(from)}-${unit(to)}`;

/**
 * What one character of a regular expression with the flag u can be (`[\p{L}\p{N}]`), in one without it, which counts in halves
 * above U+FFFF: asked of this Node for each character there is, so that it is exactly that. (Half a character alone is none.)
 */
function anyOf(set) {
  const is = new RegExp(`^${set}$`, 'u'), plain = [], halves = new Map();
  const add = (ranges, code) => { const last = ranges.at(-1); if (last?.[1] === code - 1) last[1] = code; else ranges.push([code, code]); };
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff || !is.test(String.fromCodePoint(code))) continue;
    if (code <= 0xffff) { add(plain, code); continue; }
    const first = 0xd800 + (code - 0x10000 >> 10);
    if (!halves.has(first)) halves.set(first, []);
    add(halves.get(first), 0xdc00 + (code - 0x10000 & 0x3ff));
  }
  const firsts = new Map();
  for (const [first, ranges] of halves) { const second = ranges.map(range).join(''); add(firsts.get(second) ?? firsts.set(second, []).get(second), first); }
  const pairs = [...firsts].map(([second, ranges]) => `[${ranges.map(range).join('')}][${second}]`);
  return `(?:${[...plain.length ? [`[${plain.map(range).join('')}]`] : [], ...pairs].join('|')})`;
}

/** A regular expression without the flags u (Chrome 50) and s (62), or null when it has neither. (One with y is made with `new RegExp`, which Jellyfin's core-js teaches it.) */
export function oldPattern(literal) {
  const [, source, flags] = /^\/([^]*)\/([a-z]*)$/.exec(literal);
  if (!/[usvd]/.test(flags) && !/\(\?<[=!\w]/.test(source)) return null;
  const whole = flags.includes('u'), dot = flags.includes('s');
  const refuse = what => { throw new Error(`${literal}: no way to say ${what} for an old browser (scripts/old-scripts.mjs)`); };
  if (/\(\?<[=!\w]/.test(source)) refuse('a name or what stands before');
  if (/[vd]/.test(flags) || whole && flags.includes('i')) refuse('the flags');
  const text = source.replace(/\[(?:\\[^]|[^\]\\])*\]|\\[pP]\{[^}]*\}|\\u\{[^}]*\}|\\[^]|\./g, part =>
    part === '.' ? whole ? refuse('a dot') : dot ? '[^]' : part
      : !whole ? part
        : /^\[|^\\[pP]/.test(part) ? /^\[[\w-]+\]$/.test(part) ? part : anyOf(part)
          : /^\\(?:u\{|[DSW])/.test(part) ? refuse(part) : part);
  return `/${text}/${flags.replace(/[us]/g, '')}`;
}

/** What the copies need beside what the compiler brings, each put into the scripts that use it. */
const HELPERS = {
  // An Error or a Set makes itself when called (ES5 knows no `super`), and would not be one of the class that extends it.
  __jeNative: 'function(B){function N(){return Object.setPrototypeOf(new(Function.prototype.bind.apply(B,[null].concat([].slice.call(arguments)))),Object.getPrototypeOf(this))}N.prototype=B.prototype;return Object.setPrototypeOf(N,B)}',
  // Jellyfin brings a Proxy to browsers without one (before Chrome 49) that can only stand for what never gets a new property. JE has
  // one to tell a mistake of its own by its name (features/hidden-content/host.ts): there it is what it stands for.
  __jeProxy: 'function(t,h){return typeof Proxy==="function"&&/native code/.test(Function.prototype.toString.call(Proxy))?new Proxy(t,h):t}',
  // Before Chrome 55 nothing listens to a pointer's event, and Jellyfin asks whether there is a PointerEvent to know: a plain one.
  __jePointer: 'function(n,i){return typeof PointerEvent==="function"?new PointerEvent(n,i):new Event(n,i)}',
  // Before Chrome 64 nothing tells that a box has another size (and Jellyfin keeps what it has for that to itself): looked at when the
  // window has one, and once at the start, as the real one does.
  __jeSized: 'function(call){if(typeof ResizeObserver==="function")return new ResizeObserver(call);var all=[],on=0,me={observe:function(e){for(var i=0;i<all.length;i++)if(all[i].target===e)return;all.push({target:e});if(!on){on=1;addEventListener("resize",look)}setTimeout(look)},unobserve:function(e){all=all.filter(function(a){return a.target!==e})},disconnect:function(){all=[];on=0;removeEventListener("resize",look)}};function look(){var now=all.filter(function(a){var w=a.target.clientWidth,h=a.target.clientHeight;if(a.w===w&&a.h===h)return false;a.w=w;a.h=h;a.contentRect={width:w,height:h};return true});if(now.length)call(now,me)}return me}',
  // `{ [key]: value }` makes a property of any name; `made[key] = value` would set what the object inherits from for one of them.
  __jeWith: 'function(o,k,v){String(k)==="__proto__"?Object.defineProperty(o,k,{value:v,configurable:true,enumerable:true,writable:true}):o[k]=v;return o}',
};

/** Writes what the compiler would not say correctly in ES5: see HELPERS. */
const MADE = { Proxy: '__jeProxy', PointerEvent: '__jePointer', ResizeObserver: '__jeSized' };
const exactly = ts => context => file => {
  const { factory } = context, used = new Set();
  const call = (name, ...args) => { used.add(name); return factory.createCallExpression(factory.createIdentifier(name), undefined, args); };
  const visit = node => {
    if (ts.isHeritageClause(node) && ts.isIdentifier(node.types[0].expression) && typeof globalThis[node.types[0].expression.text] === 'function') {
      return factory.updateHeritageClause(node, [factory.updateExpressionWithTypeArguments(node.types[0], call('__jeNative', node.types[0].expression), undefined)]);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && Object.hasOwn(MADE, node.expression.text)) {
      return call(MADE[node.expression.text], ...node.arguments.map(argument => ts.visitNode(argument, visit)));
    }
    if (ts.isObjectLiteralExpression(node) && node.properties.some(property => property.name && ts.isComputedPropertyName(property.name))) {
      const made = ts.visitEachChild(node, visit, context);
      if (made.properties.some(property => !ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property))) throw new Error(`a computed name beside a method: no way to say it for an old browser (scripts/old-scripts.mjs): ${file.text.slice(node.pos, node.pos + 80)}`);
      return made.properties.reduce((object, property) => {
        if (ts.isPropertyAssignment(property) && ts.isComputedPropertyName(property.name)) return call('__jeWith', object, property.name.expression, property.initializer);
        if (ts.isObjectLiteralExpression(object)) return factory.updateObjectLiteralExpression(object, [...object.properties, property]);
        const name = ts.isIdentifier(property.name) ? factory.createStringLiteral(property.name.text) : property.name;
        return call('__jeWith', object, name, ts.isPropertyAssignment(property) ? property.initializer : factory.createIdentifier(property.name.text));
      }, factory.createObjectLiteralExpression([]));
    }
    return ts.visitEachChild(node, visit, context);
  };
  const made = ts.visitNode(file, visit);
  exactly.used = used;
  return made;
};

/** A script in ES5. ASCII, as the twins are, and in a function of its own: what the compiler brings is nobody else's. */
export async function toOldScript(source, name) {
  const esbuild = require('esbuild'), ts = require('typescript');
  const said = `${source}`, literals = [];
  (function look(node) {
    if (ts.isRegularExpressionLiteral(node)) literals.push(node);
    ts.forEachChild(node, look);
  })(ts.createSourceFile(name, said, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS));
  let text = said;
  for (const { text: literal, end } of literals.sort((a, b) => b.end - a.end)) text = text.slice(0, end - literal.length) + (oldPattern(literal) ?? literal) + text.slice(end);
  const options = { sourcefile: name, logLevel: 'silent' };
  const checked = ({ code, warnings }) => {
    if (warnings.length) throw new Error(`${name}: ${warnings.map(warning => warning.text).join('; ')}`);
    return code;
  };
  // esbuild knows what ES2016 to ES2020 mean to the letter; the compiler goes from there to ES5, which esbuild cannot.
  const { outputText } = ts.transpileModule(checked(await esbuild.transform(text, { ...options, target: 'es2015' })), {
    fileName: name.replace(/\.js$/, '.ts'),
    compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.ESNext, ignoreDeprecations: '6.0', downlevelIteration: true, alwaysStrict: false },
    transformers: { before: [exactly(ts)] },
  });
  const helpers = [...exactly.used].map(helper => `var ${helper}=${HELPERS[helper]};`).join('');
  // (It refuses what is no ES5.)
  return Buffer.from(checked(await esbuild.transform(helpers + outputText, { ...options, target: 'es5', format: 'iife', minify: true, charset: 'ascii', legalComments: 'inline' })));
}
