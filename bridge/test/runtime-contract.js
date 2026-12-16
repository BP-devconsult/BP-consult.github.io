// The contract every form of the agent runtime passes (Task 202a's head comment). A test file calls runtimeContract with
// a way to make a runtime, a way to move time on, and the texts that make that form show each behavior.
// It is a helper, not a test file: `npm test` runs it only through the files that call it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALLBACKS, RUN_METHODS, TROUBLE_KINDS, checkRequest } from '../agents/runtime.js';
import { isTime } from '../../shared/ids.js';

const noAnswer = () => new Promise(() => {});

/**
 * An `on` object that records every callback as [name, value] into `list`.
 * @param {Record<string, Function>} [handlers] what to do for a callback besides recording it (`request` gets (request, { signal }))
 * @returns {{ on: object, list: Array<[string, *]>, signals: AbortSignal[] }} `signals` holds the signal of every request, in order
 */
export function events(handlers = {}) {
  const list = [];
  const signals = [];
  const on = {};
  for (const name of CALLBACKS) {
    on[name] = (value, extra) => {
      list.push([name, value]);
      if (name === 'request') { signals.push(extra.signal); return (handlers.request || noAnswer)(value, extra); }
      return handlers[name] ? handlers[name](value, extra) : undefined;
    };
  }
  return { on, list, signals };
}

/**
 * Moves time on 50 ms at a time until `test()` is true, and fails when it is not true after `ms`.
 * @param {(ms: number) => Promise<void>} advance
 * @param {() => boolean} test
 * @param {number} [ms]
 */
export async function until(advance, test, ms = 60_000) {
  for (let spent = 0; !test(); spent += 50) {
    assert.ok(spent < ms, `the wait ended without what was expected, after ${ms} ms`);
    await advance(50);
  }
}

/** The options that fit the contract. */
export const baseOptions = (on, over = {}) => ({
  cwd: 'C:\\Users\\you\\projects\\room', folders: [], model: 'claude-opus-5-5', effort: 'medium', permission: 'ask', resume: null, brief: '', on, ...over,
});

/**
 * Registers the contract tests with node:test.
 * @param {string} label the name of the form, put in front of every test name
 * @param {() => { runtime: object, advance: (ms: number) => Promise<void>, cues: object }} make a fresh runtime, its clock and its cues
 */
export function runtimeContract(label, make) {
  const named = (name, fn) => test(`${label}: ${name}`, async () => fn(make()));
  const begin = async ({ runtime }, handlers, over) => {
    const ev = events(handlers);
    const run = await runtime.start(baseOptions(ev.on, over));
    return { run, ...ev };
  };
  const ends = (list) => list.filter(([name]) => name === 'turnEnd');
  const OK = { ok: true, stopped: false };

  named('a run has the five methods and says nothing before it is sent a text', async (m) => {
    const { run, list } = await begin(m);
    for (const name of RUN_METHODS) assert.equal(typeof run[name], 'function', name);
    await m.advance(5_000);
    assert.deepEqual(list, []);
  });

  named('a short answer streams, closes as one message, reports usage and ends well', async (m) => {
    const { run, list } = await begin(m);
    run.send(m.cues.short);
    await until(m.advance, () => ends(list).length > 0);
    const names = list.map(([name]) => name);
    assert.equal(names.filter((n) => n === 'sdkSession').length, 1);
    assert.ok(names.indexOf('sdkSession') < names.indexOf('delta'));
    assert.equal(typeof list[names.indexOf('sdkSession')][1], 'string');
    assert.ok(list[names.indexOf('sdkSession')][1].length > 0);
    const deltas = list.filter(([n]) => n === 'delta').map(([, v]) => v);
    const messages = list.filter(([n]) => n === 'message').map(([, v]) => v);
    assert.ok(deltas.length >= 1);
    assert.equal(messages.length, 1);
    assert.equal(deltas.join(''), messages[0]);
    const [usage, end] = list.slice(-2);
    assert.equal(usage[0], 'usage');
    for (const key of ['turns', 'inputTokens', 'outputTokens']) assert.ok(Number.isInteger(usage[1][key]) && usage[1][key] >= 0, key);
    assert.ok(Number.isFinite(usage[1].costUsd) && usage[1].costUsd >= 0);
    assert.deepEqual(end, ['turnEnd', OK]);
  });

  named('texts sent during a turn wait and each gets its own end', async (m) => {
    const { run, list } = await begin(m);
    run.send(m.cues.short);
    run.send(m.cues.short);
    await until(m.advance, () => ends(list).length >= 2);
    assert.deepEqual(ends(list).map(([, v]) => v), [OK, OK]);
    const first = list.findIndex(([n]) => n === 'turnEnd');
    assert.equal(list.slice(0, first).filter(([n]) => n === 'message').length, 1);
    assert.equal(list.slice(first + 1).filter(([n]) => n === 'message').length, 1);
  });

  named('an approval waits for the person, and an allow and a deny both end the turn well', async (m) => {
    for (const choice of ['allow', 'deny']) {
      const seen = [];
      const { run, list } = await begin(m, { request: (request, { signal }) => { seen.push({ request, signal }); return Promise.resolve({ choice }); } });
      run.send(m.cues.approval);
      await until(m.advance, () => ends(list).length > 0);
      assert.equal(seen.length, 1);
      assert.equal(checkRequest(seen[0].request), null);
      assert.equal(seen[0].request.kind, 'approval');
      assert.ok(seen[0].signal instanceof AbortSignal);
      assert.equal(seen[0].signal.aborted, false);
      assert.deepEqual(list.at(-1), ['turnEnd', OK]);
    }
  });

  named('a card is never answered by the run itself', async (m) => {
    const { run, list, signals } = await begin(m, { request: noAnswer });
    run.send(m.cues.approval);
    await until(m.advance, () => list.some(([n]) => n === 'request'));
    const at = list.findIndex(([n]) => n === 'request');
    await m.advance(10 * 60_000);
    assert.equal(list.slice(at + 1).filter(([n]) => n === 'message' || n === 'turnEnd').length, 0);
    assert.equal(signals[0].aborted, false);
    await run.interrupt();
    assert.equal(signals[0].aborted, true);
    assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: true }]);
  });

  named('a question carries its choices and takes a choice', async (m) => {
    const seen = [];
    const { run, list } = await begin(m, { request: (request) => { seen.push(request); return Promise.resolve({ choice: 1 }); } });
    run.send(m.cues.question);
    await until(m.advance, () => ends(list).length > 0);
    assert.equal(seen[0].kind, 'question');
    assert.ok(seen[0].choices.length >= 2 && seen[0].choices.length <= 4);
    assert.ok(seen[0].choices.every((c) => typeof c === 'string'));
    assert.deepEqual(list.at(-1), ['turnEnd', OK]);
  });

  named('a stop in the middle of an answer ends the turn at once, keeps what was written, and the session goes on', async (m) => {
    const { run, list } = await begin(m);
    run.send(m.cues.forever);
    await until(m.advance, () => list.filter(([n]) => n === 'delta').length >= 3);
    const before = list.length;
    await run.interrupt();
    const after = list.slice(before);
    assert.deepEqual(after.map(([n]) => n), ['message', 'usage', 'turnEnd']);
    assert.equal(after[0][1], list.filter(([n]) => n === 'delta').map(([, v]) => v).join(''));
    assert.deepEqual(after[2][1], { ok: false, stopped: true });
    run.send(m.cues.short);
    await until(m.advance, () => ends(list).length >= 2);
    assert.deepEqual(list.at(-1), ['turnEnd', OK]);
  });

  named('a stop with nothing running does nothing', async (m) => {
    const { run, list } = await begin(m);
    await run.interrupt();
    assert.deepEqual(list, []);
  });

  named('each kind of trouble is named, a limit says when it resets, and the turn ends badly', async (m0) => {
    for (const kind of TROUBLE_KINDS) {
      const m = kind === TROUBLE_KINDS[0] ? m0 : make();
      const { run, list } = await begin(m);
      run.send(m.cues.trouble[kind]);
      await until(m.advance, () => ends(list).length > 0);
      const troubles = list.filter(([n]) => n === 'trouble');
      assert.equal(troubles.length, 1, kind);
      assert.equal(troubles[0][1].kind, kind);
      if (kind === 'limit') assert.ok(isTime(troubles[0][1].resetsAt));
      else assert.equal(troubles[0][1].resetsAt, null);
      assert.deepEqual(list.at(-1), ['turnEnd', { ok: false, stopped: false }]);
      assert.equal(list.at(-2)[0], 'usage');
    }
  });

  named('after a crash the run has ended', async (m) => {
    const { run, list } = await begin(m);
    run.send(m.cues.trouble.crashed);
    await until(m.advance, () => ends(list).length > 0);
    assert.throws(() => run.send(m.cues.short), Error);
  });

  named('nothing is called after close, and a waiting card is withdrawn', async (m) => {
    const { run, list, signals } = await begin(m, { request: noAnswer });
    run.send(m.cues.approval);
    await until(m.advance, () => list.some(([n]) => n === 'request'));
    await run.close();
    assert.equal(signals[0].aborted, true);
    const length = list.length;
    await m.advance(60_000);
    assert.equal(list.length, length);
  });

  named('a resumed run is the same session', async (m) => {
    const first = await begin(m);
    first.run.send(m.cues.short);
    await until(m.advance, () => ends(first.list).length > 0);
    const id = first.list.find(([n]) => n === 'sdkSession')[1];
    await first.run.close();
    const second = await begin(m, {}, { resume: id });
    second.run.send(m.cues.short);
    await until(m.advance, () => ends(second.list).length > 0);
    assert.equal(second.list.find(([n]) => n === 'sdkSession')[1], id);
  });
}
