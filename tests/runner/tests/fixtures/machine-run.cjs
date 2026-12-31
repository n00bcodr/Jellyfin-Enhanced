// A run that takes part in sharing the machine's cores: says what it is told as arguments, `<group> <want> <use> [<line>]`, and prints how many cores it may use.
const [group, want, use, line] = process.argv.slice(2);
const share = require('../../all/machine.cjs').joinMachine({ group, name: 'node', line, most: 8, change(may) { console.log(may); }, tell: text => console.log(text) });
share.say(Number(want), Number(use));
if (line) share.turn.then(() => console.log('its turn'));
process.stdin.on('data', line => { const [now, used] = line.toString().split(' ').map(Number); share.say(now, used); }).on('end', () => process.exit(0));
