// The helper frame of the Quest keyboard (kb.html): where it comes from, and the talk with it before any typing.
// Why there is a frame at all is told in recipe.js.
import { KB_VERSION } from './recipe.js';

/** kb.html on GitHub Pages: another site than the bridge, so the browser gives it a process of its own. */
export const KB_PAGES = 'https://bp-devconsult.github.io/BP-consult.github.io/web/kb.html?v=' + KB_VERSION;

/**
 * The address of the helper frame for a page at `loc` ({ origin, protocol, hostname, search }),
 * or null when there must be none. Only a local test may point it elsewhere, with ?kb=<address>.
 */
export function frameAddress(loc) {
  const isLocalTest = ['localhost', '127.0.0.1'].includes(loc.hostname);
  const url = new URL((isLocalTest && new URLSearchParams(loc.search).get('kb')) || KB_PAGES);
  if (loc.origin === url.origin || loc.protocol === 'file:') return null; // same site: it would share the page's process
  return url;
}

/**
 * What the room knows about the frame, and its answers to the frame's messages that are not about typing.
 * Nothing of the browser is in here: `post` sends to the frame, `later(ms, fn)` is a timer, `busy(ms)` blocks the page.
 * Typing messages (and "pong") go on to `onMessage`.
 */
export function createFrameLink({ post, isPresenting, onEnter, onMessage, showOwnEnterButtons, setWidth, later, busy }) {
  const kb = { present: false, ready: false, v: 0, clicked: false, separate: null, gap: null, tries: 0 };
  const support = { vr: false, ar: false };
  const toKb = (m) => { if (kb.present) post(m); };

  return {
    /** The frame element is in the page. */
    get present() { return kb.present; },
    /** The frame has loaded and said hello. */
    get ready() { return kb.ready; },
    /** The version kb.html reports. */
    get v() { return kb.v; },
    /** Whether the frame has had a tap. */
    get clicked() { return kb.clicked; },
    procText: () => 'own process ' + (kb.separate === null ? 'unknown' : kb.separate ? 'yes' : 'no') + (kb.gap === null ? '' : ' (gap ' + kb.gap + ' ms)'),
    post: toKb,

    /** The frame element was added to the page. It brings its own Enter buttons; the page's come back if it never loads. */
    mounted() {
      kb.present = true;
      showOwnEnterButtons(false);
      later(4000, () => { if (!kb.ready) showOwnEnterButtons(true); });
    },

    /** Which sessions the browser can start, for the frame's two buttons. */
    setSupport({ vr, ar }) {
      support.vr = !!vr; support.ar = !!ar;
      if (kb.ready) toKb({ cmd: 'buttons', vr: support.vr, ar: support.ar });
    },

    /** A message from the frame. */
    message(m) {
      if (!m) return;
      if (m.ev === 'hello') {
        kb.ready = true; kb.clicked = !!m.clicked; kb.v = Number(m.v) || 1;
        if (isPresenting()) toKb({ cmd: 'vr', on: true });
        if (m.w > 100 && m.w < 600) setWidth(m.w + 2); // as wide as its two buttons
        showOwnEnterButtons(false);
        toKb({ cmd: 'buttons', vr: support.vr, ar: support.ar });
        toKb({ cmd: 'stall' }); // is the frame in a process of its own? Block this page briefly and see if the frame keeps ticking.
      } else if (m.ev === 'stall-started') {
        busy(400);
      } else if (m.ev === 'stall') {
        // Ticking through the block proves a process of its own. Not ticking can also be a busy moment, so look up to three times.
        kb.gap = Math.round(m.maxGap); kb.tries++;
        if (m.maxGap < 200) kb.separate = true;
        else if (kb.tries >= 3) kb.separate = false;
        else later(700, () => { if (!isPresenting()) toKb({ cmd: 'stall' }); });
      } else if (m.ev === 'enter') {
        kb.clicked = true; onEnter(m.kind === 'ar' ? 'ar' : 'vr');
      } else {
        if (m.ev === 'opened') kb.clicked = !!m.clicked;
        onMessage(m);
      }
    },
  };
}

/**
 * Puts the frame into the page (in front of the toolbar's other things) and connects it.
 * On the frame's own site, or for a page opened as a file, there is no frame and the page keeps its own Enter buttons.
 */
export function mountKeyboardFrame({ container, isPresenting, onEnter, onMessage, showOwnEnterButtons }) {
  const url = frameAddress(location);
  let el = null;
  const link = createFrameLink({
    post(m) { try { el.contentWindow.postMessage(Object.assign({ k: 'roomkb' }, m), url.origin); } catch { /* the frame is gone */ } },
    isPresenting, onEnter, onMessage, showOwnEnterButtons,
    setWidth(px) { el.style.width = px + 'px'; },
    later: (ms, fn) => setTimeout(fn, ms),
    busy(ms) { const end = performance.now() + ms; while (performance.now() < end) { /* busy on purpose */ } },
  });
  if (!url) return link;
  el = document.createElement('iframe');
  el.id = 'kbframe'; el.title = 'Enter VR and Enter passthrough'; el.allow = 'focus-without-user-activation';
  el.src = url.href;
  container.prepend(el);
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== el.contentWindow || e.origin !== url.origin || !m || m.k !== 'roomkb') return;
    link.message(m);
  });
  link.mounted();
  return link;
}
