import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stats } from '../bin/progreso.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'progreso.mjs');

const PLAN = {
  project: 'Test app',
  phases: [
    { title: 'Setup', tasks: ['a', 'b', { title: 'c', weight: 2 }] },
    { title: 'Core', tasks: ['d', 'e'] },
    { title: 'Release', tasks: ['f', 'g'] }
  ]
};

/** Fresh temp project with the plan loaded. */
function setup(plan = PLAN) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'progreso-'));
  const run = (args, input, opts = {}) => execFileSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
  run(['init', '--plan', '-'], JSON.stringify(plan));
  const data = () => JSON.parse(fs.readFileSync(path.join(dir, '.progreso', 'progress.json'), 'utf8'));
  const pct = () => stats(data()).pct;
  const events = type => data().events.filter(e => e.type === type);
  return { dir, run, data, pct, events };
}

test('init creates phases numbered from 0 and 0%', () => {
  const { data, pct } = setup();
  assert.deepEqual(data().phases.map(p => p.id), ['0', '1', '2']);
  assert.equal(data().phases[0].tasks[0].id, '0.1');
  assert.equal(pct(), 0);
});

test('init accepts a plan with a UTF-8 BOM (PowerShell pipes add one)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'progreso-'));
  execFileSync(process.execPath, [CLI, 'init', '--plan', '-'], { cwd: dir, input: '﻿' + JSON.stringify(PLAN) });
  assert.ok(fs.existsSync(path.join(dir, '.progreso', 'progress.json')));
});

test('init refuses to overwrite without --force', () => {
  const { run } = setup();
  assert.throws(() => run(['init'], '', { stdio: 'pipe' }));
});

test('percentage is weight-based', () => {
  const { run, pct } = setup();                            // total weight = 1+1+2+1+1+1+1 = 8
  run(['done', '0.3']);                                    // weight 2
  assert.equal(pct(), 25);
});

test('adding tasks lowers the percentage and records the drop', () => {
  const { run, pct, events } = setup();
  run(['done', '0']);                                      // phase 0 = 4/8 = 50%
  assert.equal(pct(), 50);
  run(['add', '1', 'extra task']);                         // 4/9 = 44%
  assert.equal(pct(), 44);
  const ev = events('tasks_added').at(-1);
  assert.ok(ev.to < ev.from);
});

test('phases are independent: finishing phase 2 before phase 0 celebrates phase 2', () => {
  const { run, events } = setup();
  run(['done', '2']);
  const ev = events('phase_complete');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].phase, '2');
});

test('percentage never shows 100% until everything is truly done', () => {
  const big = { project: 'x', phases: [{ title: 'p', tasks: [{ title: 'huge', weight: 300 }, { title: 'tiny', weight: 1 }] }] };
  const { run, pct } = setup(big);
  run(['done', '0.1']);                                    // 300/301 = 99.7% would round to 100
  assert.equal(pct(), 99);
  run(['done', '0.2']);
  assert.equal(pct(), 100);
});

test('parked task: phase is settled and celebrates, but % stays below 100', () => {
  const { run, data, pct, events } = setup();
  run(['block', '2.2', '--reason', 'waiting for key']);
  run(['done', '2.1']);
  const s = stats(data());
  const p2 = s.phases.find(p => p.id === '2');
  assert.equal(p2.settled, true);
  assert.equal(p2.clean, false);
  assert.ok(p2.pct < 100 && p2.parkedPct > 0);
  assert.equal(events('phase_complete').length, 1);
  assert.equal(events('phase_complete')[0].parked, 1);
  assert.equal(data().phases[2].tasks[1].reason, 'waiting for key');
  assert.ok(pct() < 100);
});

test('clearing a parked task triggers a second, clean celebration', () => {
  const { run, data, events } = setup();
  run(['block', '2.2']);
  run(['done', '2.1']);
  run(['done', '2.2']);
  const ev = events('phase_complete');
  assert.equal(ev.length, 2);
  assert.equal(ev[1].clean, true);
  assert.equal(stats(data()).phases[2].pct, 100);
});

test('unblock puts the task back in play and un-settles the phase', () => {
  const { run, data } = setup();
  run(['block', '2.2']);
  run(['done', '2.1']);
  run(['unblock', '2.2']);
  assert.equal(stats(data()).phases[2].settled, false);
});

test('project_complete fires once everything is done', () => {
  const { run, data, events } = setup();
  run(['done', '0', '1', '2']);
  assert.equal(events('project_complete').length, 1);
  assert.equal(stats(data()).pct, 100);
  assert.match(run(['status']), /100%/);
});

test('project is settled (celebrates) when the rest is parked, not clean', () => {
  const { run, data, events } = setup();
  run(['done', '0', '1']);
  run(['block', '2.1', '2.2']);
  const ev = events('project_complete');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].clean, false);
  assert.ok(stats(data()).pct < 100);
});

test('undo reopens a task; rm removes it', () => {
  const { run, data } = setup();
  run(['done', '0.1']);
  run(['undo', '0.1']);
  assert.equal(data().phases[0].tasks[0].done, false);
  run(['rm', '0.1']);
  assert.equal(data().phases[0].tasks.length, 2);
});

test('add-phase uses the next free id and adds tasks', () => {
  const { run, data } = setup();
  run(['add-phase', 'Docs', 'readme', 'examples']);
  const p = data().phases.at(-1);
  assert.equal(p.id, '3');
  assert.deepEqual(p.tasks.map(t => t.id), ['3.1', '3.2']);
});

test('task ids stay unique after removing a task and adding another', () => {
  const { run, data } = setup();
  run(['rm', '0.1']);
  run(['add', '0', 'new']);
  const ids = data().phases[0].tasks.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('unknown ids fail with a non-zero exit code', () => {
  const { run } = setup();
  assert.throws(() => run(['done', '9.9']));
});

test('terminal output includes a congratulation when a phase completes', () => {
  const { run } = setup();
  assert.match(run(['done', '1']), /Phase complete!/);
});

test('statusline prints a one-liner using the cwd from stdin JSON', () => {
  const { run, dir } = setup();
  run(['done', '0']);
  const out = execFileSync(process.execPath, [CLI, 'statusline'], { input: JSON.stringify({ workspace: { current_dir: dir } }), encoding: 'utf8', cwd: os.tmpdir() });
  assert.match(out, /50%/);
  assert.match(out, /P0 ✔/);
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'progreso-setup-'));
const setupRun = (args, env = {}) => execFileSync(process.execPath, [CLI, 'setup', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));

test('setup installs the skill with an absolute CLI path, the hook and the status line', () => {
  const dir = tmp();
  setupRun([dir]);
  const skill = fs.readFileSync(path.join(dir, '.claude', 'skills', 'progreso', 'SKILL.md'), 'utf8');
  assert.ok(skill.startsWith('---\nname: progreso'));
  assert.ok(!skill.includes('${CLAUDE_PLUGIN_ROOT}'));
  assert.ok(skill.includes(CLI));
  const s = readJson(path.join(dir, '.claude', 'settings.json'));
  assert.match(s.hooks.SessionStart[0].hooks[0].command, /session-start\.mjs/);
  assert.match(s.statusLine.command, /statusline/);
});

test('setup is idempotent and keeps existing settings and foreign status lines', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'),
    '﻿' + JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, statusLine: { type: 'command', command: 'my-bar' }, hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } }));
  setupRun([dir]);
  setupRun([dir]);
  const s = readJson(path.join(dir, '.claude', 'settings.json'));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(s.statusLine.command, 'my-bar');
  assert.equal(s.hooks.SessionStart.length, 2);             // echo hi + ours, once
  setupRun([dir, '--force']);
  assert.match(readJson(path.join(dir, '.claude', 'settings.json')).statusLine.command, /progreso/);
});

test('setup refuses to touch an invalid settings.json', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{ not json');
  assert.throws(() => execFileSync(process.execPath, [CLI, 'setup', dir], { stdio: 'pipe' }));
  assert.equal(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'), '{ not json');
  assert.ok(!fs.existsSync(path.join(dir, '.claude', 'skills')));
});

test('setup --global writes to the user profile .claude folder', () => {
  const home = tmp();
  setupRun(['--global'], { HOME: home, USERPROFILE: home });
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'progreso', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.claude', 'settings.json')));
});

test('restore goes back one change, and restoring is itself undoable', () => {
  const { run, data, pct } = setup();
  run(['done', '0']);                                      // 50%
  run(['done', '1']);                                      // 75%
  assert.equal(pct(), 75);
  run(['restore']);
  assert.equal(pct(), 50);
  assert.equal(data().phases[1].tasks[0].done, false);
  run(['restore', '1']);                                   // undo the restore
  assert.equal(pct(), 75);
});

test('restore keeps event numbers growing and does not replay celebrations', () => {
  const { run, data, events } = setup();
  run(['done', '0']);
  const celebrations = events('phase_complete').length;
  run(['done', '1']);
  run(['restore']);
  const seqs = data().events.map(e => e.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  assert.equal(new Set(seqs).size, seqs.length);
  assert.equal(events('phase_complete').length, celebrations + 1);   // only the real one, none added by restore
  assert.equal(events('restored').length, 1);
});

test('history lists saved states and restore rejects unknown ones', () => {
  const { run } = setup();
  assert.match(run(['history']), /No history yet/);
  run(['done', '0.1']);
  assert.match(run(['history']), /phases settled/);
  assert.throws(() => run(['restore', '9']));
});

test('history keeps at most 30 snapshots', () => {
  const { run, dir } = setup();
  for (let i = 0; i < 35; i++) run(['add', '0', `t${i}`]);
  const n = fs.readdirSync(path.join(dir, '.progreso', 'history')).length;
  assert.equal(n, 30);
});

test('serve exposes /api/progress and the dashboard HTML', async () => {
  const { dir } = setup();
  const port = 4900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, [CLI, 'serve', '--port', String(port), '--no-open'], { cwd: dir, stdio: 'pipe' });
  try {
    await new Promise((res, rej) => { child.stdout.once('data', res); child.once('error', rej); setTimeout(() => rej(new Error('server did not start')), 5000); });
    const api = await (await fetch(`http://127.0.0.1:${port}/api/progress`)).json();
    assert.equal(api.project, 'Test app');
    assert.equal(api.stats.pct, 0);
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /<title>Progreso<\/title>/);
  } finally { child.kill(); }
});
