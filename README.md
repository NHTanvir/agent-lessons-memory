# agent-lessons-memory: make Claude Code, Codex and Gemini CLI remember lessons between sessions

Your agent writes down what it learned the hard way and gets reminded at the exact moment it matters. No background model calls, every lesson is a Markdown file in a diff.

```
npm i -g agent-lessons-memory
lessons init --agent claude                    # hooks + /lesson command + .agent/lessons/
lessons add "Jest needs --runInBand here" --cmd "npm test*" --tags jest,flaky
```

## How it works

- A lesson is one file in `.agent/lessons/` (front matter: `id`, `title`, `tags`, `triggers.prompt|tools|commands|paths`, `created`; body: Problem, Fix, When it applies). Review it like code.
- **Prompt match**: before a prompt is handled, lessons are ranked with BM25 over title, tags and body (at least two query terms must match). The top 3 are injected, capped at 2 KB.
- **Tool match**: a command glob (`npm test*`), tool name or path glob (`src/db/**`) injects the lesson right before the tool runs (Claude, Codex). Gemini has no tool-context injection, so it gets prompt matching and a session-start index.
- **Session start** injects an index of titles only.
- **Stop suggestion**: if a command failed, a file was edited and the same command then passed, the agent run ends with a one-time message suggesting `/lesson`. This is a plain check on recorded commands; it makes no model call.
- Counters (`injected`, `lastInjected`) live in a git-ignored `.stats.json`, never in the lesson files.
- Lessons and previews are redacted (keys, tokens, URL credentials including `https://:pw@host`).

## Commands

| Command | |
|---|---|
| `lessons add "<title>" [--problem T] [--fix T] [--applies T] [--cmd G] [--path G] [--tool N] [--prompt W] [--tags a,b] [--global]` | write a lesson |
| `lessons list` / `show <id>` / `stats` | inspect |
| `lessons lint` | near-duplicates (Jaccard ≥ 0.6), empty triggers, oversize lessons |
| `lessons prune [--unused-days N] [--apply]` | report unused lessons; deletes only with `--apply` |
| `lessons init --agent claude\|codex\|gemini [--yes]` | install hooks (diff first, `.bak` of existing settings) |

Exit codes: 0 ok, 1 lint findings or not found, 2 usage or parse error. Global lessons live in `~/.config/agent-lessons/`.

## Limits

- Which tool-response field marks a failed command differs per agent; the check reads `exit_code`/`exitCode`/`returncode`, `is_error` and `error`, and uses Claude's `PostToolUseFailure` event. If your agent reports failure differently, the suggestion simply will not fire.
- Gemini: no `/lesson` command file is installed; use `lessons add`.
- Codex asks you to trust new hooks.

## FAQ

- [How do I make Claude Code remember a fix for next time?](docs/faq/remember-a-fix.md)
- [Does a memory plugin cost extra tokens?](docs/faq/token-cost.md)
- [agent-lessons-memory vs autoharness](docs/vs-autoharness.md)

MIT licensed.
