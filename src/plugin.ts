import type { JsonSchemaObject } from "@unblocklabs/ooda-sdk";
import {
  DEFAULT_BASE_URL,
  UnblockSearchClient,
  type UnblockSearchClientConfig,
  type UnblockSearchRequest,
  type UnblockFetchRequest,
  type UnblockIPhoneSearchRequest,
} from "./client.js";

const VALID_MODES = new Set(["fast", "ranked", "extract"]);

export function extractPluginConfig(raw: unknown): UnblockSearchClientConfig {
  if (!raw || typeof raw !== "object") return {};
  const rec = raw as Record<string, unknown>;
  const ws = rec.webSearch && typeof rec.webSearch === "object" ? (rec.webSearch as Record<string, unknown>) : {};
  const rawMode = rec.defaultMode === null || rec.defaultMode === "" ? undefined : rec.defaultMode;
  if (rawMode !== undefined && (typeof rawMode !== "string" || !VALID_MODES.has(rawMode))) {
    throw new Error(`Invalid unblock-search defaultMode "${String(rawMode)}" (expected "fast", "ranked", or "extract").`);
  }
  return {
    baseUrl: typeof rec.baseUrl === "string" ? rec.baseUrl : typeof ws.baseUrl === "string" ? ws.baseUrl : DEFAULT_BASE_URL,
    apiKey: typeof rec.apiKey === "string" ? rec.apiKey : typeof ws.apiKey === "string" ? ws.apiKey : undefined,
    apiKeyFile: typeof rec.apiKeyFile === "string" && rec.apiKeyFile.trim() ? rec.apiKeyFile.trim() : undefined,
    defaultMode: (rawMode as UnblockSearchClientConfig["defaultMode"]) ?? "ranked",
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

export const WebSearchParamsSchema = {
  type: "object",
  properties: {
    query: { type: "string", description: "Search query string." },
    count: { type: "integer", description: "Number of results to return (0 = all deduplicated hits).", minimum: 0 },
    mode: { type: "string", enum: ["fast", "ranked", "extract"], description: "fast = single engine w/ failover; ranked = multi-provider fan-out + d1.2 grading; extract = ranked + page fetch + d1.2 extraction." },
    verticals: { type: "array", items: { type: "string" }, description: "Search verticals such as ['web'], ['news'], or ['x'] (native X/Twitter search)." },
    freshness: { type: "string", enum: ["day", "week", "month", "year"], description: "Recency filter." },
    include_domains: { type: "array", items: { type: "string" }, description: "Restrict search to these domains." },
    exclude_domains: { type: "array", items: { type: "string" }, description: "Exclude these domains." },
    domain_filter: { type: "array", items: { type: "string" }, description: "OpenClaw-compatible allowlist domains, or '-domain' entries to deny (not mixed)." },
    providers: { type: "array", items: { type: "string" }, description: "Optional explicit provider allowlist (e.g. ['jina', 'exa', 'openai_sub', 'serper'])." },
    cache_ttl_seconds: { type: "integer", minimum: 0, description: "Cache TTL in seconds (0 = bypass cache)." },
  },
  required: ["query"],
} satisfies JsonSchemaObject;

export const ExtractSearchParamsSchema = {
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
} satisfies JsonSchemaObject;

export const FetchParamsSchema = {
  type: "object",
  properties: {
    url: { type: "string", description: "Public http(s) URL to fetch via escalating backends (direct -> Jina Reader -> Cloudflare Browser Rendering)." },
    escalation: { type: "array", items: { type: "string", enum: ["direct", "jina", "cloudflare"] } },
    extract_fields: { type: "object", description: "Optional liquid/d1.2-ultra extraction fields to run on the fetched page.", additionalProperties: true },
    max_chars: { type: "integer", minimum: 0, description: "Optional character cap (0 = unlimited)." },
    cache_ttl_seconds: { type: "integer", minimum: 0, description: "Cache TTL in seconds (0 = bypass cache)." },
  },
  required: ["url"],
} satisfies JsonSchemaObject;

export const FlightSearchParamsSchema = {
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
} satisfies JsonSchemaObject;

export const IPhoneSearchParamsSchema = {
  type: "object",
  properties: {
    job_id: {
      type: "string",
      description: "Optional existing job_id to poll for completion (from an earlier HTTP 202 queued/running response). Omit when starting a new search.",
    },
    app: {
      type: "string",
      enum: ["instagram"],
      description: "Target iOS app on the physical iPhone farm (default 'instagram').",
    },
    task_type: {
      type: "string",
      enum: ["instagram_search", "instagram_profile", "instagram_post"],
      description: "Task type: 'instagram_search' (Meta AI summary + ranked posts/reels), 'instagram_profile' (profile bio/stats/grid), or 'instagram_post'.",
    },
    query: {
      type: "string",
      description: "Search query (for instagram_search) or handle (for instagram_profile). Required when starting a new job.",
    },
    tab: {
      type: "string",
      enum: ["meta_ai", "for_you", "top", "profiles", "audio", "tags"],
      description: "Instagram search tab (default 'meta_ai' for Meta AI summary + For You results).",
    },
    scroll_pages: {
      type: "integer",
      minimum: 0,
      description: "Additional grid pages to scroll and capture (default 1; 0 = top screen only).",
    },
    inspect_top_k: {
      type: "integer",
      minimum: 0,
      description: "Number of top posts/reels to open for full captions, engagement metrics, and canonical links (default 2; 0 = grid + Meta AI summary only).",
    },
    max_results: {
      type: "integer",
      minimum: 0,
      description: "Maximum results to return (0 = unlimited).",
    },
    include_screenshots: {
      type: "boolean",
      description: "Include base64 PNG screenshots from the physical iPhone (default false).",
    },
    wait_seconds: {
      type: "integer",
      minimum: 0,
      description: "Seconds to wait inline for completion before returning status='queued'/'running' with a pollable job_id (default 110; 0 = async enqueue).",
    },
    cache_ttl_seconds: {
      type: "integer",
      minimum: 0,
      description: "Cache TTL in seconds (default 1800; 0 = force fresh physical iPhone run).",
    },
    preferred_worker: {
      type: "string",
      description: "Optional worker_id hint when routing to a specific iPhone worker.",
    },
    rubric: {
      type: "string",
      description: "Optional custom usefulness rubric for liquid/d1.2-ultra grading of returned iPhone results.",
    },
  },
} satisfies JsonSchemaObject;

function searchArgs(args: Record<string, unknown>): UnblockSearchRequest {
  let includeDomains = Array.isArray(args.include_domains) ? args.include_domains.map(String) : undefined;
  let excludeDomains = Array.isArray(args.exclude_domains) ? args.exclude_domains.map(String) : undefined;
  // OpenClaw web_search compatibility: domain_filter supports either allowlist entries or "-domain.com" denylist entries.
  if (Array.isArray(args.domain_filter)) {
    const entries = args.domain_filter.map((v) => String(v).trim()).filter(Boolean);
    const negatives = entries.filter((e) => e.startsWith("-")).map((e) => e.slice(1).trim()).filter(Boolean);
    const positives = entries.filter((e) => !e.startsWith("-"));
    if (negatives.length > 0 && positives.length > 0) {
      throw new Error("domain_filter cannot mix positive allowlist domains and '-' denylist domains");
    }
    if (negatives.length > 0 && !excludeDomains) excludeDomains = negatives;
    else if (positives.length > 0 && !includeDomains) includeDomains = positives;
  }
  return {
    query: String(args.query ?? ""),
    mode: args.mode as UnblockSearchRequest["mode"],
    verticals: Array.isArray(args.verticals) ? args.verticals.map(String) : undefined,
    providers: Array.isArray(args.providers) ? args.providers.map(String) : undefined,
    max_results: typeof args.count === "number" ? args.count : 10,
    freshness: (args.freshness as UnblockSearchRequest["freshness"]) ?? undefined,
    include_domains: includeDomains,
    exclude_domains: excludeDomains,
    cache_ttl_seconds: typeof args.cache_ttl_seconds === "number" ? args.cache_ttl_seconds : undefined,
  };
}

export const webSearch = {
  name: "unblock_search",
  description:
    "Search the web, news, and X/Twitter through the centralized Unblock Search gateway (multi-provider fan-out with automatic failover, calibrated d1.2 grading, and synthesized answer summary).",
  parameters: WebSearchParamsSchema,
  async run(client: UnblockSearchClient, args: Record<string, unknown>, signal?: AbortSignal) {
    const res = await client.search(searchArgs(args), signal);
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

export const searchTools = [
  {
    name: "unblock_search_extract",
    description:
      "Run multi-provider web, news, or X/Twitter search through the centralized search gateway, grade hits with d1.2, and optionally fetch top pages to extract typed fields or verbatim quotes.",
    parameters: ExtractSearchParamsSchema,
    async run(client: UnblockSearchClient, args: Record<string, unknown>, signal?: AbortSignal) {
      const fields = args.fields && typeof args.fields === "object" ? (args.fields as Record<string, Record<string, unknown>>) : undefined;
      const mode = fields && Object.keys(fields).length > 0 ? "extract" : ((args.mode as UnblockSearchRequest["mode"]) ?? "ranked");
      const hasTopK = typeof args.top_k_pages === "number";
      return client.search({
        ...searchArgs(args),
        mode,
        rerank: {
          enabled: true,
          rubric: typeof args.rubric === "string" ? args.rubric : undefined,
        },
        extract:
          fields || mode === "extract"
            ? {
                top_k_pages: hasTopK ? (args.top_k_pages as number) : 3,
                ...(fields ? { fields } : {}),
              }
            : undefined,
      }, signal);
    },
  },
  {
    name: "unblock_fetch",
    description:
      "Fetch a public URL via codex-lb escalating backends (Direct -> Jina Reader -> Cloudflare Browser Rendering) with optional liquid/d1.2-ultra field extraction.",
    parameters: FetchParamsSchema,
    async run(client: UnblockSearchClient, args: Record<string, unknown>, signal?: AbortSignal) {
      const req: UnblockFetchRequest = {
        url: String(args.url ?? ""),
        escalation: Array.isArray(args.escalation) ? (args.escalation as UnblockFetchRequest["escalation"]) : undefined,
        extract_fields:
          args.extract_fields && typeof args.extract_fields === "object"
            ? (args.extract_fields as Record<string, Record<string, unknown>>)
            : undefined,
        max_chars: typeof args.max_chars === "number" ? args.max_chars : undefined,
        cache_ttl_seconds: typeof args.cache_ttl_seconds === "number" ? args.cache_ttl_seconds : undefined,
      };
      return client.fetchPage(req, signal);
    },
  },
  {
    name: "unblock_search_flights",
    description:
      "Search live Google Flights fares, cabin classes (Economy/Premium Economy/Business/Delta One/First), stops, airline filters, booking links, and price_insights via codex-lb SerpApi.",
    parameters: FlightSearchParamsSchema,
    async run(client: UnblockSearchClient, args: Record<string, unknown>, signal?: AbortSignal) {
      return client.searchFlights(args, signal);
    },
  },
  {
    name: "unblock_search_iphone",
    description:
      "Run a read-only native iOS Instagram search (with Meta AI summary, ranked posts/reels, full captions, engagement metrics, and d1.2 grading) or profile lookup via the centralized physical iPhone queue, or poll an existing job_id.",
    parameters: IPhoneSearchParamsSchema,
    async run(client: UnblockSearchClient, args: Record<string, unknown>, signal?: AbortSignal) {
      if (typeof args.job_id === "string" && args.job_id.trim()) {
        return client.getIPhoneSearchJob(args.job_id.trim(), undefined, signal);
      }
      const query = String(args.query ?? "").trim();
      if (!query) {
        throw new Error("unblock_search_iphone requires either 'query' (for a new search) or 'job_id' (to poll an existing job).");
      }
      const req: UnblockIPhoneSearchRequest = {
        app: typeof args.app === "string" ? args.app : "instagram",
        task_type: typeof args.task_type === "string" ? args.task_type : "instagram_search",
        query,
        tab: typeof args.tab === "string" ? args.tab : "meta_ai",
        scroll_pages: typeof args.scroll_pages === "number" ? args.scroll_pages : undefined,
        inspect_top_k: typeof args.inspect_top_k === "number" ? args.inspect_top_k : undefined,
        max_results: typeof args.max_results === "number" ? args.max_results : undefined,
        include_screenshots: typeof args.include_screenshots === "boolean" ? args.include_screenshots : undefined,
        wait_seconds: typeof args.wait_seconds === "number" ? args.wait_seconds : undefined,
        cache_ttl_seconds: typeof args.cache_ttl_seconds === "number" ? args.cache_ttl_seconds : undefined,
        preferred_worker: typeof args.preferred_worker === "string" ? args.preferred_worker : undefined,
        rerank: typeof args.rubric === "string" ? { enabled: true, rubric: args.rubric } : undefined,
      };
      return client.searchIPhone(req, signal);
    },
  },
];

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
          description: webSearch.description,
          parameters: webSearch.parameters,
          execute: (args: Record<string, unknown>, execCtx?: { signal?: AbortSignal }) =>
            webSearch.run(client, args, execCtx?.signal),
        };
      },
    });
  }

  if (typeof api.registerTool === "function") {
    const client = new UnblockSearchClient(pluginCfg);
    for (const { name, description, parameters, run } of searchTools) {
      api.registerTool({
        name, description, parameters,
        execute: async (_id: string, args: Record<string, unknown>, signal?: AbortSignal) => {
          const res = await run(client, args, signal);
          return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
        },
      });
    }
  }
}
