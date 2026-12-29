// Run after npm run build. All writes use a disposable fixture.
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { handleTool } from "../dist/tools/handlers.js";
import { tools } from "../dist/tools/registry.js";
import { prepareExport } from "../dist/util/export-file.js";

const setting = "CAPSOLVER_PATCHRIGHT_EXPORT_DIR";
const previous = process.env[setting];
let dir, root;
beforeEach(async () => {
  dir = await mkdtemp(join(await realpath(tmpdir()), "export-test-"));
  root = await mkdtemp(join(dir, "private-"));
  process.env[setting] = root;
});
afterEach(async () => {
  if (previous === undefined) delete process.env[setting];
  else process.env[setting] = previous;
  await rm(dir, { recursive: true, force: true });
});

const data = Buffer.from("fixture");
const manager = {
  getPage: async () => ({
    evaluate: async () => "fixture",
    context: () => ({ newCDPSession: async () => ({
      send: async () => ({ data: data.toString("base64") }),
      detach: async () => {},
    }) }),
  }),
};
const result = async (name, args) => JSON.parse((await handleTool(manager, name, args)).content[0].text);
const blob = "browser_save_blob";
const pdf = "browser_save_pdf";

test("disk writes default to off before the browser is used", async () => {
  delete process.env[setting];
  await assert.rejects(handleTool({}, blob, { path: "sample.txt", expression: "fixture" }), /disabled/);
  await assert.rejects(handleTool({}, pdf, { path: "sample.pdf" }), /disabled/);
  assert.deepEqual(await readdir(root), []);
});
test("PDF can still be returned inline", async () => {
  delete process.env[setting];
  assert.equal((await result(pdf, {})).pdfBase64, data.toString("base64"));
  assert.deepEqual(await readdir(root), []);
});
test("an empty PDF path stays inline whether or not disk exports are enabled", async () => {
  const schema = tools.find(t => t.name === pdf).inputSchema.properties.path;
  assert.ok(schema.anyOf.some(option => option.const === ""));
  for (const enabled of [true, false]) {
    if (!enabled) delete process.env[setting];
    const inline = await result(pdf, { path: "" });
    assert.equal(inline.pdfBase64, data.toString("base64"));
    assert.equal(Object.hasOwn(inline, "path"), false);
    await assert.rejects(result(pdf, { path: " " }));
    await assert.rejects(result(blob, { path: "", expression: "fixture" }));
    assert.deepEqual(await readdir(root), []);
  }
});
test("both tool declarations mark the write operation", () => {
  for (const name of [blob, pdf]) {
    const tool = tools.find(t => t.name === name);
    assert.equal(tool.annotations.destructiveHint, true);
    assert.equal(tool.annotations.readOnlyHint, false);
  }
});
test("blob and PDF create private files and return their final locations", async () => {
  for (const [name, path] of [[blob, "sample.txt"], [pdf, "sample.pdf"]]) {
    const reply = await result(name, name === pdf ? { path } : { path, expression: "fixture" });
    assert.deepEqual(reply, { ok: true, path: join(root, path), bytes: data.length });
    assert.deepEqual(await readFile(reply.path), data);
    if (process.getuid) assert.equal((await stat(reply.path)).mode & 0o777, 0o600);
  }
});
test("both handlers preserve a previous file", async () => {
  const path = "existing.pdf";
  await writeFile(join(root, path), "original");
  await assert.rejects(result(pdf, { path }), /Cannot create/);
  await assert.rejects(result(blob, { path, expression: "fixture" }), /Cannot create/);
  assert.equal(await readFile(join(root, path), "utf8"), "original");
});
test("only a single portable filename is allowed", () => {
  for (const name of ["", ".", "..", "one/two", "one\\two", join(root, "full.txt"), "NUL.txt", "end.", "a:b", "x".repeat(129)]) {
    assert.throws(() => prepareExport(name), /filename/);
  }
});
test("directory must be absolute and exist", async () => {
  process.env[setting] = "relative";
  assert.throws(() => prepareExport("sample.txt"), /absolute/);
  process.env[setting] = join(dir, "missing");
  await assert.rejects(prepareExport("sample.txt")(data), /private/);
});
test("shared POSIX directory is refused", { skip: !process.getuid }, async () => {
  await chmod(root, 0o755);
  await assert.rejects(prepareExport("sample.txt")(data), /private/);
});
test("directory symlink is refused", { skip: process.platform === "win32" }, async () => {
  const alias = join(dir, "alias");
  await symlink(root, alias);
  process.env[setting] = alias;
  await assert.rejects(prepareExport("sample.txt")(data), /private/);
  assert.deepEqual(await readdir(root), []);
});
test("existing symlink and its target remain unchanged", { skip: process.platform === "win32" }, async () => {
  const target = join(dir, "original.txt");
  await writeFile(target, "original");
  await symlink(target, join(root, "link.txt"));
  await assert.rejects(prepareExport("link.txt")(data), /Cannot create/);
  assert.equal(await readFile(target, "utf8"), "original");
});
test("concurrent exports never replace one another", async () => {
  const save = prepareExport("sample.txt");
  const results = await Promise.allSettled([save(data), save(data)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.deepEqual(await readFile(join(root, "sample.txt")), data);
});
