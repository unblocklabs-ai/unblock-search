import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SearchMode = "fast" | "ranked" | "extract";
export type SearchFreshness = "day" | "week" | "month" | "year";
export type FetchBackend = "direct" | "jina" | "cloudflare";

export interface UnblockSearchClientConfig {
  baseUrl?: string;
  apiKey?: string;
  apiKeyFile?: string;
  timeoutMs?: number;
  defaultMode?: SearchMode;
  defaultVerticals?: string[];
  defaultProviders?: string[];
  cacheTtlSeconds?: number;
  fetchImpl?: typeof fetch;
}

export interface UnblockSearchRequest {
  query: string;
  mode?: SearchMode;
  verticals?: string[];
  providers?: string[] | null;
  max_results?: number;
  per_provider_results?: number;
  freshness?: SearchFreshness | null;
  include_domains?: string[];
  exclude_domains?: string[];
  cache_ttl_seconds?: number;
  timeout_ms?: number;
  rerank?: {
    enabled?: boolean;
    rubric?: string | null;
    drop_below_score?: number | null;
    check_sufficiency?: boolean;
    timeout_ms?: number;
  };
  extract?: {
    top_k_pages?: number;
    fetch_escalation?: FetchBackend[];
    fields?: Record<string, Record<string, unknown>>;
    timeout_ms?: number;
  };
}

export interface UnblockSearchHit {
  url: string;
  canonical_url: string;
  title: string;
  snippet: string;
  published_at?: string | null;
  vertical: string;
  found_by: string[];
  grade?: {
    score: number;
    confidence: number;
    is_spam_or_seo_slop?: number | null;
  } | null;
  extraction?: {
    fetch_backend: string;
    final_url: string;
    fields?: Record<string, unknown> | null;
    markdown_excerpt?: string | null;
    error?: string | null;
  } | null;
  metadata?: Record<string, unknown>;
}

export interface UnblockSearchResponse {
  query: string;
  mode: SearchMode;
  answer?: string | null;
  sufficiency?: { sufficient: boolean; probability: number } | null;
  results: UnblockSearchHit[];
  telemetry: {
    cache_hit: boolean;
    took_ms: number;
    providers_tried: Array<{
      id: string;
      adapter: string;
      status: string;
      hits: number;
      took_ms: number;
      error?: string | null;
    }>;
    d12_rerank_ms?: number | null;
    d12_model?: string | null;
    d12_degraded?: boolean;
  };
}

export interface UnblockFetchRequest {
  url: string;
  escalation?: FetchBackend[];
  extract_fields?: Record<string, Record<string, unknown>>;
  cache_ttl_seconds?: number;
  timeout_ms?: number;
  max_chars?: number;
}

export interface UnblockFetchResponse {
  url: string;
  final_url: string;
  fetch_backend: string;
  markdown: string;
  extracted?: Record<string, unknown> | null;
  cache_hit: boolean;
  took_ms: number;
  attempts: Array<Record<string, unknown>>;
}

export interface UnblockFlightSearchRequest {
  departure_id?: string;
  arrival_id?: string;
  outbound_date?: string;
  return_date?: string;
  type?: 1 | 2 | 3;
  travel_class?: 1 | 2 | 3 | 4;
  adults?: number;
  children?: number;
  infants_in_seat?: number;
  infants_on_lap?: number;
  stops?: 0 | 1 | 2 | 3;
  include_airlines?: string;
  exclude_airlines?: string;
  max_price?: number;
  outbound_times?: string;
  return_times?: string;
  bags?: number;
  currency?: string;
  hl?: string;
  gl?: string;
  sort_by?: 1 | 2 | 3 | 4 | 5 | 6;
  deep_search?: boolean;
  show_hidden?: boolean;
  departure_token?: string;
  booking_token?: string;
  multi_city_json?: string;
  extra_params?: Record<string, unknown>;
  cache_ttl_seconds?: number;
  timeout_ms?: number;
}

export interface UnblockFlightSearchResponse {
  provider: string;
  engine: string;
  best_flights: Array<Record<string, unknown>>;
  other_flights: Array<Record<string, unknown>>;
  selected_flights: Array<Record<string, unknown>>;
  booking_options: Array<Record<string, unknown>>;
  price_insights?: Record<string, unknown> | null;
  airports: Array<Record<string, unknown>>;
  search_metadata: Record<string, unknown>;
  telemetry: {
    took_ms: number;
    cache_hit: boolean;
    source_id: string;
    adapter: string;
  };
}

export const DEFAULT_BASE_URL = "https://codex.unblocklabs.ai";
export const DEFAULT_KEY_FILE = path.join(os.homedir(), ".openclaw", "secrets", "unblock-memory-decisions.env");

function expandHome(p: string): string {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

function readKeyFromDotenv(filePath: string): string | undefined {
  const resolved = expandHome(filePath);
  if (!fs.existsSync(resolved)) return undefined;
  const content = fs.readFileSync(resolved, "utf8");
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?CODEX_LB_API_KEY\s*=\s*(.+)$/u.exec(line);
    if (!match) continue;
    let val = match[1].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val) return val;
  }
  return undefined;
}

export function resolveCodexLbApiKey(cfg: UnblockSearchClientConfig): string | undefined {
  if (typeof cfg.apiKey === "string" && cfg.apiKey.trim()) {
    return cfg.apiKey.trim();
  }
  if (cfg.apiKeyFile) {
    const fromCustom = readKeyFromDotenv(cfg.apiKeyFile);
    if (fromCustom) return fromCustom;
  }
  const envKey = process.env.CODEX_LB_API_KEY?.trim();
  if (envKey) return envKey;
  return readKeyFromDotenv(DEFAULT_KEY_FILE);
}

export class UnblockSearchClient {
  private readonly baseUrl: string;
  private readonly cfg: UnblockSearchClientConfig;
  private readonly fetchFn: typeof fetch;

  constructor(cfg: UnblockSearchClientConfig = {}) {
    this.cfg = cfg;
    this.baseUrl = (cfg.baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/+$/u, "");
    this.fetchFn = cfg.fetchImpl ?? globalThis.fetch;
  }

  private getApiKey(): string {
    const key = resolveCodexLbApiKey(this.cfg);
    if (!key) {
      throw new Error("Missing CODEX_LB_API_KEY for Unblock Search (set CODEX_LB_API_KEY or configure apiKeyFile).");
    }
    return key;
  }

  private async postJson<T>(endpoint: string, body: unknown, timeoutMs?: number): Promise<T> {
    const key = this.getApiKey();
    const resolvedTimeout =
      timeoutMs !== undefined ? timeoutMs : this.cfg.timeoutMs !== undefined ? this.cfg.timeoutMs : 45_000;
    const controller = new AbortController();
    const timer =
      resolvedTimeout > 0
        ? setTimeout(() => controller.abort(new Error(`Request timed out after ${resolvedTimeout}ms`)), resolvedTimeout)
        : undefined;
    try {
      const resp = await this.fetchFn(`${this.baseUrl}${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": "unblock-search-plugin/0.2.0",
        },
        body: JSON.stringify(body),
        signal: timer ? controller.signal : undefined,
      });
      if (!resp.ok) {
        let detail = "";
        try {
          const text = (await resp.text()).trim();
          if (text) detail = `: ${text.slice(0, 300)}`;
        } catch {
          // ignore body read failures
        }
        throw new Error(`Unblock Search ${endpoint} failed with HTTP ${resp.status}${detail}`);
      }
      return (await resp.json()) as T;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async search(req: UnblockSearchRequest): Promise<UnblockSearchResponse> {
    const verticals = req.verticals ?? this.cfg.defaultVerticals ?? ["web"];
    const payload: UnblockSearchRequest = {
      ...req,
      mode: req.mode ?? this.cfg.defaultMode ?? "ranked",
      verticals,
      providers: req.providers !== undefined ? req.providers : (this.cfg.defaultProviders ?? null),
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    const isSlowVertical = verticals.some((v) => v === "x" || v === "twitter");
    const effectiveTimeout = req.timeout_ms ?? (isSlowVertical ? 90_000 : undefined);
    return this.postJson<UnblockSearchResponse>("/v1/search", payload, effectiveTimeout);
  }

  async fetchPage(req: UnblockFetchRequest): Promise<UnblockFetchResponse> {
    const payload: UnblockFetchRequest = {
      ...req,
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    return this.postJson<UnblockFetchResponse>("/v1/fetch", payload, req.timeout_ms);
  }

  async searchFlights(req: UnblockFlightSearchRequest): Promise<UnblockFlightSearchResponse> {
    const payload: UnblockFlightSearchRequest = {
      ...req,
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    return this.postJson<UnblockFlightSearchResponse>("/v1/search/flights", payload, req.timeout_ms);
  }
}
