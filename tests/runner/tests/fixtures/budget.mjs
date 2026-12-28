// What a run's budget (runner/all/budget.mjs) lets begin, in order, as one JSON list.
import { Budget } from '../../all/budget.mjs';

const said = [], use = [], turn = () => new Promise(setImmediate);
const budget = new Budget({}, () => {}, () => { use.push(budget.use('local')); });
budget.addHost('local', { cores: 2, mb: Infinity });
const ask = (name, want) => { const share = budget.ask({ host: 'local', cpu: 1, seconds: 1, suite: 'a', ...want }); share.granted.then(granted => said.push(granted ? name : `not ${name}`)); return share; };
const step = async (name, action) => { said.push(`${name}:`); action(); await turn(); };

let one, two, three;
await step('two cores', () => { one = ask('one'); two = ask('two'); three = ask('three'); });
await step('one core', () => budget.resize('local', 1));
await step('one ends', () => one.free());
await step('two ends', () => two.free());
// `three` works. A process that is done with something goes before one that would only be started, one of another suite does not.
await step('others ask', () => { ask('start', { starts: true, seconds: 1000 }); });
await step('three goes on', () => { one = ask('four', { after: three }); });
await step('two cores again', () => budget.resize('local', 2));
await step('one more', () => { ask('never', { seconds: 0 }).free(); });
console.log(JSON.stringify({ said, use: use.at(-1) }));
