// Run once, by the owner:  npm run setup-updates
//
// Creates the key that signs updates. Installed copies of Sonara only accept
// updates signed with it. The public half goes into tauri.conf.json. The private
// half goes into GitHub's secrets, and stays on this computer as a backup.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SECRETS = "https://github.com/yyzerdd/sonara/settings/secrets/actions/new";
const NAME = "TAURI_SIGNING_PRIVATE_KEY";
const CONFIG = "src-tauri/tauri.conf.json";
const folder = join(homedir(), ".tauri");
const key = join(folder, "sonara.key");

if (existsSync(key)) {
  console.log(`Using the key you already have: ${key}`);
} else {
  mkdirSync(folder, { recursive: true });
  // No password: GitHub's secrets already keep it private.
  execSync(`npx tauri signer generate --ci -w "${key}"`, { stdio: ["ignore", "ignore", "inherit"] });
}

const config = JSON.parse(readFileSync(CONFIG, "utf8"));
const publicKey = readFileSync(`${key}.pub`, "utf8").trim();
const current = config.plugins.updater.pubkey;
if (current && current !== publicKey) {
  console.error(`${CONFIG} already has a different key. Changing it would cut off everyone who has Sonara installed.`);
  process.exit(1);
}
config.plugins.updater.pubkey = publicKey;
writeFileSync(CONFIG, JSON.stringify(config, null, 2) + "\n");

let copied = false;
if (process.platform === "win32") {
  try {
    execFileSync("clip", { input: readFileSync(key, "utf8").trim() });
    execFileSync("rundll32", ["url.dll,FileProtocolHandler", SECRETS]);
    copied = true;
  } catch {
    // The steps below cover it.
  }
}

console.log(`
Done. Now give GitHub the private key:

  1. Open ${SECRETS}
  2. Name:   ${NAME}
  3. Secret: ${copied ? "press Ctrl+V. The key is on your clipboard." : `paste everything in ${key}`}
  4. Click "Add secret"

Then copy ${key} somewhere safe, such as a password manager.
If it's lost, installed copies can never update again. Don't share it or put it in the repo.
`);
