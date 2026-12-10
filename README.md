# 🚀 Progreso

> Turn your work with Claude into phases that add up to **100%**, watch progress live in ring charts, and celebrate every milestone with a mascot.

<p align="center">
  <img src="docs/dashboard.png" alt="Progreso dashboard: an overall ring plus one ring per phase, with parked tasks in amber" width="820">
</p>

<p align="center">
  <img src="docs/celebration-phase.png" alt="Mascot celebrating a settled phase, with parked items noted" width="400">
  <img src="docs/celebration-project.png" alt="Mascot celebrating a finished project" width="400">
</p>

## Features

- 🧩 **Structured plans.** Claude splits your work into phases and weighted tasks.
- 📊 **Honest percentage.** `progress = done weight / total weight`. **Adding tasks lowers it**, like in real life.
- 🍩 **Ring charts.** One overall ring plus one ring per phase, all visible at once.
- 🔀 **Independent phases.** Jump to Phase 2 before finishing Phase 0, nothing is locked.
- ⏸ **Parked tasks.** Some things can't be solved right now. Tell Claude to *park* them: they get their own color, don't count as done, but they don't stop you from closing the phase and getting the celebration.
- 🎉 **Mascot celebrations.** Pixi jumps and throws confetti when a phase is settled, and throws a bigger party when the project is finished.
- 📟 **Status line** for Claude Code: `🚀 ██████░░░░ 60% ⏸10% · P0 ✔ · P1 40% · P2 0%`.
- 🪶 Zero dependencies. Just Node 18+.

## Install

### As a Claude Code plugin

```text
/plugin marketplace add alejandromirandareyes/progreso
/plugin install progreso
```

### As a standalone CLI

```bash
npm install -g github:alejandromirandareyes/progreso
progreso help
```

### Into any project, without the plugin system

Clone this repo anywhere, then point `setup` at your project:

```bash
node path/to/progreso/bin/progreso.mjs setup path/to/your-project
# or for every project on your machine:
node path/to/progreso/bin/progreso.mjs setup --global
```

It installs the skill, the session-start hook and the status line into that project's `.claude/` folder (merging into an existing `settings.json`, never replacing your own status line unless you pass `--force`). It is safe to run twice. The installed files point at the cloned folder, so run `setup` again if you move it. Then start a **new** Claude session there.

## Usage

1. Ask Claude for something big: *"Build a todo app with login"*. The skill creates a plan in `.progreso/progress.json`.
2. Open the dashboard:

   ```bash
   progreso serve
   ```
3. As Claude finishes tasks, the rings fill up. When a phase is settled, the mascot shows up 🎊.
4. Ask for more work and the percentage **drops**. Say "park task 1.3, I'm waiting on the API key" and it turns amber.

Preview the animations without a real project: open `http://localhost:4317/?demo=phase`, `?demo=parked` or `?demo=project` (add `&noconfetti` for clean screenshots).

### Commands

| Command | What it does |
|---|---|
| `init [name] --plan plan.json` | Create the project (see [`examples/plan.json`](examples/plan.json)) |
| `status [--json]` | Show progress |
| `done 1.2` / `done 2` | Complete a task / a whole phase |
| `block 1.2 --reason "why"` | Park a task that needs time |
| `unblock 1.2` | Put a parked task back in play |
| `add 2 "Task"` | Add a task to phase 2 (lowers the %) |
| `add-phase "Title" "t1" "t2"` | Add a phase |
| `undo 1.2` · `rm 1.2` | Reopen / remove a task |
| `history` · `restore [n]` | List earlier states / go back n changes (the last 30 are kept) |
| `serve [--port 4317]` | Dashboard with rings and animations |
| `statusline` | One-line summary |

### If something goes wrong

- **Marked the wrong thing?** `progreso history` shows earlier states and `progreso restore` goes back one change (`restore 3` goes back three). Restoring can itself be undone with `restore 1`.
- **Celebration stuck on screen?** Click it or press `Esc` (this also skips any queued ones).
- **Dashboard says "Lost connection"?** It retries by itself. If it doesn't come back, run `progreso serve` again; if the port is busy it simply reopens the one that is running.
- **Page is empty / says "Waiting for data"?** You opened the HTML file directly. Open the address that `progreso serve` prints instead.

### Claude Code status line

`progreso setup` turns it on for you. To do it by hand, add this to `.claude/settings.json` (use the full path to `bin/progreso.mjs` if you did not install the CLI globally):

```json
{ "statusLine": { "type": "command", "command": "progreso statusline" } }
```

## How it works

```
Claude ──(skill)──► progreso CLI ──► .progreso/progress.json ◄── dashboard (polls every 1 s)
                         │                      └─ events: phase_complete, project_complete, tasks_added…
                         └─► congratulation message in the terminal
```

- **Settled** phase: no open tasks left (each is done or parked). **Fully done**: everything is done, no parked items. You get a celebration when a phase becomes settled, and another when its parked items are finally cleared.
- The dashboard only plays animations for **new** events; reloading never replays history.

## Mascot

Pixi is an original character drawn in SVG (see the `<template id="mascot-tpl">` in `dashboard/index.html`). Swap in your own!

## Contributing

PRs welcome! Ideas: color themes, sounds, more mascots, a README progress badge, Claude Code hooks integration.

## License

MIT
