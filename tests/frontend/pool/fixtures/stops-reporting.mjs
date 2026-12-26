// Run by ../pool.test.mjs: a file with a test whose result gets lost on its way to the runner.
import test from 'node:test';

const { send } = process;
process.send = message => send.call(process, { ...message, ...(message.events ? { events: message.events.filter(({ type, data }) => type !== 'test:pass' || data.name !== 'vanishes') } : {}) });
test('arrives', () => {});
test('vanishes', () => {});
