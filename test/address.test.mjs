import test from 'node:test';
import assert from 'node:assert/strict';
import { fromAddress, toAddress } from '../web/src/lib/address.js';

test('an address leads back to the same view and request', () => {
  const place = { id: 'abc-1', tab: 'compare', at: 74, base: 59, problem: null, agent: null };
  const address = toAddress({ ...place, last: 89 });
  assert.equal(address, 'abc-1&view=compare&request=75&from=60');
  assert.deepEqual(fromAddress(`#${address}`), place);
});
test('the latest request is left out, so the link follows a running conversation', () => {
  assert.equal(toAddress({ id: 'abc', tab: 'requests', at: 89, last: 89, base: null }), 'abc&view=requests');
});
test('only Compare names the request it compares with', () => {
  assert.equal(toAddress({ id: 'abc', tab: 'requests', at: 3, last: 9, base: 1 }), 'abc&view=requests&request=4');
});
test('the open problem is part of the address', () => {
  const address = toAddress({ id: 'abc', tab: 'problems', at: 9, last: 9, problem: 'idle' });
  assert.equal(address, 'abc&view=problems&problem=idle');
  assert.equal(fromAddress(address).problem, 'idle');
});
test('the chosen agent is part of the address', () => {
  const address = toAddress({ id: 'abc', tab: 'agents', at: 9, last: 9, agent: 'abc/agent-1' });
  assert.equal(address, 'abc&view=agents&agent=agent-1');
  assert.equal(fromAddress(address).agent, 'abc/agent-1');
});
test('a subagent, a folder and live capture have an address too', () => {
  assert.equal(fromAddress('#abc/agent-1&view=setup').id, 'abc/agent-1');
  for (const folder of ['*', '-work-shop', 'R&D 100%']) assert.deepEqual(fromAddress(toAddress({ folder, id: 'abc' })), { folder });
  assert.deepEqual(fromAddress(toAddress({ traffic: true, folder: 'x' })), { traffic: true });
});
test('old links work, and nonsense is ignored', () => {
  assert.deepEqual(fromAddress('#abc'), { id: 'abc', tab: null, at: null, base: null, problem: null, agent: null });
  assert.deepEqual(fromAddress('#abc&view=constructor&request=-4&from=x'), {
    id: 'abc',
    tab: null,
    at: null,
    base: null,
    problem: null,
    agent: null,
  });
  assert.equal(fromAddress('#folder=%E0%A4%A').folder, '%E0%A4%A');
  assert.equal(fromAddress('').id, '');
});
