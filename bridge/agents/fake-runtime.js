// The scripted stand-in agent: a runtime that follows a script and uses no plan, no network and no SDK, so that the
// bridge and the room can be tried and tested everywhere. It keeps the contract of runtime.js and does what a person
// asks for by a trigger word (see TRIGGERS). Time comes from a timer that a test can move by hand.
import { answerMeaning, checkStartOptions } from './runtime.js';

const TOOL_CALL = /^(tool|tools)(?:\s+([\s\S]*))?$/i;
const NO = 'The person said no, so nothing was changed.';

/** The time a manual timer starts at. */
export const START_MS = Date.parse('2026-12-16T12:00:00.000Z');
/** From a send or an answer to the first piece of the reply. */
export const THINK_MS = 300;
/** Between two pieces of a reply. */
export const WORD_MS = 20;
/** Between two pieces of the reply that runs until it is stopped. */
export const FOREVER_MS = 250;

/** The timer of a real run: `after` returns a function that clears it. */
export const realTimer = {
  now: () => Date.now(),
  after(ms, fn) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

/**
 * A timer that a test moves by hand, so that no test sleeps.
 * @param {number} [startMs]
 * @returns {{ now(): number, after(ms: number, fn: Function): () => void, advance(ms: number): Promise<void>, pending(): number }}
 */
export function manualTimer(startMs = START_MS) {
  let now = startMs;
  let seq = 0;
  const waiting = new Set();
  return {
    now: () => now,
    after(ms, fn) {
      const entry = { due: now + ms, seq: (seq += 1), fn };
      waiting.add(entry);
      return () => { waiting.delete(entry); };
    },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const entry of waiting) {
          if (entry.due <= end && (next === null || entry.due < next.due || (entry.due === next.due && entry.seq < next.seq))) next = entry;
        }
        if (next === null) break;
        waiting.delete(next);
        now = next.due;
        next.fn();
        await new Promise((resolve) => setImmediate(resolve));
      }
      now = end;
    },
    pending: () => waiting.size,
  };
}

/** The words a person sends to make the stand-in show something. Besides these: "tool NAME {json}" and "tools [{ name, input }]" make it call the room tools it was given. */
export const TRIGGERS = Object.freeze(['help', 'long', 'code', 'approve', 'risky', 'question', 'forever', 'remember', 'which model', 'signed out', 'offline', 'limit', 'crash']);

export const SHORT_ANSWER = 'I am the stand-in agent, and I heard you. Type help to see what I can show you.';
export const HELP_ANSWER = 'I am the stand-in agent. I follow a script and use no plan. Type one of these words to see what the room can do: long, code, approve, risky, question, forever, remember, which model, signed out, offline, limit, crash.';
export const LONG_ANSWER = Array.from({ length: 20 }, (_, i) => `Sentence ${i + 1} of the long answer tells you a little more about the room.`).join(' ');
export const CODE_ANSWER = 'Here is the change:\n\n```js\nconst size = 2;\n```\n\nI saved it in C:\\Users\\you\\projects\\room\\src\\main.js and you can try it now.';
export const APPROVE_FIRST = 'I would like to write a file named notes.txt.';
export const APPROVE_REQUEST = Object.freeze({ kind: 'approval', tool: 'Write', summary: 'Write a file named notes.txt in the working folder.', detail: 'notes.txt\nHello from the stand-in agent.', risky: false, choices: Object.freeze([]) });
export const APPROVE_ALLOWED = 'I wrote notes.txt. As the stand-in, I only pretend, so nothing changed on the disk.';
export const APPROVE_DENIED = 'I did not write notes.txt, as you asked.';
export const RISKY_FIRST = 'I would like to run a command that deletes the folder old-build.';
export const RISKY_REQUEST = Object.freeze({ kind: 'approval', tool: 'Bash', summary: 'Run a command that deletes the folder old-build.', detail: 'rm -rf old-build', risky: true, choices: Object.freeze([]) });
export const RISKY_ALLOWED = 'I ran the command. As the stand-in, I only pretend, so nothing changed on the disk.';
export const RISKY_DENIED = 'I did not run the command, as you asked.';
export const QUESTION_FIRST = 'I have a question for you.';
export const QUESTION_REQUEST = Object.freeze({ kind: 'question', tool: 'AskUserQuestion', summary: 'Which color should the new button be?', detail: '', risky: false, choices: Object.freeze(['Blue', 'Green', 'Orange']) });
export const QUESTION_NONE = 'You did not choose a color, so I left it as it is.';
export const FOREVER_TEXT = 'I am still working on it. ';
export const REMEMBER_NONE = 'You have not said anything else to me yet.';

const TROUBLES = { 'signed out': 'signed_out', offline: 'offline', limit: 'limit', crash: 'crashed' };
const pieces = (text) => text.match(/\S+\s*/g) || [];
const copy = (request) => ({ ...request, choices: [...request.choices] });

/**
 * The scripted stand-in runtime.
 * @param {{ timer?: object, memory?: Map<string, string[]> }} [options] `memory` maps a session id to the texts sent in it
 * @returns {{ name: 'fake', start(options: object): Promise<object> }}
 */
export function createFakeRuntime({ timer = realTimer, memory = new Map() } = {}) {
  return {
    name: 'fake',
    async start(options) {
      const problem = checkStartOptions(options);
      if (problem !== null) throw new TypeError(problem);
      const { on } = options;
      const tools = Array.isArray(options.tools) ? options.tools : [];
      const sessionId = options.resume ?? `fake-session-${memory.size + 1}`;
      if (!memory.has(sessionId)) memory.set(sessionId, []);
      let model = options.model;
      let permission = options.permission;
      let closed = false;
      let ended = false;
      let told = false;
      let turn = null; // the running turn: { over, cancels, written, deltas, controller }
      const queue = [];
      const call = (name, ...args) => (closed ? undefined : on[name](...args));

      const sleep = (t, ms) => new Promise((resolve) => {
        const cancel = timer.after(ms, () => { t.cancels.delete(cancel); resolve(); });
        t.cancels.add(cancel);
      });

      // Writes one message piece by piece (the first piece at once, the rest WORD_MS apart), then closes it as a message.
      const write = async (t, text) => {
        const list = pieces(text);
        for (let i = 0; i < list.length; i += 1) {
          if (i > 0) { await sleep(t, WORD_MS); if (t.over) return false; }
          t.written.push(list[i]);
          t.deltas += 1;
          call('delta', list[i]);
        }
        const whole = t.written.join('');
        t.written = [];
        call('message', whole);
        return true;
      };

      // Says one whole message at once (the answer of a tool).
      const whole = (t, text) => { t.deltas += 1; call('delta', text); call('message', text); };

      // The tool step: "tool NAME {json}" calls one room tool, "tools [{ name, input }, ...]" calls several one after the other.
      // Each answer is one message. A tool that asks first puts its card to the person; the answer of a refusal or a failure is said, never thrown.
      const useTools = async (t, kind, rest) => {
        let calls;
        if (kind === 'tool') {
          const at = rest.search(/\s|$/);
          calls = [{ name: rest.slice(0, at), raw: rest.slice(at).trim() }];
        } else {
          try { calls = JSON.parse(rest); if (!Array.isArray(calls)) throw new Error('list'); } catch { whole(t, 'I could not read the list of tools. It must be a JSON list.'); return true; }
          calls = calls.map((c) => ({ name: String(c?.name ?? ''), value: c?.input ?? {} }));
        }
        for (const c of calls) {
          if (t.over) return false;
          const found = tools.find((x) => x.name === c.name);
          if (!found) { whole(t, `I have no tool named ${c.name}.`); continue; }
          let input = c.value;
          if (input === undefined) {
            try { input = c.raw === '' ? {} : JSON.parse(c.raw); } catch { whole(t, `I could not read the input of ${c.name}. It must be JSON.`); continue; }
          }
          try {
            if (found.askFirst) {
              const card = await found.card(input);
              if (typeof card === 'string') { whole(t, `${c.name}: ${card}`); continue; }
              const reply = await ask(t, { kind: 'ask_first', tool: c.name, summary: card.summary, detail: card.detail, risky: false, choices: [] });
              if (reply === null) return false;
              if (!reply.meaning || !reply.meaning.allow) { whole(t, `${c.name}: ${reply.meaning && reply.meaning.text ? `The person said no and wrote: ${reply.meaning.text}` : NO}`); continue; }
            }
            const answer = await found.run(input);
            if (t.over) return false;
            whole(t, `${c.name} answered: ${answer !== null && typeof answer === 'object' ? answer.text : String(answer)}`);
          } catch (error) {
            whole(t, `${c.name} failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        return true;
      };

      // Asks the person and waits. A promise that rejects or an answer that means nothing is a denial.
      const ask = async (t, request) => {
        t.controller = new AbortController();
        let answer = null;
        try { answer = await call('request', copy(request), { signal: t.controller.signal }); } catch { answer = null; }
        return t.over ? null : { meaning: answerMeaning(request, answer) };
      };

      const finish = (t, ok, stopped, text) => {
        t.over = true;
        for (const cancel of t.cancels) cancel();
        t.cancels.clear();
        if (stopped && t.controller) t.controller.abort(); // a card that was answered stays as it was
        if (stopped && t.written.length > 0) { call('message', t.written.join('')); t.written = []; }
        call('usage', { turns: 1, inputTokens: text.trim().split(/\s+/).length, outputTokens: t.deltas, costUsd: 0 });
        memory.get(sessionId).push(text.trim());
        turn = null;
        call('turnEnd', { ok, stopped });
        pump();
      };

      const script = async (t, key, said) => {
        await sleep(t, THINK_MS);
        if (t.over) return false;
        const approveLike = async (first, request, allowed, denied, asks) => {
          if (!(await write(t, first))) return false;
          let allow = true;
          let words = null;
          if (asks()) {
            const reply = await ask(t, request);
            if (reply === null) return false;
            const meaning = reply.meaning;
            allow = meaning !== null && meaning.allow;
            words = meaning ? meaning.text : null;
          }
          await sleep(t, THINK_MS);
          if (t.over) return false;
          return write(t, allow ? allowed : (words ? `${denied} You told me: ${words}` : denied));
        };
        const calling = TOOL_CALL.exec(t.text.trim().split('\n')[0]);
        if (calling) return useTools(t, calling[1].toLowerCase(), (calling[2] ?? '').trim());
        switch (key) {
          case 'help': return write(t, HELP_ANSWER);
          case 'long': return write(t, LONG_ANSWER);
          case 'code': return write(t, CODE_ANSWER);
          case 'approve': return approveLike(APPROVE_FIRST, APPROVE_REQUEST, APPROVE_ALLOWED, APPROVE_DENIED, () => permission === 'ask');
          case 'risky': return approveLike(RISKY_FIRST, RISKY_REQUEST, RISKY_ALLOWED, RISKY_DENIED, () => permission === 'ask' || permission === 'edits');
          case 'question': {
            if (!(await write(t, QUESTION_FIRST))) return false;
            const reply = await ask(t, QUESTION_REQUEST);
            if (reply === null) return false;
            await sleep(t, THINK_MS);
            if (t.over) return false;
            const chosen = reply.meaning && reply.meaning.text;
            return write(t, chosen ? `You chose: ${chosen.replace(/[.!?]$/, '')}.` : QUESTION_NONE);
          }
          case 'forever': {
            const words = pieces(FOREVER_TEXT);
            for (let i = 0; ; i += 1) {
              if (i > 0) { await sleep(t, FOREVER_MS); if (t.over) return false; }
              t.written.push(words[i % words.length]);
              t.deltas += 1;
              call('delta', words[i % words.length]);
            }
          }
          case 'remember': return write(t, said.length === 0 ? REMEMBER_NONE : `Before this you said: ${said.map((s) => `"${s}"`).join(', ')}.`);
          case 'which model': return write(t, `I am using the model ${model} at the permission level ${permission}.`);
          default:
            if (Object.hasOwn(TROUBLES, key)) {
              const kind = TROUBLES[key];
              if (kind === 'crashed') ended = true;
              call('trouble', { kind, resetsAt: kind === 'limit' ? new Date(timer.now() + 2 * 3600_000).toISOString() : null });
              t.trouble = true;
              return true;
            }
            return write(t, SHORT_ANSWER);
        }
      };

      const pump = () => {
        if (closed || turn !== null || ended || queue.length === 0) return;
        const text = queue.shift();
        const t = { text, over: false, cancels: new Set(), written: [], deltas: 0, controller: null, trouble: false };
        turn = t;
        const key = text.trim().split('\n')[0].toLowerCase().replace(/[.!?]+$/, '').trim(); // the first line: the room may add lines under the words (the window looked at, a selection)
        script(t, key, [...memory.get(sessionId)]).then((completed) => { if (completed && !t.over) finish(t, !t.trouble, false, text); });
      };

      return {
        send(text) {
          if (ended || closed) throw new Error('The agent program has ended.');
          if (!told) { told = true; call('sdkSession', sessionId); }
          queue.push(text);
          pump();
        },
        async interrupt() {
          if (closed || turn === null) return;
          finish(turn, false, true, turn.text);
        },
        async setModel(next) { model = next; },
        async setPermission(level) { permission = level; },
        async close() {
          closed = true;
          queue.length = 0;
          if (turn) {
            turn.over = true;
            for (const cancel of turn.cancels) cancel();
            turn.cancels.clear();
            if (turn.controller) turn.controller.abort();
            turn = null;
          }
        },
      };
    },
  };
}
