// Where a typed text goes. The rule: typed text goes to the box the person pulled the trigger on. (1) While the agents' part
// holds the typing (agents.target is not null: a chat window, a card's own words or the new agent's name) it gets the text,
// also while a name the room asked for waits; that ask then keeps waiting. (2) Else a name the room asked for (askText, used
// by Rename and New room of the room list) gets it. (3) Else it goes to the chat panel, as before. What is shown while the
// person types follows the same route.
// No import here, so plain Node can test this file.

/** How long a name the room asked for waits, in milliseconds. */
export const ASK_TEXT_MS = 120000;

export const TEXT_WORDS = Object.freeze({
  askBody: (initial) => 'Point at the message box under the chat and pull the trigger, then type and press Enter.'
    + (typeof initial === 'string' && initial !== '' ? ' The name now is "' + initial + '".' : ''),
  askTimeoutBody: 'Nothing was typed for two minutes, so nothing changed. Press the button again when you want to type.',
});

/**
 * Makes the one place that decides where typed text goes. `agents` is the agents' typing handle ({ target, typing, typed }) or
 * null before the agents are registered; `panel` has `typing(text, active)` and `notice(title, body)`; `deliver(text)` is the
 * chat panel's way to send a text; `later(ms, fn)` starts a timer and returns its cancel.
 */
export function createTextTarget({ agents, panel, deliver, later }) {
  let waiting = null; // { title, resolve, cancelTimer } of the ask that waits
  let route = null; // the route of the last typing call

  const toChat = () => !!agents && agents.target !== null;

  function end(value) {
    const ask = waiting;
    waiting = null;
    if (!ask) return false;
    ask.cancelTimer();
    ask.resolve(value);
    return true;
  }

  const target = {
    /** Asks the person for a name through the typing. Ends with null when cancelled, replaced or after two minutes. */
    askText({ title, initial = '' }) {
      end(null);
      return new Promise((resolve) => {
        const ask = { title, resolve, cancelTimer: () => {} };
        waiting = ask;
        panel.notice(title, TEXT_WORDS.askBody(initial));
        ask.cancelTimer = later(ASK_TEXT_MS, () => {
          if (waiting !== ask) return;
          end(null);
          panel.notice(title, TEXT_WORDS.askTimeoutBody);
        });
      });
    },
    /** The title of the ask that waits, or null. */
    get asking() { return waiting ? waiting.title : null; },
    /** Ends the waiting ask with null, with no notice. False when none waits. */
    cancel() { return end(null); },
    /** Shows the typing where it will go. The route the typing left gets an empty, inactive call first. */
    typing(text, active) {
      const now = toChat() ? 'chat' : 'panel';
      if (route !== null && route !== now) (route === 'chat' ? agents : panel).typing('', false);
      route = now;
      (now === 'chat' ? agents : panel).typing(text, active);
    },
    /** Sends a finished text where it goes; true when it was taken. */
    send(text) {
      if (toChat()) return agents.typed(text);
      if (waiting) { end(text); return true; }
      return deliver(text);
    },
  };
  // `askText` and `send` are handed on as they are.
  target.askText = target.askText.bind(target);
  target.send = target.send.bind(target);
  return target;
}
