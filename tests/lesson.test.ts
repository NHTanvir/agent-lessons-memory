import { describe, expect, it } from "vitest";
import { formatLesson, gist, type LessonError, parseLesson, slug } from "../src/lesson.ts";
import { redact } from "../src/redact.ts";

const OK = `---
id: jest-runinband
title: Jest needs --runInBand here
tags: [jest, flaky]
triggers.commands: [npm test*]
triggers.paths: [src/db/**]
created: 2026-12-13
---

Problem: parallel workers share the test database.
Fix: npm test -- --runInBand
When it applies: any jest run in this repo.
`;

const fail = (source: string): LessonError => {
  try {
    parseLesson(source);
  } catch (error) {
    return error as LessonError;
  }
  throw new Error("expected a parse error");
};

describe("front matter", () => {
  it("parses and round-trips", () => {
    const l = parseLesson(OK);
    expect(l).toMatchObject({
      id: "jest-runinband",
      tags: ["jest", "flaky"],
      commands: ["npm test*"],
      paths: ["src/db/**"],
      created: "2026-12-13",
    });
    expect(gist(l)).toBe("npm test -- --runInBand");
    expect(parseLesson(formatLesson(l))).toEqual(l);
    expect(formatLesson(l)).toBe(OK);
  });

  it("parse errors carry line numbers", () => {
    expect(fail("no front matter\n")).toMatchObject({
      line: 1,
      message: expect.stringContaining("starts with a ---"),
    });
    expect(fail("---\nid: a\ntitle: t\n")).toMatchObject({
      line: 1,
      message: expect.stringContaining("not closed"),
    });
    expect(fail("---\nid: a\ntitle: t\nbogus line\n---\n")).toMatchObject({ line: 4 });
    expect(fail("---\nid: a\ntitle: t\nflavour: x\n---\n")).toMatchObject({
      line: 4,
      message: expect.stringContaining('unknown key "flavour"'),
    });
    expect(fail("---\nid: a\nid: b\ntitle: t\n---\n")).toMatchObject({
      line: 3,
      message: expect.stringContaining("duplicate"),
    });
    expect(fail("---\nid: a\ntitle: t\ntags: jest\n---\n")).toMatchObject({
      line: 4,
      message: expect.stringContaining("expected a list"),
    });
    expect(fail('---\nid: a\ntitle: "open\n---\n')).toMatchObject({ line: 3 });
    expect(fail("---\nid: a\ntitle: t\ncreated: yesterday\n---\n")).toMatchObject({
      line: 4,
      message: expect.stringContaining("created must be a date"),
    });
    expect(fail("---\nid: Bad Id\ntitle: t\n---\n").message).toContain("slug");
    expect(fail("---\nid: a\n---\n").message).toContain("title is required");
  });

  it("handles quoted values and commas inside list items", () => {
    const l = parseLesson(
      '---\nid: q\ntitle: "Say \\"hi\\": ok"\ntriggers.commands: ["a, b*", \'c d\']\ncreated: 2026-12-13\n---\nx',
    );
    expect(l.title).toBe('Say "hi": ok');
    expect(l.commands).toEqual(["a, b*", "c d"]);
    expect(parseLesson(formatLesson(l)).commands).toEqual(l.commands);
  });

  it("makes slugs", () => {
    expect(slug("Jest needs --runInBand here!")).toBe("jest-needs-runinband-here");
    expect(slug("***")).toBe("");
  });
});

describe("redaction table", () => {
  const masked = (s: string): void => expect(redact(s)).not.toBe(s);
  it("masks keys, tokens and every URL-credential shape", () => {
    for (const s of [
      "https://:pw12345@host.example.com/x",
      "https://user:pw@localhost/db",
      "postgres://admin:s3cret@db/app",
      "http://u:p@intranet/",
      "https://ghp\x5fabcdefghijklmnopqrstuvwxyz0123@github.com/o/r",
      'url: "https://bob:p\\nw@host" next',
      "sk\x2dant-api03-abcdefghijklmnopqrstuvwx",
      "AK\x49AABCDEFGHIJKLMNOP",
      "Authorization: Bearer abcdefghijklmnopqrstuv",
      "api_key=abcdef123456",
    ])
      masked(s);
    expect(redact("https://:pw12345@host.example.com/x")).toBe("https://[REDACTED]@host.example.com/x");
    expect(redact("see https://example.com/docs and user@example.com")).toBe(
      "see https://example.com/docs and user@example.com",
    );
  });
});
