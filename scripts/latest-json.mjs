// Writes latest.json, the file installed copies read to find updates.
//   node scripts/latest-json.mjs <folder with the installer and its .sig>
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2];
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const setup = readdirSync(folder).find((name) => name.endsWith("-setup.exe"));
if (!setup) throw new Error("No Windows installer found.");
const signature = readFileSync(join(folder, `${setup}.sig`), "utf8").trim();
const url = `https://github.com/yyzerdd/sonara/releases/download/v${version}/${encodeURIComponent(setup)}`;
writeFileSync(
  join(folder, "latest.json"),
  JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { "windows-x86_64": { signature, url } } }, null, 2),
);
