// Tests of the permission levels and the "always allow in this folder" rules (stand-ins for the preferences and the folder rule).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPermissions, levelProblem, LEVEL_REASONS } from '../agents/permissions.js';
import { hasRawShape } from '../plain.js';
import { describeTool } from '../agents/sdk-runtime.js';

const PLACES = new Map([['c:\\users\\you\\projects', 'C:\\Users\\you\\projects'], ['c:\\users\\you\\projects\\app', 'C:\\Users\\you\\projects\\app'], ['d:\\work', 'D:\\work']]);
const folderRule = { check: (p) => (typeof p === 'string' && PLACES.has(p.toLowerCase()) ? { ok: true, path: PLACES.get(p.toLowerCase()) } : { ok: false, reason: 'That folder is not on the list of folders agents may work in.' }) };
function prefs(list = []) {
  let n = 0;
  return { list, calls: 0, rules() { return this.list.map((r) => ({ ...r })); }, async addRule(r) { this.calls++; const rule = { id: `rule-${++n}`, ...r }; this.list.push(rule); return { ...rule }; } };
}
const A = 'ag_aaaaaaaaaa', B = 'ag_bbbbbbbbbb', CWD = 'C:\\Users\\you\\projects';
const WRITE = { kind: 'approval', tool: 'Write', summary: 'Write a file named notes.txt.', detail: 'notes.txt', risky: false, choices: [] };
const BASH = { kind: 'approval', tool: 'Bash', summary: 'Run a command.', detail: 'rm -rf old-build', risky: true, choices: [] };
const QUESTION = { kind: 'question', tool: 'AskUserQuestion', summary: 'Which?', detail: '', risky: false, choices: ['a', 'b'] };
const make = (list) => { const p = prefs(list); return { p, perms: createPermissions({ preferences: p, folderRule }) }; };

test('with no rule every card is asked', () => {
  const { perms } = make();
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: WRITE }), false);
});

test('always allow adds a rule for that tool and folder, and the next card of the kind is not asked', async () => {
  const { perms } = make();
  const rule = await perms.remember({ agentId: A, cwd: 'c:\\users\\you\\PROJECTS', request: WRITE });
  assert.deepEqual(rule, { id: 'rule-1', agentId: A, tool: 'Write', folder: 'C:\\Users\\you\\projects' });
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: WRITE }), true);
  assert.deepEqual(perms.forAgent(A), [rule]);
  assert.deepEqual(perms.forAgent(B), []);
});

test('after the rule is removed the card is asked again', async () => {
  const { p, perms } = make();
  await perms.remember({ agentId: A, cwd: CWD, request: WRITE });
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: WRITE }), true);
  p.list.length = 0;
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: WRITE }), false);
});

test('a rule covers only its agent, its tool and its folder', async () => {
  const { perms } = make();
  await perms.remember({ agentId: A, cwd: CWD, request: WRITE });
  assert.equal(perms.covers({ agentId: B, cwd: CWD, request: WRITE }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: { ...WRITE, tool: 'Edit' } }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: { ...WRITE, tool: 'write' } }), false);
  assert.equal(perms.covers({ agentId: A, cwd: 'C:\\Users\\you\\projects\\app', request: WRITE }), false);
  assert.equal(perms.covers({ agentId: A, cwd: 'D:\\work', request: WRITE }), false);
  assert.equal(perms.covers({ agentId: A, cwd: 'c:\\users\\you\\projects', request: WRITE }), true);
});

test('a risky action, a question and an ask-first card are always asked', () => {
  const rules = ['Write', 'Bash', 'AskUserQuestion'].map((tool, i) => ({ id: `r${i}`, agentId: A, tool, folder: CWD }));
  const { perms } = make(rules);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: BASH }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: { ...WRITE, risky: true } }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: QUESTION }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: { ...WRITE, kind: 'ask_first' } }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: WRITE }), true);
});

test('always on a risky card adds the rule, which spares only the actions that are not risky', async () => {
  const { perms } = make();
  const rule = await perms.remember({ agentId: A, cwd: CWD, request: BASH });
  assert.equal(rule.tool, 'Bash');
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: BASH }), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: { ...BASH, risky: false, detail: 'ls' } }), true);
});

test('a rule of a folder taken off the list covers nothing', async () => {
  const { p, perms } = make([{ id: 'r1', agentId: A, tool: 'Write', folder: 'E:\\gone' }]);
  assert.equal(perms.covers({ agentId: A, cwd: 'E:\\gone', request: WRITE }), false);
  assert.equal(await perms.remember({ agentId: A, cwd: 'E:\\gone', request: WRITE }), null);
  assert.equal(p.calls, 0);
  assert.equal(p.list.length, 1);
});

test('remember adds nothing twice and nothing for other kinds', async () => {
  const { p, perms } = make();
  const one = await perms.remember({ agentId: A, cwd: CWD, request: WRITE });
  const two = await perms.remember({ agentId: A, cwd: CWD, request: WRITE });
  const three = await perms.remember({ agentId: A, cwd: 'c:\\users\\you\\projects', request: WRITE });
  assert.equal(p.list.length, 1);
  assert.equal(p.calls, 1);
  assert.deepEqual([two, three], [one, one]);
  assert.equal(await perms.remember({ agentId: A, cwd: CWD, request: { ...WRITE, kind: 'ask_first' } }), null);
  assert.equal(await perms.remember({ agentId: A, cwd: CWD, request: QUESTION }), null);
  assert.equal(p.calls, 1);
});

test('covers never throws on what does not fit', () => {
  const { perms } = make();
  assert.equal(perms.covers({}), false);
  assert.equal(perms.covers(), false);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: null }), false);
  assert.equal(perms.covers({ agentId: A, cwd: 5, request: WRITE }), false);
  const broken = createPermissions({ preferences: { rules() { throw new Error('x'); }, addRule: async () => null }, folderRule });
  assert.equal(broken.covers({ agentId: A, cwd: CWD, request: WRITE }), false);
});

test('No prompts only from the headset, the other levels from anywhere', () => {
  assert.equal(levelProblem('none', 'headset'), null);
  assert.equal(levelProblem('none', 'phone'), LEVEL_REASONS.headsetOnly);
  assert.equal(levelProblem('none', undefined), LEVEL_REASONS.headsetOnly);
  assert.equal(levelProblem('ask', 'phone'), null);
  assert.equal(levelProblem('edits', 'phone'), null);
  assert.equal(levelProblem('all', 'headset'), LEVEL_REASONS.unknown);
  for (const sentence of Object.values(LEVEL_REASONS)) {
    assert.ok(sentence.endsWith('.'));
    assert.ok(!sentence.includes('\u2014'));
    assert.equal(hasRawShape(sentence), false);
  }
});

test('an always-allow Write rule does not cover a write into .claude', async () => {
  const { perms } = make();
  // the request as the SDK form of the runtime builds it from describeTool's answer
  const card = (input) => ({ kind: 'approval', tool: 'Write', ...describeTool('Write', input, { cwd: CWD, folders: [], platform: 'win32' }), choices: [] });
  const ordinary = card({ file_path: `${CWD}\\notes.txt`, content: 'Hello.' });
  assert.equal(ordinary.risky, false);
  await perms.remember({ agentId: A, cwd: CWD, request: ordinary });
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: card({ file_path: `${CWD}\\other.txt`, content: 'x' }) }), true);
  const settings = card({ file_path: `${CWD}\\.claude\\settings.local.json`, content: '{ "permissions": { "allow": ["Bash"] } }' });
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: settings }), false);
});

test('an always-allow Write rule does not cover .mcp.json under another Windows spelling', async () => {
  const { perms } = make();
  const card = (input) => ({ kind: 'approval', tool: 'Write', ...describeTool('Write', input, { cwd: CWD, folders: [], platform: 'win32' }), choices: [] });
  const ordinary = card({ file_path: `${CWD}\\notes.txt`, content: 'Hello.' });
  assert.equal(ordinary.risky, false);
  await perms.remember({ agentId: A, cwd: CWD, request: ordinary });
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: card({ file_path: `${CWD}\\other.txt`, content: 'x' }) }), true);
  const servers = card({ file_path: `${CWD}\\.mcp.json.`, content: '{ "mcpServers": {} }' });
  assert.equal(servers.risky, true);
  assert.equal(perms.covers({ agentId: A, cwd: CWD, request: servers }), false);
});
