import { readFileSync, writeFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8"));
const p = new URL("../dist/manifest.json", import.meta.url);
const m = JSON.parse(readFileSync(p, "utf-8"));
m.version = pkg.version;
writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
console.log("manifest version ->", pkg.version);
