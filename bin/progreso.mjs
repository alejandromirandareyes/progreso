#!/usr/bin/env node
// progreso — zero-dependency progress tracker for AI-assisted coding.
// State lives in <project>/.progreso/progress.json.
//   progress % = weight of DONE tasks / total weight   (adding tasks lowers it)
//   parked tasks (blocked for now) get their own color, and do not stop a phase from
//   being "settled" — so you still get the satisfaction of closing it.
// Phases are independent: work on any of them in any order.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = '.progreso';
const FILE = 'progress.json';

/* ---------- storage ---------- */
function findFile(start = process.cwd()) {
  let d = path.resolve(start);
  for (;;) {
    const f = path.join(d, DIR, FILE);
    if (fs.existsSync(f)) return f;
    const p = path.dirname(d);
    if (p === d) return null;
    d = p;
  }
}
const HISTORY = 'history';
const KEEP = 30;
/** Snapshot names, newest first: <ms>.json */
const listHistory = f => {
  const dir = path.join(path.dirname(f), HISTORY);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort((a, b) => parseInt(b) - parseInt(a)).map(n => path.join(dir, n));
};
/** Write the state; before overwriting, keep the previous version so any change can be undone with `restore`. */
function save(f, data) {
  const next = JSON.stringify(data, null, 2);
  if (fs.existsSync(f)) {
    const prev = fs.readFileSync(f, 'utf8');
    if (prev === next) return;
    const dir = path.join(path.dirname(f), HISTORY);
    fs.mkdirSync(dir, { recursive: true });
    let stamp = Date.now();
    while (fs.existsSync(path.join(dir, `${stamp}.json`))) stamp++;
    fs.writeFileSync(path.join(dir, `${stamp}.json`), prev);
    listHistory(f).slice(KEEP).forEach(old => fs.rmSync(old, { force: true }));
  }
  fs.writeFileSync(f, next);
}
function die(msg) { console.error(msg); process.exit(1); }
function load() {
  const f = findFile();
  if (!f) die('No project found. Run: progreso init --plan plan.json');
  return { f, data: JSON.parse(fs.readFileSync(f, 'utf8')) };
}

/* ---------- model ---------- */
const sum = (tasks, pred) => tasks.filter(pred).reduce((s, t) => s + t.weight, 0);
const isParked = t => t.blocked && !t.done;

function measure(tasks) {
  const total = sum(tasks, () => true);
  const done = sum(tasks, t => t.done);
  const parked = sum(tasks, isParked);
  const open = tasks.filter(t => !t.done && !t.blocked).length;
  const parkedCount = tasks.filter(isParked).length;
  const settled = tasks.length > 0 && open === 0;     // nothing left to do right now
  const clean = settled && parkedCount === 0;         // everything really done
  const pct = clean ? 100 : total ? Math.min(99, Math.round(done / total * 100)) : 0;
  const parkedPct = clean || !total ? 0 : Math.min(100 - pct, Math.round(parked / total * 100));
  return { total, done, parked, parkedCount, open, settled, clean, pct, parkedPct,
           tasksDone: tasks.filter(t => t.done).length, tasksTotal: tasks.length };
}

export function stats(d) {
  const phases = d.phases.map(p => ({ id: p.id, title: p.title, ...measure(p.tasks) }));
  const all = measure(d.phases.flatMap(p => p.tasks));
  return { ...all, phases, phasesSettled: phases.filter(p => p.settled).length, phasesClean: phases.filter(p => p.clean).length };
}

const nextSeq = d => (d.events.at(-1)?.seq ?? 0) + 1;
function emit(d, type, extra = {}) { d.events.push({ seq: nextSeq(d), type, at: new Date().toISOString(), ...extra }); }
const normTask = (t, id) => typeof t === 'string'
  ? { id, title: t, weight: 1, done: false, blocked: false }
  : { id, title: String(t.title), weight: Math.max(1, Number(t.weight) || 1), done: false, blocked: !!t.blocked, ...(t.reason ? { reason: String(t.reason) } : {}) };

const buildPhases = list => list.map((p, i) => ({
  id: String(i), title: String(p.title),
  tasks: (p.tasks || []).map((t, j) => normTask(t, `${i}.${j + 1}`))
}));
const nextPhaseId = d => String(d.phases.reduce((m, p) => Math.max(m, Number(p.id)), -1) + 1);
const nextTaskId = phase => `${phase.id}.${phase.tasks.reduce((m, t) => Math.max(m, Number(t.id.split('.')[1])), 0) + 1}`;
const findTask = (d, id) => d.phases.flatMap(p => p.tasks).find(t => t.id === id);

/** Compare before/after; emit celebration events for newly settled / newly clean phases. */
function reconcile(d, before) {
  const after = stats(d);
  const out = [];
  for (const p of after.phases) {
    const was = before.phases.find(x => x.id === p.id);
    if (!was) continue;
    if ((p.settled && !was.settled) || (p.clean && !was.clean)) {
      emit(d, 'phase_complete', { phase: p.id, title: p.title, parked: p.parkedCount, clean: p.clean });
      out.push({ type: 'phase', title: p.title, parked: p.parkedCount });
    }
  }
  if ((after.settled && !before.settled) || (after.clean && !before.clean)) {
    emit(d, 'project_complete', { parked: after.parkedCount, clean: after.clean });
    out.push({ type: 'project', parked: after.parkedCount });
  }
  return out;
}

/* ---------- output ---------- */
const bar = (pct, w = 20) => '█'.repeat(Math.round(pct / 100 * w)) + '░'.repeat(w - Math.round(pct / 100 * w));
const mascot = text => ['  \\o/  ', ' ╭───╮ ', ` │^ ^│   ${text}`, ' ╰┬─┬╯ '].join('\n');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function printStatus(d) {
  const s = stats(d);
  const parked = s.parkedCount ? `  ⏸ ${s.parkedPct}% parked` : '';
  console.log(`${d.project}  ${bar(s.pct)} ${s.pct}%${parked}  (${s.phasesSettled}/${s.phases.length} phases settled)`);
  for (const p of d.phases) {
    const ps = s.phases.find(x => x.id === p.id);
    const icon = ps.clean ? '✔' : ps.settled ? '◐' : '○';
    console.log(`  ${icon} Phase ${p.id}: ${p.title}  ${ps.pct}%${ps.parkedCount ? ` (+${ps.parkedPct}% parked)` : ''}`);
    for (const t of p.tasks) {
      const mark = t.done ? 'x' : t.blocked ? '!' : ' ';
      console.log(`      [${mark}] ${t.id} ${t.title}${t.weight > 1 ? ` (x${t.weight})` : ''}${isParked(t) && t.reason ? `  — parked: ${t.reason}` : ''}`);
    }
  }
  const nxt = d.phases.flatMap(p => p.tasks).find(t => !t.done && !t.blocked);
  if (nxt) console.log(`\nNext open task: ${nxt.id} ${nxt.title}`);
}
function printCelebrations(out) {
  for (const c of out) {
    const note = c.parked ? ` (${plural(c.parked, 'item')} parked for later)` : '';
    console.log('');
    if (c.type === 'phase') console.log(mascot(`🎉 Phase complete! "${c.title}"${note} — nice work, keep going!`));
    else console.log(mascot(`🏆 PROJECT FINISHED!${note} Congratulations, you did it!`));
  }
}

/* ---------- args ---------- */
function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const nxt = argv[i + 1];
      flags[a.slice(2)] = nxt !== undefined && !nxt.startsWith('--') ? argv[++i] : true;
    } else pos.push(a);
  }
  return { pos, flags };
}

/* ---------- commands ---------- */
const commands = {
  init({ pos, flags }) {
    let plan = { phases: [] };
    if (flags.plan) {
      const raw = flags.plan === true || flags.plan === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(flags.plan, 'utf8');
      plan = JSON.parse(raw.replace(/^﻿/, ''));     // PowerShell/Notepad may prepend a BOM
    }
    const project = pos[0] || plan.project || path.basename(process.cwd());
    fs.mkdirSync(path.join(process.cwd(), DIR), { recursive: true });
    const f = path.join(process.cwd(), DIR, FILE);
    if (fs.existsSync(f) && !flags.force) die(`${f} already exists (use --force to overwrite)`);
    const data = { version: 2, project, createdAt: new Date().toISOString(), phases: buildPhases(plan.phases || []), events: [] };
    emit(data, 'created');
    save(f, data);
    console.log(`Project created: ${project}\n`);
    printStatus(data);
  },

  status({ flags }) {
    const { data } = load();
    if (flags.json) return console.log(JSON.stringify({ ...data, stats: stats(data) }, null, 2));
    printStatus(data);
  },

  done({ pos }) {
    const { f, data } = load();
    if (!pos.length) die('Usage: progreso done <taskId|phaseId>...');
    const before = stats(data);
    for (const id of pos) {
      if (id.includes('.')) {
        const t = findTask(data, id);
        if (!t) die(`Not found: ${id}`);
        t.done = true; t.blocked = false; delete t.reason;
      } else {
        const p = data.phases.find(p => p.id === id);
        if (!p) die(`Not found: phase ${id}`);
        p.tasks.forEach(t => { t.done = true; t.blocked = false; delete t.reason; });
      }
    }
    const out = reconcile(data, before);
    save(f, data);
    printStatus(data);
    printCelebrations(out);
  },

  undo({ pos }) {
    const { f, data } = load();
    for (const id of pos) {
      const t = findTask(data, id);
      if (!t) die(`Not found: ${id}`);
      t.done = false;
    }
    save(f, data);
    printStatus(data);
  },

  /** Park a task: it needs time to be solved. Gets its own color; doesn't block phase celebration. */
  block({ pos, flags }) {
    const { f, data } = load();
    if (!pos.length) die('Usage: progreso block <taskId>... [--reason "why"]');
    const before = stats(data);
    for (const id of pos) {
      const t = findTask(data, id);
      if (!t) die(`Not found: ${id}`);
      t.done = false; t.blocked = true;
      if (typeof flags.reason === 'string') t.reason = flags.reason; else delete t.reason;
    }
    emit(data, 'tasks_parked', { count: pos.length });
    const out = reconcile(data, before);
    save(f, data);
    printStatus(data);
    printCelebrations(out);
  },

  unblock({ pos }) {
    const { f, data } = load();
    for (const id of pos) {
      const t = findTask(data, id);
      if (!t) die(`Not found: ${id}`);
      t.blocked = false; delete t.reason;
    }
    save(f, data);
    printStatus(data);
  },

  add({ pos, flags }) {
    const { f, data } = load();
    const [phaseId, ...titles] = pos;
    if (!phaseId || !titles.length) die('Usage: progreso add <phaseId> "task"... [--weight N]');
    const phase = data.phases.find(p => p.id === phaseId);
    if (!phase) die(`Not found: phase ${phaseId}`);
    const before = stats(data);
    for (const title of titles) phase.tasks.push(normTask({ title, weight: flags.weight }, nextTaskId(phase)));
    const after = stats(data);
    emit(data, 'tasks_added', { count: titles.length, from: before.pct, to: after.pct, phase: phase.id });
    save(f, data);
    console.log(`+${plural(titles.length, 'task')} added${after.pct < before.pct ? ` — scope grew, progress dropped: ${before.pct}% → ${after.pct}%` : ''}\n`);
    printStatus(data);
  },

  'add-phase'({ pos }) {
    const { f, data } = load();
    const [title, ...tasks] = pos;
    if (!title) die('Usage: progreso add-phase "Title" ["task"...]');
    const before = stats(data);
    const id = nextPhaseId(data);
    data.phases.push({ id, title, tasks: tasks.map((t, j) => normTask(t, `${id}.${j + 1}`)) });
    const after = stats(data);
    emit(data, 'tasks_added', { count: tasks.length, from: before.pct, to: after.pct, phase: id });
    save(f, data);
    console.log(`Phase ${id} added with ${plural(tasks.length, 'task')}${after.pct < before.pct ? ` — progress dropped: ${before.pct}% → ${after.pct}%` : ''}\n`);
    printStatus(data);
  },

  rm({ pos }) {
    const { f, data } = load();
    let n = 0;
    for (const id of pos) for (const p of data.phases) {
      const i = p.tasks.findIndex(t => t.id === id);
      if (i >= 0) { p.tasks.splice(i, 1); n++; }
    }
    if (!n) die(`Not found: ${pos.join(' ')}`);
    emit(data, 'tasks_removed', { count: n });
    save(f, data);
    console.log(`-${plural(n, 'task')} removed\n`);
    printStatus(data);
  },

  /** List the saved states you can go back to. */
  history() {
    const { f } = load();
    const files = listHistory(f);
    if (!files.length) return console.log('No history yet: it appears after your first change.');
    files.slice(0, 15).forEach((file, i) => {
      const s = stats(JSON.parse(fs.readFileSync(file, 'utf8')));
      const when = new Date(parseInt(path.basename(file))).toLocaleString();
      console.log(`${String(i + 1).padStart(2)}  ${when}  ${s.pct}%${s.parkedCount ? ` ⏸${s.parkedPct}%` : ''}  ${s.phasesSettled}/${s.phases.length} phases settled`);
    });
    console.log('\nGo back with: progreso restore <n>   (1 = the state before your last change)');
  },

  /** Go back to an earlier state. Itself undoable, and never replays celebrations. */
  restore({ pos }) {
    const { f, data } = load();
    const n = Number(pos[0] || 1);
    const file = listHistory(f)[n - 1];
    if (!file) die(`No saved state #${n}. Run: progreso history`);
    data.phases = JSON.parse(fs.readFileSync(file, 'utf8')).phases;   // events stay, so seq numbers keep growing
    emit(data, 'restored', { steps: n });
    save(f, data);
    console.log(`Restored state #${n}. (Changed your mind? run \`progreso restore 1\` again.)\n`);
    printStatus(data);
  },

  /** One-line summary for Claude Code's statusLine setting. */
  statusline() {
    let cwd = process.cwd();
    try {
      if (!process.stdin.isTTY) {
        const j = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, '') || '{}');
        cwd = j.workspace?.current_dir || j.cwd || cwd;
      }
    } catch { /* ignore */ }
    const f = findFile(cwd);
    if (!f) return;
    const s = stats(JSON.parse(fs.readFileSync(f, 'utf8')));
    const chips = s.phases.slice(0, 6).map(p => `P${p.id} ${p.clean ? '✔' : p.pct + '%' + (p.parkedCount ? '⏸' : '')}`).join(' · ');
    process.stdout.write(`${s.clean ? '🏆' : '🚀'} ${bar(s.pct, 10)} ${s.pct}%${s.parkedCount ? ` ⏸${s.parkedPct}%` : ''} · ${chips}`);
  },

  serve({ flags }) {
    const { f } = load();
    const port = Number(flags.port) || 4317;
    const htmlPath = path.join(HERE, '..', 'dashboard', 'index.html');
    const server = http.createServer((req, res) => {
      if (req.url.startsWith('/api/progress')) {
        try {
          const d = JSON.parse(fs.readFileSync(f, 'utf8'));
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ...d, stats: stats(d) }));
        } catch { res.writeHead(503); res.end('{}'); }
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(htmlPath));
    });
    const url = `http://localhost:${port}`;
    const openBrowser = () => {
      if (flags['no-open']) return;
      const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      exec(cmd, () => {});
    };
    server.on('error', e => {
      if (e.code !== 'EADDRINUSE') return die(e.message);
      console.log(`A dashboard is already running at ${url} — opening it. (Use --port N for a second one.)`);
      openBrowser();
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`Dashboard at ${url}  (Ctrl+C to stop)`);
      openBrowser();
    });
  },

  /** Install the skill, session hook and status line into a project (or globally) without the plugin system. */
  setup({ pos, flags }) {
    const base = flags.global ? os.homedir() : path.resolve(typeof pos[0] === 'string' ? pos[0] : '.');
    if (!fs.existsSync(base)) die(`Folder not found: ${base}`);
    const root = path.join(base, '.claude');
    const cli = fileURLToPath(import.meta.url);
    const hook = path.resolve(HERE, '..', 'hooks', 'session-start.mjs');
    const skillSrc = path.resolve(HERE, '..', 'skills', 'progreso', 'SKILL.md');
    const settingsFile = path.join(root, 'settings.json');

    let settings = {};
    if (fs.existsSync(settingsFile)) {
      try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^﻿/, '') || '{}'); }
      catch { die(`${settingsFile} is not valid JSON. Fix it, or add the hook and statusLine by hand (see README).`); }
    }

    // 1) skill, with the CLI path pointing at this checkout
    const skillDir = path.join(root, 'skills', 'progreso');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'),
      fs.readFileSync(skillSrc, 'utf8').replaceAll('node "${CLAUDE_PLUGIN_ROOT}/bin/progreso.mjs"', `node "${cli}"`));

    // 2) SessionStart hook (update in place if already installed)
    const groups = ((settings.hooks ??= {}).SessionStart ??= []);
    const existing = groups.flatMap(g => g.hooks || []).find(h => String(h.command).includes('session-start.mjs'));
    if (existing) existing.command = `node "${hook}"`;
    else groups.push({ hooks: [{ type: 'command', command: `node "${hook}"` }] });

    // 3) status line (never clobber someone else's)
    const sl = settings.statusLine;
    let statusNote = 'status line installed';
    if (!sl || String(sl.command).includes('progreso') || flags.force) settings.statusLine = { type: 'command', command: `node "${cli}" statusline` };
    else statusNote = `kept your existing statusLine (use --force to replace it)`;

    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + '\n');
    console.log(`Progreso installed ${flags.global ? 'globally' : `in ${base}`}:
  ✔ skill          ${path.join(skillDir, 'SKILL.md')}
  ✔ session hook   ${settingsFile}
  ✔ ${statusNote}

Start a NEW Claude session there (skills and hooks load at startup), ask for something
with several steps, then run \`progreso serve\` in that folder to watch the rings.
Note: the files point at ${cli} — if you move that folder, run setup again.`);
  },

  help() {
    console.log(`progreso — track coding progress with phases, weights and celebrations

  setup [folder] [--global] [--force]         install skill + hook + status line into a project (or ~/.claude)
  init [name] [--plan file|-] [--force]       create .progreso/progress.json
  status [--json]                             show progress
  done <taskId|phaseId>...                    mark tasks (1.2) or a whole phase (1) as done
  undo <taskId>...                            reopen tasks
  block <taskId>... [--reason "why"]          park tasks that need time (own color; phase can still be settled)
  unblock <taskId>...                         put parked tasks back in play
  add <phaseId> "task"... [--weight N]        add tasks (lowers the %)
  add-phase "Title" "task"...                 add a phase
  rm <taskId>...                              remove tasks
  history                                     list earlier states (the last 30 changes are kept)
  restore [n]                                 go back n changes (default 1); restore itself can be undone
  statusline                                  one-liner for Claude Code's statusLine
  serve [--port 4317] [--no-open]             live dashboard with rings and mascot

Phases are numbered from 0 and independent: work on any of them in any order.
plan.json: {"project":"My app","phases":[{"title":"Setup","tasks":["Init repo",{"title":"CI","weight":2}]}]}`);
  }
};

/* ---------- main ---------- */
// realpath: when installed via npm on macOS/Linux, argv[1] is a symlink to this file
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  (commands[cmd] || commands.help)(parseArgs(rest));
}
