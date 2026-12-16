// The GitHub workflow that builds the room (.github/workflows/build-room.yml), tested without GitHub:
// who may do what in it, and what the step that puts the build on main does, played against a stand-in
// repository on this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const workflow = parse(fs.readFileSync(new URL('../../.github/workflows/build-room.yml', import.meta.url), 'utf8'));
const jobs = workflow.jobs || {};
const stepsOf = (job) => (jobs[job] && jobs[job].steps) || [];
const runsCodeFromNpm = (job) => stepsOf(job).some((step) => /\b(npm|npx|node|vite)\b/.test(step.run || ''));
const actionsOf = (job) => stepsOf(job).filter((step) => step.uses).map((step) => step.uses.split('@')[0]);

// ---------- who may do what ----------

test('every action is one of GitHub\'s own, pinned to a full commit hash', () => {
  const used = Object.keys(jobs).flatMap((job) => stepsOf(job).filter((step) => step.uses).map((step) => step.uses));
  assert.ok(used.length > 0);
  for (const action of used) assert.match(action, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
});

test('the workflow as a whole hands out no rights: each job says what it may do', () => {
  assert.deepEqual(workflow.permissions, {});
  for (const [name, job] of Object.entries(jobs)) assert.ok(job.permissions, `job ${name} has its own permissions`);
});

test('the job that runs code from npm can only read the repo and never sees a key', () => {
  const withNpm = Object.keys(jobs).filter(runsCodeFromNpm);
  assert.deepEqual(withNpm, ['build']);
  assert.deepEqual(jobs.build.permissions, { contents: 'read' });
  assert.doesNotMatch(JSON.stringify(jobs.build), /github\.token|secrets\./);
});

test('the build starts from main as it is now, leaves no key in the checkout and runs no install scripts', () => {
  const checkout = stepsOf('build').find((step) => (step.uses || '').startsWith('actions/checkout@'));
  assert.equal(checkout.with.ref, 'main');
  assert.equal(checkout.with['persist-credentials'], false);
  const installs = stepsOf('build').map((step) => step.run || '').filter((run) => /\bnpm (ci|install)\b/.test(run));
  assert.deepEqual(installs, ['npm ci --ignore-scripts']);
});

test('only the publish job may write, it runs no code from npm, and the build reaches it as plain files', () => {
  const writers = Object.keys(jobs).filter((job) => Object.values(jobs[job].permissions || {}).includes('write'));
  assert.deepEqual(writers, ['publish']);
  assert.deepEqual(jobs.publish.permissions, { contents: 'write', pages: 'write' });
  assert.equal(jobs.publish.needs, 'build');
  assert.equal(runsCodeFromNpm('publish'), false);
  assert.deepEqual(actionsOf('publish'), ['actions/download-artifact']);
  assert.ok(actionsOf('build').includes('actions/upload-artifact'));
});

test('one run at a time, and a run that waits is not thrown away', () => {
  assert.deepEqual(workflow.concurrency, { group: 'build-room', 'cancel-in-progress': false });
});

// ---------- the step that puts the build on main ----------

const hasTools = ['bash', 'git'].every((tool) => spawnSync(tool, ['--version']).status === 0);
const needsTools = { skip: hasTools ? false : 'needs bash and git' };
const publishStep = stepsOf('publish').find((step) => step.name === 'Put the build on main') || {};
const REPO = 'someone/some-repo';
const KEY = 'stand-in-key';

/**
 * A stand-in for GitHub: a repository with a main branch, and a developer who pushes to it.
 * main starts with one commit: a document, the room's sources and an old build in web/.
 */
function standIn() {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'room-workflow-'));
  const remote = path.join(box, 'remote.git');
  const dev = path.join(box, 'dev');
  // What GitHub's address means here. No other git settings of this machine are read.
  fs.writeFileSync(path.join(box, 'gitconfig'), `[url "file://${remote}"]\n\tinsteadOf = https://x-access-token:${KEY}@github.com/${REPO}.git\n`);
  const clean = { PATH: process.env.PATH, HOME: box, GIT_CONFIG_GLOBAL: path.join(box, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  const person = { ...clean, GIT_AUTHOR_NAME: 'Dev', GIT_AUTHOR_EMAIL: 'dev@example.invalid', GIT_COMMITTER_NAME: 'Dev', GIT_COMMITTER_EMAIL: 'dev@example.invalid' };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: person, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(box, 'init', '--quiet', '--bare', '--initial-branch', 'main', remote);
  git(box, 'init', '--quiet', '--initial-branch', 'main', dev);
  git(dev, 'remote', 'add', 'origin', remote);

  /** The developer changes files and commits; returns the commit. */
  const commit = (message, files) => {
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dev, name)), { recursive: true });
      fs.writeFileSync(path.join(dev, name), text);
    }
    git(dev, 'add', '-A');
    git(dev, 'commit', '--quiet', '-m', message);
    return git(dev, 'rev-parse', 'HEAD');
  };
  const push = () => git(dev, 'push', '--quiet', 'origin', 'HEAD:main');
  const first = commit('First', { 'README.md': 'about 1', 'room/src.js': 'source 1', 'room/public/kb.html': 'the frame',
    'web/index.html': 'old room', 'web/room.js': 'old script', 'web/kb.html': 'the frame' });
  push();

  const main = {
    head: () => git(remote, 'rev-parse', 'main'),
    log: () => git(remote, 'log', '--format=%s', 'main').split('\n'),
    files: () => git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n'),
    read: (name) => git(remote, 'show', 'main:' + name),
    author: () => git(remote, 'log', '-1', '--format=%an <%ae>', 'main'),
  };
  /** What the build makes of the sources as they are at a commit of main. */
  const build = (commitId) => ({ 'index.html': 'room built from ' + git(remote, 'show', commitId + ':room/src.js'), 'kb.html': 'the frame', 'assets/app.js': 'script' });

  /**
   * Runs the publish step as a runner does: in an empty folder, with the build's files downloaded beside it.
   * `tools` may put stand-ins for programs in front of the real ones.
   */
  const publish = (built, files, tools = {}) => {
    const temp = fs.mkdtempSync(path.join(box, 'runner-temp-'));
    const work = fs.mkdtempSync(path.join(box, 'runner-work-'));
    const bin = path.join(temp, 'bin');
    fs.mkdirSync(bin);
    for (const [name, script] of Object.entries({ sleep: '#!/bin/sh\nexit 0\n', ...tools })) fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(temp, 'web', name)), { recursive: true });
      fs.writeFileSync(path.join(temp, 'web', name), text);
    }
    fs.writeFileSync(path.join(temp, 'step.sh'), publishStep.run || 'echo "there is no such step" >&2; exit 97');
    const run = spawnSync('bash', ['-e', path.join(temp, 'step.sh')], { cwd: work, encoding: 'utf8',
      env: { ...clean, PATH: bin + path.delimiter + process.env.PATH, GH_TOKEN: KEY, GITHUB_REPOSITORY: REPO, RUNNER_TEMP: temp, BUILT: built } });
    return { status: run.status, output: run.stdout + run.stderr };
  };
  return { box, remote, dev, first, commit, push, main, build, publish, git };
}

test('the publish step gets the key, the repo\'s name and the built commit, and nothing else', needsTools, () => {
  assert.deepEqual(publishStep.env, { GH_TOKEN: '${{ github.token }}', BUILT: '${{ needs.build.outputs.commit }}' });
  assert.equal(jobs.build.outputs.commit, '${{ steps.source.outputs.commit }}');
  const source = stepsOf('build').find((step) => step.id === 'source');
  assert.match(source.run, /commit=\$\(git rev-parse HEAD\)" >> "\$GITHUB_OUTPUT"/);
  const download = stepsOf('publish').find((step) => (step.uses || '').startsWith('actions/download-artifact@'));
  const upload = stepsOf('build').find((step) => (step.uses || '').startsWith('actions/upload-artifact@'));
  assert.equal(download.with.path, '${{ runner.temp }}/web');
  assert.equal(download.with.name, upload.with.name);
  assert.equal(upload.with.path, 'web');
  assert.equal(upload.with['if-no-files-found'], 'error');
});

test('the build lands on main as one commit that replaces web/ and touches nothing else', needsTools, () => {
  const hub = standIn();
  const run = hub.publish(hub.first, hub.build(hub.first));
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(hub.main.log(), ['Build the room from ' + hub.first.slice(0, 7), 'First']);
  assert.deepEqual(hub.main.files(), ['README.md', 'room/public/kb.html', 'room/src.js', 'web/assets/app.js', 'web/index.html', 'web/kb.html']);
  assert.equal(hub.main.read('web/index.html'), 'room built from source 1');
  assert.equal(hub.main.read('README.md'), 'about 1');
  assert.equal(hub.main.author(), 'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>');
});

test('a push that came while the build ran stays, and the build goes on top of it', needsTools, () => {
  const hub = standIn();
  const files = hub.build(hub.first);
  hub.commit('Docs', { 'README.md': 'about 2' });
  hub.push();
  const run = hub.publish(hub.first, files);
  assert.equal(run.status, 0, run.output);
  assert.deepEqual(hub.main.log(), ['Build the room from ' + hub.first.slice(0, 7), 'Docs', 'First']);
  assert.equal(hub.main.read('README.md'), 'about 2');
  assert.equal(hub.main.read('web/index.html'), 'room built from source 1');
});

test('a run that waited for an earlier one puts its newer build on top, without a conflict', needsTools, () => {
  const hub = standIn();
  // A change to the room starts run 1, which builds main as it is then.
  const one = hub.commit('Room change 1', { 'room/src.js': 'source 2' });
  hub.push();
  const firstBuild = hub.build(one);
  // While run 1 builds, a second change is pushed. Its run has to wait.
  hub.commit('Room change 2', { 'room/src.js': 'source 3' });
  hub.push();
  const run1 = hub.publish(one, firstBuild);
  assert.equal(run1.status, 0, run1.output);
  // Run 2 starts when run 1 is over, and builds main as it is now: with run 1's build commit on it.
  const two = hub.main.head();
  const run2 = hub.publish(two, hub.build(two));
  assert.equal(run2.status, 0, run2.output);
  assert.deepEqual(hub.main.log(), ['Build the room from ' + two.slice(0, 7), 'Build the room from ' + one.slice(0, 7), 'Room change 2', 'Room change 1', 'First']);
  assert.equal(hub.main.read('room/src.js'), 'source 3');
  assert.equal(hub.main.read('web/index.html'), 'room built from source 3');
});

test('if main moves in the moment of the push, the step starts again from the new main', needsTools, () => {
  const hub = standIn();
  const files = hub.build(hub.first);
  hub.commit('Docs in the last moment', { 'README.md': 'about 3' }); // committed, and pushed only by the stand-in below
  const realGit = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // A git that lets the developer's push slip in just before the step's first push.
  const racingGit = `#!/bin/sh
if [ "$1" = push ] && [ ! -e "${hub.box}/raced" ]; then
  : > "${hub.box}/raced"
  "${realGit}" -C "${hub.dev}" push --quiet origin HEAD:main
fi
exec "${realGit}" "$@"
`;
  const run = hub.publish(hub.first, files, { git: racingGit });
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /try 1 of 3/);
  assert.deepEqual(hub.main.log(), ['Build the room from ' + hub.first.slice(0, 7), 'Docs in the last moment', 'First']);
  assert.equal(hub.main.read('README.md'), 'about 3');
  assert.equal(hub.main.read('web/index.html'), 'room built from source 1');
});

test('when main already holds this build, nothing is committed', needsTools, () => {
  const hub = standIn();
  const files = hub.build(hub.first);
  assert.equal(hub.publish(hub.first, files).status, 0);
  const before = hub.main.head();
  const again = hub.publish(hub.first, files);
  assert.equal(again.status, 0, again.output);
  assert.match(again.output, /nothing to commit/);
  assert.equal(hub.main.head(), before);
});

test('if main cannot be pushed to, the step fails after three tries and main stays as it was', needsTools, () => {
  const hub = standIn();
  fs.writeFileSync(path.join(hub.remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "pushes are closed" >&2\nexit 1\n', { mode: 0o755 });
  const run = hub.publish(hub.first, hub.build(hub.first));
  assert.equal(run.status, 1, run.output);
  assert.deepEqual(run.output.match(/try \d of 3/g), ['try 1 of 3', 'try 2 of 3', 'try 3 of 3']);
  assert.match(run.output, /Could not push the build to main/);
  assert.equal(hub.main.head(), hub.first);
});

for (const [what, change] of [
  ['without the room page', (files) => { delete files['index.html']; }],
  ['without the keyboard\'s helper frame', (files) => { delete files['kb.html']; }],
  ['with another helper frame than the one in room/public', (files) => { files['kb.html'] = 'another frame'; }],
]) {
  test(`a build ${what} is never published`, needsTools, () => {
    const hub = standIn();
    const files = hub.build(hub.first);
    change(files);
    const run = hub.publish(hub.first, files);
    assert.equal(run.status, 1, run.output);
    assert.match(run.output, /nothing is published/);
    assert.equal(hub.main.head(), hub.first);
    assert.equal(hub.main.read('web/index.html'), 'old room');
  });
}

test('a change of shared/ builds the room too', () => {
  const paths = workflow.on.push.paths;
  assert.ok(paths.includes('room/**'));
  assert.ok(paths.includes('shared/**'));
});
