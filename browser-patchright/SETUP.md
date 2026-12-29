# Patchright configuration

See the [installation guide](../README.md#patchright-browser-service) for the
Node.js entry point and the [optional workflow](../README.md#optional-same-tab-workflow)
for connecting a Python environment.

## Disk exports

Disk exports are disabled by default. To save files with `browser_save_blob`
or `browser_save_pdf`, configure the Node service before starting it.

1. Create a dedicated directory on a local filesystem, outside application,
   startup and synchronized folders. Use a separate folder per trust boundary.
2. On POSIX, the service user must own the directory with mode `0700`. On Windows,
   restrict access to the service account. Protect parent directories from
   changes by untrusted users.
3. Set `CAPSOLVER_PATCHRIGHT_EXPORT_DIR` to the canonical absolute path of the
   directory with no symlinks. Restart the service and require confirmation in
   the client before saving files.

Use a new filename such as `report.pdf`. Use 1–128 ASCII letters, digits,
dots, underscores or hyphens, starting with a letter or digit. Avoid trailing
dots and Windows device names. Subdirectories and overwrites are refused.
Use the returned path to find the new file.

For a base64 PDF inline, omit `path` or pass `"path": ""` to `browser_save_pdf`.
`browser_save_blob` requires a nonempty filename.
