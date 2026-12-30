import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pkg from "@unblocklabs/unblock-search/package.json" with { type: "json" };
import { DEFAULT_TIMEOUT_MS, USER_AGENT, UnblockSearchClient, resolveCodexLbApiKey } from "../dist/src/client.js";

test("resolveCodexLbApiKey reads dotenv apiKeyFile", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "unblock-search-test-"));
  const envFile = path.join(tmp, "decisions.env");
  fs.writeFileSync(envFile, 'CODEX_LB_API_KEY="sk-test-placeholder-123"\n');
  try {
    const key = resolveCodexLbApiKey({ apiKeyFile: envFile });
    assert.equal(key, "sk-test-placeholder-123");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("client User-Agent tracks package.json version dynamically and defaults timeout to 120s", async () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 120_000);
  assert.equal(USER_AGENT, `unblock-search-plugin/${pkg.version}`);

  let seenUserAgent = "";
  const client = new UnblockSearchClient({
    baseUrl: "https://search.example.invalid",
    apiKey: "sk-unit-test",
    fetchImpl: async (_url, init) => {
      seenUserAgent = String(init?.headers?.["User-Agent"] ?? "");
      return Response.json({
        url: "https://example.org",
        final_url: "https://example.org",
        fetch_backend: "direct",
        markdown: "ok",
        cache_hit: false,
        took_ms: 10,
        attempts: [],
      });
    },
  });

  await client.fetchPage({ url: "https://example.org" });
  assert.equal(seenUserAgent, `unblock-search-plugin/${pkg.version}`);
});

test("client respects configured timeoutMs, default 120_000ms, and timeoutMs: 0 (unlimited)", async (t) => {
  const scheduled = [];
  const origSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...rest) => {
    scheduled.push(ms);
    return origSetTimeout(fn, ms, ...rest);
  });

  const okFetch = async () =>
    Response.json({
      query: "q",
      mode: "ranked",
      results: [],
      telemetry: { cache_hit: false, took_ms: 1, providers_tried: [] },
    });

  // Default timeout is 120_000ms (even for slow X vertical, never lowered to 90_000ms)
  const defaultClient = new UnblockSearchClient({ baseUrl: "https://search.example.invalid", apiKey: "sk", fetchImpl: okFetch });
  await defaultClient.search({ query: "q", verticals: ["web"] });
  await defaultClient.search({ query: "q", verticals: ["x"] });
  assert.deepEqual(scheduled, [120_000, 120_000]);

  // timeoutMs: 0 disables internal abort timers across search, fetch, flights, and iPhone
  scheduled.length = 0;
  const unlimitedClient = new UnblockSearchClient({
    baseUrl: "https://search.example.invalid",
    apiKey: "sk",
    timeoutMs: 0,
    fetchImpl: okFetch,
  });
  await unlimitedClient.search({ query: "q", verticals: ["x"] });
  await unlimitedClient.fetchPage({ url: "https://example.org" });
  await unlimitedClient.searchFlights({ departure_id: "JFK", arrival_id: "LHR" });
  await unlimitedClient.searchIPhone({ query: "coffee", wait_seconds: 110 });
  assert.deepEqual(scheduled, []);
});

test("UnblockSearchClient.search posts to /v1/search with bearer auth", async () => {
  let seenUrl = "";
  let seenAuth = "";
  let seenBody = null;
  const client = new UnblockSearchClient({
    baseUrl: "https://search.example.invalid",
    apiKey: "sk-unit-test",
    fetchImpl: async (url, init) => {
      seenUrl = String(url);
      seenAuth = String(init?.headers?.Authorization ?? "");
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          query: "nodejs lts",
          mode: "ranked",
          results: [{ url: "https://nodejs.org", canonical_url: "https://nodejs.org/", title: "Node.js", snippet: "LTS release", vertical: "web", found_by: ["src_jina"] }],
          telemetry: { cache_hit: false, took_ms: 420, providers_tried: [] },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const res = await client.search({ query: "nodejs lts", verticals: ["web", "x"] });
  assert.equal(seenUrl, "https://search.example.invalid/v1/search");
  assert.equal(seenAuth, "Bearer sk-unit-test");
  assert.deepEqual(seenBody.verticals, ["web", "x"]);
  assert.equal(res.results.length, 1);
});

test("UnblockSearchClient.searchFlights keeps standalone extra_params compatibility", async () => {
  let seenUrl = "";
  let seenBody = null;
  const client = new UnblockSearchClient({
    baseUrl: "https://search.example.invalid",
    apiKey: "sk-unit-test",
    fetchImpl: async (url, init) => {
      seenUrl = String(url);
      seenBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          provider: "serpapi",
          engine: "google_flights",
          best_flights: [{ price: 420 }],
          other_flights: [],
          selected_flights: [],
          booking_options: [],
          price_insights: { lowest_price: 420, price_level: "typical" },
          airports: [],
          search_metadata: { status: "Success" },
          telemetry: { took_ms: 120, cache_hit: false, source_id: "src_serpapi", adapter: "serpapi" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const res = await client.searchFlights({
    departure_id: "LAX",
    arrival_id: "JFK",
    outbound_date: "2027-01-15",
    type: 2,
    travel_class: 3,
    include_airlines: "DL",
    extra_params: { emissions: 1 },
  });
  assert.equal(seenUrl, "https://search.example.invalid/v1/search/flights");
  assert.equal(seenBody.travel_class, 3);
  assert.equal(seenBody.include_airlines, "DL");
  assert.deepEqual(seenBody.extra_params, { emissions: 1 });
  assert.equal(res.best_flights[0].price, 420);
});

test("UnblockSearchClient.searchIPhone and getIPhoneSearchJob route cleanly", async () => {
  const calls = [];
  const client = new UnblockSearchClient({
    baseUrl: "https://search.example.invalid",
    apiKey: "sk-unit-test",
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (init?.method === "POST") {
        return new Response(
          JSON.stringify({
            job_id: "ipj_test123",
            status: "completed",
            app: "instagram",
            task_type: "instagram_search",
            query: "electrolyte review",
            worker_id: "iphone_worker_1",
            cache_hit: false,
            meta_ai_summary: "Top picks compared.",
            results: [{ title: "Video by creator1", handle: "@creator1", metrics: { views: "42K" } }],
            screenshots: [],
            raw_observations: [],
            telemetry: { took_ms: 32000 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          job_id: "ipj_test123",
          status: "completed",
          app: "instagram",
          task_type: "instagram_search",
          query: "electrolyte review",
          cache_hit: false,
          results: [],
          screenshots: [],
          raw_observations: [],
          telemetry: {},
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const res = await client.searchIPhone({ query: "electrolyte review", scroll_pages: 2, inspect_top_k: 3 });
  assert.equal(calls[0].url, "https://search.example.invalid/v1/search/iphone");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body.app, "instagram");
  assert.equal(calls[0].body.tab, "meta_ai");
  assert.equal(res.meta_ai_summary, "Top picks compared.");

  const polled = await client.getIPhoneSearchJob("ipj_test123");
  assert.equal(calls[1].url, "https://search.example.invalid/v1/search/iphone/jobs/ipj_test123");
  assert.equal(calls[1].method, "GET");
  assert.equal(polled.job_id, "ipj_test123");
});
