import type { JsonSchemaObject } from "@unblocklabs/ooda-sdk";
import {
  DEFAULT_BASE_URL,
  UnblockSearchClient,
  type FetchBackend,
  type SearchFreshness,
  type SearchMode,
  type UnblockFetchRequest,
  type UnblockFlightSearchRequest,
  type UnblockIPhoneSearchRequest,
  type UnblockSearchClientConfig,
  type UnblockSearchRequest,
} from "./client.js";

export type SearchKind = "web" | "extract" | "flights" | "iphone";
export type ExtractionFieldType = "text" | "number" | "date" | "list" | "estimate";
export type FlightCabin = "economy" | "premium_economy" | "business" | "first";

export interface ExtractionFieldSpec {
  name: string;
  type: ExtractionFieldType;
  instructions?: string;
  null_threshold?: number;
  decimals?: number;
  max?: number;
  unit?: string;
}

export interface UnblockSearchPluginConfig extends UnblockSearchClientConfig {
  enabledKinds: SearchKind[];
}

export const ALL_SEARCH_KINDS: readonly SearchKind[] = ["web", "extract", "flights", "iphone"];
export const DEFAULT_ENABLED_KINDS: readonly SearchKind[] = ["web", "extract", "flights"];

const VALID_MODES = new Set<SearchMode>(["fast", "ranked", "extract"]);
const VALID_KINDS = new Set<SearchKind>(ALL_SEARCH_KINDS);
const VALID_FRESHNESS = new Set<SearchFreshness>(["day", "week", "month", "year"]);
const VALID_BACKENDS = new Set<FetchBackend>(["direct", "jina", "cloudflare"]);
const VALID_FIELD_TYPES = new Set<ExtractionFieldType>(["text", "number", "date", "list", "estimate"]);
const VALID_FIELD_KEYS = new Set(["name", "type", "instructions", "null_threshold", "decimals", "max", "unit"]);
const FORBIDDEN_FIELD_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const VALID_IPHONE_TASK_TYPES = new Set(["instagram_search", "instagram_profile"]);
const VALID_IPHONE_TABS = new Set(["meta_ai", "for_you", "top", "profiles", "audio", "tags"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const FLIGHT_CABIN_MAP: Record<FlightCabin, 1 | 2 | 3 | 4> = {
  economy: 1,
  premium_economy: 2,
  business: 3,
  first: 4,
};
const FLIGHT_STOPS_MAP: Record<number, 1 | 2 | 3> = {
  0: 1,
  1: 2,
  2: 3,
};

const WEB_OPTION_KEYS = [
  "count",
  "mode",
  "verticals",
  "freshness",
  "include_domains",
  "exclude_domains",
  "providers",
  "rubric",
  "fields",
  "top_k_pages",
  "cache_ttl_seconds",
] as const;

const KNOWN_SEARCH_ROOT_KEYS = new Set<string>(["query", "flights", "iphone", ...WEB_OPTION_KEYS]);
const KNOWN_FETCH_KEYS = new Set<string>(["url", "escalation", "fields", "max_chars", "cache_ttl_seconds"]);
const KNOWN_FLIGHT_KEYS = new Set<string>([
  "from",
  "to",
  "depart_date",
  "return_date",
  "cabin",
  "adults",
  "children",
  "max_stops",
  "airlines",
  "exclude_airlines",
  "max_price",
  "currency",
  "deep_search",
  "departure_token",
  "booking_token",
  "multi_city_json",
  "cache_ttl_seconds",
]);
const IPHONE_START_KEYS = [
  "query",
  "task_type",
  "tab",
  "scroll_pages",
  "inspect_top_k",
  "max_results",
  "include_screenshots",
  "wait_seconds",
  "preferred_worker",
  "rubric",
  "cache_ttl_seconds",
] as const;
const KNOWN_IPHONE_KEYS = new Set<string>(["job_id", ...IPHONE_START_KEYS]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function isNonEmptyPresent(value: unknown): boolean {
  if (!isPresent(value)) return false;
  if (typeof value === "string" && value.trim() === "") return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

function isNonEmptyBranchObject(value: unknown): boolean {
  if (!isPresent(value)) return false;
  if (!isPlainObject(value)) return true;
  return Object.values(value).some((v) => isNonEmptyPresent(v));
}

function optionalTrimmedString(value: unknown, label: string): string | undefined {
  if (!isPresent(value)) return undefined;
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function assertIsoDate(value: string, label: string): string {
  if (!ISO_DATE_RE.test(value)) {
    throw new Error(`${label} must be in YYYY-MM-DD format.`);
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new Error(`${label} "${value}" is not a valid calendar date.`);
  }
  return value;
}

function assertNonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be an integer >= 0.`);
  }
  return value;
}

function assertPositiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be an integer >= 1.`);
  }
  return value;
}

function assertOptionalStringArray(value: unknown, label: string): string[] | undefined {
  if (!isPresent(value)) return undefined;
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array of strings.`);
  }
  if (value.length === 0) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`${label} entries must be non-empty strings.`);
    }
    out.push(item.trim());
  }
  return out;
}

function assertNoUnknownKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>, context: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw new Error(`Unknown ${context} parameter(s): ${unknown.join(", ")}.`);
  }
}

export function extractPluginConfig(raw: unknown): UnblockSearchPluginConfig {
  if (!raw || typeof raw !== "object") {
    return {
      baseUrl: DEFAULT_BASE_URL,
      defaultMode: "ranked",
      enabledKinds: [...DEFAULT_ENABLED_KINDS],
    };
  }
  const rec = raw as Record<string, unknown>;
  const ws = isPlainObject(rec.webSearch) ? rec.webSearch : {};

  let enabledKinds: SearchKind[];
  if (rec.enabledKinds === undefined || rec.enabledKinds === null) {
    enabledKinds = [...DEFAULT_ENABLED_KINDS];
  } else {
    if (!Array.isArray(rec.enabledKinds)) {
      throw new Error(`Invalid unblock-search enabledKinds (expected array of "web", "extract", "flights", "iphone").`);
    }
    const seen = new Set<SearchKind>();
    for (const item of rec.enabledKinds) {
      if (typeof item !== "string" || !VALID_KINDS.has(item as SearchKind)) {
        throw new Error(`Invalid unblock-search enabledKinds entry "${String(item)}" (expected "web", "extract", "flights", or "iphone").`);
      }
      seen.add(item as SearchKind);
    }
    if (seen.size === 0) {
      throw new Error(`Invalid unblock-search enabledKinds: must enable at least one kind.`);
    }
    enabledKinds = [...seen];
  }

  const rawMode = rec.defaultMode === null || rec.defaultMode === "" ? undefined : rec.defaultMode;
  if (rawMode !== undefined && (typeof rawMode !== "string" || !VALID_MODES.has(rawMode as SearchMode))) {
    throw new Error(`Invalid unblock-search defaultMode "${String(rawMode)}" (expected "fast", "ranked", or "extract").`);
  }
  const defaultMode: SearchMode = (rawMode as SearchMode | undefined) ?? "ranked";
  if (defaultMode === "extract" && !enabledKinds.includes("extract")) {
    throw new Error(`Invalid unblock-search config: defaultMode "extract" requires "extract" in enabledKinds.`);
  }

  const timeoutMs = isPresent(rec.timeoutMs) ? assertNonNegativeInteger(rec.timeoutMs, "unblock-search: timeoutMs") : undefined;
  const cacheTtlSeconds =
    isPresent(rec.cacheTtlSeconds) ? assertNonNegativeInteger(rec.cacheTtlSeconds, "unblock-search: cacheTtlSeconds") : undefined;

  return {
    baseUrl: typeof rec.baseUrl === "string" ? rec.baseUrl : typeof ws.baseUrl === "string" ? ws.baseUrl : DEFAULT_BASE_URL,
    apiKey: typeof rec.apiKey === "string" ? rec.apiKey : typeof ws.apiKey === "string" ? ws.apiKey : undefined,
    apiKeyFile: typeof rec.apiKeyFile === "string" && rec.apiKeyFile.trim() ? rec.apiKeyFile.trim() : undefined,
    defaultMode,
    defaultVerticals: Array.isArray(rec.defaultVerticals) ? rec.defaultVerticals.map(String) : undefined,
    defaultProviders: Array.isArray(rec.defaultProviders) ? rec.defaultProviders.map(String) : undefined,
    timeoutMs,
    cacheTtlSeconds,
    enabledKinds,
  };
}

function getSiteName(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return undefined;
  }
}

export const ExtractionFieldSchema = {
  type: "object",
  additionalProperties: false,
  required: ["name", "type"],
  properties: {
    name: { type: "string", description: "Output field key." },
    type: { type: "string", enum: ["text", "number", "date", "list", "estimate"] },
    instructions: { type: "string", description: "What to extract." },
    null_threshold: { type: "number", description: "Null confidence cutoff (0-1)." },
    decimals: { type: "integer", description: "Decimal places (>= 0)." },
    max: { type: "integer", description: "Max list items (>= 1)." },
    unit: { type: "string", description: "Unit for number/estimate." },
  },
} satisfies JsonSchemaObject;

export const FlightsBranchSchema = {
  type: "object",
  additionalProperties: false,
  description: "Live Google Flights search (exclusive with query/iphone).",
  properties: {
    from: { type: "string", description: "Origin IATA code(s) or kgmid (e.g. 'JFK')." },
    to: { type: "string", description: "Destination IATA code(s) or kgmid (e.g. 'LHR')." },
    depart_date: { type: "string", description: "Outbound YYYY-MM-DD." },
    return_date: { type: "string", description: "Return YYYY-MM-DD (omit for one-way)." },
    cabin: { type: "string", enum: ["economy", "premium_economy", "business", "first"] },
    adults: { type: "integer", description: "Adults (>= 1, default 1)." },
    children: { type: "integer", description: "Children (>= 0)." },
    max_stops: { type: "integer", enum: [0, 1, 2], description: "0=nonstop, 1=<=1 stop, 2=<=2 stops (omit=any)." },
    airlines: { type: "array", items: { type: "string" }, description: "Included IATA codes/alliances." },
    exclude_airlines: { type: "array", items: { type: "string" }, description: "Excluded IATA codes." },
    max_price: { type: "integer", description: "Max price (>= 0)." },
    currency: { type: "string", description: "3-letter ISO currency (default 'USD')." },
    deep_search: { type: "boolean", description: "Browser-parity search." },
    departure_token: { type: "string", description: "Outbound token for return options." },
    booking_token: { type: "string", description: "Itinerary token for booking links." },
    multi_city_json: { type: "string", description: "Multi-city legs JSON." },
    cache_ttl_seconds: { type: "integer", description: "Cache TTL seconds (0=bypass)." },
  },
} satisfies JsonSchemaObject;

export const IPhoneBranchSchema = {
  type: "object",
  additionalProperties: false,
  description: "Native iOS Instagram search/profile or job_id poll (exclusive with query/flights).",
  properties: {
    query: { type: "string", description: "Search query or handle (exclusive with job_id)." },
    job_id: { type: "string", description: "Poll existing job via GET (exclusive with start params)." },
    task_type: { type: "string", enum: ["instagram_search", "instagram_profile"] },
    tab: { type: "string", enum: ["meta_ai", "for_you", "top", "profiles", "audio", "tags"] },
    scroll_pages: { type: "integer", description: "Grid pages to scroll (server default 2; >= 0)." },
    inspect_top_k: { type: "integer", description: "Top posts/reels to open (server default 3; >= 0)." },
    max_results: { type: "integer", description: "Max results (0=unlimited)." },
    include_screenshots: { type: "boolean" },
    wait_seconds: { type: "integer", description: "Inline wait seconds (default 110; 0=async)." },
    preferred_worker: { type: "string" },
    rubric: { type: "string", description: "Custom d1.2 grading rubric." },
    cache_ttl_seconds: { type: "integer", description: "Cache TTL seconds (default 1800; 0=fresh)." },
  },
} satisfies JsonSchemaObject;

export function buildSearchParamsSchema(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): JsonSchemaObject {
  const webEnabled = enabledKinds.includes("web");
  const extractEnabled = enabledKinds.includes("extract");
  const flightsEnabled = enabledKinds.includes("flights");
  const iphoneEnabled = enabledKinds.includes("iphone");

  const properties: Record<string, JsonSchemaObject> = {};
  if (webEnabled) {
    properties.query = { type: "string", description: "Web/news/X search query." };
    properties.count = { type: "integer", description: "Max results (default 10; 0=all)." };
    properties.mode = {
      type: "string",
      enum: extractEnabled ? ["fast", "ranked", "extract"] : ["fast", "ranked"],
      description: extractEnabled
        ? "fast, ranked (default), or extract (auto-inferred with fields/top_k_pages)."
        : "fast (single engine w/ failover) or ranked (multi-provider + d1.2 grading).",
    };
    properties.verticals = { type: "array", items: { type: "string" }, description: "Verticals: ['web'], ['news'], or ['x']." };
    properties.freshness = { type: "string", enum: ["day", "week", "month", "year"] };
    properties.include_domains = { type: "array", items: { type: "string" } };
    properties.exclude_domains = { type: "array", items: { type: "string" } };
    properties.providers = { type: "array", items: { type: "string" } };
    properties.rubric = { type: "string", description: "Custom d1.2 grading rubric." };
    if (extractEnabled) {
      properties.fields = {
        type: "array",
        items: ExtractionFieldSchema,
        description: "Typed d1.2 extraction fields (implies mode='extract').",
      };
      properties.top_k_pages = { type: "integer", description: "Pages to fetch/extract (default 3; 0=all; implies mode='extract')." };
    }
    properties.cache_ttl_seconds = { type: "integer", description: "Cache TTL seconds (default 900; 0=bypass)." };
  }
  if (flightsEnabled) {
    properties.flights = FlightsBranchSchema;
  }
  if (iphoneEnabled) {
    properties.iphone = IPhoneBranchSchema;
  }

  return {
    type: "object",
    additionalProperties: false,
    properties,
  };
}

export function buildSearchOutputSchema(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): JsonSchemaObject {
  const kinds: string[] = [];
  if (enabledKinds.includes("web")) kinds.push("web");
  if (enabledKinds.includes("flights")) kinds.push("flights");
  if (enabledKinds.includes("iphone")) kinds.push("iphone");

  const properties: Record<string, JsonSchemaObject> = {
    kind: kinds.length > 0 ? { type: "string", enum: kinds } : { type: "string" },
    telemetry: { type: "object", additionalProperties: true },
  };
  if (enabledKinds.includes("web") || enabledKinds.includes("iphone")) {
    properties.query = { type: "string" };
    properties.sufficiency = {
      type: ["object", "null"],
      properties: { sufficient: { type: "boolean" }, probability: { type: "number" } },
      additionalProperties: true,
    };
    properties.results = {
      type: "array",
      items: {
        type: "object",
        properties: {
          url: { type: ["string", "null"] },
          title: { type: ["string", "null"] },
          snippet: { type: ["string", "null"] },
          published_at: { type: ["string", "null"] },
          found_by: { type: "array", items: { type: "string" } },
          grade: { type: ["object", "null"], additionalProperties: true },
          ...(enabledKinds.includes("extract") ? { extraction: { type: ["object", "null"], additionalProperties: true } } : {}),
        },
        additionalProperties: true,
      },
    };
  }
  if (enabledKinds.includes("web")) {
    properties.mode = { type: "string" };
    properties.answer = { type: ["string", "null"] };
  }
  if (enabledKinds.includes("flights")) {
    properties.best_flights = { type: "array", items: { type: "object", additionalProperties: true } };
    properties.other_flights = { type: "array", items: { type: "object", additionalProperties: true } };
    properties.booking_options = { type: "array", items: { type: "object", additionalProperties: true } };
    properties.price_insights = { type: ["object", "null"], additionalProperties: true };
  }
  if (enabledKinds.includes("iphone")) {
    properties.job_id = { type: "string" };
    properties.status = { type: "string" };
    properties.meta_ai_summary = { type: ["string", "null"] };
    properties.profile = { type: ["object", "null"], additionalProperties: true };
    properties.error = { type: ["string", "null"] };
  }
  return {
    type: "object",
    required: ["kind", "telemetry"],
    properties,
    additionalProperties: true,
  };
}

export function buildFetchParamsSchema(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): JsonSchemaObject {
  const extractEnabled = enabledKinds.includes("extract");
  const properties: Record<string, JsonSchemaObject> = {
    url: { type: "string", description: "Public http(s) URL to fetch (direct -> jina -> cloudflare)." },
    escalation: { type: "array", items: { type: "string", enum: ["direct", "jina", "cloudflare"] } },
    ...(extractEnabled
      ? {
          fields: {
            type: "array",
            items: ExtractionFieldSchema,
            description: "Typed d1.2 extraction fields to extract from the page.",
          },
        }
      : {}),
    max_chars: { type: "integer", description: "Max markdown chars (0=unlimited)." },
    cache_ttl_seconds: { type: "integer", description: "Cache TTL seconds (default 900; 0=bypass)." },
  };
  return {
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties,
  };
}

export const FetchOutputSchema = {
  type: "object",
  required: ["url", "final_url", "fetch_backend", "markdown", "cache_hit", "took_ms"],
  properties: {
    url: { type: "string" },
    final_url: { type: "string" },
    fetch_backend: { type: "string" },
    markdown: { type: "string" },
    extracted: { type: ["object", "null"], additionalProperties: true },
    cache_hit: { type: "boolean" },
    took_ms: { type: "number" },
    attempts: { type: "array", items: { type: "object", additionalProperties: true } },
  },
  additionalProperties: true,
} satisfies JsonSchemaObject;

export function buildSearchDescription(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): string {
  const parts: string[] = [];
  if (enabledKinds.includes("web")) {
    parts.push(
      enabledKinds.includes("extract")
        ? "web/news/X search with d1.2 grading and optional structured extraction (query)"
        : "web/news/X search with d1.2 grading (query)",
    );
  }
  if (enabledKinds.includes("flights")) parts.push("live Google Flights (flights)");
  if (enabledKinds.includes("iphone")) parts.push("native iOS Instagram search/profile (iphone)");
  const branches = parts.length > 0 ? parts.join(", ") : "configured backends";
  const exclusive = parts.length > 1 ? " Pass exactly one branch per call." : "";
  return `Search via centralized Unblock Search gateway: ${branches}.${exclusive}`;
}

export function buildFetchDescription(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): string {
  return enabledKinds.includes("extract")
    ? "Fetch a public URL via escalating backends (direct -> jina -> cloudflare) with optional d1.2 field extraction."
    : "Fetch a public URL via escalating backends (direct -> jina -> cloudflare).";
}

export function translateExtractionFields(raw: unknown): Record<string, Record<string, unknown>> | undefined {
  if (!isPresent(raw)) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error("fields must be an array of { name, type, ... } objects.");
  }
  if (raw.length === 0) return undefined;
  const dict: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      throw new Error(`fields[${i}] must be an object with 'name' and 'type'.`);
    }
    assertNoUnknownKeys(entry, VALID_FIELD_KEYS, `fields[${i}]`);
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (!name) {
      throw new Error(`fields[${i}].name must be a non-empty string.`);
    }
    if (FORBIDDEN_FIELD_NAMES.has(name)) {
      throw new Error(`Extraction field name "${name}" is not allowed.`);
    }
    if (Object.prototype.hasOwnProperty.call(dict, name)) {
      throw new Error(`Duplicate extraction field name "${name}".`);
    }
    const type = entry.type;
    if (typeof type !== "string" || !VALID_FIELD_TYPES.has(type as ExtractionFieldType)) {
      throw new Error(`fields[${i}].type must be one of "text", "number", "date", "list", or "estimate".`);
    }
    const spec: Record<string, unknown> = { type };
    if (type === "list") {
      spec.items = "text";
    }
    const instructions = optionalTrimmedString(entry.instructions, `fields[${i}].instructions`);
    if (instructions) spec.instructions = instructions;
    if (isPresent(entry.null_threshold)) {
      if (typeof entry.null_threshold !== "number" || !Number.isFinite(entry.null_threshold) || entry.null_threshold < 0 || entry.null_threshold > 1) {
        throw new Error(`fields[${i}].null_threshold must be a number between 0 and 1.`);
      }
      spec.null_threshold = entry.null_threshold;
    }
    if (isPresent(entry.decimals)) {
      spec.decimals = assertNonNegativeInteger(entry.decimals, `fields[${i}].decimals`);
    }
    if (isPresent(entry.max)) {
      spec.max = assertPositiveInteger(entry.max, `fields[${i}].max`);
    }
    const unit = optionalTrimmedString(entry.unit, `fields[${i}].unit`);
    if (unit) spec.unit = unit;
    dict[name] = spec;
  }
  return dict;
}

function translateFlightsArgs(raw: unknown): UnblockFlightSearchRequest {
  if (!isPlainObject(raw)) {
    throw new Error("flights must be an object.");
  }
  assertNoUnknownKeys(raw, KNOWN_FLIGHT_KEYS, "flights");

  const req: UnblockFlightSearchRequest = {};
  const from = optionalTrimmedString(raw.from, "flights.from");
  if (from) req.departure_id = from;
  const to = optionalTrimmedString(raw.to, "flights.to");
  if (to) req.arrival_id = to;
  const departDate = optionalTrimmedString(raw.depart_date, "flights.depart_date");
  if (departDate) req.outbound_date = assertIsoDate(departDate, "flights.depart_date");
  const returnDate = optionalTrimmedString(raw.return_date, "flights.return_date");
  if (returnDate) req.return_date = assertIsoDate(returnDate, "flights.return_date");

  const cabin = optionalTrimmedString(raw.cabin, "flights.cabin");
  if (cabin) {
    if (!(cabin in FLIGHT_CABIN_MAP)) {
      throw new Error(`flights.cabin must be one of "economy", "premium_economy", "business", or "first".`);
    }
    req.travel_class = FLIGHT_CABIN_MAP[cabin as FlightCabin];
  }
  if (isPresent(raw.adults)) {
    req.adults = assertPositiveInteger(raw.adults, "flights.adults");
  }
  if (isPresent(raw.children)) {
    req.children = assertNonNegativeInteger(raw.children, "flights.children");
  }
  if (isPresent(raw.max_stops)) {
    if (typeof raw.max_stops !== "number" || !Number.isInteger(raw.max_stops) || !(raw.max_stops in FLIGHT_STOPS_MAP)) {
      throw new Error("flights.max_stops must be 0 (nonstop), 1 (<=1 stop), or 2 (<=2 stops).");
    }
    req.stops = FLIGHT_STOPS_MAP[raw.max_stops];
  }
  const airlines = assertOptionalStringArray(raw.airlines, "flights.airlines");
  if (airlines) req.include_airlines = airlines.join(",");
  const excludeAirlines = assertOptionalStringArray(raw.exclude_airlines, "flights.exclude_airlines");
  if (excludeAirlines) req.exclude_airlines = excludeAirlines.join(",");
  if (isPresent(raw.max_price)) {
    req.max_price = assertNonNegativeInteger(raw.max_price, "flights.max_price");
  }
  const currency = optionalTrimmedString(raw.currency, "flights.currency");
  if (currency) req.currency = currency;
  if (isPresent(raw.deep_search)) {
    if (typeof raw.deep_search !== "boolean") throw new Error("flights.deep_search must be a boolean.");
    req.deep_search = raw.deep_search;
  }
  const departureToken = optionalTrimmedString(raw.departure_token, "flights.departure_token");
  if (departureToken) req.departure_token = departureToken;
  const bookingToken = optionalTrimmedString(raw.booking_token, "flights.booking_token");
  if (bookingToken) req.booking_token = bookingToken;
  const multiCityJson = optionalTrimmedString(raw.multi_city_json, "flights.multi_city_json");
  if (multiCityJson) req.multi_city_json = multiCityJson;
  if (isPresent(raw.cache_ttl_seconds)) {
    req.cache_ttl_seconds = assertNonNegativeInteger(raw.cache_ttl_seconds, "flights.cache_ttl_seconds");
  }

  if (req.departure_token && req.booking_token) {
    throw new Error("flights.departure_token and flights.booking_token cannot be combined in the same call.");
  }
  if (req.outbound_date && req.return_date && req.return_date < req.outbound_date) {
    throw new Error(`flights.return_date (${req.return_date}) must be on or after flights.depart_date (${req.outbound_date}).`);
  }

  const hasRoute = Boolean(req.departure_id && req.arrival_id);
  const hasMultiCity = Boolean(req.multi_city_json);
  const hasToken = Boolean(req.departure_token || req.booking_token);
  if (!hasRoute && !hasMultiCity && !hasToken) {
    throw new Error("flights requires route parameters ('from', 'to', 'depart_date'), 'multi_city_json', 'departure_token', or 'booking_token'.");
  }
  if (hasRoute && !hasMultiCity && !hasToken && !req.outbound_date) {
    throw new Error("flights.depart_date (YYYY-MM-DD) is required when starting a route search.");
  }

  if (hasMultiCity) {
    req.type = 3;
  } else if (req.return_date) {
    req.type = 1;
  } else if (hasRoute && !req.departure_token) {
    req.type = 2;
  }

  return req;
}

function translateIPhoneArgs(raw: unknown): { pollJobId: string } | { startReq: UnblockIPhoneSearchRequest } {
  if (!isPlainObject(raw)) {
    throw new Error("iphone must be an object.");
  }
  assertNoUnknownKeys(raw, KNOWN_IPHONE_KEYS, "iphone");

  const pollJobId = optionalTrimmedString(raw.job_id, "iphone.job_id");
  const presentStartKeys = IPHONE_START_KEYS.filter((k) => {
    const val = raw[k];
    if (!isNonEmptyPresent(val)) return false;
    if (k === "include_screenshots" && val === false) return false;
    return true;
  });

  if (pollJobId) {
    if (presentStartKeys.length > 0) {
      throw new Error(
        `iphone.job_id cannot be combined with start parameter(s): ${presentStartKeys.join(", ")}. Pass only { job_id } to poll.`,
      );
    }
    return { pollJobId };
  }

  const query = optionalTrimmedString(raw.query, "iphone.query");
  if (!query) {
    throw new Error("iphone requires either 'query' (to start a new search) or 'job_id' (to poll an existing job).");
  }

  let taskType: "instagram_search" | "instagram_profile" = "instagram_search";
  const rawTaskType = optionalTrimmedString(raw.task_type, "iphone.task_type");
  if (rawTaskType) {
    if (!VALID_IPHONE_TASK_TYPES.has(rawTaskType)) {
      throw new Error(`iphone.task_type must be "instagram_search" or "instagram_profile".`);
    }
    taskType = rawTaskType as "instagram_search" | "instagram_profile";
  }

  let tab = "meta_ai";
  const rawTab = optionalTrimmedString(raw.tab, "iphone.tab");
  if (rawTab) {
    if (!VALID_IPHONE_TABS.has(rawTab)) {
      throw new Error(`iphone.tab must be one of "meta_ai", "for_you", "top", "profiles", "audio", or "tags".`);
    }
    tab = rawTab;
  }

  const req: UnblockIPhoneSearchRequest = {
    app: "instagram",
    task_type: taskType,
    query,
    tab,
  };
  if (isPresent(raw.scroll_pages)) req.scroll_pages = assertNonNegativeInteger(raw.scroll_pages, "iphone.scroll_pages");
  if (isPresent(raw.inspect_top_k)) req.inspect_top_k = assertNonNegativeInteger(raw.inspect_top_k, "iphone.inspect_top_k");
  if (isPresent(raw.max_results)) req.max_results = assertNonNegativeInteger(raw.max_results, "iphone.max_results");
  if (isPresent(raw.include_screenshots)) {
    if (typeof raw.include_screenshots !== "boolean") throw new Error("iphone.include_screenshots must be a boolean.");
    req.include_screenshots = raw.include_screenshots;
  }
  if (isPresent(raw.wait_seconds)) req.wait_seconds = assertNonNegativeInteger(raw.wait_seconds, "iphone.wait_seconds");
  if (isPresent(raw.cache_ttl_seconds)) {
    req.cache_ttl_seconds = assertNonNegativeInteger(raw.cache_ttl_seconds, "iphone.cache_ttl_seconds");
  }
  const preferredWorker = optionalTrimmedString(raw.preferred_worker, "iphone.preferred_worker");
  if (preferredWorker) req.preferred_worker = preferredWorker;
  const rubric = optionalTrimmedString(raw.rubric, "iphone.rubric");
  if (rubric) {
    req.rerank = { enabled: true, rubric };
  }
  return { startReq: req };
}

export async function runUnifiedSearch(
  client: UnblockSearchClient,
  cfg: Pick<UnblockSearchPluginConfig, "enabledKinds" | "defaultMode">,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!isPlainObject(args)) {
    throw new Error("unblock_search arguments must be an object.");
  }
  if ("domain_filter" in args) {
    throw new Error(`Parameter "domain_filter" is only supported by OpenClaw's web_search provider; use "include_domains" or "exclude_domains" on unblock_search.`);
  }
  assertNoUnknownKeys(args, KNOWN_SEARCH_ROOT_KEYS, "unblock_search");

  const hasQuery = isNonEmptyPresent(args.query);
  const hasFlights = isNonEmptyBranchObject(args.flights);
  const hasIPhone = isNonEmptyBranchObject(args.iphone);
  const activeBranches = [
    ...(hasQuery ? ["query"] : []),
    ...(hasFlights ? ["flights"] : []),
    ...(hasIPhone ? ["iphone"] : []),
  ];

  // Standalone empty branch objects (e.g. { flights: {} } or { iphone: {} }) still route to their branch validator.
  let selectedBranch: "query" | "flights" | "iphone";
  if (activeBranches.length === 1) {
    selectedBranch = activeBranches[0] as "query" | "flights" | "iphone";
  } else if (activeBranches.length > 1) {
    throw new Error(`unblock_search requires exactly one of 'query', 'flights', or 'iphone' (received: ${activeBranches.join(", ")}).`);
  } else if (isPresent(args.flights) && !isPresent(args.iphone)) {
    selectedBranch = "flights";
  } else if (isPresent(args.iphone) && !isPresent(args.flights)) {
    selectedBranch = "iphone";
  } else {
    const allowed: string[] = [];
    if (cfg.enabledKinds.includes("web")) allowed.push("'query'");
    if (cfg.enabledKinds.includes("flights")) allowed.push("'flights'");
    if (cfg.enabledKinds.includes("iphone")) allowed.push("'iphone'");
    throw new Error(`unblock_search requires exactly one of ${allowed.join(", ") || "'query', 'flights', or 'iphone'"}.`);
  }

  const strayWebKeys = WEB_OPTION_KEYS.filter((k) => isNonEmptyPresent(args[k]));

  if (selectedBranch === "flights") {
    if (!cfg.enabledKinds.includes("flights")) {
      throw new Error(`"flights" search is disabled in unblock-search enabledKinds.`);
    }
    if (strayWebKeys.length > 0) {
      throw new Error(`Top-level web option(s) (${strayWebKeys.join(", ")}) cannot be combined with 'flights'; pass flight options inside 'flights'.`);
    }
    const flightReq = translateFlightsArgs(args.flights);
    const res = await client.searchFlights(flightReq, signal);
    return { ...res, kind: "flights" };
  }

  if (selectedBranch === "iphone") {
    if (!cfg.enabledKinds.includes("iphone")) {
      throw new Error(`"iphone" search is disabled in unblock-search enabledKinds (add "iphone" to enabledKinds to opt in).`);
    }
    if (strayWebKeys.length > 0) {
      throw new Error(`Top-level web option(s) (${strayWebKeys.join(", ")}) cannot be combined with 'iphone'; pass iPhone options inside 'iphone'.`);
    }
    const parsed = translateIPhoneArgs(args.iphone);
    const res =
      "pollJobId" in parsed
        ? await client.getIPhoneSearchJob(parsed.pollJobId, undefined, signal)
        : await client.searchIPhone(parsed.startReq, signal);
    return { ...res, kind: "iphone" };
  }

  // Web / news / X + optional extraction
  if (!cfg.enabledKinds.includes("web")) {
    throw new Error(`"web" search is disabled in unblock-search enabledKinds.`);
  }
  const query = optionalTrimmedString(args.query, "unblock_search.query");
  if (!query) {
    throw new Error("unblock_search 'query' must be a non-empty string.");
  }

  const hasFields = isNonEmptyPresent(args.fields);
  const hasTopK = isPresent(args.top_k_pages);
  const hasExtractArgs = hasFields || hasTopK;

  let explicitMode: SearchMode | undefined;
  const rawMode = optionalTrimmedString(args.mode, "mode");
  if (rawMode) {
    if (!VALID_MODES.has(rawMode as SearchMode)) {
      throw new Error(`Invalid mode "${rawMode}" (expected "fast", "ranked", or "extract").`);
    }
    explicitMode = rawMode as SearchMode;
  }

  if (hasExtractArgs && !cfg.enabledKinds.includes("extract")) {
    throw new Error(`"extract" is disabled in unblock-search enabledKinds.`);
  }
  if (explicitMode === "extract" && !cfg.enabledKinds.includes("extract")) {
    throw new Error(`"extract" mode is disabled in unblock-search enabledKinds.`);
  }
  if (hasExtractArgs && explicitMode !== undefined && explicitMode !== "extract") {
    throw new Error(`Conflicting mode "${explicitMode}": omit 'mode' or set mode="extract" when passing 'fields' or 'top_k_pages'.`);
  }

  const translatedFields = translateExtractionFields(args.fields);
  const topKPages = hasTopK ? assertNonNegativeInteger(args.top_k_pages, "top_k_pages") : undefined;
  const resolvedMode: SearchMode = hasExtractArgs ? "extract" : (explicitMode ?? cfg.defaultMode ?? "ranked");

  let freshness: SearchFreshness | undefined;
  const rawFreshness = optionalTrimmedString(args.freshness, "freshness");
  if (rawFreshness) {
    if (!VALID_FRESHNESS.has(rawFreshness as SearchFreshness)) {
      throw new Error(`Invalid freshness "${rawFreshness}" (expected "day", "week", "month", or "year").`);
    }
    freshness = rawFreshness as SearchFreshness;
  }

  const count = isPresent(args.count) ? assertNonNegativeInteger(args.count, "count") : 10;
  const cacheTtlSeconds =
    isPresent(args.cache_ttl_seconds) ? assertNonNegativeInteger(args.cache_ttl_seconds, "cache_ttl_seconds") : undefined;
  const verticals = assertOptionalStringArray(args.verticals, "verticals");
  const providers = assertOptionalStringArray(args.providers, "providers");
  const includeDomains = assertOptionalStringArray(args.include_domains, "include_domains");
  const excludeDomains = assertOptionalStringArray(args.exclude_domains, "exclude_domains");
  const rubric = optionalTrimmedString(args.rubric, "rubric");

  const req: UnblockSearchRequest = {
    query,
    mode: resolvedMode,
    max_results: count,
    ...(verticals ? { verticals } : {}),
    ...(providers ? { providers } : {}),
    ...(freshness ? { freshness } : {}),
    ...(includeDomains ? { include_domains: includeDomains } : {}),
    ...(excludeDomains ? { exclude_domains: excludeDomains } : {}),
    ...(cacheTtlSeconds !== undefined ? { cache_ttl_seconds: cacheTtlSeconds } : {}),
    ...(rubric || resolvedMode === "extract"
      ? {
          rerank: {
            enabled: true,
            ...(rubric ? { rubric } : {}),
          },
        }
      : {}),
    ...(resolvedMode === "extract"
      ? {
          extract: {
            top_k_pages: topKPages !== undefined ? topKPages : 3,
            ...(translatedFields ? { fields: translatedFields } : {}),
          },
        }
      : {}),
  };

  const res = await client.search(req, signal);
  return { ...res, kind: "web" };
}

export async function runUnifiedFetch(
  client: UnblockSearchClient,
  cfg: Pick<UnblockSearchPluginConfig, "enabledKinds">,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!isPlainObject(args)) {
    throw new Error("unblock_fetch arguments must be an object.");
  }
  if ("extract_fields" in args) {
    throw new Error(`Parameter "extract_fields" was replaced by typed array "fields" ([{ name, type, ... }]).`);
  }
  assertNoUnknownKeys(args, KNOWN_FETCH_KEYS, "unblock_fetch");

  const url = optionalTrimmedString(args.url, "unblock_fetch.url");
  if (!url) {
    throw new Error("unblock_fetch requires a non-empty 'url'.");
  }

  if (isNonEmptyPresent(args.fields) && !cfg.enabledKinds.includes("extract")) {
    throw new Error(`"extract" is disabled in unblock-search enabledKinds.`);
  }
  const extractFields = translateExtractionFields(args.fields);

  let escalation: FetchBackend[] | undefined;
  if (isPresent(args.escalation)) {
    if (!Array.isArray(args.escalation)) {
      throw new Error(`escalation must be an array of "direct", "jina", or "cloudflare".`);
    }
    if (args.escalation.length > 0) {
      escalation = args.escalation.map((item) => {
        if (typeof item !== "string" || !VALID_BACKENDS.has(item as FetchBackend)) {
          throw new Error(`Invalid escalation backend "${String(item)}" (expected "direct", "jina", or "cloudflare").`);
        }
        return item as FetchBackend;
      });
    }
  }

  const maxChars = isPresent(args.max_chars) ? assertNonNegativeInteger(args.max_chars, "max_chars") : undefined;
  const cacheTtlSeconds =
    isPresent(args.cache_ttl_seconds) ? assertNonNegativeInteger(args.cache_ttl_seconds, "cache_ttl_seconds") : undefined;

  const req: UnblockFetchRequest = {
    url,
    ...(escalation ? { escalation } : {}),
    ...(extractFields ? { extract_fields: extractFields } : {}),
    ...(maxChars !== undefined ? { max_chars: maxChars } : {}),
    ...(cacheTtlSeconds !== undefined ? { cache_ttl_seconds: cacheTtlSeconds } : {}),
  };

  const res = await client.fetchPage(req, signal);
  return { ...res };
}

export interface UnifiedToolSpec {
  name: "unblock_search" | "unblock_fetch";
  description: string;
  parameters: JsonSchemaObject;
  outputSchema: JsonSchemaObject;
  run(
    client: UnblockSearchClient,
    cfg: Pick<UnblockSearchPluginConfig, "enabledKinds" | "defaultMode">,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>>;
}

export function buildUnifiedTools(enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS): UnifiedToolSpec[] {
  const tools: UnifiedToolSpec[] = [];
  const hasSearchKind =
    enabledKinds.includes("web") || enabledKinds.includes("flights") || enabledKinds.includes("iphone");
  if (hasSearchKind) {
    tools.push({
      name: "unblock_search",
      description: buildSearchDescription(enabledKinds),
      parameters: buildSearchParamsSchema(enabledKinds),
      outputSchema: buildSearchOutputSchema(enabledKinds),
      run: runUnifiedSearch,
    });
  }
  tools.push({
    name: "unblock_fetch",
    description: buildFetchDescription(enabledKinds),
    parameters: buildFetchParamsSchema(enabledKinds),
    outputSchema: FetchOutputSchema,
    run: (client, cfg, args, signal) => runUnifiedFetch(client, cfg, args, signal),
  });
  return tools;
}

// Thin web-only compatibility schema & adapter for OpenClaw's core `web_search` provider slot.
export function buildOpenClawWebSearchParamsSchema(
  enabledKinds: readonly SearchKind[] = DEFAULT_ENABLED_KINDS,
): JsonSchemaObject {
  const extractEnabled = enabledKinds.includes("extract");
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      query: { type: "string", description: "Search query string." },
      count: { type: "integer", description: "Max results (default 10; 0 = all)." },
      mode: {
        type: "string",
        enum: extractEnabled ? ["fast", "ranked", "extract"] : ["fast", "ranked"],
        description: "Search mode.",
      },
      verticals: { type: "array", items: { type: "string" }, description: "Search verticals (['web'], ['news'], ['x'])." },
      freshness: { type: "string", enum: ["day", "week", "month", "year"], description: "Recency filter." },
      include_domains: { type: "array", items: { type: "string" }, description: "Restrict search to these domains." },
      exclude_domains: { type: "array", items: { type: "string" }, description: "Exclude these domains." },
      domain_filter: { type: "array", items: { type: "string" }, description: "Allowlist domains, or '-domain' denylist entries (not mixed)." },
      providers: { type: "array", items: { type: "string" }, description: "Explicit provider allowlist." },
      cache_ttl_seconds: { type: "integer", description: "Cache TTL seconds (0 = bypass cache)." },
    },
    required: ["query"],
  };
}

export const OpenClawWebSearchParamsSchema = buildOpenClawWebSearchParamsSchema(DEFAULT_ENABLED_KINDS);

function buildOpenClawWebSearchRequest(
  args: Record<string, unknown>,
  cfg: Pick<UnblockSearchPluginConfig, "enabledKinds" | "defaultMode">,
): UnblockSearchRequest {
  if (!cfg.enabledKinds.includes("web")) {
    throw new Error(`"web" search is disabled in unblock-search enabledKinds.`);
  }
  const query = optionalTrimmedString(args.query, "web_search.query");
  if (!query) {
    throw new Error("web_search requires a non-empty 'query'.");
  }
  const rawMode = optionalTrimmedString(args.mode, "mode");
  const mode = rawMode as SearchMode | undefined;
  if (mode !== undefined && !VALID_MODES.has(mode)) {
    throw new Error(`Invalid mode "${String(mode)}" (expected "fast", "ranked", or "extract").`);
  }
  if (mode === "extract" && !cfg.enabledKinds.includes("extract")) {
    throw new Error(`"extract" mode is disabled in unblock-search enabledKinds.`);
  }

  let includeDomains = assertOptionalStringArray(args.include_domains, "include_domains");
  let excludeDomains = assertOptionalStringArray(args.exclude_domains, "exclude_domains");
  if (Array.isArray(args.domain_filter) && args.domain_filter.length > 0) {
    const entries = args.domain_filter.map((v) => String(v).trim()).filter(Boolean);
    const negatives = entries.filter((e) => e.startsWith("-")).map((e) => e.slice(1).trim()).filter(Boolean);
    const positives = entries.filter((e) => !e.startsWith("-"));
    if (negatives.length > 0 && positives.length > 0) {
      throw new Error("domain_filter cannot mix positive allowlist domains and '-' denylist domains");
    }
    if (negatives.length > 0 && !excludeDomains) excludeDomains = negatives;
    else if (positives.length > 0 && !includeDomains) includeDomains = positives;
  }

  const count = isPresent(args.count) ? assertNonNegativeInteger(args.count, "count") : 10;
  const cacheTtlSeconds =
    isPresent(args.cache_ttl_seconds) ? assertNonNegativeInteger(args.cache_ttl_seconds, "cache_ttl_seconds") : undefined;
  const verticals = assertOptionalStringArray(args.verticals, "verticals");
  const providers = assertOptionalStringArray(args.providers, "providers");
  let freshness: SearchFreshness | undefined;
  const rawFreshness = optionalTrimmedString(args.freshness, "freshness");
  if (rawFreshness) {
    if (!VALID_FRESHNESS.has(rawFreshness as SearchFreshness)) {
      throw new Error(`Invalid freshness "${rawFreshness}" (expected "day", "week", "month", or "year").`);
    }
    freshness = rawFreshness as SearchFreshness;
  }

  return {
    query,
    mode,
    verticals,
    providers,
    max_results: count,
    freshness,
    include_domains: includeDomains,
    exclude_domains: excludeDomains,
    cache_ttl_seconds: cacheTtlSeconds,
  };
}

export async function runOpenClawWebSearch(
  client: UnblockSearchClient,
  cfg: Pick<UnblockSearchPluginConfig, "enabledKinds" | "defaultMode">,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const res = await client.search(buildOpenClawWebSearchRequest(args, cfg), signal);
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
        ...(hit.extraction ? { extraction: hit.extraction } : {}),
      };
    }),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerUnblockSearch(api: any): void {
  const pluginCfg = extractPluginConfig(api.pluginConfig ?? api.config?.plugins?.entries?.["unblock-search"]?.config);

  if (typeof api.registerWebSearchProvider === "function" && pluginCfg.enabledKinds.includes("web")) {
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
            ?.plugins?.entries?.["unblock-search"]?.config ?? pluginCfg,
        );
        const client = new UnblockSearchClient(mergedCfg);
        return {
          description:
            "Search the web, news, and X/Twitter through the centralized Unblock Search gateway (multi-provider fan-out with automatic failover, calibrated d1.2 grading, and synthesized answer summary).",
          parameters: buildOpenClawWebSearchParamsSchema(mergedCfg.enabledKinds),
          execute: (args: Record<string, unknown>, execCtx?: { signal?: AbortSignal }) =>
            runOpenClawWebSearch(client, mergedCfg, args, execCtx?.signal),
        };
      },
    });
  }

  if (typeof api.registerTool === "function") {
    const client = new UnblockSearchClient(pluginCfg);
    for (const { name, description, parameters, run } of buildUnifiedTools(pluginCfg.enabledKinds)) {
      api.registerTool({
        name,
        description,
        parameters,
        execute: async (_id: string, args: Record<string, unknown>, signal?: AbortSignal) => {
          const res = await run(client, pluginCfg, args, signal);
          return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
        },
      });
    }
  }
}
