export const AGENTS = ["claude", "codex", "gemini"] as const;
export type Agent = (typeof AGENTS)[number];
export const EVENTS = [
  "session-start",
  "prompt",
  "pre-tool",
  "post-tool",
  "post-tool-failure",
  "stop",
] as const;
export type HookEvent = (typeof EVENTS)[number];

export interface HookInput {
  cwd?: string;
  sessionId: string;
  source?: string;
  prompt?: string;
  tool: string;
  input: Record<string, unknown>;
  response: unknown;
}

const GEMINI_TOOLS: Record<string, string> = {
  run_shell_command: "Bash",
  write_file: "Write",
  replace: "Edit",
  read_file: "Read",
};

export function parseInput(agent: Agent, raw: string): HookInput {
  const data = (raw.trim() === "" ? {} : JSON.parse(raw)) as Record<string, unknown>;
  const name = typeof data.tool_name === "string" ? data.tool_name : "";
  const input =
    typeof data.tool_input === "object" && data.tool_input !== null
      ? (data.tool_input as Record<string, unknown>)
      : {};
  return {
    cwd: typeof data.cwd === "string" ? data.cwd : undefined,
    sessionId: typeof data.session_id === "string" ? data.session_id : "default",
    source: typeof data.source === "string" ? data.source : undefined,
    prompt: typeof data.prompt === "string" ? data.prompt : undefined,
    tool: agent === "gemini" ? (GEMINI_TOOLS[name] ?? name) : name,
    input,
    response: data.tool_response,
  };
}

/** Failure from a tool response, tolerant of each agent's shape. */
export function responseFailed(response: unknown): boolean {
  if (typeof response !== "object" || response === null) return false;
  const r = response as Record<string, unknown>;
  for (const key of ["exit_code", "exitCode", "returncode", "code"])
    if (typeof r[key] === "number" && r[key] !== 0) return true;
  if (r.is_error === true || r.isError === true) return true;
  return typeof r.error === "string" && r.error !== "";
}

export function injectsAt(agent: Agent, source: string | undefined): boolean {
  const wanted = agent === "gemini" ? ["startup", "resume", "clear"] : ["startup", "resume", "compact"];
  return source === undefined || wanted.includes(source);
}

const NAMES: Record<Agent, Partial<Record<HookEvent, string>>> = {
  claude: {
    "session-start": "SessionStart",
    prompt: "UserPromptSubmit",
    "pre-tool": "PreToolUse",
    "post-tool": "PostToolUse",
    "post-tool-failure": "PostToolUseFailure",
    stop: "Stop",
  },
  codex: {
    "session-start": "SessionStart",
    prompt: "UserPromptSubmit",
    "pre-tool": "PreToolUse",
    "post-tool": "PostToolUse",
    stop: "Stop",
  },
  gemini: {
    "session-start": "SessionStart",
    prompt: "BeforeAgent",
    "pre-tool": "BeforeTool",
    "post-tool": "AfterTool",
    stop: "AfterAgent",
  },
};

export function output(
  agent: Agent,
  event: HookEvent,
  result: { context?: string; message?: string },
): string | null {
  if (result.message) return JSON.stringify({ systemMessage: result.message });
  if (!result.context) return null;
  if (agent === "gemini" && event === "pre-tool") return null;
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: NAMES[agent][event], additionalContext: result.context },
  });
}

export function toolFile(input: Record<string, unknown>): string | undefined {
  for (const key of ["file_path", "path", "filePath", "absolute_path"])
    if (typeof input[key] === "string") return input[key] as string;
  return undefined;
}

interface Group {
  matcher?: string;
  hooks: { type: "command"; command: string; name?: string; timeout?: number }[];
}

export function hookConfig(agent: Agent, prefix: string): Record<string, Group[]> {
  const cmd = (event: HookEvent): Group["hooks"] => [
    {
      type: "command",
      command: `${prefix} hook --agent ${agent} --event ${event}`,
      ...(agent === "gemini" ? { name: `lessons-${event}` } : {}),
      timeout: agent === "gemini" ? 5000 : 10,
    },
  ];
  const names = NAMES[agent];
  const out: Record<string, Group[]> = {};
  for (const event of EVENTS) {
    const name = names[event];
    if (!name) continue;
    const matcher =
      event === "session-start"
        ? agent === "gemini"
          ? "startup|resume|clear"
          : agent === "claude"
            ? "startup|resume|compact"
            : "startup|resume"
        : event === "post-tool" || event === "post-tool-failure"
          ? agent === "gemini"
            ? "run_shell_command|write_file|replace"
            : "Bash|Edit|Write|MultiEdit"
          : event === "pre-tool"
            ? "*"
            : undefined;
    out[name] = [{ ...(matcher ? { matcher } : {}), hooks: cmd(event) }];
  }
  return out;
}

export const settingsFile = (agent: Agent): string =>
  agent === "claude"
    ? ".claude/settings.json"
    : agent === "gemini"
      ? ".gemini/settings.json"
      : ".codex/hooks.json";
