// Run via npm run test:package. Use a disposable consumer with its own lockfile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const lock = readJson(join(source, "npm-shrinkwrap.json"));
const pinned = { "cross-spawn": "7.0.6", hono: "4.13.18" };

function npm(cwd, ...args) {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args, "--ignore-scripts", "--no-audit", "--no-fund"], {
    cwd, encoding: "utf8",
  });
}

function checkSdk(consumer) {
  const modules = join(consumer, "node_modules");
  const root = join(modules, lock.name);
  const app = createRequire(join(root, "dist/index.js"));
  const sdk = createRequire(app.resolve("@modelcontextprotocol/sdk/client/stdio.js"));
  for (const [name, version] of Object.entries(pinned)) {
    assert.equal(readJson(join(modules, name, "package.json")).version, version);
    const bundled = join(root, "node_modules", name);
    assert.ok(sdk.resolve(name).startsWith(bundled + sep), `SDK resolved ${name} outside the MCP package`);
    assert.equal(readJson(join(bundled, "package.json")).version, lock.packages[`node_modules/${name}`].version);
  }
}

test("the packaged SDK uses its locked dependencies even when the host pins older versions", (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "patchright-consumer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, dependencies: pinned }));
  npm(dir, "install");
  const archive = npm(source, "pack", "--pack-destination", dir, "--silent").trim();
  npm(dir, "install", "./" + archive);
  checkSdk(dir);
  npm(dir, "ci");
  checkSdk(dir);
});
