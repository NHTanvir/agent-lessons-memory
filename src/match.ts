import { globRegExp } from "./glob.ts";
import type { Lesson } from "./lesson.ts";
import { tokens } from "./similar.ts";

const K1 = 1.5;
const B = 0.75;
export const MIN_TERMS = 2;
export const MIN_SCORE = 0.5;
export const TOP_K = 3;

function bag(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9_.+-]*/g) ?? [])
    .map((t) => t.replace(/[.+-]+$/, ""))
    .filter((t) => t.length > 1);
}

/** Title counts three times and tags twice, so a title hit outweighs a body mention. */
function docTerms(l: Lesson): string[] {
  const title = bag(l.title);
  return [...title, ...title, ...title, ...l.tags.flatMap(bag), ...l.tags.flatMap(bag), ...bag(l.body)];
}

export interface Match {
  lesson: Lesson;
  score: number;
}

/** BM25 over lessons with a floor: at least two distinct query terms must match. */
export function matchPrompt(prompt: string, lessons: Lesson[]): Match[] {
  const query = [...tokens(prompt)];
  if (query.length === 0 || lessons.length === 0) return [];
  const docs = lessons.map(docTerms);
  const average = docs.reduce((n, d) => n + d.length, 0) / docs.length || 1;
  const found: Match[] = [];
  lessons.forEach((lesson, i) => {
    const doc = docs[i] as string[];
    const phrase = lesson.prompt.some(
      (p) => p.trim() !== "" && prompt.toLowerCase().includes(p.toLowerCase()),
    );
    let score = 0;
    let terms = 0;
    for (const term of query) {
      const tf = doc.filter((t) => t === term).length;
      if (tf === 0) continue;
      terms += 1;
      const n = docs.filter((d) => d.includes(term)).length;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * doc.length) / average));
    }
    if (phrase) found.push({ lesson, score: score + 100 });
    else if (terms >= MIN_TERMS && score >= MIN_SCORE) found.push({ lesson, score });
  });
  return found.sort((a, b) => b.score - a.score || a.lesson.id.localeCompare(b.lesson.id)).slice(0, TOP_K);
}

export interface ToolCall {
  tool: string;
  command?: string;
  filePath?: string;
}

/** A tool, command or path trigger fires when every kind the lesson lists matches. */
export function matchesTool(lesson: Lesson, call: ToolCall): boolean {
  if (!lesson.tools.length && !lesson.commands.length && !lesson.paths.length) return false;
  if (lesson.tools.length && !lesson.tools.includes(call.tool)) return false;
  if (lesson.commands.length) {
    const command = (call.command ?? "").trim();
    if (!lesson.commands.some((g) => globRegExp(g.trim(), false).test(command))) return false;
  }
  if (lesson.paths.length) {
    if (call.filePath === undefined) return false;
    if (!lesson.paths.some((g) => globRegExp(g, true).test(call.filePath as string))) return false;
  }
  return true;
}

export function matchTool(lessons: Lesson[], call: ToolCall): Lesson[] {
  return lessons.filter((l) => matchesTool(l, call)).slice(0, TOP_K);
}
