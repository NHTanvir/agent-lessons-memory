import { gist, type Lesson } from "./lesson.ts";

export const CAP_BYTES = 2048;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function build(tag: string, attr: string, lines: string[], cap: number): { text: string; count: number } {
  const wrap = (n: number, body: string[]): string =>
    `<${tag} ${attr}="${n}">\n${body.join("\n")}\n</${tag}>`;
  const kept: string[] = [];
  for (const line of lines) {
    if (Buffer.byteLength(wrap(kept.length + 1, [...kept, line])) > cap) break;
    kept.push(line);
  }
  return { text: kept.length === 0 ? "" : wrap(kept.length, kept), count: kept.length };
}

/** Matching lessons with their fix, within 2 KB. */
export function lessonsBlock(lessons: Lesson[], cap = CAP_BYTES): { text: string; ids: string[] } {
  const lines = lessons.map((l) => `- ${l.id}: ${clip(l.title, 90)} → ${clip(gist(l), 160)}`);
  const { text, count } = build("lessons", "matched", lines, cap);
  return { text, ids: lessons.slice(0, count).map((l) => l.id) };
}

/** Titles only, so a session start costs a few hundred tokens at most. */
export function indexBlock(lessons: Lesson[], cap = CAP_BYTES): string {
  return build(
    "lessons-index",
    "count",
    lessons.map((l) => `- ${l.id}: ${clip(l.title, 90)}`),
    cap,
  ).text;
}
