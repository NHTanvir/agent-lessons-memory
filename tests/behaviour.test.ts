import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAP_BYTES, indexBlock, lessonsBlock } from "../src/inject.ts";
import { lint } from "../src/lint.ts";
import { matchesTool, matchPrompt } from "../src/match.ts";
import { loadLessons } from "../src/store.ts";
import { add, bin, cli, project, read, write } from "./helpers.ts";

const hook = (root: string, agent: string, event: string, payload: object) => {
  const r = bin(
    root,
    JSON.stringify({ cwd: root, session_id: "s1", ...payload }),
    "hook",
    "--agent",
    agent,
    "--event",
    event,
  );
  return { status: r.status, json: r.stdout.trim() ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

const LESSONS: [string, string, string[]][] = [
  ["jest-runinband", "Jest needs runInBand because workers share the test database", ["jest", "flaky"]],
  ["pnpm-lockfile", "Commit pnpm-lock.yaml after changing dependencies", ["pnpm", "lockfile"]],
  [
    "migration-order",
    "Run database migrations before seeding the staging database",
    ["database", "migrations"],
  ],
  ["tz-utc", "Server timestamps must be stored in UTC not local timezone", ["timezone", "utc"]],
  ["cors-dev", "Local frontend needs the CORS origin allowed in the dev API config", ["cors", "api"]],
  [
    "docker-cache",
    "Docker build cache hides stale node_modules, use no-cache after dependency bumps",
    ["docker", "cache"],
  ],
  ["eslint-flat", "ESLint flat config ignores files outside the files array", ["eslint", "config"]],
  ["s3-region", "The S3 bucket lives in eu-west-1, set the region explicitly", ["s3", "aws"]],
];

async function seeded(): Promise<string> {
  const root = project();
  for (const [id, title, tags] of LESSONS)
    await add(root, title, "--id", id, "--tags", tags.join(","), "--fix", `fix for ${id}`);
  return root;
}

describe("prompt matching (BM25 with a floor)", () => {
  it("returns the right lesson for relevant prompts and nothing for unrelated ones", async () => {
    const lessons = loadLessons(await seeded(), false).lessons;
    const top = (p: string): string[] => matchPrompt(p, lessons).map((m) => m.lesson.id);
    expect(top("my jest tests are flaky, workers share the database")[0]).toBe("jest-runinband");
    expect(top("should I commit the pnpm lockfile after upgrading dependencies?")[0]).toBe("pnpm-lockfile");
    expect(top("staging database migrations before seeding")[0]).toBe("migration-order");
    expect(top("why are timestamps in local timezone, use UTC")[0]).toBe("tz-utc");
    expect(top("browser blocks the request, CORS origin for the dev API")[0]).toBe("cors-dev");
    expect(top("docker build keeps old node_modules, cache problem")[0]).toBe("docker-cache");
    expect(top("which region is the S3 bucket in?")[0]).toBe("s3-region");
    for (const p of [
      "write a haiku about spring",
      "rename the variable foo to bar",
      "add a dark mode toggle",
      "what is the capital of France",
      "thanks, looks good",
    ])
      expect(top(p)).toEqual([]);
  });

  it("returns at most 3, best first", async () => {
    const lessons = loadLessons(await seeded(), false).lessons;
    const m = matchPrompt("database config dependencies docker jest cache migrations api", lessons);
    expect(m.length).toBeLessThanOrEqual(3);
    expect(m.map((x) => x.score)).toEqual([...m.map((x) => x.score)].sort((a, b) => b - a));
  });

  it("a prompt trigger phrase always matches", async () => {
    const root = project();
    await add(root, "Check the flag", "--prompt", "feature flag", "--fix", "use flags.ts");
    expect(matchPrompt("please toggle the Feature Flag", loadLessons(root, false).lessons)).toHaveLength(1);
  });

  it("injects before the prompt is handled, in each agent's shape", async () => {
    const root = await seeded();
    const claude = hook(root, "claude", "prompt", {
      prompt: "my jest tests are flaky, workers share the database",
    });
    expect(claude.json.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
    expect(claude.json.hookSpecificOutput.additionalContext).toBe(
      '<lessons matched="1">\n- jest-runinband: Jest needs runInBand because workers share the test database → fix for jest-runinband\n</lessons>',
    );
    expect(
      hook(root, "gemini", "prompt", { prompt: "my jest tests are flaky, workers share the database" }).json
        .hookSpecificOutput.hookEventName,
    ).toBe("BeforeAgent");
    expect(
      hook(root, "codex", "prompt", { prompt: "my jest tests are flaky, workers share the database" }).json
        .hookSpecificOutput.hookEventName,
    ).toBe("UserPromptSubmit");
    expect(hook(root, "claude", "prompt", { prompt: "write a haiku about spring" }).json).toBeNull();
  });
});

describe("tool triggers", () => {
  it("a command glob injects before the matching tool runs", async () => {
    const root = project();
    await add(
      root,
      "Jest needs --runInBand here",
      "--cmd",
      "npm test*",
      "--tags",
      "jest",
      "--fix",
      "npm test -- --runInBand",
    );
    const hit = hook(root, "claude", "pre-tool", {
      tool_name: "Bash",
      tool_input: { command: "npm test -- --watch" },
    });
    expect(hit.json.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse" });
    expect(hit.json.hookSpecificOutput.additionalContext).toContain(
      "jest-needs-runinband-here: Jest needs --runInBand here → npm test -- --runInBand",
    );
    expect(
      hook(root, "claude", "pre-tool", { tool_name: "Bash", tool_input: { command: "pnpm build" } }).json,
    ).toBeNull();
    expect(
      hook(root, "codex", "pre-tool", { tool_name: "Bash", tool_input: { command: "npm test" } }).json,
    ).not.toBeNull();
    expect(
      hook(root, "gemini", "pre-tool", {
        tool_name: "run_shell_command",
        tool_input: { command: "npm test" },
      }).json,
    ).toBeNull();
  });

  it("a path glob trigger matches edits to those files only", async () => {
    const root = project();
    await add(
      root,
      "Use the db client wrapper",
      "--path",
      "src/db/**",
      "--tool",
      "Edit",
      "--fix",
      "import from db/client",
    );
    const lessons = loadLessons(root, false).lessons;
    const l = lessons[0];
    if (!l) throw new Error("no lesson");
    expect(matchesTool(l, { tool: "Edit", filePath: "src/db/users/query.ts" })).toBe(true);
    expect(matchesTool(l, { tool: "Edit", filePath: "src/ui/a.ts" })).toBe(false);
    expect(matchesTool(l, { tool: "Read", filePath: "src/db/a.ts" })).toBe(false);
    expect(matchesTool(l, { tool: "Edit" })).toBe(false);
    expect(matchesTool({ ...l, tools: [], commands: [], paths: [] }, { tool: "Bash", command: "x" })).toBe(
      false,
    );
  });
});

describe("injection size", () => {
  it("caps a block at 2 KB", async () => {
    const root = project();
    for (let i = 0; i < 40; i++)
      await add(
        root,
        `Lesson ${i} about topic${i}a and subject${i}b`,
        "--id",
        `l${i}`,
        "--fix",
        `do thing ${i} ${"x".repeat(150)}`,
      );
    const lessons = loadLessons(root, false).lessons;
    const block = lessonsBlock(lessons);
    expect(Buffer.byteLength(block.text)).toBeLessThanOrEqual(CAP_BYTES);
    expect(block.ids.length).toBeLessThan(40);
    expect(block.text).toContain(`matched="${block.ids.length}"`);
  });

  it("session start injects an index of titles only, and only on startup, resume and compact", async () => {
    const root = project();
    await add(root, "Jest needs runInBand", "--id", "jest", "--fix", "SECRET-FIX-TEXT");
    const out = hook(root, "claude", "session-start", { source: "startup" });
    expect(out.json.hookSpecificOutput.additionalContext).toBe(
      '<lessons-index count="1">\n- jest: Jest needs runInBand\n</lessons-index>',
    );
    expect(out.json.hookSpecificOutput.additionalContext).not.toContain("SECRET-FIX-TEXT");
    expect(hook(root, "claude", "session-start", { source: "clear" }).json).toBeNull();
    expect(hook(root, "gemini", "session-start", { source: "compact" }).json).toBeNull();
    expect(indexBlock([])).toBe("");
  });
});

describe("Stop suggestion", () => {
  const bash = (
    root: string,
    event: "post-tool" | "post-tool-failure",
    command: string,
    extra: object = {},
  ) => hook(root, "claude", event, { tool_name: "Bash", tool_input: { command }, ...extra });
  const edit = (root: string) =>
    hook(root, "claude", "post-tool", { tool_name: "Edit", tool_input: { file_path: "src/a.ts" } });

  it("suggests once, after a command failed, a file changed, and the same command passed", () => {
    const root = project();
    bash(root, "post-tool-failure", "npm test");
    expect(hook(root, "claude", "stop", {}).json).toBeNull();
    edit(root);
    bash(root, "post-tool", "npm  test");
    const stop = hook(root, "claude", "stop", {});
    expect(stop.json.systemMessage).toContain("`npm test` failed, then passed after editing src/a.ts");
    expect(stop.json.systemMessage).toContain("lessons add");
    expect(hook(root, "claude", "stop", {}).json).toBeNull();
  });

  it("does not suggest when nothing was edited or the command never passed", () => {
    const a = project();
    bash(a, "post-tool-failure", "npm test");
    bash(a, "post-tool", "npm test");
    expect(hook(a, "claude", "stop", {}).json).toBeNull();
    const b = project();
    bash(b, "post-tool-failure", "npm test");
    edit(b);
    bash(b, "post-tool-failure", "npm test");
    expect(hook(b, "claude", "stop", {}).json).toBeNull();
  });

  it("reads failure from an exit code in the tool response, and sessions are separate", () => {
    const root = project();
    bash(root, "post-tool", "make", { tool_response: { exit_code: 2 } });
    edit(root);
    bash(root, "post-tool", "make", { tool_response: { exit_code: 0 } });
    expect(hook(root, "claude", "stop", { session_id: "other" }).json).toBeNull();
    expect(hook(root, "claude", "stop", {}).json.systemMessage).toContain("`make` failed");
  });

  it("works through Gemini's AfterTool and AfterAgent", () => {
    const root = project();
    const g = (event: string, p: object) => hook(root, "gemini", event, p);
    g("post-tool", {
      tool_name: "run_shell_command",
      tool_input: { command: "go test" },
      tool_response: { error: "exit 1" },
    });
    g("post-tool", { tool_name: "replace", tool_input: { file_path: "a.go" } });
    g("post-tool", { tool_name: "run_shell_command", tool_input: { command: "go test" } });
    expect(g("stop", {}).json.systemMessage).toContain("`go test` failed");
  });
});

describe("curation", () => {
  it("lint flags near-duplicates, empty triggers and oversize lessons", async () => {
    const root = project();
    await add(root, "Jest needs runInBand because workers share the database", "--id", "a", "--tags", "jest");
    await add(
      root,
      "Jest needs runInBand because workers share the test database",
      "--id",
      "b",
      "--tags",
      "jest",
    );
    await add(root, "Plain lesson", "--id", "c");
    await add(root, "Big one", "--id", "d", "--tags", "x", "--fix", "y".repeat(1300));
    const r = await cli(root, "", "lint");
    expect(r.code).toBe(1);
    const text = r.out.join("\n");
    expect(text).toMatch(/a: near-duplicate of b \(similarity 0\.\d\d\)/);
    expect(text).toContain("c: no triggers and no tags");
    expect(text).toMatch(/d: body is \d+ characters; the limit is 1200/);
    expect(lint(loadLessons(root, false).lessons).length).toBe(3);
  });

  it("lint is clean for good lessons and reports unparsable files", async () => {
    const root = project();
    await add(root, "Jest needs runInBand", "--id", "a", "--cmd", "npm test*");
    expect((await cli(root, "", "lint")).code).toBe(0);
    write(root, ".agent/lessons/broken.md", "---\nid: broken\nflavour: x\n---\n");
    const r = await cli(root, "", "lint");
    expect(r.code).toBe(1);
    expect(r.out[0]).toContain("broken.md:3: unknown key");
  });

  it("prune reports without --apply and deletes only with it", async () => {
    const root = project();
    await add(root, "Old lesson", "--id", "old", "--tags", "x");
    write(
      root,
      ".agent/lessons/old.md",
      read(root, ".agent/lessons/old.md").replace(/created: .*/, "created: 2020-01-01"),
    );
    await add(root, "Fresh lesson", "--id", "fresh", "--tags", "x");
    const report = await cli(root, "", "prune", "--unused-days", "60");
    expect(report.out).toEqual([
      "unused old  Old lesson",
      "Nothing deleted. Run with --apply to delete these.",
    ]);
    expect(readdirSync(`${root}/.agent/lessons`)).toContain("old.md");
    await cli(root, "", "prune", "--unused-days", "60", "--apply");
    expect(readdirSync(`${root}/.agent/lessons`)).not.toContain("old.md");
    expect(readdirSync(`${root}/.agent/lessons`)).toContain("fresh.md");
    expect((await cli(root, "", "prune", "--unused-days", "0")).code).toBe(2);
  });

  it("stats are kept out of lesson files", async () => {
    const root = project();
    await add(
      root,
      "Jest needs runInBand because workers share the database",
      "--id",
      "jest",
      "--tags",
      "jest,database,workers",
    );
    const before = read(root, ".agent/lessons/jest.md");
    hook(root, "claude", "prompt", { prompt: "jest workers share the database" });
    hook(root, "claude", "prompt", { prompt: "jest workers share the database" });
    expect(read(root, ".agent/lessons/jest.md")).toBe(before);
    expect(JSON.parse(read(root, ".agent/lessons/.stats.json")).jest.injected).toBe(2);
    expect(read(root, ".agent/lessons/.gitignore")).toContain(".stats.json");
    expect((await cli(root, "", "stats")).out[0]).toMatch(/^jest {2}injected 2×/);
  });
});

describe("cli and init", () => {
  it("add redacts secrets, refuses duplicates ids, and show/list work", async () => {
    const root = project();
    await add(
      root,
      "Use the token sk\x2dant-api03-abcdefghijklmnopqrstuvwx for the API",
      "--id",
      "tok",
      "--fix",
      "set https://u:pw@host/x",
    );
    expect(read(root, ".agent/lessons/tok.md")).not.toContain("sk\x2dant");
    expect(read(root, ".agent/lessons/tok.md")).not.toContain(":pw@");
    expect((await cli(root, "", "add", "Other", "--id", "tok")).code).toBe(1);
    expect((await cli(root, "", "show", "tok")).out[0]).toContain("id: tok");
    expect((await cli(root, "", "show", "nope")).code).toBe(1);
    expect((await cli(root, "", "list")).out[0]).toMatch(/^tok {2}Use the token/);
    expect((await cli(root, "", "add")).code).toBe(2);
    expect((await cli(root, "", "bogus")).code).toBe(2);
  });

  it("global lessons are shared across projects", async () => {
    const root = project();
    const global = project();
    process.env.LESSONS_GLOBAL_DIR = global;
    try {
      await add(root, "Always check the VPN first", "--id", "vpn", "--global", "--prompt", "vpn");
      expect((await cli(project(), "", "list")).out).toEqual(["vpn (global)  Always check the VPN first"]);
    } finally {
      Reflect.deleteProperty(process.env, "LESSONS_GLOBAL_DIR");
    }
  });

  it("init writes hooks per agent, the /lesson command, and is idempotent", async () => {
    const root = project();
    expect((await cli(root, "", "init", "--agent", "claude")).out.at(-1)).toContain("Nothing written");
    await cli(root, "", "init", "--agent", "claude", "--yes");
    const s = JSON.parse(read(root, ".claude/settings.json"));
    expect(Object.keys(s.hooks)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "PostToolUseFailure",
      "Stop",
    ]);
    expect(s.hooks.Stop[0].hooks[0].command).toBe("lessons hook --agent claude --event stop");
    expect(read(root, ".claude/commands/lesson.md")).toContain("lessons add");
    expect(read(root, "commands/lesson.md".replace("commands/", ".claude/commands/"))).toContain(
      "$ARGUMENTS",
    );
    expect((await cli(root, "", "init", "--agent", "claude", "--yes")).out[0]).toContain("already installed");
    await cli(root, "", "init", "--agent", "gemini", "--yes");
    expect(Object.keys(JSON.parse(read(root, ".gemini/settings.json")).hooks)).toEqual([
      "SessionStart",
      "BeforeAgent",
      "BeforeTool",
      "AfterTool",
      "AfterAgent",
    ]);
    await cli(root, "", "init", "--agent", "codex", "--yes");
    expect(Object.keys(JSON.parse(read(root, ".codex/hooks.json")).hooks)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PostToolUse",
      "Stop",
    ]);
  });

  it("hooks never break the agent", () => {
    const root = project();
    const r = bin(root, "{bad", "hook", "--agent", "claude", "--event", "prompt");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("lessons hook:");
    expect(readFileSync("commands/lesson.md", "utf8")).toContain("lessons add");
  });
});
