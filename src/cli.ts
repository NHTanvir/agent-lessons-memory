import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { AGENTS, type Agent, EVENTS, type HookEvent } from "./agents.ts";
import { diff } from "./diff.ts";
import { runHook } from "./hook.ts";
import { applyInit, planInit } from "./init.ts";
import { formatLesson, type Lesson, LessonError, parseLesson, slug } from "./lesson.ts";
import { lint } from "./lint.ts";
import { redact } from "./redact.ts";
import { findRoot } from "./root.ts";
import { atomicWrite, lessonPath, loadLessons, loadStats, removeLesson } from "./store.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  readStdin(): string;
}

export const COMMANDS: [string, string][] = [
  [
    'add "<title>" [--problem T] [--fix T] [--applies T] [--cmd G] [--path G] [--tool N] [--prompt W] [--tags a,b] [--global]',
    "Write a lesson",
  ],
  ["list", "List lessons"],
  ["show <id>", "Print one lesson"],
  ["lint", "Flag near-duplicates, empty triggers and oversize lessons"],
  ["prune [--unused-days N] [--apply]", "Report unused lessons; delete only with --apply"],
  ["stats", "Show how often each lesson was injected"],
  ["init --agent <claude|codex|gemini> [--yes]", "Install hooks and the /lesson command (diff first)"],
  ["hook --agent <agent> --event <event>", "Hook entry point; reads JSON on stdin"],
];

class UsageError extends Error {}

const OPTIONS = {
  root: { type: "string" },
  problem: { type: "string" },
  fix: { type: "string" },
  applies: { type: "string" },
  cmd: { type: "string", multiple: true },
  path: { type: "string", multiple: true },
  tool: { type: "string", multiple: true },
  prompt: { type: "string", multiple: true },
  tags: { type: "string" },
  global: { type: "boolean" },
  id: { type: "string" },
  "unused-days": { type: "string" },
  apply: { type: "boolean" },
  agent: { type: "string" },
  event: { type: "string" },
  command: { type: "string" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const today = (): string => new Date().toISOString().slice(0, 10);

export const help = (): string =>
  [
    "Usage: lessons <command>",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(60)} ${d}`),
    "",
    "Exit codes: 0 ok, 1 lint findings or not found, 2 usage or parse error",
  ].join("\n");

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return run(argv, io);
  } catch (error) {
    io.err(`error: ${error instanceof LessonError ? `line ${error.line}: ` : ""}${(error as Error).message}`);
    return 2;
  }
}

function run(argv: string[], io: Io): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.out(help());
    return command || values.help ? 0 : 2;
  }
  const root = values.root ?? findRoot(io.cwd);

  switch (command) {
    case "add": {
      if (rest.length !== 1 || !rest[0]) throw new UsageError('usage: lessons add "<title>"');
      const title = redact(rest[0]).replace(/\s+/g, " ").trim();
      const id = values.id ?? slug(title);
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id))
        throw new UsageError(`cannot make an id from "${title}"; pass --id`);
      const file = lessonPath(root, id, values.global ?? false);
      if (existsSync(file)) {
        io.err(`lesson ${id} already exists (${file}); pick another --id or edit the file`);
        return 1;
      }
      const body = [
        `Problem: ${redact(values.problem ?? title)}`,
        ...(values.fix ? [`Fix: ${redact(values.fix)}`] : []),
        ...(values.applies ? [`When it applies: ${redact(values.applies)}`] : []),
      ].join("\n");
      const lesson: Lesson = {
        id,
        title,
        tags: (values.tags ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        prompt: values.prompt ?? [],
        tools: values.tool ?? [],
        commands: values.cmd ?? [],
        paths: values.path ?? [],
        created: today(),
        body,
      };
      const text = formatLesson(lesson);
      parseLesson(text);
      atomicWrite(file, text);
      io.out(`added ${id}: ${file}`);
      return 0;
    }
    case "list": {
      const { lessons, errors } = loadLessons(root);
      for (const l of lessons) io.out(`${l.id}${l.scope === "global" ? " (global)" : ""}  ${l.title}`);
      for (const e of errors) io.err(`${e.file}: ${e.message}`);
      if (lessons.length === 0 && errors.length === 0) io.out("no lessons");
      return errors.length ? 2 : 0;
    }
    case "show": {
      const id = rest[0];
      const found = loadLessons(root).lessons.find((l) => l.id === id);
      if (!found) {
        io.err(`no lesson ${id}`);
        return 1;
      }
      io.out(formatLesson(found).trimEnd());
      return 0;
    }
    case "lint": {
      const { lessons, errors } = loadLessons(root);
      const findings = lint(lessons);
      for (const e of errors) io.out(`${e.file}: ${e.message}`);
      for (const f of findings) io.out(`${f.id}: ${f.message}`);
      io.out(`${errors.length + findings.length} finding(s) in ${lessons.length + errors.length} lesson(s)`);
      return errors.length + findings.length > 0 ? 1 : 0;
    }
    case "prune": {
      const days = Number(values["unused-days"] ?? 60);
      if (!Number.isInteger(days) || days < 1)
        throw new UsageError("--unused-days must be a whole number of days");
      const stats = loadStats(root);
      const cutoff = Date.now() - days * 86_400_000;
      const stale = loadLessons(root, false).lessons.filter((l) => {
        const last = stats[l.id]?.lastInjected;
        return new Date(last ?? l.created).getTime() < cutoff;
      });
      if (stale.length === 0) io.out(`nothing unused for ${days} days`);
      for (const l of stale) {
        io.out(`${values.apply ? "deleted" : "unused"} ${l.id}  ${l.title}`);
        if (values.apply) removeLesson(lessonPath(root, l.id, false));
      }
      if (stale.length > 0 && !values.apply) io.out("Nothing deleted. Run with --apply to delete these.");
      return 0;
    }
    case "stats": {
      const stats = loadStats(root);
      const lessons = loadLessons(root, false).lessons;
      if (lessons.length === 0) io.out("no lessons");
      for (const l of lessons)
        io.out(
          `${l.id}  injected ${stats[l.id]?.injected ?? 0}×${stats[l.id] ? `  last ${stats[l.id]?.lastInjected}` : ""}`,
        );
      return 0;
    }
    case "init": {
      const agent = values.agent as Agent | undefined;
      if (!agent || !AGENTS.includes(agent)) throw new UsageError(`init needs --agent ${AGENTS.join("|")}`);
      const p = planInit(root, agent, values.command ?? "lessons");
      if (p.before === p.after) {
        io.out(`${p.file}: hooks already installed`);
        return 0;
      }
      io.out(diff(p.before, p.after, p.file));
      if (!values.yes) {
        io.out("\nNothing written. Run again with --yes to apply (an existing file is backed up to .bak).");
        return 0;
      }
      for (const line of applyInit(root, agent, p)) io.out(line);
      if (agent === "codex") io.out("Codex asks you to trust new hooks the first time.");
      return 0;
    }
    case "hook": {
      if (!AGENTS.includes(values.agent as Agent) || !EVENTS.includes(values.event as HookEvent))
        throw new UsageError(
          `usage: lessons hook --agent <${AGENTS.join("|")}> --event <${EVENTS.join("|")}>`,
        );
      try {
        const out = runHook(values.agent as Agent, values.event as HookEvent, io.readStdin(), io.cwd);
        if (out) io.out(out);
      } catch (error) {
        io.err(`lessons hook: ${(error as Error).message}`);
      }
      return 0;
    }
    default:
      throw new UsageError(`unknown command "${command}". Run lessons --help`);
  }
}
