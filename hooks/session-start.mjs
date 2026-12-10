#!/usr/bin/env node
// SessionStart hook: reminds Claude to use the progreso skill for multi-step work.
// Skills are optional for the model, so a short reminder makes activation reliable.
import fs from 'node:fs';
import path from 'node:path';

let cwd = process.cwd();
try { cwd = JSON.parse(fs.readFileSync(0, 'utf8') || '{}').cwd || cwd; } catch { /* ignore */ }

let tracked = false;
for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
  if (fs.existsSync(path.join(d, '.progreso', 'progress.json'))) { tracked = true; break; }
  if (path.dirname(d) === d) break;
}

const context = tracked
  ? 'This project tracks progress with Progreso (.progreso/progress.json). Invoke the `progreso` skill before working: run `progreso status`, continue from there, mark tasks done as you verify them, and add tasks when scope grows.'
  : 'The `progreso` skill is installed. For ANY request that takes more than a couple of steps (building an app, a feature, a refactor, a multi-file change), invoke the `progreso` skill FIRST: create a phased plan, then update it as you work. Skip it only for tiny one-step tasks and questions.';

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }));
