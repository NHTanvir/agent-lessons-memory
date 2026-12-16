import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, pruneSessions, sessionsDir } from "./store.ts";

interface Event {
  kind: "cmd" | "edit";
  cmd?: string;
  failed?: boolean;
  file?: string;
}

interface Session {
  events: Event[];
  suggested: boolean;
}

const file = (root: string, id: string): string =>
  join(sessionsDir(root), `${id.replace(/[^\w.-]/g, "_")}.json`);

function load(root: string, id: string): Session {
  try {
    return JSON.parse(readFileSync(file(root, id), "utf8")) as Session;
  } catch {
    return { events: [], suggested: false };
  }
}

const normal = (cmd: string): string => cmd.trim().replace(/\s+/g, " ");

export function record(root: string, id: string, event: Event): void {
  const session = load(root, id);
  if (session.events.length > 200) session.events.splice(0, session.events.length - 200);
  session.events.push(event.cmd ? { ...event, cmd: normal(event.cmd) } : event);
  atomicWrite(file(root, id), JSON.stringify(session));
  pruneSessions(root);
}

/** A command failed, a file was edited, then the same command passed. Suggested once per session. */
export function suggestion(root: string, id: string): string | null {
  if (!existsSync(file(root, id))) return null;
  const session = load(root, id);
  if (session.suggested) return null;
  const { events } = session;
  for (let i = 0; i < events.length; i++) {
    const failed = events[i] as Event;
    if (failed.kind !== "cmd" || !failed.failed) continue;
    const edit = events.findIndex((e, j) => j > i && e.kind === "edit");
    if (edit === -1) continue;
    const passed = events.findIndex(
      (e, k) => k > edit && e.kind === "cmd" && !e.failed && e.cmd === failed.cmd,
    );
    if (passed === -1) continue;
    session.suggested = true;
    atomicWrite(file(root, id), JSON.stringify(session));
    const edited = (events[edit] as Event).file;
    return `Lesson candidate: \`${failed.cmd}\` failed, then passed after ${edited ? `editing ${edited}` : "an edit"}. If the fix is worth remembering, run /lesson or: lessons add "<title>" --cmd "${failed.cmd}" --fix "<what fixed it>"`;
  }
  return null;
}
