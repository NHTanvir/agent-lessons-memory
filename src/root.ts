import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LESSONS_DIR } from "./store.ts";

/** Nearest folder with a lessons folder, else the git root, else the start folder. */
export function findRoot(start: string): string {
  const from = resolve(start);
  for (const marker of [LESSONS_DIR, ".git"]) {
    let dir = from;
    for (;;) {
      if (existsSync(join(dir, marker))) return dir;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return from;
}
