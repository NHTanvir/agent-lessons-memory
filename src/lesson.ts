export interface Lesson {
  id: string;
  title: string;
  tags: string[];
  prompt: string[];
  tools: string[];
  commands: string[];
  paths: string[];
  created: string;
  body: string;
  scope?: "project" | "global";
}

export class LessonError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

const LIST_KEYS: Record<string, "tags" | "prompt" | "tools" | "commands" | "paths"> = {
  tags: "tags",
  "triggers.prompt": "prompt",
  "triggers.tools": "tools",
  "triggers.commands": "commands",
  "triggers.paths": "paths",
};

function scalar(raw: string, line: number): string {
  const v = raw.trim();
  if (v.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(v))
      throw new LessonError("unterminated or malformed quoted string", line);
    return JSON.parse(v) as string;
  }
  if (v.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(v)) throw new LessonError("unterminated or malformed quoted string", line);
    return v.slice(1, -1).replaceAll("''", "'");
  }
  if (v.startsWith("[") || v.startsWith("{")) throw new LessonError("a list is not allowed here", line);
  return v;
}

function flowList(raw: string, line: number): string[] {
  const v = raw.trim();
  if (!v.startsWith("[") || !v.endsWith("]")) throw new LessonError("expected a list like [a, b]", line);
  const inner = v.slice(1, -1).trim();
  if (inner === "") return [];
  const items: string[] = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < inner.length; i++) {
    const c = inner.charAt(i);
    if (quote) {
      current += c;
      if (c === "\\" && quote === '"') current += inner.charAt(++i);
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ",") {
      items.push(current);
      current = "";
    } else current += c;
  }
  if (quote) throw new LessonError("unterminated quote in list", line);
  items.push(current);
  return items.map((i) => scalar(i, line)).filter((i) => i !== "");
}

/** Parse a lesson file: a front-matter subset (strings, flow lists, dates) then a free-text body. */
export function parseLesson(source: string): Lesson {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") throw new LessonError("a lesson starts with a --- front-matter line", 1);
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) throw new LessonError("front matter is not closed with ---", 1);
  const lesson: Lesson = {
    id: "",
    title: "",
    tags: [],
    prompt: [],
    tools: [],
    commands: [],
    paths: [],
    created: "",
    body: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
  const seen = new Set<string>();
  for (let i = 1; i < end; i++) {
    const text = lines[i] as string;
    const n = i + 1;
    if (text.trim() === "" || text.trim().startsWith("#")) continue;
    const colon = text.indexOf(":");
    if (colon === -1) throw new LessonError(`expected "key: value", got "${text.trim()}"`, n);
    const key = text.slice(0, colon).trim();
    const value = text.slice(colon + 1);
    if (seen.has(key)) throw new LessonError(`duplicate key "${key}"`, n);
    seen.add(key);
    if (key in LIST_KEYS) lesson[LIST_KEYS[key] as "tags"] = flowList(value, n);
    else if (key === "id" || key === "title") lesson[key] = scalar(value, n);
    else if (key === "created") {
      const d = scalar(value, n);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d))
        throw new LessonError(`created must be a date like 2026-12-13, got "${d}"`, n);
      lesson.created = d;
    } else throw new LessonError(`unknown key "${key}"`, n);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(lesson.id))
    throw new LessonError('id is required and must be a lowercase slug like "jest-runinband"', end);
  if (lesson.title === "") throw new LessonError("title is required", end);
  return lesson;
}

const quote = (s: string): string =>
  /^[\w][\w .'/+*@%=~-]*$/.test(s) && !/^(?:true|false|null|\d)/.test(s) ? s : JSON.stringify(s);
const list = (items: string[]): string => `[${items.map(quote).join(", ")}]`;

export function formatLesson(l: Lesson): string {
  const out = ["---", `id: ${l.id}`, `title: ${quote(l.title)}`];
  if (l.tags.length) out.push(`tags: ${list(l.tags)}`);
  if (l.prompt.length) out.push(`triggers.prompt: ${list(l.prompt)}`);
  if (l.tools.length) out.push(`triggers.tools: ${list(l.tools)}`);
  if (l.commands.length) out.push(`triggers.commands: ${list(l.commands)}`);
  if (l.paths.length) out.push(`triggers.paths: ${list(l.paths)}`);
  out.push(`created: ${l.created}`, "---", "", l.body, "");
  return out.join("\n");
}

export const slug = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");

/** One line for an injected block: the fix if there is one, else the problem. */
export function gist(l: Lesson): string {
  const pick = (name: string): string | undefined =>
    new RegExp(`^${name}:\\s*(.+)$`, "im").exec(l.body)?.[1]?.trim();
  return pick("Fix") ?? pick("Problem") ?? l.body.split("\n")[0] ?? "";
}
