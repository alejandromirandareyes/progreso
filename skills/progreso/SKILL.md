---
name: progreso
description: Plan and track coding work as phases that add up to 100%, with a live ring-chart dashboard and celebrations. ALWAYS invoke this FIRST, before writing any code, when the request is to build an app, website, tool, feature, refactor or any multi-file or multi-step change (even if it seems simple), or when the user asks for a plan, progress, percentage, "how far along", or to park/postpone a blocked item. Also use whenever a `.progreso/progress.json` exists in the project. Skip only for one-step edits and plain questions.
---

# Progreso — structured progress with celebrations

You track the work in `.progreso/progress.json` through a CLI. The percentage is computed from task
weights (done weight / total weight), so **adding tasks lowers the percentage automatically**.
Never edit the JSON by hand; always use the CLI:

```
node "${CLAUDE_PLUGIN_ROOT}/bin/progreso.mjs" <command>
```

(Below, `progreso` is shorthand for that command. If the user installed it globally, plain
`progreso` works too.) The CLI prints English; **always talk to the user in the language they
write in**, relaying results and congratulations in that language.

## Workflow

1. **Plan first.** If there is no `.progreso/progress.json`, break the request into 3–8 phases of
   2–7 concrete, verifiable tasks each. Phases are numbered from 0 and are **independent**: the user
   may work on Phase 2 before finishing Phase 0, so do not assume an order. Give a task
   `"weight": 2` or `3` only when it is clearly bigger than the rest.

   ```
   progreso init --plan - <<'EOF'
   {"project":"My app","phases":[
     {"title":"Setup","tasks":["Init repo","Configure CI",{"title":"Data model","weight":2}]},
     {"title":"Core feature","tasks":["API endpoint","UI form","Tests"]}
   ]}
   EOF
   ```
   Show the user the plan and tell them they can watch it live with `progreso serve`
   (dashboard at http://localhost:4317 with one ring per phase plus an overall ring).

2. **Mark tasks done as you finish them**, right after verifying them (tests pass, code runs).
   Never mark something done that you did not verify. Work in whatever phase the user points at.
   `progreso done 1.2` · several: `progreso done 1.2 1.3` · whole phase: `progreso done 2`

3. **Be honest when scope grows.** If you discover extra work or the user asks for more, add it:
   `progreso add 2 "Handle errors"` or `progreso add-phase "Docs" "README" "Examples"`.
   The percentage will drop — that is intended; tell the user briefly.

4. **Parking blocked work (only when the user says so).** If a task cannot be solved right now and
   the user asks to set it aside, run `progreso block 1.3 --reason "waiting for API key"`.
   Parked tasks get their own color in the rings, do NOT count as done, but no longer prevent the
   phase (or project) from being *settled*, so the user still gets the celebration. When it becomes
   solvable: `progreso unblock 1.3` (or just `done 1.3`). Never park a task on your own initiative
   to make numbers look better.

5. **Celebrate.** When a command prints a mascot message (phase or project complete), repeat that
   congratulation to the user in your reply, warmly and briefly, and mention parked items if any.
   When the whole project is finished, congratulate them and summarize what was built.

6. Use `progreso status` to see where you are when resuming in a new session; pick up from the
   "Next open task" it prints (or the phase the user chooses).

## Going back

Every change is snapshotted (last 30). If you marked something wrongly, removed the wrong task, or
the user says "go back" / "undo that", run `progreso history` then `progreso restore` (1 step back)
or `progreso restore <n>`. Restore is itself undoable and never replays celebrations. Prefer
`undo <id>` for a single task.

## Other commands

`undo <id>` reopen · `rm <id>` remove a task · `status --json` machine-readable ·
`statusline` one-liner for the Claude Code status bar (see README).
