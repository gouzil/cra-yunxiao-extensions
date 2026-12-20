import { execSync } from "node:child_process";
import { readFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const meta = JSON.parse(readFileSync(join(root, "plugins/yunxiao/manifest.json"), "utf-8"));
const name = "cra-yunxiao-live-folder-v" + meta.version;
const staging = join(root, "releases", name);
const zip = staging + ".zip";
mkdirSync(join(root, "releases"), { recursive: true });
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
for (const file of ["manifest.json", "main.js", "icon.svg"]) {
  execSync(
    `cp ${JSON.stringify(join(root, "plugins/yunxiao/" + file))} ${JSON.stringify(join(staging, file))}`,
  );
}
rmSync(zip, { force: true });
try {
  execSync(`ditto -c -k --sequesterRsrc --keepParent ${JSON.stringify(staging)} ${JSON.stringify(zip)}`);
} catch {
  execSync(`zip -r -q ${JSON.stringify(zip)} ${JSON.stringify(staging)}`);
}
console.log("packaged:", name + ".zip");
console.log("entries: manifest.json, main.js, icon.svg");
