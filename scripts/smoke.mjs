// Smoke-test the production build in headless Chrome: what unit tests in jsdom cannot see.
//
// jsdom has no Worker, canvas or real bundle, so the suite never runs the code as shipped: the
// bundled module workers, the SGP4 worker's frames, the canvases, the lazy chunks. This serves
// dist/ (run `npm run build` first), answers the live data feeds with the bundled snapshot, and
// walks through the app, failing on any page or worker error. It needs no network, and no
// dependency beyond Chrome, which it drives over the DevTools protocol.
//
// Usage: npm run smoke [-- --verbose]. Set CHROME_PATH to pick the browser.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, extname, join, normalize, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
const FEEDS = "https://sky-data.globe-climatesim.workers.dev/";
const verbose = process.argv.includes("--verbose");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...args) => verbose && console.log(...args);

// The feeds, answered from the repository. The snapshot's 16,561 satellites are the production load.
const satellites = JSON.parse(readFileSync(join(ROOT, "public/data/active.json"), "utf8"));
const instant = Date.parse(satellites.fetchedAt);
const still = (v) => [...v, ...v, ...v];
const deepSpace = {
  fetchedAt: satellites.fetchedAt, source: "JPL Horizons", start: new Date(instant - 3600000).toISOString(),
  step: 3 * 3600000, count: 3,
  craft: [
    { id: "-170", name: "James Webb", region: "L2", positions: still([3e4, 1.3e6, 7e5]) },
    { id: "-31", name: "Voyager 1", region: "", positions: still([2.5e10, 1e9, 3e9]) },
  ],
};
const feeds = { "satellites.json": satellites, "deep-space.json": deepSpace };

/** dist/ over HTTP, with index.html for any path that is not a file, as Vercel serves it. */
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".gz": "application/gzip", ".txt": "text/plain", ".md": "text/plain" };
function serve() {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (path.startsWith("/api/")) return response.writeHead(503).end(JSON.stringify({ detail: "No API in the smoke test." }));
    const file = join(DIST, path);
    const target = file.startsWith(DIST) && existsSync(file) && extname(file) ? file : join(DIST, "index.html");
    response.writeHead(200, { "Content-Type": TYPES[extname(target)] ?? "application/octet-stream" });
    response.end(readFileSync(target));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"])
    for (const dir of (process.env.PATH ?? "").split(delimiter))
      if (existsSync(join(dir, name))) return join(dir, name);
  throw new Error("No Chrome found: set CHROME_PATH.");
}

/** Start Chrome and connect to its page over the DevTools protocol. */
async function launch() {
  const profile = mkdtempSync(join(tmpdir(), "astra-smoke-"));
  // GitHub's Ubuntu runners restrict the user namespaces Chrome's sandbox needs; the page is our own build.
  const chrome = spawn(findChrome(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-sandbox", "--no-first-run", "--window-size=1920,1080", "about:blank"], { stdio: "ignore" });
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    try { port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not yet */ }
  }
  if (!port) throw new Error("Chrome did not start.");
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
  let id = 0;
  const pending = new Map(), listeners = [];
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else for (const listen of listeners) listen(message);
  };
  const send = (method, params = {}) =>
    new Promise((done) => { const n = ++id; pending.set(n, done); ws.send(JSON.stringify({ id: n, method, params })); });
  const close = () => { ws.close(); chrome.kill(); setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500); };
  return { send, on: (listen) => listeners.push(listen), close };
}

const server = await serve();
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await launch();
const { send } = browser;
const problems = [];
const passed = [];

browser.on(async ({ method, params }) => {
  if (method === "Runtime.exceptionThrown")
    problems.push(`Page error: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
  if (method === "Runtime.consoleAPICalled" && params.type === "error")
    problems.push(`Console error: ${params.args.map((a) => a.value ?? a.description).join(" ")}`);
  if (method === "Fetch.requestPaused") {
    const url = params.request.url;
    if (url.startsWith(origin)) return send("Fetch.continueRequest", { requestId: params.requestId });
    const feed = url.startsWith(FEEDS) && feeds[url.slice(FEEDS.length).split("?")[0]];
    if (feed) {
      log("feed", url);
      return send("Fetch.fulfillRequest", {
        requestId: params.requestId, responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Access-Control-Allow-Origin", value: "*" }],
        body: Buffer.from(JSON.stringify(feed)).toString("base64"),
      });
    }
    problems.push(`Unexpected request: ${url}`);
    return send("Fetch.failRequest", { requestId: params.requestId, errorReason: "BlockedByClient" });
  }
});

const evaluate = async (expression) => {
  const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
/** Poll the page until `expression` is truthy, or fail the step. */
const until = async (expression, what, timeout = 30000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(250))
    if (await evaluate(expression)) return;
  throw new Error(`Timed out waiting for ${what}.`);
};
const step = async (name, run) => {
  try {
    await run();
    passed.push(name);
    log("ok  ", name);
  } catch (error) {
    problems.push(`${name}: ${error.message}`);
  }
};
const heading = `document.querySelector('.right-rail h2')?.textContent ?? ''`;
const click = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
  b.click(); return true; })()`);
const search = async (text, match) => {
  await evaluate(`(() => { const i = document.querySelector('#object-search'); i.focus(); i.select(); return true; })()`);
  await send("Input.insertText", { text });
  await until(`[...document.querySelectorAll('.search-results button')].some(b => b.innerText.includes(${JSON.stringify(match)}))`, `"${match}" in search`);
  await evaluate(`[...document.querySelectorAll('.search-results button')].find(b => b.innerText.includes(${JSON.stringify(match)})).click(); true`);
};
/** True once a canvas holds more than its background. */
const painted = (selector) => `(() => {
  const c = document.querySelector(${JSON.stringify(selector)});
  if (!c || !c.width) return false;
  const blank = document.createElement('canvas');
  blank.width = c.width; blank.height = c.height;
  return c.toDataURL() !== blank.toDataURL();
})()`;

try {
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  // Record each worker's frames and errors: a broken worker would otherwise be hidden by the page's own fallback.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__workers = [];
    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      constructor(url, options) {
        super(url, options);
        const record = { url: String(url), messages: 0, errors: [] };
        window.__workers.push(record);
        this.addEventListener('message', () => record.messages++);
        this.addEventListener('error', (e) => record.errors.push(e.message || 'failed to load'));
      }
    };` });
  await send("Page.navigate", { url: origin });

  await step("the app loads its catalogue", () =>
    until(`!!document.querySelector('#object-search') && !document.querySelector('.loading-message') && !!document.querySelector('.right-rail')`, "the chart"));
  await step("the sky chart draws", () => until(painted(".sky-canvas canvas"), "the sky chart to draw"));

  await step("the clock holds at the snapshot's time", async () => {
    // The snapshot's elements are only drawn within days of their epoch, so the chart is set to when it was taken.
    const set = await evaluate(`(() => {
      const input = document.querySelector('input[type=datetime-local]');
      const zone = input.getAttribute('aria-label').replace('Observing date and time in ', '');
      const local = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(${instant})).replace(' ', 'T');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, local);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return local; })()`);
    log("clock", set);
  });

  await step("the satellite worker sends frames for the whole catalogue", async () => {
    await click("GLOBE");
    await until(`window.__workers.some(w => w.url.includes('satellite-worker') && w.messages > 0)`, "a satellite frame", 60000);
    await until(`(() => {
      const legend = document.querySelector('.globe-legend');
      const total = [...(legend?.querySelectorAll('.count') ?? [])].slice(0, -1)
        .reduce((sum, c) => sum + Number(c.textContent.replace(/,/g, '')), 0);
      return total > 16000; })()`, "the legend to count the satellites");
  });
  await step("the globe draws", () => until(painted(".globe-canvas canvas"), "the globe to draw"));

  await step("search finds a deep-space craft and the explorer shows it", async () => {
    await search("James Webb", "James Webb");
    await until(`${heading} === 'James Webb'`, "James Webb in the explorer");
    const text = await evaluate(`document.querySelector('.right-rail').innerText`);
    if (!/SUN–EARTH L2|Sun–Earth L2/.test(text) || !/LIGHT TIME/.test(text)) throw new Error(`explorer shows: ${text.slice(0, 200)}`);
    await until(`document.querySelector('.map-readout')?.innerText.includes('MILLION KM')`, "the globe to zoom out to the craft");
  });

  await step("search finds a satellite and puts the globe in focus", async () => {
    await search("ISS (ZARYA)", "ISS (ZARYA)");
    await until(`${heading} === 'ISS (ZARYA)'`, "the ISS in the explorer");
    await until(`!!document.querySelector('[aria-label="Selected satellite"]')`, "the focus key");
    await until(painted(".globe-canvas canvas"), "the globe to redraw");
  });

  await step("the sky view comes back", async () => {
    await click("HORIZON");
    await until(painted(".sky-canvas canvas"), "the sky chart to redraw");
  });

  await step("no worker failed", async () => {
    const workers = await evaluate(`window.__workers`);
    log("workers", JSON.stringify(workers));
    const failed = workers.filter((w) => w.errors.length);
    if (failed.length) throw new Error(failed.map((w) => `${w.url}: ${w.errors.join("; ")}`).join("\n"));
  });
} catch (error) {
  problems.push(`Smoke test stopped: ${error.message}`);
} finally {
  browser.close();
  server.close();
}

for (const name of passed) console.log(`✓ ${name}`);
if (problems.length) {
  console.error(`\n${problems.length} problem${problems.length > 1 ? "s" : ""}:`);
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log(`\nSmoke test passed: ${passed.length} steps.`);
process.exit(0);
