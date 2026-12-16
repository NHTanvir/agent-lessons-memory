---
description: Record a lesson learned in this session
allowed-tools: Bash(lessons add:*)
argument-hint: [what you learned]
---

Record one lesson from this session: $ARGUMENTS

Write it short, then run `lessons add`:

- Title: what the lesson is, in under 90 characters.
- `--problem`: what went wrong.
- `--fix`: what to do instead (one line, a command if possible).
- `--applies`: when it applies.
- Triggers so it comes back at the right moment: `--cmd "npm test*"` for commands, `--path "src/db/**"` for files, `--prompt "keyword"`, `--tags a,b`.

Never put secrets or personal data in a lesson. Run `lessons lint` afterwards.
