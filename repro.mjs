// Headless reproduction of the mcp-use dev "hanging tool call" bug.
//
// It mimics exactly what the mcp-use Inspector does when it calls a tool that
// renders a widget: it fires `tools/call` and a `resources/read` for that
// widget CONCURRENTLY on the same session. The tool's response is deferred
// (the stock `search-tools` handler sleeps 2s), and the widget resource read
// returns immediately.
//
// Observed: the `resources/read` resolves, but the `tools/call` response is
// never delivered — `callTool()` hangs until our manual timeout. A plain
// sequential client (call, await, then read) does NOT trigger it.
//
// Usage:  node repro.mjs [http://localhost:3000/mcp]
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const URL_ = process.argv[2] ?? "http://localhost:3000/mcp";
const WIDGET_URI = "ui://widget/product-search-result.html";
const TOOL = "search-tools";
const HANG_TIMEOUT_MS = 30_000;

const ts = () => new Date().toISOString().slice(11, 23);
const log = (...a) => console.log(ts(), ...a);

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`TIMEOUT after ${ms}ms waiting for ${label}`)), ms);
  });
  return Promise.race([promise.finally(() => clearTimeout(t)), timeout]);
}

const client = new Client({ name: "hang-repro", version: "1.0.0" }, { capabilities: {} });
const transport = new StreamableHTTPClientTransport(new URL(URL_));

log("connecting to", URL_);
await client.connect(transport);
log("connected (session established)");

// 1) Pre-read the widget resource, like the Inspector does before the call.
log("pre-read widget resource…");
await client.readResource({ uri: WIDGET_URI });
log("pre-read OK");

// 2) Fire tools/call AND a second resources/read CONCURRENTLY (do not await the
//    call first). This is the Inspector's pattern and the trigger.
log(`firing tools/call '${TOOL}' + concurrent resources/read…`);
const callPromise = client.callTool({ name: TOOL, arguments: { query: "" } });
const readPromise = client.readResource({ uri: WIDGET_URI });

callPromise.then(
  () => log("✅ tools/call RESOLVED (no hang)"),
  (e) => log("tools/call rejected:", e?.message),
);

try {
  await withTimeout(readPromise, HANG_TIMEOUT_MS, "concurrent resources/read");
  log("concurrent resources/read OK");
} catch (e) {
  log("concurrent resources/read:", e.message);
}

try {
  await withTimeout(callPromise, HANG_TIMEOUT_MS, "tools/call");
  log("RESULT: ✅ tools/call completed — NOT reproduced this run");
  process.exit(0);
} catch (e) {
  if (e.message.startsWith("TIMEOUT")) {
    log("RESULT: 🔴 REPRODUCED (hang) —", e.message);
    log("(server computed the result; the client never received it)");
    process.exit(1);
  }
  log("RESULT: ⚠️ inconclusive — tool call errored:", e.message, "(is `npm run dev` up?)");
  process.exit(2);
}
