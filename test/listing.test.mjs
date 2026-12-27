import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, SORTS, sortsFor } from '../web/src/lib/listing.js';

const now = new Date(2026, 5, 30, 12).getTime();
const ago = (days) => now - days * 864e5;
const sessions = [
  { id: 'a', title: 'Fix 10 bugs', project: 'shop', folder: '-shop', mtime: ago(0), tokens: 50 },
  { id: 'b', title: 'fix 9 bugs', project: 'blog', folder: '-blog', mtime: ago(1), tokens: 900 },
  { id: 'c', title: 'Add search', project: 'shop', folder: '-shop', mtime: ago(3), tokens: 200 },
  { id: 'd', title: 'Old notes', project: 'notes', folder: '-notes', mtime: ago(90) },
];
const projects = [
  { id: '-shop', name: 'shop', tokens: 250, idle: 10 },
  { id: '-blog', name: 'blog', tokens: 900, idle: 5 },
];
const show = (options) => arrange({ sessions, projects, now, ...options }).map((g) => [g.id, g.list.map((s) => s.id).join('')]);

test('one list is cut into days by time, and either way round', () => {
  const days = [['Today', 'a'], ['Yesterday', 'b'], ['Last 7 days', 'c'], ['Older', 'd']]; // prettier-ignore
  assert.deepEqual(show({ group: 'date', sort: 'time' }), days);
  assert.deepEqual(show({ group: 'date', sort: 'time', turned: true }), [...days].reverse());
});
test('sorted by name or tokens the list is not cut into days', () => {
  assert.deepEqual(show({ group: 'date', sort: 'name' }), [['', 'cbad']]); // 9 before 10, capitals do not matter
  assert.deepEqual(show({ group: 'date', sort: 'tokens' }), [['', 'bcad']]);
});
test('a conversation without a token count stays last in both directions', () => {
  assert.deepEqual(show({ group: 'date', sort: 'tokens', turned: true }), [['', 'acbd']]);
});
test('folders are sorted by each order, with their conversations in the same order', () => {
  const by = (sort, turned) => show({ group: 'folder', sort, turned }).map(([id, list]) => `${id}:${list}`).join(' '); // prettier-ignore
  assert.equal(by('time'), '-shop:ac -blog:b -notes:d');
  assert.equal(by('name'), '-blog:b -notes:d -shop:ca');
  assert.equal(by('tokens'), '-blog:b -shop:ca -notes:d');
  assert.equal(by('idle'), '-shop:ac -blog:b -notes:d');
  assert.equal(by('count'), '-shop:ac -blog:b -notes:d');
  assert.equal(by('count', true), '-blog:b -notes:d -shop:ac'); // the conversations inside stay newest first
});
test('orders that only fit folders fall back to time in one list', () => {
  assert.deepEqual(sortsFor('date'), ['time', 'name', 'tokens']);
  assert.deepEqual(sortsFor('folder'), Object.keys(SORTS));
  assert.deepEqual(show({ group: 'date', sort: 'idle' }), show({ group: 'date', sort: 'time' }));
});
test('a search keeps only what matches, by title or folder', () => {
  assert.deepEqual(show({ group: 'folder', sort: 'time', find: 'SHOP' }), [['-shop', 'ac']]);
  assert.deepEqual(show({ group: 'date', sort: 'time', find: 'nothing like it' }), []);
});
