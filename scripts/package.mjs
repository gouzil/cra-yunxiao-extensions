import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, cpSync, rmSync } from "node:fs";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8"));
const rel = new URL("../releases", import.meta.url);
mkdirSync(rel, { recursive: true });
const name = "cra-yunxiao-sidepanel-v" + pkg.version;
const dir = join(rel.pathname, name);
rmSync(dir, { recursive: true, force: true });
cpSync(new URL("../dist", import.meta.url).pathname, dir, { recursive: true });
const zip = join(rel.pathname, name + ".zip");
rmSync(zip, { force: true });
try {
  execSync(`ditto -c -k --sequesterRsrc --keepParent ${JSON.stringify(dir)} ${JSON.stringify(zip)}`);
} catch {
  execSync(`zip -r -q ${JSON.stringify(zip)} ${JSON.stringify(dir)}`);
}
console.log("packaged:", name + ".zip");
