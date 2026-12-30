import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import openclaw from "@unblocklabs/unblock-search";
import plugin from "@unblocklabs/unblock-search/ooda";
import manifest from "@unblocklabs/unblock-search/ooda.plugin.json" with { type: "json" };
import openclawManifest from "@unblocklabs/unblock-search/openclaw.plugin.json" with { type: "json" };
import pkg from "@unblocklabs/unblock-search/package.json" with { type: "json" };

const baseConfig = { baseUrl: "https://search.invalid", apiKey: "test", defaultMode: "fast" };

function registerOoda(pluginConfig = baseConfig, extra = {}) {
  const tools = {};
  let service;
  plugin.register({
    host: { pluginConfig, configPath: "/agent/config.json" },
    registerTool(tool) {
      assert.equal(tools[tool.name], undefined);
      tools[tool.name] = tool;
    },
    registerService(value) { service = value; },
    ...extra,
  });
  return { tools, service };
}

function registerOpenClaw(pluginConfig = baseConfig) {
  let provider;
  const tools = {};
  openclaw.register({
    pluginConfig,
    registerWebSearchProvider(p) { provider = p; },
    registerTool(tool) {
      assert.equal(tools[tool.name], undefined);
      tools[tool.name] = tool;
    },
  });
  return { provider, tools };
}

// Mirror of Pi constrained-sampling strict schema validator (OpenAI/Gemini + Anthropic unsupported keywords)
const STRICT_UNSUPPORTED_KEYS = new Set([
  "$ref", "$defs", "definitions", "allOf", "oneOf", "patternProperties", "dependentSchemas",
  "dependencies", "unevaluatedProperties", "propertyNames", "contains", "prefixItems", "not", "if", "then", "else",
]);
const ANTHROPIC_STRICT_UNSUPPORTED_KEYS = new Set([
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "maxItems", "uniqueItems", "minContains", "maxContains", "minProperties", "maxProperties",
]);

function assertStrictSchemaCompatible(schema, path = "$") {
  assert.equal(typeof schema, "object", `${path} must be object`);
  assert.notEqual(schema, null, `${path} must not be null`);
  for (const key of Object.keys(schema)) {
    assert.ok(!STRICT_UNSUPPORTED_KEYS.has(key), `${path}.${key} breaks strict JSON schema`);
    assert.ok(!ANTHROPIC_STRICT_UNSUPPORTED_KEYS.has(key), `${path}.${key} breaks Anthropic strict JSON schema`);
  }
  assert.ok(schema.type !== undefined || schema.anyOf !== undefined || schema.enum !== undefined, `${path} must be typed`);
  if (schema.type === "object") {
    assert.equal(schema.additionalProperties, false, `${path} must set additionalProperties: false`);
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      assert.ok(Object.prototype.hasOwnProperty.call(props, req), `${path}.required references unknown "${req}"`);
    }
    for (const [k, v] of Object.entries(props)) {
      assertStrictSchemaCompatible(v, `${path}.properties.${k}`);
    }
  }
  if (schema.items !== undefined) {
    assert.ok(!Array.isArray(schema.items), `${path}.items must not be a tuple`);
    assertStrictSchemaCompatible(schema.items, `${path}.items`);
  }
  if (path === "$") {
    assert.equal(schema.type, "object");
    assert.equal(schema.anyOf, undefined, "root schema must not use anyOf");
  }
}

test("manifest and both OODA + OpenClaw surfaces register strict-compatible tools with replay-safe readOnly", async () => {
  assert.deepEqual(plugin.manifest, manifest);
  assert.equal(manifest.id, "unblock-search");
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.sdkApiVersion, 1);
  assert.deepEqual(openclawManifest.contracts.tools, ["unblock_search", "unblock_fetch"]);
  assert.equal(openclawManifest.configSchema.properties.enabledKinds.minItems, 1);
  assert.equal((await import(new URL("../" + manifest.entry, import.meta.url))).default, plugin);

  for (const enabledKinds of [undefined, ["web", "extract", "flights", "iphone"]]) {
    const cfg = enabledKinds ? { ...baseConfig, enabledKinds } : baseConfig;
    const iphoneEnabled = Boolean(enabledKinds?.includes("iphone"));
    const { tools: oodaTools } = registerOoda(cfg);
    const { tools: ocTools, provider } = registerOpenClaw(cfg);
    assert.deepEqual(Object.keys(oodaTools).sort(), ["unblock_fetch", "unblock_search"]);
    assert.deepEqual(Object.keys(ocTools).sort(), ["unblock_fetch", "unblock_search"]);
    assert.equal(provider.id, "unblock");

    // H1: unblock_search is readOnly: true by default, false when iphone is opted in; unblock_fetch is always readOnly: true
    assert.equal(oodaTools.unblock_fetch.readOnly, true);
    assert.equal(oodaTools.unblock_search.readOnly, !iphoneEnabled);

    for (const tool of Object.values(oodaTools)) {
      assert.equal(tool.outputSchema?.type, "object");
      assertStrictSchemaCompatible(JSON.parse(JSON.stringify(tool.parameters)));
    }
    for (const tool of Object.values(ocTools)) {
      assertStrictSchemaCompatible(JSON.parse(JSON.stringify(tool.parameters)));
    }
  }
});

test("enabledKinds prunes schemas, skips dead search/provider registrations, and validates config errors", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return Response.json({});
  });

  // Default: web, extract, flights enabled; iphone omitted and blocked
  const def = registerOoda(baseConfig).tools;
  assert.ok(def.unblock_search.parameters.properties.query);
  assert.ok(def.unblock_search.parameters.properties.fields);
  assert.ok(def.unblock_search.parameters.properties.flights);
  assert.equal(def.unblock_search.parameters.properties.iphone, undefined);
  assert.ok(def.unblock_fetch.parameters.properties.fields);
  await assert.rejects(
    def.unblock_search.execute({ iphone: { query: "electrolytes" } }, {}),
    /"iphone" search is disabled/,
  );

  // Opt-in iphone: iphone schema included and cleaned
  const withIphone = registerOoda({ ...baseConfig, enabledKinds: ["web", "extract", "flights", "iphone"] }).tools;
  assert.ok(withIphone.unblock_search.parameters.properties.iphone);
  assert.deepEqual(withIphone.unblock_search.parameters.properties.iphone.properties.task_type.enum, [
    "instagram_search",
    "instagram_profile",
  ]);
  assert.equal(withIphone.unblock_search.parameters.properties.iphone.properties.app, undefined);
  assert.equal(withIphone.unblock_search.parameters.properties.flights.properties.extra_params, undefined);

  // Disable flights + extract: pruned from schema and rejected at runtime; OpenClaw web_search prunes "extract" mode
  const webOnly = registerOoda({ ...baseConfig, enabledKinds: ["web"] }).tools;
  assert.equal(webOnly.unblock_search.parameters.properties.flights, undefined);
  assert.equal(webOnly.unblock_search.parameters.properties.fields, undefined);
  assert.equal(webOnly.unblock_search.parameters.properties.top_k_pages, undefined);
  assert.deepEqual(webOnly.unblock_search.parameters.properties.mode.enum, ["fast", "ranked"]);
  assert.equal(webOnly.unblock_fetch.parameters.properties.fields, undefined);

  const ocWebOnly = registerOpenClaw({ ...baseConfig, enabledKinds: ["web"] });
  assert.equal(ocWebOnly.provider?.id, "unblock");
  assert.deepEqual(ocWebOnly.provider.createTool({}).parameters.properties.mode.enum, ["fast", "ranked"]);

  // M3: OpenClaw skips registerWebSearchProvider when "web" is disabled
  const ocFlightsOnly = registerOpenClaw({ ...baseConfig, enabledKinds: ["flights"] });
  assert.equal(ocFlightsOnly.provider, undefined);
  assert.deepEqual(Object.keys(ocFlightsOnly.tools).sort(), ["unblock_fetch", "unblock_search"]);

  // L1: enabledKinds: ["extract"] skips registering dead unblock_search on both OODA and OpenClaw
  const oodaExtractOnly = registerOoda({ ...baseConfig, enabledKinds: ["extract"] });
  assert.deepEqual(Object.keys(oodaExtractOnly.tools), ["unblock_fetch"]);
  assert.ok(oodaExtractOnly.tools.unblock_fetch.parameters.properties.fields);
  const ocExtractOnly = registerOpenClaw({ ...baseConfig, enabledKinds: ["extract"] });
  assert.equal(ocExtractOnly.provider, undefined);
  assert.deepEqual(Object.keys(ocExtractOnly.tools), ["unblock_fetch"]);

  await assert.rejects(webOnly.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" } }, {}), /"flights" search is disabled/);
  await assert.rejects(webOnly.unblock_search.execute({ query: "q", fields: [{ name: "p", type: "text" }] }, {}), /"extract" is disabled/);
  await assert.rejects(webOnly.unblock_search.execute({ query: "q", mode: "extract" }, {}), /"extract" mode is disabled/);
  await assert.rejects(webOnly.unblock_fetch.execute({ url: "https://example.org", fields: [{ name: "p", type: "text" }] }, {}), /"extract" is disabled/);

  // Config validation errors
  assert.throws(
    () => registerOoda({ ...baseConfig, defaultMode: "extract", enabledKinds: ["web", "flights"] }),
    /defaultMode "extract" requires "extract" in enabledKinds/,
  );
  assert.throws(() => registerOoda({ ...baseConfig, enabledKinds: [] }), /must enable at least one kind/);
  assert.throws(() => registerOoda({ ...baseConfig, enabledKinds: ["bogus"] }), /Invalid unblock-search enabledKinds entry/);
  assert.throws(() => registerOoda({ ...baseConfig, timeoutMs: -1 }), /^Error: unblock-search: timeoutMs/);
  assert.throws(() => registerOoda({ ...baseConfig, cacheTtlSeconds: -5 }), /^Error: unblock-search: cacheTtlSeconds/);

  // Zero HTTP requests made for any rejected call
  assert.equal(calls.length, 0);
});

test("web + extraction preserves hit.extraction, kind discriminator, zero values, and validates fields array", async (t) => {
  const gatewayResponse = {
    kind: "gateway_should_not_clobber",
    query: "coffee grinder price",
    mode: "extract",
    answer: "Typical price is $199.",
    sufficiency: { sufficient: true, probability: 0.92 },
    results: [
      {
        url: "https://www.example.org/grinder",
        canonical_url: "https://example.org/grinder",
        title: "Grinder",
        snippet: "Flat burr grinder",
        vertical: "web",
        found_by: ["exa"],
        grade: { score: 2.8, confidence: 0.9 },
        extraction: {
          fetch_backend: "direct",
          final_url: "https://example.org/grinder",
          fields: { price: { value: 199, confidence: 0.95, span_text: "$199" } },
        },
      },
    ],
    telemetry: { cache_hit: false, took_ms: 420, providers_tried: [] },
  };

  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url), JSON.parse(String(init.body))]);
    return Response.json(gatewayResponse);
  });

  const { tools } = registerOoda(baseConfig);
  const res = await tools.unblock_search.execute(
    {
      query: "coffee grinder price",
      count: 0,
      top_k_pages: 0,
      cache_ttl_seconds: 0,
      rubric: "Prefer official specs",
      fields: [
        { name: "price", type: "number", unit: "USD", decimals: 0, null_threshold: 0.5 },
        { name: "features", type: "list", max: 5, instructions: "Key features" },
      ],
    },
    {},
  );

  assert.deepEqual(calls[0], [
    "POST",
    "https://search.invalid/v1/search",
    {
      query: "coffee grinder price",
      mode: "extract",
      max_results: 0,
      verticals: ["web"],
      providers: null,
      cache_ttl_seconds: 0,
      rerank: { enabled: true, rubric: "Prefer official specs" },
      extract: {
        top_k_pages: 0,
        fields: {
          price: { type: "number", unit: "USD", decimals: 0, null_threshold: 0.5 },
          features: { type: "list", items: "text", max: 5, instructions: "Key features" },
        },
      },
    },
  ]);

  // L4: kind is placed after ...res so gateway fields cannot clobber it; hit.extraction preserved
  const expected = { ...gatewayResponse, kind: "web" };
  assert.equal(res.structuredContent.kind, "web");
  assert.deepEqual(res.structuredContent, expected);
  assert.deepEqual(res.details, expected);
  assert.deepEqual(res.content, [{ type: "text", text: JSON.stringify(expected, null, 2) }]);
  assert.equal(res.structuredContent.results[0].extraction.fields.price.value, 199);

  // Field validation rejects blank, duplicate, prototype-pollution keys, and conflicting modes
  const callsBefore = calls.length;
  await assert.rejects(tools.unblock_search.execute({ query: "q", fields: [{ name: "   ", type: "text" }] }, {}), /non-empty string/);
  await assert.rejects(
    tools.unblock_search.execute({ query: "q", fields: [{ name: "a", type: "text" }, { name: "a", type: "number" }] }, {}),
    /Duplicate extraction field name "a"/,
  );
  for (const forbidden of ["__proto__", "constructor", "prototype"]) {
    await assert.rejects(
      tools.unblock_search.execute({ query: "q", fields: [{ name: forbidden, type: "text" }] }, {}),
      /not allowed/,
    );
  }
  await assert.rejects(
    tools.unblock_search.execute({ query: "q", mode: "fast", fields: [{ name: "a", type: "text" }] }, {}),
    /Conflicting mode "fast"/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ query: "q", mode: "ranked", top_k_pages: 2 }, {}),
    /Conflicting mode "ranked"/,
  );
  assert.equal(calls.length, callsBefore);
});

test("flights branch maps clean params, infers one-way with booking_token, and validates dates/tokens", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url), JSON.parse(String(init.body))]);
    return Response.json({
      kind: "gateway_clobber",
      provider: "serpapi",
      engine: "google_flights",
      best_flights: [{ price: 950 }],
      other_flights: [],
      selected_flights: [],
      booking_options: [],
      price_insights: { lowest_price: 950 },
      airports: [],
      search_metadata: { status: "Success" },
      telemetry: { took_ms: 88, cache_hit: false, source_id: "src_serpapi", adapter: "serpapi" },
    });
  });

  const { tools } = registerOoda(baseConfig);

  // Round-trip + max_stops: 0 -> stops: 1 + cabin -> travel_class + airlines[] -> comma-joined
  const rt = await tools.unblock_search.execute(
    {
      flights: {
        from: "JFK",
        to: "LHR",
        depart_date: "2027-02-10",
        return_date: "2027-02-17",
        cabin: "business",
        adults: 2,
        children: 0,
        max_stops: 0,
        airlines: ["DL", "VS"],
        exclude_airlines: ["NK"],
        max_price: 0,
        currency: "USD",
        deep_search: true,
        cache_ttl_seconds: 0,
      },
    },
    {},
  );
  assert.equal(rt.structuredContent.kind, "flights");
  assert.deepEqual(calls.at(-1), [
    "POST",
    "https://search.invalid/v1/search/flights",
    {
      departure_id: "JFK",
      arrival_id: "LHR",
      outbound_date: "2027-02-10",
      return_date: "2027-02-17",
      type: 1,
      travel_class: 3,
      adults: 2,
      children: 0,
      stops: 1,
      include_airlines: "DL,VS",
      exclude_airlines: "NK",
      max_price: 0,
      currency: "USD",
      deep_search: true,
      cache_ttl_seconds: 0,
    },
  ]);

  // One-way (no return_date -> type: 2; omitted max_stops -> no stops key)
  await tools.unblock_search.execute({ flights: { from: "LAX", to: "NRT", depart_date: "2027-03-01", cabin: "first" } }, {});
  assert.equal(calls.at(-1)[2].type, 2);
  assert.equal(calls.at(-1)[2].travel_class, 4);
  assert.equal(calls.at(-1)[2].stops, undefined);

  // M2: One-way route + booking_token still infers type: 2
  await tools.unblock_search.execute(
    { flights: { from: "LAX", to: "NRT", depart_date: "2027-03-01", booking_token: "btok_oneway" } },
    {},
  );
  assert.equal(calls.at(-1)[2].type, 2);
  assert.equal(calls.at(-1)[2].booking_token, "btok_oneway");

  // Multi-city -> type: 3
  const legs = JSON.stringify([{ departure_id: "JFK", arrival_id: "CDG", date: "2027-04-01" }]);
  await tools.unblock_search.execute({ flights: { multi_city_json: legs, max_stops: 2 } }, {});
  assert.equal(calls.at(-1)[2].type, 3);
  assert.equal(calls.at(-1)[2].stops, 3);

  // Booking token alone -> valid without route or forced type
  await tools.unblock_search.execute({ flights: { booking_token: "btok_xyz" } }, {});
  assert.equal(calls.at(-1)[2].booking_token, "btok_xyz");
  assert.equal(calls.at(-1)[2].type, undefined);

  // Invalid routes, missing depart_date, bad dates, mutual tokens, and extra_params rejected before HTTP
  const callsBefore = calls.length;
  await assert.rejects(tools.unblock_search.execute({ flights: {} }, {}), /flights requires route parameters/);
  await assert.rejects(tools.unblock_search.execute({ flights: { from: "JFK" } }, {}), /flights requires route parameters/);
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR" } }, {}),
    /depart_date \(YYYY-MM-DD\) is required/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027/02/10" } }, {}),
    /YYYY-MM-DD format/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10", return_date: "2027-02-30" } }, {}),
    /not a valid calendar date/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-17", return_date: "2027-02-10" } }, {}),
    /must be on or after flights\.depart_date/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { departure_token: "dtok", booking_token: "btok" } }, {}),
    /cannot be combined/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10", extra_params: { foo: 1 } } }, {}),
    /Unknown flights parameter/,
  );
  assert.equal(calls.length, callsBefore);
});

test("iphone branch handles start vs poll (including padded poll), rejects mixed start+poll and instagram_post", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url), init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json({
      kind: "gateway_clobber",
      job_id: "ipj_1",
      status: "completed",
      app: "instagram",
      task_type: "instagram_search",
      query: "cats",
      cache_hit: false,
      meta_ai_summary: "Cats are popular.",
      results: [],
      screenshots: [],
      raw_observations: [],
      telemetry: { took_ms: 1200 },
    });
  });

  const { tools } = registerOoda({ ...baseConfig, enabledKinds: ["web", "extract", "flights", "iphone"] });

  // Start job (app always injected as "instagram"; 0s preserved)
  const started = await tools.unblock_search.execute(
    { iphone: { query: " cats ", wait_seconds: 0, scroll_pages: 0, inspect_top_k: 0, rubric: "High engagement" } },
    {},
  );
  assert.equal(started.structuredContent.kind, "iphone");
  assert.deepEqual(calls.at(-1), [
    "POST",
    "https://search.invalid/v1/search/iphone",
    {
      app: "instagram",
      task_type: "instagram_search",
      query: "cats",
      tab: "meta_ai",
      scroll_pages: 0,
      inspect_top_k: 0,
      wait_seconds: 0,
      rerank: { enabled: true, rubric: "High engagement" },
      cache_ttl_seconds: 1800,
    },
  ]);

  // Poll job_id alone (and with empty-string / include_screenshots: false padding) -> GET without enqueueing
  const polled = await tools.unblock_search.execute({ iphone: { job_id: " a/b ", query: "", include_screenshots: false } }, {});
  assert.equal(polled.structuredContent.kind, "iphone");
  assert.deepEqual(calls.at(-1), ["GET", "https://search.invalid/v1/search/iphone/jobs/a%2Fb", undefined]);

  // Mixed job_id + start fields, standalone empty iphone, broken instagram_post, and removed app rejected before HTTP
  const callsBefore = calls.length;
  await assert.rejects(
    tools.unblock_search.execute({ iphone: {} }, {}),
    /requires either 'query'/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ iphone: { job_id: "ipj_1", query: "cats" } }, {}),
    /job_id cannot be combined with start parameter/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ iphone: { job_id: "ipj_1", include_screenshots: true } }, {}),
    /job_id cannot be combined with start parameter/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ iphone: { query: "cats", task_type: "instagram_post" } }, {}),
    /instagram_search" or "instagram_profile/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ iphone: { query: "cats", app: "instagram" } }, {}),
    /Unknown iphone parameter/,
  );
  assert.equal(calls.length, callsBefore);
});

test("exclusivity validation, domain_filter hint, strict null padding, and empty string/array padding", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url), init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json(
      String(url).endsWith("/fetch")
        ? { url: "https://example.org", final_url: "https://example.org", fetch_backend: "direct", markdown: "# hi", cache_hit: false, took_ms: 5, attempts: [] }
        : { query: "ok", mode: "fast", results: [], telemetry: { cache_hit: false, took_ms: 5, providers_tried: [] } },
    );
  });

  const { tools } = registerOoda({ ...baseConfig, enabledKinds: ["web", "extract", "flights", "iphone"] });

  // Exclusivity & migration hint rejections (zero HTTP calls)
  await assert.rejects(tools.unblock_search.execute({}, {}), /requires exactly one/);
  await assert.rejects(
    tools.unblock_search.execute({ query: "nyc", flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" } }, {}),
    /received: query, flights/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" }, iphone: { job_id: "j1" } }, {}),
    /received: flights, iphone/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" }, cache_ttl_seconds: 0 }, {}),
    /Top-level web option\(s\) \(cache_ttl_seconds\) cannot be combined with 'flights'/,
  );
  await assert.rejects(
    tools.unblock_search.execute({ query: "nyc", domain_filter: ["example.com"] }, {}),
    /use "include_domains" or "exclude_domains"/,
  );
  assert.equal(calls.length, 0);

  // L2 & L3: Empty string/array padding does not trigger conflicts and omits empty optional arrays
  await tools.unblock_search.execute(
    {
      query: "",
      verticals: [],
      providers: [],
      include_domains: [],
      exclude_domains: [],
      fields: [],
      flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10", return_date: "", airlines: [] },
    },
    {},
  );
  assert.equal(calls.at(-1)[1], "https://search.invalid/v1/search/flights");
  assert.equal(calls.at(-1)[2].type, 2);

  await tools.unblock_search.execute(
    {
      query: "clean web",
      mode: "fast",
      verticals: [],
      providers: [],
      include_domains: [],
      exclude_domains: [],
      fields: [],
    },
    {},
  );
  assert.deepEqual(calls.at(-1)[2], {
    query: "clean web",
    mode: "fast",
    max_results: 10,
    verticals: ["web"],
    providers: null,
    cache_ttl_seconds: 900,
  });

  // M1: Empty branch objects alongside an active branch are ignored as strict/model padding
  await tools.unblock_search.execute({ query: "cats", flights: {}, iphone: {} }, {});
  assert.equal(calls.at(-1)[1], "https://search.invalid/v1/search");
  assert.equal(calls.at(-1)[2].query, "cats");

  await tools.unblock_search.execute({ query: "cats", flights: { from: "", airlines: [] } }, {});
  assert.equal(calls.at(-1)[1], "https://search.invalid/v1/search");
  assert.equal(calls.at(-1)[2].query, "cats");

  // Strict-mode null-padded payloads succeed cleanly for both web and iphone branches
  await tools.unblock_search.execute(
    {
      query: "strict web",
      count: null,
      mode: null,
      verticals: null,
      freshness: null,
      include_domains: null,
      exclude_domains: null,
      providers: null,
      rubric: null,
      fields: null,
      top_k_pages: null,
      cache_ttl_seconds: null,
      flights: null,
      iphone: null,
    },
    {},
  );
  assert.equal(calls.at(-1)[1], "https://search.invalid/v1/search");
  assert.equal(calls.at(-1)[2].query, "strict web");

  await tools.unblock_search.execute(
    {
      query: null,
      count: null,
      mode: null,
      verticals: null,
      freshness: null,
      include_domains: null,
      exclude_domains: null,
      providers: null,
      rubric: null,
      fields: null,
      top_k_pages: null,
      cache_ttl_seconds: null,
      flights: null,
      iphone: {
        job_id: "ipj_strict",
        query: null,
        task_type: null,
        tab: null,
        scroll_pages: null,
        inspect_top_k: null,
        max_results: null,
        include_screenshots: null,
        wait_seconds: null,
        preferred_worker: null,
        rubric: null,
        cache_ttl_seconds: null,
      },
    },
    {},
  );
  assert.equal(calls.at(-1)[1], "https://search.invalid/v1/search/iphone/jobs/ipj_strict");

  // unblock_fetch translates fields -> extract_fields, treats empty arrays as absent, preserves 0s, rejects extract_fields
  const fetched = await tools.unblock_fetch.execute(
    {
      url: "https://example.org",
      escalation: [],
      fields: [{ name: "title", type: "text", instructions: null, null_threshold: null, decimals: null, max: null, unit: null }],
      max_chars: 0,
      cache_ttl_seconds: 0,
    },
    {},
  );
  assert.deepEqual(calls.at(-1)[2], {
    url: "https://example.org",
    extract_fields: { title: { type: "text" } },
    max_chars: 0,
    cache_ttl_seconds: 0,
  });
  assert.equal(fetched.structuredContent.markdown, "# hi");

  await tools.unblock_fetch.execute({ url: "https://example.org", fields: [], escalation: [] }, {});
  assert.deepEqual(calls.at(-1)[2], { url: "https://example.org", cache_ttl_seconds: 900 });

  await assert.rejects(
    tools.unblock_fetch.execute({ url: "https://example.org", extract_fields: { title: { type: "text" } } }, {}),
    /replaced by typed array "fields"/,
  );
});

test("OpenClaw web_search provider preserves domain_filter, snippet formatting, and unified tools", async (t) => {
  const bodies = [];
  const gatewayRes = {
    query: "news",
    mode: "fast",
    answer: "Summary",
    sufficiency: { sufficient: true, probability: 0.8 },
    results: [
      {
        url: "https://www.example.org/a",
        canonical_url: "https://example.org/a",
        title: "Title",
        snippet: "Hit",
        vertical: "web",
        grade: { score: 0.9, confidence: 0.8 },
        found_by: ["exa"],
      },
    ],
    telemetry: { cache_hit: false, took_ms: 42, providers_tried: [] },
  };
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json(gatewayRes);
  });

  const { provider, tools } = registerOpenClaw(baseConfig);
  const webTool = provider.createTool({});
  const hits = await webTool.execute({ query: "news", count: 0, cache_ttl_seconds: 0, domain_filter: ["example.org"] });
  assert.equal(hits.kind, "results");
  assert.equal(hits.provider, "unblock");
  assert.equal(hits.results[0].siteName, "example.org");
  assert.equal(hits.results[0].snippet, "[Synthesized answer (d1.2 sufficiency=0.80)]: Summary\n---\n[d1.2=0.90 via exa] Hit");
  assert.equal(bodies.at(-1).cache_ttl_seconds, 0);
  assert.deepEqual(bodies.at(-1).include_domains, ["example.org"]);

  await webTool.execute({ query: "news", domain_filter: ["-reddit.com", "-pinterest.com"] });
  assert.deepEqual(bodies.at(-1).exclude_domains, ["reddit.com", "pinterest.com"]);
  assert.equal(bodies.at(-1).include_domains, undefined);
  await assert.rejects(webTool.execute({ query: "news", domain_filter: ["example.com", "-reddit.com"] }), /cannot mix/);
  const countBeforeBadFreshness = bodies.length;
  await assert.rejects(webTool.execute({ query: "news", freshness: "decade" }), /Invalid freshness/);
  assert.equal(bodies.length, countBeforeBadFreshness);

  const unified = await tools.unblock_search.execute("call-1", { query: "news", count: 0 });
  assert.equal(unified.details.kind, "web");
  assert.equal(unified.details.results[0].url, "https://www.example.org/a");
});

test("turn cancellation aborts in-flight HTTP across OODA and OpenClaw paths", { timeout: 2000 }, async (t) => {
  t.mock.method(globalThis, "fetch", (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));

  const { tools } = registerOoda({ ...baseConfig, enabledKinds: ["web", "extract", "flights", "iphone"], timeoutMs: 0 });
  for (const [tool, args] of [
    [tools.unblock_search, { query: "cats" }],
    [tools.unblock_search, { flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" } }],
    [tools.unblock_search, { iphone: { query: "cats" } }],
    [tools.unblock_search, { iphone: { job_id: "pending" } }],
    [tools.unblock_fetch, { url: "https://example.org" }],
  ]) {
    const controller = new AbortController();
    const pending = tool.execute(args, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
  }

  const { provider, tools: ocTools } = registerOpenClaw({ ...baseConfig, timeoutMs: 0 });
  const ac1 = new AbortController();
  const p1 = provider.createTool({}).execute({ query: "cats" }, { signal: ac1.signal });
  ac1.abort();
  await assert.rejects(p1, { name: "AbortError" });

  const ac2 = new AbortController();
  const p2 = ocTools.unblock_fetch.execute("call-2", { url: "https://example.org" }, ac2.signal);
  ac2.abort();
  await assert.rejects(p2, { name: "AbortError" });
});

test("service reload allows narrowing enabledKinds, rejects widening, and rejects broken apiKeyFile", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "search-ooda-"));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, "key.env"), "CODEX_LB_API_KEY=updated\n");
  t.mock.method(globalThis, "fetch", async (url, init) => Response.json({ url, auth: init.headers.Authorization }));

  const host = { pluginConfig: baseConfig, configPath: join(dir, "config.json") };
  const { tools, service } = registerOoda(baseConfig, { host });
  const fetchPage = async () => (await tools.unblock_fetch.execute({ url: "https://example.org" }, {})).structuredContent;

  assert.deepEqual(await fetchPage(), { url: "https://search.invalid/v1/fetch", auth: "Bearer test" });

  // Hot-reload with same enabledKinds (even in a different order) succeeds
  await service.onConfigReload({
    baseUrl: "https://next.invalid",
    apiKeyFile: "key.env",
    defaultMode: "ranked",
    timeoutMs: 60_000,
    cacheTtlSeconds: 300,
    enabledKinds: ["flights", "extract", "web"],
  });
  assert.deepEqual(await fetchPage(), { url: "https://next.invalid/v1/fetch", auth: "Bearer updated" });

  // H1: Narrowing enabledKinds hot-reloads cleanly and immediately blocks the disabled kind
  await service.onConfigReload({ baseUrl: "https://next.invalid", apiKeyFile: "key.env", enabledKinds: ["web"] });
  await assert.rejects(
    tools.unblock_search.execute({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10" } }, {}),
    /"flights" search is disabled/,
  );

  // Widening enabledKinds beyond startup-registered set throws restart-required error and preserves active client
  assert.throws(
    () => service.onConfigReload({ baseUrl: "https://drifted.invalid", apiKey: "other", enabledKinds: ["web", "extract", "flights", "iphone"] }),
    /adding enabledKinds \(iphone\) requires restarting/,
  );
  assert.deepEqual(await fetchPage(), { url: "https://next.invalid/v1/fetch", auth: "Bearer updated" });

  // Missing explicit apiKeyFile fails reload and preserves prior valid client
  assert.throws(() => service.onConfigReload({ baseUrl: "https://next.invalid", apiKeyFile: "missing.env" }), /Configured apiKeyFile/);
  assert.deepEqual(await fetchPage(), { url: "https://next.invalid/v1/fetch", auth: "Bearer updated" });
});
