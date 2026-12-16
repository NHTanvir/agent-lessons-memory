import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Agent, hookConfig, settingsFile } from "./agents.ts";
import { LESSONS_DIR } from "./store.ts";

type Json = Record<string, unknown>;
type Group = { hooks?: { command?: string }[] };
const isOurs = (g: Group): boolean =>
  (g.hooks ?? []).some((h) => /\bhook --agent (?:claude|codex|gemini) --event\b/.test(h.command ?? ""));

export function mergeSettings(existing: string | null, agent: Agent, prefix: string): string {
  let data: Json = {};
  if (existing !== null && existing.trim() !== "") {
    try {
      data = JSON.parse(existing) as Json;
    } catch (error) {
      throw new Error(`settings file is not plain JSON (${(error as Error).message}); add the hooks by hand`);
    }
  }
  const hooks = (
    typeof data.hooks === "object" && data.hooks !== null && !Array.isArray(data.hooks) ? data.hooks : {}
  ) as Record<string, Group[]>;
  for (const [event, groups] of Object.entries(hookConfig(agent, prefix)))
    hooks[event] = [...(hooks[event] ?? []).filter((g) => !isOurs(g)), ...groups];
  data.hooks = hooks;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function planInit(
  root: string,
  agent: Agent,
  prefix: string,
): { file: string; before: string | null; after: string } {
  const file = join(root, settingsFile(agent));
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { file, before, after: mergeSettings(before, agent, prefix) };
}

export const LESSON_COMMAND = `---
description: Record a lesson learned in this session
allowed-tools: Bash(lessons add:*)
argument-hint: [what you learned]
---

Record one lesson from this session: $ARGUMENTS

Write it short, then run \`lessons add\`:

- Title: what the lesson is, in under 90 characters.
- \`--problem\`: what went wrong.
- \`--fix\`: what to do instead (one line, a command if possible).
- \`--applies\`: when it applies.
- Triggers so it comes back at the right moment: \`--cmd "npm test*"\` for commands, \`--path "src/db/**"\` for files, \`--prompt "keyword"\`, \`--tags a,b\`.

Never put secrets or personal data in a lesson. Run \`lessons lint\` afterwards.
`;

export function applyInit(
  root: string,
  agent: Agent,
  plan: { file: string; before: string | null; after: string },
): string[] {
  const done: string[] = [];
  mkdirSync(dirname(plan.file), { recursive: true });
  if (plan.before !== null) {
    copyFileSync(plan.file, `${plan.file}.bak`);
    done.push(`backup ${plan.file}.bak`);
  }
  writeFileSync(plan.file, plan.after);
  done.push(`wrote ${plan.file}`);
  const dir = join(root, LESSONS_DIR);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, ".gitignore")))
    writeFileSync(join(dir, ".gitignore"), ".stats.json\n.sessions/\n");
  done.push(`ready ${dir}`);
  if (agent === "claude") {
    const command = join(root, ".claude", "commands", "lesson.md");
    if (!existsSync(command)) {
      mkdirSync(dirname(command), { recursive: true });
      writeFileSync(command, LESSON_COMMAND);
      done.push(`wrote ${command}`);
    }
  }
  return done;
}
