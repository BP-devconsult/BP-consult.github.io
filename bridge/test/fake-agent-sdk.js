// The stand-in Agent SDK module that the tests of the SDK form of the runtime hand in. It is scripted by the text it is
// sent (cues) and moves only with the timer it is given. It acts as check S3 saw the real SDK act: the turns and tokens of
// a result are those of the turn, the cost is a running total of the query, a missing sign-in and an unknown model are
// thrown out of the loop, and a query that allows tools warns once. It is a helper, not a test file.
import path from 'node:path';

const THINK_MS = 300;
const WORD_MS = 20;
const FOREVER_MS = 250;
const pieces = (text) => text.match(/\S+\s*/g) || [];

const ASK_COLOR = { question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: '' }, { label: 'Green', description: '' }, { label: 'Orange', description: '' }] };
const ASK_SIZE = { question: 'Which size?', header: 'Size', multiSelect: false, options: [{ label: 'Small', description: '' }, { label: 'Large', description: '' }] };
const ASK_ONE = { ...ASK_COLOR, options: [{ label: 'Blue', description: '' }] };
const NO_MODEL = 'claude-none-0-0';

/**
 * A stand-in for the module of `bridge/agents/sdk/load.js`.
 * @param {{ timer: { now(): number, after(ms: number, fn: Function): () => void }, proc?: { emitWarning: Function } }} options
 * @returns {{ query: Function, queries: object[] }} one entry in `queries` per `query` call
 */
export function createFakeSdk({ timer, proc = process }) {
  const queries = [];
  // What the program tells about the account and the models; a test may set these four fields.
  const api = {
    query: null,
    queries,
    account: { email: 'sample-address-text', organization: 'sample-org-text', subscriptionType: 'claude_ultra', apiProvider: 'firstParty' },
    // The list as check S3b saw it on the PC: five current entries (a name and its full model), then nine older ones.
    models: [
      { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: '', supportsEffort: true },
      { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: '', supportsEffort: true },
      { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2', description: '', supportsEffort: true },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', description: '', supportsEffort: true },
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: '', supportsEffort: false },
      ...[['claude-fable-5-1', 'Fable 5.1'], ['claude-haiku-4-5-20251001', 'Haiku 4.5'], ['claude-sonnet-5', 'Sonnet 5'], ['claude-opus-5', 'Opus 5'],
        ['claude-fable-5', 'Fable 5'], ['claude-opus-4-8', 'Opus 4.8'], ['claude-opus-4-7', 'Opus 4.7'], ['claude-opus-4-6', 'Opus 4.6'],
        ['claude-sonnet-4-6', 'Sonnet 4.6']].map(([id, displayName]) => ({ value: id, resolvedModel: id, displayName, description: '', supportsEffort: true })),
    ],
    costStart: 0, // the `total_cost_usd` that a query with `resume` goes on from (0: from the total the stand-in last gave that session)
    infoError: null,
    infoHangs: false,
    onInterrupt: 'result', // what an interrupt ends the loop with: 'result', 'throw' or 'end'
    warnings: 0, // how many warnings about allowed tools the queries gave
    failSet: null, // null, 'model' or 'level': the change of the open query that is rejected
    askEnds: 'crash', // how the cue `ask then end` ends: 'crash' (the process exits) or 'silence' (nothing more comes)
    endCompaction: null, // set by the cue `compact`: a test calls it to end the compaction (with `true`: an answer follows)
  };
  const sessionCosts = new Map(); // the running cost total of each session, as the program keeps it
  const info = async (value) => {
    if (api.infoHangs) return new Promise(() => {});
    if (api.infoError) throw api.infoError;
    return structuredClone(value);
  };

  function query({ prompt, options }) {
    const entry = {
      options, sent: [], prompted: false, overlap: false, decisions: [], models: [], modes: [], closed: false, end: () => out.end(), push: (message) => out.push(message),
      asked: [], toolResults: [],
    };
    queries.push(entry);
    if (options.canUseTool && options.allowedTools?.length > 0) {
      api.warnings += 1;
      proc.emitWarning(`canUseTool will not be invoked for: ${options.allowedTools.join(', ')}.`, { code: 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED' });
    }
    const sessionId = options.resume ?? `sdk-session-${queries.length}`;
    let mode = options.permissionMode;
    let model = options.model;
    let cost = options.resume ? (api.costStart || sessionCosts.get(options.resume) || 0) : 0;
    let turn = null;
    let inited = false;
    const waiting = [];

    // The messages the program gives, as an async iterator.
    const buffer = [];
    let pull = null;
    let finished = false;
    let failure = null;
    const wake = () => { if (pull) { const p = pull; pull = null; p(); } };
    const out = {
      push(message) { if (!finished) { buffer.push(message); wake(); } },
      end() { finished = true; if (turn) stopTurn(turn); wake(); },
      fail(error) { failure = error; finished = true; wake(); },
    };
    const iterator = {
      async next() {
        for (;;) {
          if (buffer.length > 0) return { value: buffer.shift(), done: false };
          if (failure) { const e = failure; failure = null; throw e; }
          if (finished) return { value: undefined, done: true };
          await new Promise((resolve) => { pull = resolve; });
        }
      },
      async return() { out.end(); return { value: undefined, done: true }; },
      [Symbol.asyncIterator]() { return this; },
    };

    const stopTurn = (t) => { t.over = true; for (const cancel of t.cancels) cancel(); t.cancels.clear(); t.controller.abort(); };
    const sleep = (t, ms) => new Promise((resolve) => {
      const cancel = timer.after(ms, () => { t.cancels.delete(cancel); resolve(); });
      t.cancels.add(() => { cancel(); resolve(); });
    });
    const stream = (text) => out.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
    const result = (t, extra = {}) => {
      cost = Math.round((cost + 0.25) * 1e6) / 1e6;
      sessionCosts.set(sessionId, cost);
      out.push({
        type: 'result', subtype: 'success', is_error: false, session_id: sessionId, num_turns: 1,
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        total_cost_usd: cost, result: t.last, errors: [], ...extra,
      });
    };
    const write = async (t, text) => {
      const list = pieces(text);
      for (let i = 0; i < list.length; i += 1) {
        if (i > 0) { await sleep(t, WORD_MS); if (t.over) return false; }
        stream(list[i]);
      }
      out.push({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'text', text }] } });
      t.last = text;
      return true;
    };
    const decide = async (t, name, input, ask) => {
      let decision;
      await sleep(t, 0); // lets the reader take the text just written
      if (ask) {
        decision = await options.canUseTool(name, input, {
          signal: t.controller.signal,
          suggestions: [{ type: 'addRules', rules: [{ toolName: name }], behavior: 'allow', destination: 'localSettings' }],
          toolUseID: 'toolu_1',
        });
      } else {
        decision = { behavior: 'allow' };
      }
      entry.decisions.push(decision);
      return decision;
    };
    const asking = async (t, first, name, input, ok, no, ask) => {
      if (!(await write(t, first))) return false;
      const decision = await decide(t, name, input, ask);
      if (t.over) return false;
      await sleep(t, THINK_MS);
      if (t.over) return false;
      return write(t, decision.behavior === 'allow' ? ok : `${no} ${decision.message ?? ''}`.trimEnd());
    };
    const questions = async (t, list) => {
      const decision = await decide(t, 'AskUserQuestion', { questions: list }, true);
      if (t.over) return false;
      await sleep(t, THINK_MS);
      if (t.over) return false;
      return write(t, decision.behavior === 'allow' ? `You chose ${Object.values(decision.updatedInput.answers).join(' and ')}.` : 'You did not choose.');
    };

    // `call <tool name> <JSON of the arguments>`: the program calls a tool of the room server, as it would after the model asked.
    const callTool = async (t) => {
      const [, name, json] = /^\s*call\s+(\S+)\s+([\s\S]*)$/i.exec(t.text);
      const tool = options.mcpServers?.room?.tools?.find((x) => x.name === name);
      if (!tool) return write(t, `There is no tool ${name}.`);
      // the model's own call comes first, as a message with no text: the program has spoken, so it is not silent
      out.push({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_2', name, input: {} }] } });
      const full = `mcp__room__${name}`;
      const args = JSON.parse(json);
      if (!options.allowedTools?.includes(full) && mode !== 'bypassPermissions') {
        const decision = await options.canUseTool(full, args, { signal: t.controller.signal, toolUseID: 'toolu_2' });
        entry.asked.push({ name, allowed: decision.behavior === 'allow' });
        if (decision.behavior !== 'allow') return write(t, 'The tool was not allowed.');
      }
      const answer = await tool.handler(args);
      entry.toolResults.push(answer);
      if (t.over) return false;
      return write(t, `The tool said: ${answer.content[0].text}`);
    };

    // `two tools`: one assistant message with two tool calls. The first ends at once (its result comes as a `user` message);
    // the second asks the person and waits for the answer, then its result comes too.
    const twoTools = async (t) => {
      const file = `${options.cwd}/notes.txt`;
      out.push({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [
        { type: 'tool_use', id: 'toolu_a', name: 'Read', input: { file_path: file } },
        { type: 'tool_use', id: 'toolu_b', name: 'Write', input: { file_path: file, content: 'Hello.' } },
      ] } });
      const result = (id) => out.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] } });
      await sleep(t, 0);
      result('toolu_a');
      const decision = await decide(t, 'Write', { file_path: file, content: 'Hello.' }, true);
      if (t.over) return false;
      result('toolu_b');
      await sleep(t, THINK_MS);
      if (t.over) return false;
      return write(t, decision.behavior === 'allow' ? 'I wrote notes.txt.' : 'I did not write notes.txt.');
    };

    // `retries`: one word of text, then the program tries again three times with no answer (no network), then nothing.
    const retries = async (t) => {
      stream('Working ');
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        out.push({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 1000, error_status: null, error: 'unknown', session_id: sessionId, uuid: `retry-${attempt}` });
      }
      await new Promise((resolve) => { t.cancels.add(resolve); });
      return false;
    };

    // `ask then end`: the program asks for a Write before it has said anything, with a signal that it never aborts (the facts do
    // not say that the real SDK withdraws a card when its process dies), then its process exits; with `askEnds: 'silence'` it
    // says nothing more, ever, and only the bridge can end the wait.
    const askThenEnd = async (t) => {
      const file = `${options.cwd}/notes.txt`;
      options.canUseTool('Write', { file_path: file, content: 'Hello.' }, { signal: new AbortController().signal, toolUseID: 'toolu_3' }).catch(() => {});
      await sleep(t, 0);
      if (t.over) return false;
      if (api.askEnds === 'silence') { await new Promise((resolve) => { t.cancels.add(resolve); }); return false; }
      out.fail(new Error('Claude Code process exited with code 1'));
      return false;
    };

    // `compact`: the program compacts its context before it answers (SDK 0.3.347: a `status` message `compacting`, then a
    // `compact_boundary`). Nothing more comes until the test calls `api.endCompaction(answer)`: then the boundary comes, and
    // with `answer` true a short answer after it, else nothing more, ever.
    const compact = async (t) => {
      out.push({ type: 'system', subtype: 'status', status: 'compacting', uuid: 'status-1', session_id: sessionId });
      const answer = await new Promise((resolve) => { api.endCompaction = resolve; t.cancels.add(() => resolve(null)); });
      api.endCompaction = null;
      if (t.over || answer === null) return false;
      out.push({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 180000, post_tokens: 20000, duration_ms: 90000 }, uuid: 'boundary-1', session_id: sessionId });
      if (!answer) { await new Promise((resolve) => { t.cancels.add(resolve); }); return false; }
      await sleep(t, THINK_MS);
      if (t.over) return false;
      return write(t, 'Hello after the compaction.');
    };

    const script = async (t, key) => {
      await sleep(t, THINK_MS);
      if (t.over) return false;
      if (key.startsWith('call ')) return callTool(t);
      switch (key) {
        case 'two tools': return twoTools(t);
        case 'retries': return retries(t);
        case 'ask then end': return askThenEnd(t);
        case 'compact': return compact(t);
        case 'approve':
          return asking(t, 'I would like to write notes.txt.', 'Write', { file_path: `${options.cwd}/notes.txt`, content: 'Hello.' },
            'I wrote notes.txt.', 'I did not write notes.txt.', mode === 'default');
        case 'approve elsewhere':
          return asking(t, 'I would like to write notes.txt.', 'Write', { file_path: `${options.additionalDirectories[0]}/notes.txt`, content: 'Hello.' },
            'I wrote notes.txt.', 'I did not write notes.txt.', mode === 'default');
        case 'risky':
          return asking(t, 'I would like to run a command.', 'Bash', { command: 'rm -rf old-build', description: 'Delete the folder old-build.' },
            'I ran the command.', 'I did not run the command.', mode !== 'bypassPermissions');
        case 'question': return questions(t, [ASK_COLOR]);
        case 'two questions': return questions(t, [ASK_COLOR, ASK_SIZE]);
        case 'one choice': return questions(t, [ASK_ONE]);
        case 'forever':
        case 'deaf': {
          const words = pieces('I am still working on it. ');
          for (let i = 0; ; i += 1) {
            if (i > 0) { await sleep(t, FOREVER_MS); if (t.over) return false; }
            stream(words[i % words.length]);
          }
        }
        case 'which model': return write(t, `Model ${model}, mode ${mode}.`);
        case 'signed out': out.fail(new Error('Not logged in. Please run /login.')); return false;
        case 'login expired':
          out.push({ type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { role: 'assistant', content: [{ type: 'text', text: 'Please run /login.' }] } });
          t.last = 'Please run /login.';
          t.failed = {};
          return true;
        case 'offline': // nothing more comes, ever; only a stop ends the wait
          await new Promise((resolve) => { t.cancels.add(resolve); });
          return false;
        case 'limit':
          out.push({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(timer.now() / 1000) + 7200 } });
          out.push({ type: 'assistant', parent_tool_use_id: null, error: 'rate_limit', message: { role: 'assistant', content: [{ type: 'text', text: 'You have hit your limit.' }] } });
          t.last = 'You have hit your limit.';
          t.failed = {};
          return true;
        case 'limit then quit':
          out.push({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(timer.now() / 1000) + 7200 } });
          out.fail(new Error('Claude Code process exited with code 1'));
          return false;
        case 'crash': out.fail(new Error('Claude Code process exited with code 1')); return false;
        default: return write(t, 'Hello from the stand-in SDK.');
      }
    };

    const begin = (text) => {
      if (!inited) {
        inited = true;
        out.push({ type: 'system', subtype: 'init', session_id: sessionId, model, permissionMode: mode, apiKeySource: 'none' });
      }
      const t = { over: false, cancels: new Set(), controller: new AbortController(), last: '', failed: null, deaf: false, text };
      turn = t;
      if (model === NO_MODEL) {
        out.fail(new Error(`There is an issue with the selected model (${NO_MODEL}). It may not exist or you may not have access to it.`));
        return;
      }
      const key = text.trim().toLowerCase().replace(/[.!?]+$/, '').trim();
      t.deaf = key === 'deaf';
      script(t, key).then((completed) => {
        if (!completed || t.over) return;
        result(t, t.failed ? { is_error: true, result: t.last, ...t.failed } : {});
        turn = null;
        next();
      });
    };
    const next = () => { if (turn === null && waiting.length > 0) begin(waiting.shift()); };

    (async () => {
      for await (const message of prompt) {
        entry.prompted = true;
        const text = message.message.content;
        entry.sent.push(text);
        if (turn !== null) { entry.overlap = true; waiting.push(text); } else begin(text);
      }
    })().catch(() => {});

    return Object.assign(iterator, {
      async interrupt() {
        if (turn === null || turn.deaf) return;
        const t = turn;
        stopTurn(t);
        turn = null;
        if (api.onInterrupt === 'throw') { out.fail(new Error('Claude Code process aborted by user')); return; }
        if (api.onInterrupt === 'end') { out.end(); return; }
        result(t, { subtype: 'error_during_execution', is_error: true, result: '' });
        next();
      },
      async setModel(m) {
        if (api.failSet === 'model') throw new Error('The control request failed.');
        entry.models.push(m);
        model = m;
      },
      async setPermissionMode(m) {
        if (api.failSet === 'level') throw new Error('The control request failed.');
        entry.modes.push(m);
        mode = m;
      },
      close() { entry.closed = true; out.end(); },
      accountInfo: () => info(api.account),
      supportedModels: () => info(api.models),
    });
  }

  // The part of zod that the room server's shapes use: a field says its kind and whether it may be left out.
  const field = (kind, item) => ({ kind, ...(item ? { item } : {}), isOptional: false, optional() { return { ...this, isOptional: true }; } });
  api.z = { string: () => field('string'), boolean: () => field('boolean'), array: (item) => field('array', item), number: () => field('number'), any: () => field('any') };
  api.tool = (name, description, shape, handler) => ({ name, description, shape, handler });
  api.createSdkMcpServer = ({ name, version, tools }) => ({ type: 'sdk', name, version, tools });
  api.query = query;
  return api;
}
