import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { WorkflowBridge } from "../dist/workflow.js";

const attach = "capsolver_browser_attach";
const target = { cdp_endpoint: "http://127.0.0.1:9222", cdp_target_id: "test" };

test("tool discovery diagnoses a missing Python package and keeps unrelated startup errors", async (t) => {
  const bridge = new WorkflowBridge("python", {});
  const failure = new Error("Connection closed");
  const messages = [
    ["private diagnostic: No module named 'capsol", "ver_mcp'"],
    ["No module named capsolver_mcp.browser_server"],
    ["No module named 'other_module'"],
    [],
  ];
  t.mock.method(Client.prototype, "connect", async (transport) => {
    for (const message of messages.shift()) transport.stderr.write(message);
    throw failure;
  });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(bridge.tools(), (error) => {
      assert.match(error.message, /--workflow-python.*pip install.*capsolver-mcp\[browser\]/);
      assert.doesNotMatch(error.message, /private diagnostic/);
      return true;
    });
  }
  for (let i = 0; i < 2; i++) await assert.rejects(bridge.tools(), error => error === failure);
});

function bridgeWithResponse(t, response) {
  const bridge = new WorkflowBridge("python", { workflowTarget: async () => target });
  t.mock.method(bridge, "client", async () => ({
    callTool: async (request) => {
      assert.equal(request.name, "browser_open");
      assert.deepEqual(request.arguments, { ...target, response_capture: { enabled: true } });
      return response;
    },
  }));
  return bridge;
}

test("a missing workflow module gives matching installation guidance in both response formats", async (t) => {
  const error = { code: "INTERNAL_ERROR", exception_type: "ModuleNotFoundError", message: "Operation failed." };
  const response = { structuredContent: { ok: false, state: "error", error } };
  const bridge = bridgeWithResponse(t, response);
  const result = await bridge.call(attach, { response_capture: { enabled: true } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.structuredContent.error.code, error.code);
  assert.equal(result.structuredContent.error.exception_type, error.exception_type);
  assert.match(result.structuredContent.error.message, /--workflow-python.*pip install.*capsolver-mcp\[browser\]/);
});

test("attachment passes capture settings through and preserves success and unrelated errors", async (t) => {
  for (const response of [
    { structuredContent: { ok: true, session_id: "s", page_id: "p" } },
    { structuredContent: { ok: false, error: { code: "INTERNAL_ERROR", exception_type: "TimeoutError" } } },
    { isError: true, content: [{ type: "text", text: "Disconnected" }] },
  ]) {
    const bridge = bridgeWithResponse(t, response);
    assert.equal(await bridge.call(attach, { response_capture: { enabled: true } }), response);
  }
});
