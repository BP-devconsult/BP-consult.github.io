// Tests for the room's list of items: it takes what the bridge sends, and tells who listens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createItems } from '../src/viewer/items.js';

const item = (n, over = {}) => ({ id: `it_${String(n).padStart(10, 'a')}`.slice(0, 13), roomId: 'rm_aaaaaaaaaa', kind: 'text', title: `T${n}`, madeBy: { type: 'you', id: null },
  versions: [{ n: 1, at: '2026-12-17T10:00:00.000Z', by: { type: 'you', id: null }, file: 'a' }], current: 1, bytes: 3, ...over });

test('a room_state replaces the list; item adds or changes one; item_removed takes one away', () => {
  const items = createItems();
  const seen = [];
  items.onChange((kind, what) => seen.push(kind + ':' + (what.id ?? '')));
  items.receive({ type: 'room_state', items: [item(1), item(2)] });
  assert.deepEqual(items.list().map((i) => i.title), ['T1', 'T2']);
  items.receive({ type: 'item', item: item(3) });
  items.receive({ type: 'item', item: item(1, { title: 'Renamed', current: 2 }) });
  assert.equal(items.get(item(1).id).title, 'Renamed');
  assert.equal(items.list().length, 3);
  items.receive({ type: 'item_removed', itemId: item(2).id });
  assert.equal(items.get(item(2).id), null);
  assert.deepEqual(seen, ['all:', `changed:${item(3).id}`, `changed:${item(1).id}`, `removed:${item(2).id}`]);
});

test('an entry that is no item is left out, and a bad message changes nothing', () => {
  const items = createItems();
  items.receive({ type: 'room_state', items: [item(1), null, 'x', { id: 5 }, { id: 'it_x', versions: 'no' }] });
  assert.equal(items.list().length, 1);
  items.receive({ type: 'item', item: { id: 7 } });
  items.receive({ type: 'item_removed', itemId: 3 });
  items.receive({ type: 'something_else' });
  assert.equal(items.list().length, 1);
});

test('a change is told with the item as it is now, and a copy is never the stored one', () => {
  const items = createItems();
  items.receive({ type: 'item', item: item(1) });
  const got = items.get(item(1).id);
  got.title = 'changed by a reader';
  assert.equal(items.get(item(1).id).title, 'T1');
});

test('current gives the version a window draws', () => {
  const items = createItems();
  items.receive({ type: 'item', item: item(1, { current: 4 }) });
  assert.equal(items.versionOf(item(1).id), 4);
  assert.equal(items.versionOf('it_nothing'), null);
});
