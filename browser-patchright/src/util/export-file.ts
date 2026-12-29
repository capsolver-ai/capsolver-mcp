import { lstat, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, parse, resolve } from "node:path";

export const exportNameSchema = {
  type: "string",
  description: "New filename only in the operator's private export folder. Use 1–128 ASCII letters, digits, dots, underscores or hyphens. Start with a letter or digit. No trailing dot or reserved device names.",
  minLength: 1,
  maxLength: 128,
  pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$",
} as const;

const filename = new RegExp(exportNameSchema.pattern);
const device = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

// No directories from the model. The administrator must control the directory
// and its ancestors on a local filesystem with exclusive-create semantics.
export function prepareExport(name: string) {
  const configured = process.env.CAPSOLVER_PATCHRIGHT_EXPORT_DIR;
  if (!configured) throw new Error("Disk exports are disabled.");
  if (!filename.test(name) || name.endsWith(".") || device.test(name)) {
    throw new Error("Provide a new portable filename without any directory.");
  }
  const root = resolve(configured);
  if (!isAbsolute(configured) || root === parse(root).root || root === resolve(homedir())) {
    throw new Error("Configure a dedicated absolute export directory.");
  }

  return async (bytes: Buffer) => {
    // Validate the parent after all potentially long browser operations.
    const actual = await realpath(root).catch(() => null);
    const info = await lstat(root).catch(() => null);
    if (actual !== root || !info?.isDirectory() || info.isSymbolicLink() ||
        (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
      throw new Error("Configure an existing private, canonical export directory.");
    }
    const path = join(root, name);
    try {
      // One exclusive create, never check-then-overwrite the destination.
      await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    } catch {
      throw new Error("Cannot create export. Use a fresh filename in a writable export directory.");
    }
    return { ok: true, path, bytes: bytes.length };
  };
}
