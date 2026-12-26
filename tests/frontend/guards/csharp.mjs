// The little a guard needs to read C# without a parser: the text with comments and strings blanked, calls with their
// arguments, and the method a place is in. (Not a test file.)

/** Comments, strings (plain, verbatim, raw, interpolated) and characters, so that what is inside them is not taken for code. */
const NOT_CODE = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\$*("{3,})[\s\S]*?\1|(?:\$@|@\$|@)"(?:[^"]|"")*"|\$?"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.[^'\n]*)'/g;

/** The same text, as long as before, with a space for every character that is not code. */
export const codeOf = text => text.replace(NOT_CODE, found => found.replace(/[^\n]/g, ' '));

/** The top-level arguments of the call whose `(` is at `open`, as trimmed text; null when it is never closed. */
export function argumentsAt(code, open) {
  const out = [];
  for (let i = open + 1, depth = 0, from = i; i < code.length; i++) {
    const c = code[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth-- === 0) { const last = code.slice(from, i).trim(); if (last || out.length) out.push(last); return out; }
    } else if (c === ',' && depth === 0) { out.push(code.slice(from, i).trim()); from = i + 1; }
  }
  return null;
}

const MEMBER = /^[ \t]*(?:\[[^\n]*\][ \t]*)?(?:(?:public|private|protected|internal|static|async|override|virtual|sealed|abstract|partial|new|readonly|extern|unsafe)[ \t]+)+(?:\([^\n()]*\)|[^\n;={}()])*?\b(\w+)[ \t]*(?:<[^\n()]*>)?[ \t]*(?:\(|=|\{|$)/gm;

/** For a file: offset → the name of the member that starts last before it (`(file)` above the first). */
export function membersOf(code) {
  const starts = [...code.matchAll(MEMBER)].map(m => [m.index, m[1]]);
  return offset => starts.findLast(([at]) => at <= offset)?.[1] ?? '(file)';
}

export const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;
