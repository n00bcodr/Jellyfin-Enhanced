// Run by ../pool.test.mjs: a test that waits for somebody who never comes. (A wait for a timer is over at once, on the clock of the tests.)
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';

test('waits for ever', () => once(createServer().listen(0), 'connection'));
