# agent-lessons-memory vs autoharness

| | agent-lessons-memory | [autoharness](https://github.com/tigerless-labs/autoharness) |
|---|---|---|
| Learning | explicit: the agent or you write a lesson | automatic, model-driven background sessions |
| Token cost | only the injected text | background reflector and curator child sessions |
| Review | one Markdown file per lesson, normal diffs | skills written into `.claude/skills/`, state under `~/.claude/autoharness/` |
| Agents | Claude Code, Codex CLI, Gemini CLI | Claude Code |
| Runtime | one Node bundle | Python 3.11+ on PATH |

autoharness needs no manual step; this tool trades that for cost and reviewability.
