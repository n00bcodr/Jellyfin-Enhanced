// A toast that tells of something that failed says so (`failed: true`): a screen reader reads that one out at once.
// Read from the names of the texts, so a new message of a failure cannot forget it.
// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { callsNamed, clientProject, createProject, lineOf, ts, walk } from '../guards/lib.mjs';

const FAILURE = /fail|_err_|error|could not|corrupt|unavailable|no_answer|not_(?:saved|loaded|found)/i;

/** The toasts whose text has the name of a failure and which do not say that something failed. */
function quietFailures(project) {
    const found = [];
    for (const sf of project.files) for (const call of ['toast', 'showNotification', 'notify', 'refuse'].flatMap(name => callsNamed(sf, name))) {
        const [text, ...rest] = call.arguments, names = [];
        if (text) walk(text, node => { if (ts.isStringLiteralLike(node) && /^[a-z\d]+(?:_[a-z\d]+)+$| could not /i.test(node.text)) names.push(node.text); });
        if (names.some(name => FAILURE.test(name)) && !rest.some(argument => /failed|true|['"]error['"]/.test(argument.getText()))) found.push(`${sf.fileName}:${lineOf(call)} ${names}`);
    }
    return found;
}

test('every toast named after a failure says that something failed', () => {
    assert.deepEqual(quietFailures(clientProject()), []);
});

test('the check itself: a failure without the word is found, a success and a failure that says so are not', () => {
    const planted = body => quietFailures(createProject({ 'client/src/features/planted/planted.ts': `declare const JE: any; ${body}` })).length;
    assert.equal(planted("JE.toast(JE.t('thing_save_failed'), 3000);"), 1);
    assert.equal(planted("JE.toast?.(JE.escapeHtml(JE.t?.('thing_error') || 'Could not'));"), 1);
    assert.equal(planted("JE.toast(said !== key ? said : 'The list could not be read.');"), 1);
    assert.equal(planted("JE.toast(JE.t('thing_err_load'), 3000);"), 1);
    assert.equal(planted("showNotification(JE.t('thing_save_failed')); showNotification(JE.t('thing_save_failed'), 'error');"), 1);
    assert.equal(planted("JE.toast(JE.t('thing_save_failed'), 3000, { failed: true }); JE.toast(JE.t('thing_saved'), 3000);"), 0);
});
