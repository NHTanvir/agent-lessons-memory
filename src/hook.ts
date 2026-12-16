import {
  type Agent,
  type HookEvent,
  injectsAt,
  output,
  parseInput,
  responseFailed,
  toolFile,
} from "./agents.ts";
import { indexBlock, lessonsBlock } from "./inject.ts";
import { matchPrompt, matchTool } from "./match.ts";
import { findRoot } from "./root.ts";
import { loadLessons, recordInjected } from "./store.ts";
import { record, suggestion } from "./suggest.ts";

/** One hook call: stdin JSON in, stdout JSON (or null) out. Makes no model calls and no network calls. */
export function runHook(agent: Agent, event: HookEvent, stdin: string, fallbackCwd: string): string | null {
  const input = parseInput(agent, stdin);
  const root = findRoot(input.cwd ?? fallbackCwd);

  if (event === "session-start") {
    if (!injectsAt(agent, input.source)) return null;
    return output(agent, event, { context: indexBlock(loadLessons(root).lessons) });
  }
  if (event === "prompt") {
    const hits = matchPrompt(input.prompt ?? "", loadLessons(root).lessons).map((m) => m.lesson);
    const block = lessonsBlock(hits);
    recordInjected(root, block.ids);
    return output(agent, event, { context: block.text });
  }
  const command = typeof input.input.command === "string" ? input.input.command : undefined;
  const file = toolFile(input.input);
  if (event === "pre-tool") {
    if (agent === "gemini") return null;
    const block = lessonsBlock(
      matchTool(loadLessons(root).lessons, { tool: input.tool, command, filePath: file }),
    );
    recordInjected(root, block.ids);
    return output(agent, event, { context: block.text });
  }
  if (event === "post-tool" || event === "post-tool-failure") {
    if (input.tool === "Bash" && command)
      record(root, input.sessionId, {
        kind: "cmd",
        cmd: command,
        failed: event === "post-tool-failure" || responseFailed(input.response),
      });
    else if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(input.tool))
      record(root, input.sessionId, { kind: "edit", file });
    return null;
  }
  return output(agent, event, { message: suggestion(root, input.sessionId) ?? undefined });
}
