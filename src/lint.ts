import { globRegExp } from "./glob.ts";
import type { Lesson } from "./lesson.ts";
import { jaccard } from "./similar.ts";

export const MAX_BODY = 1200;

export interface Finding {
  id: string;
  message: string;
}

function badGlob(glob: string, segments: boolean): boolean {
  if (glob.trim() === "") return true;
  try {
    globRegExp(glob, segments);
    return false;
  } catch {
    return true;
  }
}

export function lint(lessons: Lesson[]): Finding[] {
  const out: Finding[] = [];
  const ids = new Map<string, number>();
  for (const l of lessons) ids.set(l.id, (ids.get(l.id) ?? 0) + 1);
  for (const [id, n] of ids)
    if (n > 1) out.push({ id, message: `id used by ${n} lessons (project and global share an id space)` });
  for (const l of lessons) {
    if (!l.prompt.length && !l.tools.length && !l.commands.length && !l.paths.length && !l.tags.length)
      out.push({ id: l.id, message: "no triggers and no tags: only matched by words in the prompt" });
    if (l.body.length > MAX_BODY)
      out.push({ id: l.id, message: `body is ${l.body.length} characters; the limit is ${MAX_BODY}` });
    for (const g of l.commands)
      if (badGlob(g, false)) out.push({ id: l.id, message: `empty command trigger "${g}"` });
    for (const g of l.paths)
      if (badGlob(g, true)) out.push({ id: l.id, message: `empty path trigger "${g}"` });
    if (l.body.trim() === "")
      out.push({ id: l.id, message: "empty body: write Problem, Fix and When it applies" });
  }
  for (let i = 0; i < lessons.length; i++) {
    for (let j = i + 1; j < lessons.length; j++) {
      const a = lessons[i] as Lesson;
      const b = lessons[j] as Lesson;
      const score = jaccard(`${a.title} ${a.body}`, `${b.title} ${b.body}`);
      if (score >= 0.6)
        out.push({ id: a.id, message: `near-duplicate of ${b.id} (similarity ${score.toFixed(2)})` });
    }
  }
  return out;
}
