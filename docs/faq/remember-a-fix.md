# How do I make Claude Code remember a fix for next time?

Run `/lesson` after the fix (or `lessons add "<title>" --fix "<what fixed it>" --cmd "<command glob>"`). The lesson is a Markdown file under `.agent/lessons/`. Next time a prompt, command or file path matches, the lesson is injected before the agent acts.
