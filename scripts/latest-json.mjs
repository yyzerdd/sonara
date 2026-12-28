// Writes latest.json, the file installed copies read to find updates.
//   node scripts/latest-json.mjs <folder with the installer and its .sig>
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2];
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const setup = readdirSync(folder).find((name) => name.endsWith("-setup.exe"));
if (!setup) throw new Error("No Windows installer found.");
const signature = readFileSync(join(folder, `${setup}.sig`), "utf8").trim();

// Installed copies check the installer exactly like this. If it fails here, the
// secret on GitHub isn't the key in tauri.conf.json, and nobody could ever update.
const { pubkey } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).plugins.updater;
const secondLine = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1], "base64");
const key = secondLine(pubkey);
const signed = secondLine(signature);
const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]),
  format: "der",
  type: "spki",
});
const digest = createHash("blake2b512").update(readFileSync(join(folder, setup))).digest();
if (!key.subarray(2, 10).equals(signed.subarray(2, 10)) || !verify(null, digest, publicKey, signed.subarray(10))) {
  throw new Error("The TAURI_SIGNING_PRIVATE_KEY secret doesn't match the key in tauri.conf.json.");
}

const url = `https://github.com/yyzerdd/sonara/releases/download/v${version}/${encodeURIComponent(setup)}`;
writeFileSync(
  join(folder, "latest.json"),
  JSON.stringify({ version, pub_date: new Date().toISOString(), platforms: { "windows-x86_64": { signature, url } } }, null, 2),
);
