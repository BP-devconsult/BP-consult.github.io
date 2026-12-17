// The room's list of items, kept from what the bridge sends: `room_state` holds the whole list, `item` adds or changes one, `item_removed` takes one away.
// The item windows read it to know a title, a kind and the version to draw. No scene, no socket.
import { isId } from '../../../shared/ids.js';

const believable = (item) => item !== null && typeof item === 'object' && isId(item.id, 'item') && Array.isArray(item.versions) && typeof item.kind === 'string';
const copy = (item) => JSON.parse(JSON.stringify(item));

/** @returns {{ receive(message: object): void, list(): object[], get(id: string): object | null, versionOf(id: string): number | null, onChange(fn: (kind: 'all' | 'changed' | 'removed', what: object) => void): () => void }} */
export function createItems() {
  const items = new Map();
  const listeners = new Set();
  const tell = (kind, what) => { for (const fn of [...listeners]) fn(kind, what); };
  return {
    receive(message) {
      if (message.type === 'room_state') {
        items.clear();
        for (const entry of Array.isArray(message.items) ? message.items : []) if (believable(entry)) items.set(entry.id, copy(entry));
        tell('all', {});
      } else if (message.type === 'item') {
        if (!believable(message.item)) return;
        items.set(message.item.id, copy(message.item));
        tell('changed', copy(message.item));
      } else if (message.type === 'item_removed') {
        if (typeof message.itemId !== 'string' || !items.delete(message.itemId)) return;
        tell('removed', { id: message.itemId });
      }
    },
    list: () => [...items.values()].map(copy),
    get: (id) => (items.has(id) ? copy(items.get(id)) : null),
    versionOf: (id) => items.get(id)?.current ?? null,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
