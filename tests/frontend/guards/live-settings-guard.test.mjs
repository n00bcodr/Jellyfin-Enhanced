// No setting without a word on how an open page takes over its change (live-settings.mjs, docs/rewrite/live.md): somebody who
// adds one is told here, not by a user who had to reload.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { clientProject, createProject } from './lib.mjs';
import { allSettings, followedNames, notLive, problemsOf, readStatements } from './live-settings.mjs';

const text = problems => problems.map(({ kind, name, problem }) => `${kind} ${name}: ${problem}`).join('\n');

test('every setting says how it goes live', () => {
  const project = clientProject();
  const problems = problemsOf(allSettings(path => project.read(path)), followedNames(project), readStatements());
  assert.equal(problems.length, 0, `\n${text(problems)}`);
});

test('the settings that are not live yet only get fewer', () => {
  // Each file counts its own, so that work on two parts of JE does not meet in one number. Never raise it.
  for (const each of readStatements()) {
    const todo = notLive(each).length;
    assert.equal(todo, each.todoAtMost, `${each.file}: ${todo > each.todoAtMost ? 'a setting that needs a reload is a bug: make it live' : `lower "todoAtMost" to ${todo}`}`);
  }
});

const planted = (sources, statements = []) => problemsOf({ config: ['CalendarStyle', 'ShowAwards'], settings: ['toastDuration'] }, followedNames(createProject(sources)), statements);
const follow = "liveFeature(JE, { name: 'a', config: ['ShowAwards', 'Calendar*'], start() {} });\nJE.live?.feature({ name: 'b', settings: ['toastDuration'], apply() {} });";

test('self-test: a setting nobody mentions fails, by feature, prefix or statement it passes', () => {
  assert.deepEqual(planted({}).map(each => each.name), ['CalendarStyle', 'ShowAwards', 'toastDuration']);
  assert.deepEqual(planted({ 'client/src/features/a/a.ts': follow }), []);
  assert.deepEqual(planted({}, [{ file: 'a.json', config: { atUse: { 'read when drawn': ['ShowAwards'] }, todo: ['CalendarStyle'] }, settings: { atUse: { 'read when shown': ['toastDuration'] } } }]), []);
});

test('self-test: the settings page, which shows all of them, accounts for none', () => {
  assert.deepEqual(planted({ 'client/src/a.ts': "live?.feature({ name: 'settings-page', config: ['*'], apply() {} });" }).map(each => each.name), ['CalendarStyle', 'ShowAwards', 'toastDuration']);
});

test('self-test: a setting that is live in one part and not in another says where it is not, and counts as not done', () => {
  const partly = [{ file: 'a.json', config: { partly: { 'the badges on cards': ['ShowAwards'] } } }];
  assert.deepEqual(planted({ 'client/src/features/a/a.ts': follow }, partly), []);
  assert.deepEqual(notLive(partly[0]), ['ShowAwards']);
  assert.match(planted({}, partly).find(({ name }) => name === 'ShowAwards').problem, /belongs on the todo list of a\.json/);
});

test('self-test: a statement that is out of date, wrong or given twice fails', () => {
  const problems = planted({ 'client/src/features/a/a.ts': follow }, [{ file: 'a.json', config: { todo: ['ShowAwards', 'Gone'] } }, { file: 'b.json', config: { atUse: { x: ['Gone', 'ShowAwards'] } } }]);
  assert.deepEqual(problems.map(({ name, problem }) => `${name}: ${problem.split(/[:,]/)[0]}`).sort(),
    ['Gone: a.json lists it', 'Gone: b.json lists it', 'ShowAwards: a live feature follows it now', 'ShowAwards: listed twice']);
  assert.deepEqual(planted({ 'client/src/features/a/a.ts': follow.replace("'ShowAwards'", "'ShowAwards', 'Typo'") }).map(each => each.name), ['Typo']);
});
