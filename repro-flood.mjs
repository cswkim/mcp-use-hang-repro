// Attempt at a fully-headless repro: fire the (deferred) tool call AND, in
// parallel, hammer the widget's Vite asset endpoints on the same dev server to
// imitate the browser's first-load module flood. If the tool response gets
// dropped, callTool() hangs.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = "http://localhost:3000";
const WIDGET = "product-search-result";
const ts = () => new Date().toISOString().slice(11, 23);
const log = (...a) => console.log(ts(), ...a);

const assetPaths = [
  `/mcp-use/widgets/@vite/client`,
  `/mcp-use/widgets/@react-refresh`,
  `/mcp-use/widgets/${WIDGET}/entry.tsx`,
  `/mcp-use/widgets/${WIDGET}/widget.tsx`,
  `/mcp-use/widgets/${WIDGET}/types.ts`,
  `/mcp-use/widgets/${WIDGET}/components/Carousel.tsx`,
  `/mcp-use/widgets/${WIDGET}/components/CarouselItem.tsx`,
  `/mcp-use/widgets/${WIDGET}/components/Accordion.tsx`,
  `/mcp-use/widgets/${WIDGET}/components/AccordionItem.tsx`,
  `/mcp-use/widgets/${WIDGET}/components/CarouselSkeleton.tsx`,
  `/mcp-use/widgets/${WIDGET}/hooks/useCarouselAnimation.ts`,
];

function floodAssets() {
  // Fire all asset requests concurrently, repeated, to imitate the browser
  // following the module graph during first-load Vite compile/optimize.
  const reqs = [];
  for (let round = 0; round < 3; round++) {
    for (const p of assetPaths) {
      reqs.push(fetch(BASE + p).then((r) => r.text()).catch(() => {}));
    }
  }
  return Promise.allSettled(reqs);
}

function withTimeout(promise, ms, label) {
  let t;
  const to = new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`TIMEOUT ${ms}ms: ${label}`)), ms)));
  return Promise.race([promise.finally(() => clearTimeout(t)), to]);
}

const client = new Client({ name: "hang-repro-flood", version: "1.0.0" }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(BASE + "/mcp")));
log("connected");

log("firing tools/call + asset flood concurrently…");
const callPromise = client.callTool({ name: "search-tools", arguments: { query: "" } });
const floodPromise = floodAssets();
callPromise.then(() => log("✅ tools/call RESOLVED"), (e) => log("call rejected:", e?.message));

await floodPromise;
log("asset flood done");

try {
  await withTimeout(callPromise, 30_000, "tools/call");
  log("RESULT: ✅ completed — NOT reproduced this run");
  process.exit(0);
} catch (e) {
  if (e.message.startsWith("TIMEOUT")) {
    // The genuine bug: the call never resolves (result computed, never delivered).
    log("RESULT: 🔴 REPRODUCED (hang) —", e.message);
    process.exit(1);
  }
  // A fetch/connection error is NOT the bug — usually the dev server isn't running.
  log("RESULT: ⚠️ inconclusive — tool call errored:", e.message, "(is `npm run dev` up?)");
  process.exit(2);
}
