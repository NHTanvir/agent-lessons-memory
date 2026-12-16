/** `*` matches anything (including `/` and spaces) in commands; `**`/`*` rules for paths via `segments`. */
export function globRegExp(pattern: string, segments: boolean): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === "*") {
      if (pattern.charAt(i + 1) === "*") {
        source += ".*";
        i += 1;
      } else source += segments ? "[^/]*" : ".*";
    } else if (c === "?") source += segments ? "[^/]" : ".";
    else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}
