// How each setting goes live on a page that is open (docs/rewrite/live.md). A setting is accounted for when
//   - a live feature names it: `config: ['ShowAwards', 'Calendar*']` or `settings: [...]` in what a `liveFeature(...)`,
//     `JE.live.feature(...)` or `JE.live.switched(...)` call declares (read from the TypeScript AST), or
//   - a file of live-settings/ says under "atUse" why it needs no such feature: it is read each time it is used, or only the
//     server reads it and what shows the answers has `answers: true`, or
//   - a file of live-settings/ lists it under "todo": an open page still shows the old value. That list only gets shorter.
// A setting that several parts of JE read can be live in one and not in another yet: "partly" then says where it is not.
// It counts as a "todo", so that nobody takes the setting for done.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { here, nodesOf, ts } from './lib.mjs';
import { CONFIG_FILE, settableProperties } from './config-control.mjs';

export const USER_FILE = 'Jellyfin.Plugin.JellyfinEnhanced/Configuration/UserConfiguration.cs';
const KINDS = ['config', 'settings'];
/** Not a setting: the server works it out for each answer. JE.currentSettings has it beside the user's settings, and features follow it there. */
const WORKED_OUT = new Set(['isAdmin']);
const camel = name => name[0].toLowerCase() + name.slice(1);

/** Every setting there is, by the name pages know it by. */
export const allSettings = read => ({
  config: settableProperties(read(CONFIG_FILE)),
  settings: settableProperties(read(USER_FILE), 'JellyfinEnhancedUserSettings').map(camel).sort()
});

/**
 * The names live features declare: { config: Set, settings: Set }, `Calendar*` as written. The settings page asks for all
 * of them (`*`), to show them in its controls: that says nothing about what they do on other pages.
 */
export function followedNames(project) {
  const followed = { config: new Set(), settings: new Set() };
  for (const file of project.files) for (const call of nodesOf(file, ts.SyntaxKind.CallExpression)) {
    const callee = call.expression.getText(file);
    if (callee !== 'liveFeature' && !/\blive\??\.(feature|switched)$/.test(callee)) continue;
    for (const argument of call.arguments) {
      if (!ts.isObjectLiteralExpression(argument)) continue;
      for (const property of argument.properties) {
        const kind = KINDS.find(name => property.name?.getText(file) === name);
        if (!kind || !ts.isPropertyAssignment(property) || !ts.isArrayLiteralExpression(property.initializer)) continue;
        for (const element of property.initializer.elements) if (ts.isStringLiteralLike(element) && element.text !== '*') followed[kind].add(element.text);
      }
    }
  }
  return followed;
}

/** The files of live-settings/, one per part of JE: `{ file, config: { atUse: { why: [names] }, partly: { where: [names] }, todo: [names] }, settings: … }`. */
export function readStatements(directory = join(here, 'live-settings')) {
  return readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => ({ file: name, ...JSON.parse(readFileSync(join(directory, name), 'utf8')) }));
}

/** The names a file says are not live yet, or not everywhere. */
export const notLive = statement => KINDS.flatMap(kind => [...statement[kind]?.todo ?? [], ...Object.values(statement[kind]?.partly ?? {}).flat()]);

/** What is wrong, in words: a list of { kind, name, problem }. */
export function problemsOf(all, followed, statements) {
  const problems = [];
  for (const kind of KINDS) {
    const names = new Set(all[kind]), said = new Map();
    const covers = name => followed[kind].has(name) || [...followed[kind]].some(prefix => prefix.endsWith('*') && name.startsWith(prefix.slice(0, -1)));
    const say = (name, file, how) => {
      if (!names.has(name)) problems.push({ kind, name, problem: `${file} lists it, but there is no such setting` });
      else if (said.has(name)) problems.push({ kind, name, problem: `listed twice: ${said.get(name).file} and ${file}` });
      else said.set(name, { file, how });
    };
    for (const statement of statements) {
      for (const [why, listed] of Object.entries(statement[kind]?.atUse ?? {})) for (const name of listed) say(name, statement.file, why);
      for (const name of Object.values(statement[kind]?.partly ?? {}).flat()) say(name, statement.file, 'partly');
      for (const name of statement[kind]?.todo ?? []) say(name, statement.file, 'todo');
    }
    for (const name of names) {
      const how = said.get(name)?.how;
      if (covers(name)) { if (how === 'todo') problems.push({ kind, name, problem: `a live feature follows it now: take it off the todo list of ${said.get(name).file}` }); }
      else if (how === 'partly') problems.push({ kind, name, problem: `no live feature follows it: it belongs on the todo list of ${said.get(name).file}` });
      else if (!how) problems.push({ kind, name, problem: 'nothing says how a page that is open takes over a change of it (docs/rewrite/live.md)' });
    }
    for (const name of followed[kind]) if (WORKED_OUT.has(name)) continue; else if (name.endsWith('*') ? !all[kind].some(each => each.startsWith(name.slice(0, -1))) : !names.has(name))
      problems.push({ kind, name, problem: 'a live feature follows it, but there is no such setting' });
  }
  return problems;
}
