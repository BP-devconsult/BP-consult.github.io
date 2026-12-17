// "Ask about this" (A2-10): the person arms the control on a window, points at a line or a cell or drags a box, and the next chat message
// carries exactly what was marked. This holds only that state: which window is armed, what is marked, and the context the chat adds once.
// No scene, no socket. The window system turns a point into a selection (item-view.js) and calls `set`.

/** @returns {{ arm(id: string): void, toggle(id: string): void, armedFor(): string | null, set(selection: object | null, windowId: string): void,
 *   selection(): object | null, windowOf(): string | null, context(): { focus: null, selection: object } | null, sent(): void,
 *   clear(): void, windowGone(id: string): void, onChange(fn: () => void): () => void }} */
export function createAsk() {
  let armed = null;
  let marked = null; // { selection, windowId }
  const listeners = new Set();
  const changed = () => { for (const fn of [...listeners]) fn(); };
  return {
    arm(id) { armed = id; changed(); },
    toggle(id) { armed = armed === id ? null : id; changed(); },
    armedFor: () => armed,
    /** A made selection ends the arming; null (or anything that is no selection) marks nothing. */
    set(selection, windowId) {
      armed = null;
      marked = selection !== null && typeof selection === 'object' ? { selection, windowId } : null;
      changed();
    },
    selection: () => (marked ? marked.selection : null),
    windowOf: () => (marked ? marked.windowId : null),
    /** What the chat message carries; asking does not spend it (the message may not be sent). The bridge fills `focus` when it is null. */
    context: () => (marked ? { focus: null, selection: marked.selection } : null),
    /** The message went out: the selection is spent. */
    sent() { if (marked) { marked = null; changed(); } },
    clear() { armed = null; marked = null; changed(); },
    windowGone(id) {
      if (armed === id) armed = null;
      if (marked && marked.windowId === id) marked = null;
      changed();
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
