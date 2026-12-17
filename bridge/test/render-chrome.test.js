// The Chrome launcher: the launch line is safe (own profile folder, local port chosen by the system, no window), and one
// real picture is taken when Chrome is on this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChrome, findChrome } from '../render/chrome.js';

function fakeSpawn(calls, { killed = [] } = {}) {
  return (exe, args, opts) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = (sig) => { killed.push(sig ?? 'SIGTERM'); child.emit('exit', 0, null); return true; };
    calls.push({ exe, args, opts });
    setImmediate(() => child.stderr.emit('data', Buffer.from('DevTools listening on ws://127.0.0.1:41234/devtools/browser/abc-123\n')));
    return child;
  };
}

test('the launch line has its own profile folder and a local port the system chooses', async () => {
  const calls = [];
  const profileDir = path.join(os.tmpdir(), 'room-profile-x');
  const chrome = createChrome({ exe: '/x/chrome', profileDir, spawn: fakeSpawn(calls), log: () => {} });
  const info = await chrome.start();
  assert.equal(info.port, 41234);
  assert.equal(calls.length, 1);
  const line = calls[0].args.join(' ');
  assert.ok(line.includes('--user-data-dir=' + profileDir));
  assert.ok(line.includes('127.0.0.1'));
  assert.ok(!line.includes('0.0.0.0'));
  assert.ok(calls[0].args.includes('--remote-debugging-port=0'));
  assert.ok(calls[0].args.some((a) => a.startsWith('--headless')), 'no window on the desktop');
  await chrome.close();
});

test('close kills the process it started, once, and nothing else', async () => {
  const calls = []; const killed = [];
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: fakeSpawn(calls, { killed }), log: () => {} });
  await chrome.start();
  await chrome.close();
  await chrome.close();
  assert.equal(killed.length, 1);
});

test('start says what to do when Chrome cannot start', async () => {
  const spawn = () => { const c = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => true; setImmediate(() => c.emit('error', new Error('ENOENT'))); return c; };
  const chrome = createChrome({ exe: '/nope', profileDir: '/tmp/p', spawn, log: () => {} });
  await assert.rejects(chrome.start(), /Chrome or Edge/);
});

const exe = findChrome();
test('one real picture of a page', { skip: exe ? false : 'No Chrome or Edge found on this machine, so the real picture test is skipped.' }, async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'room-chrome-'));
  const chrome = createChrome({ exe, profileDir, log: () => {}, extraArgs: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
  try {
    await chrome.start();
    const png = await chrome.screenshotHtml({ html: '<body style="margin:0;background:#c00"><div style="height:80px"></div></body>', width: 200, height: 100, deviceScale: 1 });
    assert.ok(Buffer.isBuffer(png));
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(png.readUInt32BE(16), 200);
    assert.equal(png.readUInt32BE(20), 100);
    const tall = await chrome.screenshotHtml({ html: '<!doctype html><body style="margin:0"><div style="height:700px"></div></body>', width: 300, deviceScale: 2 });
    assert.equal(tall.readUInt32BE(16), 600);
    assert.equal(tall.readUInt32BE(20), 1400);
  } finally {
    await chrome.close();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// ---- 3A.2 fixes (I-6): a dead Chrome, a stale profile lock, the per-user install ----

function scriptedSpawn(calls, plan) {
  // plan[i]: 'ok' | 'exit1' (exits before it listens); the child is kept in calls[i].child
  return (exe, args, opts) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.killed = [];
    child.kill = (sig) => { child.killed.push(sig ?? 'SIGTERM'); child.emit('exit', 0, null); return true; };
    const n = calls.length;
    calls.push({ exe, args, opts, child });
    const how = plan[Math.min(n, plan.length - 1)];
    setImmediate(() => {
      if (how === 'ok') child.stderr.emit('data', Buffer.from('DevTools listening on ws://127.0.0.1:' + (40000 + n) + '/devtools/browser/x\n'));
      else child.emit('exit', 1, null);
    });
    return child;
  };
}

function fakeSocketClass(log) {
  return class FakeSocket {
    constructor(url) {
      this.url = url; this.handlers = {}; log.push(url);
      this.broken = log.failFirst && log.length === 1;
      setImmediate(() => this.fire(this.broken ? 'error' : 'open', {}));
    }
    addEventListener(type, fn) { (this.handlers[type] ??= []).push(fn); }
    fire(type, ev) { for (const fn of this.handlers[type] ?? []) fn(ev); }
    close() { this.fire('close', {}); }
    send(text) {
      const m = JSON.parse(text);
      const results = {
        'Target.createTarget': { targetId: 't1' }, 'Target.attachToTarget': { sessionId: 's1' },
        'Page.getFrameTree': { frameTree: { frame: { id: 'f1' } } }, 'Runtime.evaluate': { result: { value: 10 } },
        'Page.captureScreenshot': { data: Buffer.from('PNGDATA').toString('base64') },
      };
      setImmediate(() => this.fire('message', { data: JSON.stringify({ id: m.id, result: results[m.method] ?? {} }) }));
    }
  };
}

test('a Chrome that died after it started is started again by the next picture, once', async () => {
  const calls = [], urls = [];
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['ok']), log: () => {}, WebSocket: fakeSocketClass(urls) });
  const first = await chrome.screenshotHtml({ html: 'a', width: 100, height: 50 });
  assert.equal(first.toString(), 'PNGDATA');
  assert.equal(calls.length, 1);
  calls[0].child.emit('exit', 137, 'SIGKILL'); // crashed or killed from outside
  const second = await chrome.screenshotHtml({ html: 'a', width: 100, height: 50 });
  assert.equal(second.toString(), 'PNGDATA');
  assert.equal(calls.length, 2, 'a new process was started');
  assert.ok(urls[1].includes(':40001/'), 'and the new one is used, not the dead port');
  await chrome.close();
});

test('a connection that fails to open restarts Chrome once and the picture still comes', async () => {
  const calls = [], urls = []; urls.failFirst = true;
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['ok']), log: () => {}, WebSocket: fakeSocketClass(urls) });
  const png = await chrome.screenshotHtml({ html: 'a', width: 100, height: 50 });
  assert.equal(png.toString(), 'PNGDATA');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].child.killed.length >= 1, 'the Chrome that could not be reached was stopped');
  await chrome.close();
});

test('a connection that keeps failing gives the plain sentence after one restart, and a later picture tries again', async () => {
  const calls = [];
  const Broken = class { constructor() { this.h = {}; setImmediate(() => (this.h.error ?? []).forEach((f) => f({}))); } addEventListener(t, f) { (this.h[t] ??= []).push(f); } close() {} send() {} };
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['ok']), log: () => {}, WebSocket: Broken });
  await assert.rejects(chrome.screenshotHtml({ html: 'a', width: 10 }), /Chrome or Edge/);
  assert.equal(calls.length, 2);
  await assert.rejects(chrome.screenshotHtml({ html: 'a', width: 10 }), /Chrome or Edge/);
  assert.equal(calls.length, 4, 'not stuck on the first failure');
  await chrome.close();
});

test('when the first start fails (a stale profile lock), the second start uses a fresh profile folder name', async () => {
  const calls = [];
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['exit1', 'ok']), log: () => {}, suffix: () => 'b2' });
  const info = await chrome.start();
  assert.equal(info.port, 40001);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].args.includes('--user-data-dir=/tmp/p'));
  assert.ok(calls[1].args.includes('--user-data-dir=/tmp/p-b2'));
  await chrome.close();
});

test('when both starts fail the answer is the plain sentence, and a later try starts again', async () => {
  const calls = [];
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['exit1']), log: () => {}, suffix: () => 'b2' });
  await assert.rejects(chrome.start(), /Chrome or Edge/);
  assert.equal(calls.length, 2);
  await assert.rejects(chrome.start(), /Chrome or Edge/);
  assert.equal(calls.length, 4);
});

test('close kills a Chrome that is still running, and the process-exit hook is taken off', async () => {
  const calls = [], hooks = [];
  const proc = { once: (e, f) => hooks.push([e, f]), off: (e, f) => { const i = hooks.findIndex((h) => h[1] === f); if (i >= 0) hooks.splice(i, 1); } };
  const chrome = createChrome({ exe: '/x/chrome', profileDir: '/tmp/p', spawn: scriptedSpawn(calls, ['ok']), log: () => {}, process: proc });
  await chrome.start();
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0][0], 'exit');
  hooks[0][1](); // the bridge ends without closing: the hook kills the child
  assert.ok(calls[0].child.killed.length >= 1);
  await chrome.close();
  assert.equal(hooks.length, 0);
});

test('findChrome also looks in the per-user install and in the folders the environment names, for Chrome and Edge', () => {
  const env = { LOCALAPPDATA: 'C:\\Local', PROGRAMFILES: 'D:\\Programs', 'PROGRAMFILES(X86)': 'D:\\Programs86' };
  const only = (want) => (p) => p === want;
  assert.equal(findChrome(only('C:\\Local\\Google\\Chrome\\Application\\chrome.exe'), env), 'C:\\Local\\Google\\Chrome\\Application\\chrome.exe');
  assert.equal(findChrome(only('D:\\Programs\\Google\\Chrome\\Application\\chrome.exe'), env), 'D:\\Programs\\Google\\Chrome\\Application\\chrome.exe');
  assert.equal(findChrome(only('D:\\Programs86\\Microsoft\\Edge\\Application\\msedge.exe'), env), 'D:\\Programs86\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findChrome(only('C:\\Local\\Microsoft\\Edge\\Application\\msedge.exe'), env), 'C:\\Local\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findChrome(() => false, env), null);
  assert.equal(findChrome(only('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'), {}), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
});
