import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { BrowserManager } from "./browser/manager.js";

const { version: packageVersion } = createRequire(import.meta.url)("../package.json") as { version: string };

const prefix = "capsolver_";
const attach = "capsolver_browser_attach";
const installHint = 'Use the interpreter selected by --workflow-python to run python -m pip install --upgrade "capsolver-mcp[browser]", then restart the Node service.';

function workflowEnvironment(): Record<string, string> {
  const names = ["CAPSOLVER_STATE_DIR", "CAPSOLVER_OFFLINE", "PYTHONPATH", "PLAYWRIGHT_BROWSERS_PATH"];
  const env = getDefaultEnvironment();
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

export class WorkflowBridge {
  private pending?: Promise<Client>;

  constructor(private readonly python: string, private readonly browser: BrowserManager) {}

  private client(): Promise<Client> {
    this.pending ??= this.connect().catch((error: unknown) => {
      this.pending = undefined;
      throw error;
    });
    return this.pending;
  }

  private async connect(): Promise<Client> {
    const client = new Client({ name: "capsolver-patchright-workflow", version: packageVersion });
    const transport = new StdioClientTransport({
      command: this.python,
      args: ["-m", "capsolver_mcp.browser_server"],
      env: workflowEnvironment(),
      stderr: "pipe",
    });
    // Python can fail before the MCP handshake. Keep a bounded diagnostic only
    // during startup and never include raw stderr in a tool response.
    let startupError = "";
    const collect = (chunk: Buffer) => {
      startupError = (startupError + chunk.toString("utf8")).slice(-4096);
    };
    const stderr = transport.stderr;
    stderr?.on("data", collect);
    stderr?.pipe(process.stderr, { end: false });
    try {
      await client.connect(transport);
      return client;
    } catch (error) {
      await transport.close().catch(() => undefined);
      if (stderr instanceof Readable) stderr.unpipe(process.stderr);
      if (/No module named ['"]?capsolver_mcp(?:\.browser_server)?['"]?(?=\s|\)|$)/.test(startupError)) {
        throw new Error(`The selected Python environment cannot load capsolver_mcp.browser_server. ${installHint}`);
      }
      throw error;
    } finally {
      stderr?.off("data", collect);
    }
  }

  async tools() {
    const { tools } = await (await this.client()).listTools();
    return tools.map((tool) => {
      if (tool.name === "browser_open") {
        return {
          ...tool,
          name: attach,
          description: "Attach to the active Chromium tab. To capture the first page load, call browser_start, attach with response_capture.enabled set to true, then call browser_navigate.",
          inputSchema: {
            type: "object" as const,
            properties: {
              response_capture: { type: "object" },
            },
            additionalProperties: false,
          },
        };
      }
      return { ...tool, name: prefix + tool.name };
    });
  }

  async call(name: string, args: Record<string, unknown>) {
    const client = await this.client();
    if (name === attach) {
      if (Object.keys(args).some((key) => key !== "response_capture")) {
        throw new Error(`${attach} accepts only response_capture.`);
      }
      const target = await this.browser.workflowTarget();
      const result = await client.callTool({ name: "browser_open", arguments: {
        ...target, response_capture: args.response_capture,
      } });
      // The Python service reports the exception type but hides the module name.
      const data = result.structuredContent as { ok?: boolean; error?: { code?: string; exception_type?: string } } | undefined;
      if (data?.ok === false && data.error?.code === "INTERNAL_ERROR" && data.error.exception_type === "ModuleNotFoundError") {
        const message = `A Python module is missing. Check the browser dependencies, including Playwright. ${installHint}`;
        const structuredContent = { ...data, error: { ...data.error, message } };
        return { ...result, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      return result;
    }
    const native = name.slice(prefix.length);
    if (native === "browser_open") throw new Error(`Use ${attach} for the active Patchright tab.`);
    return await client.callTool({ name: native, arguments: args });
  }

  async close(): Promise<void> {
    const client = this.pending;
    this.pending = undefined;
    if (client) await client.then((value) => value.close()).catch(() => undefined);
  }
}
