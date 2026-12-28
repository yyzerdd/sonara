// Proves on a real Windows machine that an installed Sonara can update itself.
// Run by .github/workflows/check.yml. It installs the first installer, serves
// the second as an update, clicks the update button, and waits for the new version.
//
//   node tests/windows-update.mjs <old setup.exe> <new setup.exe>
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [oldSetup, newSetup] = process.argv.slice(2);
const NEW_VERSION = "99.0.0";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync("screenshots", { recursive: true });

createServer((request, response) => {
  console.log("request:", request.url);
  if (request.url === "/latest.json") {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      version: NEW_VERSION,
      platforms: {
        "windows-x86_64": { url: "http://localhost:8787/setup.exe", signature: readFileSync(`${newSetup}.sig`, "utf8") },
      },
    }));
  } else {
    response.setHeader("Content-Length", statSync(newSetup).size);
    createReadStream(newSetup).pipe(response);
  }
}).listen(8787);

console.log("installing", oldSetup);
execFileSync(oldSetup, ["/S"], { stdio: "inherit" });
const app = join(process.env.LOCALAPPDATA, "Sonara", "sonara.exe");
spawn(app, {
  detached: true,
  stdio: "ignore",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222" },
}).unref();

/** Connects to the running app's page, or gives up after a while. */
async function open(seconds) {
  for (let i = 0; i < seconds; i++) {
    try {
      const browser = await chromium.connectOverCDP("http://127.0.0.1:9222", { timeout: 2000 });
      const page = browser.contexts()[0]?.pages()[0];
      if (page) {
        const version = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:app|version"));
        return { browser, page, version };
      }
      await browser.close();
    } catch {
      // Not up yet.
    }
    await sleep(1000);
  }
  throw new Error("The app never opened.");
}

const before = await open(60);
console.log("running", before.version);
if (before.version === NEW_VERSION) throw new Error("The old installer holds the new version.");
await before.page.getByText("Connect to your music").waitFor({ timeout: 20000 });
const button = before.page.locator(".update");
await button.waitFor({ timeout: 30000 });
console.log("button says:", await button.getAttribute("title"));
await before.page.screenshot({ path: "screenshots/update-ready.png" });
await button.click();

let after;
for (let i = 0; i < 90 && after?.version !== NEW_VERSION; i++) {
  await sleep(2000);
  after = await open(60);
}
if (after?.version !== NEW_VERSION) throw new Error(`Still on ${after?.version}.`);
console.log("updated and running", after.version);
await sleep(4000);
if (await after.page.locator(".update").count()) throw new Error("It offers the update it already has.");
await after.page.screenshot({ path: "screenshots/updated.png" });
const running = execFileSync("tasklist", ["/FI", "IMAGENAME eq sonara.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" });
console.log(running.trim());
if (running.match(/sonara\.exe/gi)?.length !== 1) throw new Error("Expected exactly one Sonara.");
process.exit(0);
