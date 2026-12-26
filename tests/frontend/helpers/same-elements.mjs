import assert from 'node:assert/strict';

/** The same elements in the same order. `assert.deepEqual` finds any two jsdom elements of one tag equal. */
export function sameElements(actual, expected, message) {
    assert.deepEqual(Array.from(actual, element => expected.indexOf(element)), expected.map((_, index) => index), message);
}
