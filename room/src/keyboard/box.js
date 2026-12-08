// The text box in the page itself. Focusing it inside the trigger pull is what brings the Quest keyboard up
// (recipe.js). It is made the first time it is needed and is a plain visible box for as long as a session runs.

/**
 * @param doc       the document
 * @param handlers  { onInput(value), onComposition(data), onKey(keyCode, isEnter) }
 */
export function createBox(doc, handlers) {
  let el = null;
  function ensure() {
    if (el) return el;
    el = doc.createElement('input');
    el.type = 'text'; el.autocomplete = 'off'; // the same kind of box as in the headset test that worked
    el.style.cssText = 'position:fixed;left:8px;top:60px;width:320px;font-size:18px;z-index:5';
    doc.body.appendChild(el);
    el.addEventListener('input', () => handlers.onInput(el.value));
    el.addEventListener('compositionupdate', (e) => handlers.onComposition(e.data));
    el.addEventListener('keydown', (e) => {
      const isEnter = e.key === 'Enter' || e.keyCode === 13;
      if (isEnter) e.preventDefault();
      handlers.onKey(e.keyCode, isEnter);
    });
    return el;
  }
  return {
    show(on) { if (on) ensure().hidden = false; else if (el) el.hidden = true; },
    focus() { ensure().focus(); },
    blur() { ensure().blur(); },
    get value() { return el ? el.value : ''; },
    set value(v) { ensure().value = v; },
    /** The input element, once it exists. */
    get el() { return el; },
  };
}
