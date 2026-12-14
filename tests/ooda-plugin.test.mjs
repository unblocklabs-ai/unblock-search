import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import openclaw from "@unblocklabs/unblock-search";
import plugin from "@unblocklabs/unblock-search/ooda";
import manifest from "@unblocklabs/unblock-search/ooda.plugin.json" with { type: "json" };
import pkg from "@unblocklabs/unblock-search/package.json" with { type: "json" };

const config = { baseUrl: "https://search.invalid", apiKey: "test", defaultMode: "fast" };

function register(extra = {}) {
  const tools = {};
  let service;
  plugin.register({
    host: { pluginConfig: config, configPath: "/agent/config.json" },
    registerTool(tool) {
      assert.equal(tools[tool.name], undefined);
      tools[tool.name] = tool;
    },
    registerService(value) { service = value; },
    ...extra,
  });
  return { tools, service };
}

test("manifest loads the exported OODA entry with five read-only tools", async () => {
  assert.deepEqual(plugin.manifest, manifest);
  assert.equal(manifest.id, "unblock-search");
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.sdkApiVersion, 1);
  assert.equal((await import(new URL("../" + manifest.entry, import.meta.url))).default, plugin);
  const { tools } = register();
  assert.deepEqual(Object.keys(tools).sort(), [
    "unblock_fetch", "unblock_search", "unblock_search_extract", "unblock_search_flights", "unblock_search_iphone",
  ]);
  for (const tool of Object.values(tools)) {
    assert.equal(tool.readOnly, tool.name === "unblock_search_iphone" ? undefined : true);
    const schema = JSON.parse(JSON.stringify(tool.parameters));
    assert.equal(schema.type, "object");
    assert.ok(Object.keys(schema.properties).length);
    for (const key of schema.required ?? []) assert.ok(schema.properties[key]);
  }
});

test("OODA routes search, extraction, fetch, flights and iPhone jobs through the shared client", async (t) => {
  const response = {
    query: "news", answer: "Summary", sufficiency: { probability: 0.8 },
    results: [{ url: "https://www.example.org", title: "Title", snippet: "Hit", grade: { score: 0.9 }, found_by: ["exa"] }],
    telemetry: { took_ms: 42 },
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, url, init.body && JSON.parse(init.body)]);
    assert.equal(init.headers.Authorization, "Bearer test");
    return Response.json(url.endsWith("/search") ? response : { ok: true });
  });
  const { tools } = register();
  async function run(name, args, path, body) {
    const result = await tools[name].execute(args, {});
    assert.deepEqual(calls.at(-1), [body ? "POST" : "GET", config.baseUrl + path, body]);
    assert.deepEqual(result.content, [{ type: "text", text: JSON.stringify(result.details, null, 2) }]);
    return result.details;
  }
  const search = { query: "news", mode: "fast", max_results: 0, verticals: ["web"], providers: null, cache_ttl_seconds: 900 };
  const args = { query: "news", count: 0 };
  const hits = await run("unblock_search", args, "/v1/search", search);
  let provider;
  openclaw.register({ pluginConfig: config, registerWebSearchProvider(p) { provider = p; } });
  assert.deepEqual(hits, await provider.createTool({}).execute(args));
  assert.equal(hits.results[0].snippet, "[Synthesized answer (d1.2 sufficiency=0.80)]: Summary\n---\n[d1.2=0.90 via exa] Hit");
  const fields = { title: { type: "text" } };
  assert.deepEqual(await run("unblock_search_extract", { ...args, fields }, "/v1/search", {
    ...search, mode: "extract", rerank: { enabled: true }, extract: { fields, top_k_pages: 3 },
  }), response);
  const page = { url: "https://example.org", max_chars: 0 };
  await run("unblock_fetch", page, "/v1/fetch", { ...page, cache_ttl_seconds: 900 });
  const flight = { departure_id: "JFK", arrival_id: "LHR", cache_ttl_seconds: 0 };
  await run("unblock_search_flights", flight, "/v1/search/flights", flight);
  await run("unblock_search_iphone", { query: " cats ", wait_seconds: 0 }, "/v1/search/iphone", {
    query: "cats", wait_seconds: 0, app: "instagram", task_type: "instagram_search", tab: "meta_ai", cache_ttl_seconds: 1800,
  });
  await run("unblock_search_iphone", { job_id: " a/b " }, "/v1/search/iphone/jobs/a%2Fb");
});

test("turn cancellation aborts each in-flight HTTP request", { timeout: 2000 }, async (t) => {
  t.mock.method(globalThis, "fetch", (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const { tools } = register();
  for (const [tool, args] of [
    ...Object.values(tools).map(tool => [tool, { query: "cats" }]),
    [tools.unblock_search_iphone, { job_id: "pending" }],
  ]) {
    const controller = new AbortController();
    const pending = tool.execute(args, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
  }
});

test("service reload uses the incoming config and resolves key files beside the host config", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "search-ooda-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "key.env"), "CODEX_LB_API_KEY=updated\n");
  t.mock.method(globalThis, "fetch", async (url, init) => Response.json({ url, auth: init.headers.Authorization }));
  const host = { pluginConfig: config, configPath: join(dir, "config.json") };
  const { tools, service } = register({ host });
  const fetchPage = async (tools) => (await tools.unblock_fetch.execute({ url: "https://example.org" }, {})).details;
  assert.deepEqual(await fetchPage(tools), { url: "https://search.invalid/v1/fetch", auth: "Bearer test" });
  const next = { baseUrl: "https://next.invalid", apiKeyFile: "key.env" };
  await service.onConfigReload(next);
  assert.deepEqual(await fetchPage(tools), { url: "https://next.invalid/v1/fetch", auth: "Bearer updated" });
  // A missing explicit apiKeyFile must fail reload instead of silently falling back to ambient credentials.
  assert.throws(() => service.onConfigReload({ baseUrl: "https://next.invalid", apiKeyFile: "missing.env" }),
    /Configured apiKeyFile/);
  // Previous valid client stays active after rejected reload.
  assert.deepEqual(await fetchPage(tools), { url: "https://next.invalid/v1/fetch", auth: "Bearer updated" });
});

test("OpenClaw paths forward abort signal; cache_ttl_seconds=0, top_k_pages, domain_filter, and timeoutMs=0 are honored", { timeout: 2000 }, async (t) => {
  // 1) OpenClaw cancellation on both web_search provider and registerTool paths
  t.mock.method(globalThis, "fetch", (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  let provider;
  const ocTools = {};
  openclaw.register({
    pluginConfig: { ...config, timeoutMs: 0 },
    registerWebSearchProvider(p) { provider = p; },
    registerTool(tool) { ocTools[tool.name] = tool; },
  });
  const ac1 = new AbortController();
  const p1 = provider.createTool({}).execute({ query: "cats" }, { signal: ac1.signal });
  ac1.abort();
  await assert.rejects(p1, { name: "AbortError" });

  const ac2 = new AbortController();
  const p2 = ocTools.unblock_fetch.execute("call-1", { url: "https://example.org" }, ac2.signal);
  ac2.abort();
  await assert.rejects(p2, { name: "AbortError" });
});

test("cache_ttl_seconds=0, top_k_pages without fields, domain_filter, and defaultMode validation work cleanly", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return Response.json(url.endsWith("/search") ? { query: "q", results: [], telemetry: { took_ms: 1 } } : { ok: true });
  });
  const { tools } = register({ host: { pluginConfig: { ...config, timeoutMs: 0 }, configPath: "/agent/config.json" } });
  await tools.unblock_search.execute({ query: "q", cache_ttl_seconds: 0, domain_filter: ["example.com"] }, {});
  assert.equal(bodies.at(-1).cache_ttl_seconds, 0);
  assert.deepEqual(bodies.at(-1).include_domains, ["example.com"]);
  assert.equal(bodies.at(-1).exclude_domains, undefined);

  // OpenClaw negative domain_filter ("-reddit.com") maps to exclude_domains, not include_domains; mixed list throws.
  await tools.unblock_search.execute({ query: "q", domain_filter: ["-reddit.com", "-pinterest.com"] }, {});
  assert.deepEqual(bodies.at(-1).exclude_domains, ["reddit.com", "pinterest.com"]);
  assert.equal(bodies.at(-1).include_domains, undefined);
  await assert.rejects(tools.unblock_search.execute({ query: "q", domain_filter: ["example.com", "-reddit.com"] }, {}),
    /cannot mix/);

  await tools.unblock_search_extract.execute({ query: "q", mode: "extract", top_k_pages: 5, cache_ttl_seconds: 0 }, {});
  assert.equal(bodies.at(-1).cache_ttl_seconds, 0);
  assert.deepEqual(bodies.at(-1).extract, { top_k_pages: 5 });

  await tools.unblock_fetch.execute({ url: "https://example.com", cache_ttl_seconds: 0 }, {});
  assert.equal(bodies.at(-1).cache_ttl_seconds, 0);

  assert.throws(() => register({ host: { pluginConfig: { ...config, defaultMode: "bogus" }, configPath: "/agent/config.json" } }),
    /Invalid unblock-search defaultMode/);
});
