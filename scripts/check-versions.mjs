import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8")).version;
const log = /^## (\S+)/m.exec(readFileSync("CHANGELOG.md", "utf8"))?.[1];
if (log !== pkg) {
  console.error(`version mismatch: package.json ${pkg}, CHANGELOG.md ${log}`);
  process.exit(1);
}
console.log(`versions match: ${pkg}`);
