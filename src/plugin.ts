import {
  DEFAULT_BASE_URL,
  UnblockSearchClient,
  type UnblockSearchClientConfig,
  type UnblockSearchRequest,
  type UnblockFetchRequest,
  type UnblockFlightSearchRequest,
} from "./client.js";

function extractPluginConfig(raw: unknown): UnblockSearchClientConfig {
  if (!raw || typeof raw !== "object") return {};
  const rec = raw as Record<string, unknown>;
  const ws = rec.webSearch && typeof rec.webSearch === "object" ? (rec.webSearch as Record<string, unknown>) : {};
  return {
    baseUrl: typeof rec.baseUrl === "string" ? rec.baseUrl : typeof ws.baseUrl === "string" ? ws.baseUrl : DEFAULT_BASE_URL,
    apiKey: typeof rec.apiKey === "string" ? rec.apiKey : typeof ws.apiKey === "string" ? ws.apiKey : undefined,
    apiKeyFile: typeof rec.apiKeyFile === "string" ? rec.apiKeyFile : undefined,
    defaultMode: (rec.defaultMode as UnblockSearchClientConfig["defaultMode"]) ?? "ranked",
    defaultVerticals: Array.isArray(rec.defaultVerticals) ? rec.defaultVerticals.map(String) : undefined,
    defaultProviders: Array.isArray(rec.defaultProviders) ? rec.defaultProviders.map(String) : undefined,
    timeoutMs: typeof rec.timeoutMs === "number" ? rec.timeoutMs : undefined,
    cacheTtlSeconds: typeof rec.cacheTtlSeconds === "number" ? rec.cacheTtlSeconds : undefined,
  };
}

function getSiteName(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return undefined;
  }
}

const WebSearchParamsSchema = {
  type: "object",
  properties: {
    query: { type: "string", description: "Search query string." },
    count: { type: "integer", description: "Number of results to return (0 = all deduplicated hits).", minimum: 0 },
    mode: { type: "string", enum: ["fast", "ranked", "extract"], description: "fast = single engine w/ failover; ranked = multi-provider fan-out + d1.2 grading; extract = ranked + page fetch + d1.2 extraction." },
    verticals: { type: "array", items: { type: "string" }, description: "Search verticals such as ['web'], ['news'], or ['x'] (native X/Twitter search)." },
    freshness: { type: "string", enum: ["day", "week", "month", "year"], description: "Recency filter." },
    include_domains: { type: "array", items: { type: "string" }, description: "Restrict search to these domains." },
    exclude_domains: { type: "array", items: { type: "string" }, description: "Exclude these domains." },
    providers: { type: "array", items: { type: "string" }, description: "Optional explicit provider allowlist (e.g. ['jina', 'exa', 'openai_sub', 'serper'])." },
  },
  required: ["query"],
};

const ExtractSearchParamsSchema = {
  type: "object",
  properties: {
    ...WebSearchParamsSchema.properties,
    top_k_pages: { type: "integer", minimum: 0, description: "Number of top-ranked pages to fetch and extract (0 = all returned hits)." },
    rubric: { type: "string", description: "Optional custom usefulness rubric for liquid/d1.2-ultra grading." },
    fields: {
      type: "object",
      description: "Typed liquid/d1.2-ultra extraction fields map (text/number/date with null_threshold, list with items:'text', or estimate).",
      additionalProperties: true,
    },
  },
  required: ["query"],
};

const FetchParamsSchema = {
  type: "object",
  properties: {
    url: { type: "string", description: "Public http(s) URL to fetch via escalating backends (direct -> Jina Reader -> Cloudflare Browser Rendering)." },
    escalation: { type: "array", items: { type: "string", enum: ["direct", "jina", "cloudflare"] } },
    extract_fields: { type: "object", description: "Optional liquid/d1.2-ultra extraction fields to run on the fetched page.", additionalProperties: true },
    max_chars: { type: "integer", minimum: 0, description: "Optional character cap (0 = unlimited)." },
  },
  required: ["url"],
};

const FlightSearchParamsSchema = {
  type: "object",
  properties: {
    departure_id: { type: "string", description: "3-letter IATA airport code(s) or Google kgmid (e.g. 'JFK', 'LAX,BUR')." },
    arrival_id: { type: "string", description: "3-letter IATA airport code(s) or Google kgmid (e.g. 'LHR', 'CDG')." },
    outbound_date: { type: "string", description: "Outbound date in YYYY-MM-DD format." },
    return_date: { type: "string", description: "Return date in YYYY-MM-DD format (omit for one-way)." },
    type: { type: "integer", enum: [1, 2, 3], description: "1 = Round trip, 2 = One way, 3 = Multi-city." },
    travel_class: { type: "integer", enum: [1, 2, 3, 4], description: "1 = Economy, 2 = Premium Economy, 3 = Business (e.g. Delta One), 4 = First." },
    adults: { type: "integer", minimum: 1, description: "Number of adult passengers (default 1)." },
    children: { type: "integer", minimum: 0, description: "Number of child passengers." },
    stops: { type: "integer", enum: [0, 1, 2, 3], description: "0 = Any stops, 1 = Nonstop only, 2 = 1 stop or fewer, 3 = 2 stops or fewer." },
    include_airlines: { type: "string", description: "Comma-separated 2-letter IATA airline codes or alliances (e.g. 'DL', 'DL,AF,KL')." },
    exclude_airlines: { type: "string", description: "Comma-separated 2-letter IATA airline codes to exclude." },
    max_price: { type: "integer", minimum: 0, description: "Maximum ticket price filter." },
    currency: { type: "string", description: "3-letter ISO currency code (default 'USD')." },
    deep_search: { type: "boolean", description: "Enable Google Flights deep search for exact browser-parity results." },
    departure_token: { type: "string", description: "Token from outbound selection to fetch matching return flights." },
    booking_token: { type: "string", description: "Token from selected itinerary to fetch direct booking links and vendor prices." },
    multi_city_json: { type: "string", description: "JSON string of multi-city legs when type=3." },
    extra_params: { type: "object", description: "Optional passthrough SerpApi google_flights parameters.", additionalProperties: true },
    cache_ttl_seconds: { type: "integer", minimum: 0, description: "Cache TTL in seconds (default 900; 0 = bypass cache for live fares)." },
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerUnblockSearch(api: any): void {
  const pluginCfg = extractPluginConfig(api.pluginConfig ?? api.config?.plugins?.entries?.["unblock-search"]?.config);

  if (typeof api.registerWebSearchProvider === "function") {
    api.registerWebSearchProvider({
      id: "unblock",
      label: "Unblock Search (codex-lb)",
      hint: "Centralized multi-provider search + liquid/d1.2-ultra grading via codex-lb",
      requiresCredential: false,
      envVars: ["CODEX_LB_API_KEY"],
      placeholder: "codex-lb API key (optional when apiKeyFile is configured)",
      signupUrl: "https://codex.unblocklabs.ai",
      credentialPath: "plugins.entries.unblock-search.config.apiKey",
      inactiveSecretPaths: [],
      getCredentialValue: () => undefined,
      setCredentialValue: () => {},
      getConfiguredCredentialValue: (config: Record<string, any>) =>
        config?.plugins?.entries?.["unblock-search"]?.config?.apiKey,
      setConfiguredCredentialValue: (config: Record<string, any>, value: unknown) => {
        config.plugins ??= {};
        config.plugins.entries ??= {};
        config.plugins.entries["unblock-search"] ??= {};
        config.plugins.entries["unblock-search"].config ??= {};
        config.plugins.entries["unblock-search"].config.apiKey = value;
      },
      autoDetectOrder: 50,
      createTool: (ctx: Record<string, unknown>) => {
        const mergedCfg = extractPluginConfig(
          (ctx?.config as Record<string, Record<string, Record<string, Record<string, unknown>>>> | undefined)
            ?.plugins?.entries?.["unblock-search"]?.config ?? pluginCfg
        );
        const client = new UnblockSearchClient(mergedCfg);
        return {
          description:
            "Search the web, news, and X/Twitter through the centralized Unblock Search gateway (multi-provider fan-out with automatic failover, calibrated d1.2 grading, and synthesized answer summary).",
          parameters: WebSearchParamsSchema,
          execute: async (args: Record<string, unknown>) => {
            const req: UnblockSearchRequest = {
              query: String(args.query ?? ""),
              mode: (args.mode as UnblockSearchRequest["mode"]) ?? mergedCfg.defaultMode ?? "ranked",
              verticals: Array.isArray(args.verticals) ? args.verticals.map(String) : undefined,
              providers: Array.isArray(args.providers) ? args.providers.map(String) : undefined,
              max_results: typeof args.count === "number" ? args.count : 10,
              freshness: (args.freshness as UnblockSearchRequest["freshness"]) ?? undefined,
              include_domains: Array.isArray(args.include_domains) ? args.include_domains.map(String) : undefined,
              exclude_domains: Array.isArray(args.exclude_domains) ? args.exclude_domains.map(String) : undefined,
            };
            const res = await client.search(req);
            const summaryPrefix = res.answer
              ? `[Synthesized answer${res.sufficiency ? ` (d1.2 sufficiency=${res.sufficiency.probability.toFixed(2)})` : ""}]: ${res.answer}\n---\n`
              : "";
            return {
              kind: "results",
              provider: "unblock",
              query: res.query,
              count: res.results.length,
              tookMs: res.telemetry.took_ms,
              cached: res.telemetry.cache_hit || undefined,
              answer: res.answer ?? undefined,
              sufficiency: res.sufficiency ?? undefined,
              results: res.results.map((hit, idx) => {
                const baseSnippet = hit.grade
                  ? `[d1.2=${hit.grade.score.toFixed(2)} via ${hit.found_by.join("+")}] ${hit.snippet}`
                  : hit.snippet;
                return {
                  title: hit.title,
                  url: hit.url,
                  snippet: idx === 0 && summaryPrefix ? `${summaryPrefix}${baseSnippet}` : baseSnippet,
                  published: hit.published_at ?? undefined,
                  siteName: getSiteName(hit.url),
                };
              }),
            };
          },
        };
      },
    });
  }

  if (typeof api.registerTool === "function") {
    const client = new UnblockSearchClient(pluginCfg);

    api.registerTool({
      name: "unblock_search_extract",
      description:
        "Run multi-provider web, news, or X/Twitter search through the centralized search gateway, grade hits with d1.2, and optionally fetch top pages to extract typed fields or verbatim quotes.",
      parameters: ExtractSearchParamsSchema,
      execute: async (_id: string, args: Record<string, unknown>) => {
        const fields = args.fields && typeof args.fields === "object" ? (args.fields as Record<string, Record<string, unknown>>) : undefined;
        const res = await client.search({
          query: String(args.query ?? ""),
          mode: fields && Object.keys(fields).length > 0 ? "extract" : ((args.mode as UnblockSearchRequest["mode"]) ?? "ranked"),
          verticals: Array.isArray(args.verticals) ? args.verticals.map(String) : undefined,
          providers: Array.isArray(args.providers) ? args.providers.map(String) : undefined,
          max_results: typeof args.count === "number" ? args.count : 10,
          freshness: (args.freshness as UnblockSearchRequest["freshness"]) ?? undefined,
          include_domains: Array.isArray(args.include_domains) ? args.include_domains.map(String) : undefined,
          exclude_domains: Array.isArray(args.exclude_domains) ? args.exclude_domains.map(String) : undefined,
          rerank: {
            enabled: true,
            rubric: typeof args.rubric === "string" ? args.rubric : undefined,
          },
          extract: fields
            ? {
                top_k_pages: typeof args.top_k_pages === "number" ? args.top_k_pages : 3,
                fields,
              }
            : undefined,
        });
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
      },
    });

    api.registerTool({
      name: "unblock_fetch",
      description:
        "Fetch a public URL via codex-lb escalating backends (Direct -> Jina Reader -> Cloudflare Browser Rendering) with optional liquid/d1.2-ultra field extraction.",
      parameters: FetchParamsSchema,
      execute: async (_id: string, args: Record<string, unknown>) => {
        const req: UnblockFetchRequest = {
          url: String(args.url ?? ""),
          escalation: Array.isArray(args.escalation) ? (args.escalation as UnblockFetchRequest["escalation"]) : undefined,
          extract_fields:
            args.extract_fields && typeof args.extract_fields === "object"
              ? (args.extract_fields as Record<string, Record<string, unknown>>)
              : undefined,
          max_chars: typeof args.max_chars === "number" ? args.max_chars : undefined,
        };
        const res = await client.fetchPage(req);
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
      },
    });

    api.registerTool({
      name: "unblock_search_flights",
      description:
        "Search live Google Flights fares, cabin classes (Economy/Premium Economy/Business/Delta One/First), stops, airline filters, booking links, and price_insights via codex-lb SerpApi.",
      parameters: FlightSearchParamsSchema,
      execute: async (_id: string, args: Record<string, unknown>) => {
        const req = args as unknown as UnblockFlightSearchRequest;
        const res = await client.searchFlights(req);
        return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
      },
    });
  }
}
