// The fixture server of another machine in a full run (run.cjs starts it there): prepares that machine's browsers, then
// serves its copy of the tree on a free port and tells the address and the folder for browser profiles. It ends with the run.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

execFileSync(process.execPath, [path.join(__dirname, 'prepare.cjs'), ...process.argv.slice(2)], { stdio: 'inherit' });
const server = require('../server.cjs').createServer();
require('./temp.cjs').ownTemp(path.dirname(require('../playwright.config.cjs').outputDir));
server.listen(0, '127.0.0.1', () => process.send({ url: `http://127.0.0.1:${server.address().port}`, temporary: process.env.TMPDIR }));
process.on('disconnect', () => process.exit(0));
