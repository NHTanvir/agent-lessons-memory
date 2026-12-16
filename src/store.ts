import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { type Lesson, LessonError, parseLesson } from "./lesson.ts";

export const LESSONS_DIR = join(".agent", "lessons");

export function globalDir(): string {
  return (
    process.env.LESSONS_GLOBAL_DIR ??
    join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "agent-lessons")
  );
}

export interface Loaded {
  lessons: Lesson[];
  errors: { file: string; message: string }[];
}

function readDir(dir: string, scope: "project" | "global", out: Loaded): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".md")) continue;
    const file = join(dir, name);
    try {
      const lesson = parseLesson(readFileSync(file, "utf8"));
      lesson.scope = scope;
      out.lessons.push(lesson);
    } catch (error) {
      const line = error instanceof LessonError ? `:${error.line}` : "";
      out.errors.push({ file: `${file}${line}`, message: (error as Error).message });
    }
  }
}

/** Project lessons first, then global ones. A bad file is reported, never fatal. */
export function loadLessons(root: string, includeGlobal = true): Loaded {
  const out: Loaded = { lessons: [], errors: [] };
  readDir(join(root, LESSONS_DIR), "project", out);
  if (includeGlobal) readDir(globalDir(), "global", out);
  return out;
}

export function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(temp, content);
  renameSync(temp, file);
}

export function lessonPath(root: string, id: string, global: boolean): string {
  return join(global ? globalDir() : join(root, LESSONS_DIR), `${id}.md`);
}

export function removeLesson(file: string): void {
  rmSync(file);
}

type Stats = Record<string, { injected: number; lastInjected: string }>;
const statsFile = (root: string): string => join(root, LESSONS_DIR, ".stats.json");

export function loadStats(root: string): Stats {
  try {
    return JSON.parse(readFileSync(statsFile(root), "utf8")) as Stats;
  } catch {
    return {};
  }
}

/** Counters live in a git-ignored file, never in the lesson files. */
export function recordInjected(root: string, ids: string[]): void {
  if (ids.length === 0) return;
  const stats = loadStats(root);
  const now = new Date().toISOString();
  for (const id of ids) stats[id] = { injected: (stats[id]?.injected ?? 0) + 1, lastInjected: now };
  atomicWrite(statsFile(root), `${JSON.stringify(stats, null, 2)}\n`);
  const ignore = join(root, LESSONS_DIR, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, ".stats.json\n.sessions/\n");
}

export const sessionsDir = (root: string): string => join(root, LESSONS_DIR, ".sessions");

export function pruneSessions(root: string, days = 7): void {
  const dir = sessionsDir(root);
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (Date.now() - statSync(file).mtimeMs > days * 86_400_000) rmSync(file, { force: true });
  }
}
