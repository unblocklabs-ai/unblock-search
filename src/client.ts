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

export type IPhoneApp = "instagram";
export type IPhoneTaskType = "instagram_search" | "instagram_profile";
export type IPhoneSearchTab = "meta_ai" | "top" | "for_you" | "profiles" | "accounts" | "reels" | "audio" | "tags" | "places";

export interface UnblockIPhoneSearchRequest {
  app?: IPhoneApp | string;
  task_type?: IPhoneTaskType | string;
  query: string;
  tab?: IPhoneSearchTab | string;
  scroll_pages?: number;
  inspect_top_k?: number;
  max_results?: number;
  include_screenshots?: boolean;
  cache_ttl_seconds?: number;
  wait_seconds?: number;
  preferred_worker?: string;
  rerank?: {
    enabled?: boolean;
    rubric?: string | null;
    drop_below_score?: number | null;
    check_sufficiency?: boolean;
    timeout_ms?: number;
  };
  timeout_ms?: number;
}

export interface UnblockIPhoneSearchHit {
  url?: string | null;
  title?: string | null;
  snippet?: string | null;
  posted_at?: string | null;
  handle?: string | null;
  tab?: string | null;
  metrics?: Record<string, unknown>;
  grade?: {
    score: number;
    confidence: number;
    is_spam_or_seo_slop?: number | null;
  } | null;
  metadata?: Record<string, unknown>;
}

export interface UnblockIPhoneSearchResponse {
  job_id: string;
  status: "queued" | "running" | "completed" | "failed" | "timed_out" | string;
  app: string;
  task_type: string;
  query: string;
  worker_id?: string | null;
  queue_position?: number | null;
  cache_hit: boolean;
  meta_ai_summary?: string | null;
  sufficiency?: { sufficient: boolean; probability: number } | null;
  profile?: Record<string, unknown> | null;
  post?: Record<string, unknown> | null;
  results: UnblockIPhoneSearchHit[];
  screenshots: string[];
  raw_observations: string[];
  error?: string | null;
  telemetry: Record<string, unknown>;
}

export const DEFAULT_BASE_URL = "https://codex.unblocklabs.ai";
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_KEY_FILE = path.join(os.homedir(), ".openclaw", "secrets", "unblock-memory-decisions.env");

function readPackageVersion(): string {
  for (const rel of ["../../package.json", "../package.json"]) {
    try {
      const candidate = new URL(rel, import.meta.url);
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as { name?: unknown; version?: unknown };
      if (parsed.name === "@unblocklabs/unblock-search" && typeof parsed.version === "string" && parsed.version.trim()) {
        return parsed.version.trim();
      }
    } catch {
      // ignore and try next candidate
    }
  }
  return "0.0.0";
}

export const PACKAGE_VERSION = readPackageVersion();
export const USER_AGENT = `unblock-search-plugin/${PACKAGE_VERSION}`;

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
  if (typeof cfg.apiKeyFile === "string" && cfg.apiKeyFile.trim()) {
    const fromCustom = readKeyFromDotenv(cfg.apiKeyFile.trim());
    if (!fromCustom) {
      throw new Error(`Configured apiKeyFile "${cfg.apiKeyFile}" is missing or does not contain CODEX_LB_API_KEY.`);
    }
    return fromCustom;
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

  private async requestJson<T>(method: "GET" | "POST", endpoint: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal): Promise<T> {
    const key = this.getApiKey();
    const resolvedTimeout =
      timeoutMs !== undefined ? timeoutMs : this.cfg.timeoutMs !== undefined ? this.cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer =
      resolvedTimeout > 0
        ? setTimeout(() => controller.abort(new Error(`Request timed out after ${resolvedTimeout}ms`)), resolvedTimeout)
        : undefined;
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${key}`,
        "User-Agent": USER_AGENT,
      };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      const resp = await this.fetchFn(`${this.baseUrl}${endpoint}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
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

  async search(req: UnblockSearchRequest, signal?: AbortSignal): Promise<UnblockSearchResponse> {
    const verticals = req.verticals ?? this.cfg.defaultVerticals ?? ["web"];
    const payload: UnblockSearchRequest = {
      ...req,
      mode: req.mode ?? this.cfg.defaultMode ?? "ranked",
      verticals,
      providers: req.providers !== undefined ? req.providers : (this.cfg.defaultProviders ?? null),
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    const isSlowVertical = verticals.some((v) => v === "x" || v === "twitter");
    const verticalFloor = isSlowVertical ? 90_000 : undefined;
    const baseTimeout = this.cfg.timeoutMs !== undefined ? this.cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
    const effectiveTimeout =
      req.timeout_ms !== undefined
        ? req.timeout_ms
        : baseTimeout === 0
          ? 0
          : verticalFloor !== undefined
            ? Math.max(baseTimeout, verticalFloor)
            : baseTimeout;
    return this.requestJson("POST", "/v1/search", payload, effectiveTimeout, signal);
  }

  async fetchPage(req: UnblockFetchRequest, signal?: AbortSignal): Promise<UnblockFetchResponse> {
    const payload: UnblockFetchRequest = {
      ...req,
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    return this.requestJson("POST", "/v1/fetch", payload, req.timeout_ms, signal);
  }

  async searchFlights(req: UnblockFlightSearchRequest, signal?: AbortSignal): Promise<UnblockFlightSearchResponse> {
    const payload: UnblockFlightSearchRequest = {
      ...req,
      cache_ttl_seconds: req.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 900,
    };
    return this.requestJson("POST", "/v1/search/flights", payload, req.timeout_ms, signal);
  }

  async searchIPhone(req: UnblockIPhoneSearchRequest, signal?: AbortSignal): Promise<UnblockIPhoneSearchResponse> {
    const { timeout_ms, ...rest } = req;
    const waitSeconds = rest.wait_seconds ?? 110;
    const payload = {
      app: "instagram",
      task_type: "instagram_search",
      tab: "meta_ai",
      ...rest,
      wait_seconds: waitSeconds,
      cache_ttl_seconds: rest.cache_ttl_seconds ?? this.cfg.cacheTtlSeconds ?? 1800,
    };
    const iphoneFloor = Math.max(130_000, waitSeconds * 1000 + 20_000);
    const baseTimeout = this.cfg.timeoutMs !== undefined ? this.cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
    const effectiveTimeout =
      timeout_ms !== undefined
        ? timeout_ms
        : baseTimeout === 0
          ? 0
          : Math.max(baseTimeout, iphoneFloor);
    return this.requestJson("POST", "/v1/search/iphone", payload, effectiveTimeout, signal);
  }

  async getIPhoneSearchJob(jobId: string, timeoutMs?: number, signal?: AbortSignal): Promise<UnblockIPhoneSearchResponse> {
    const encoded = encodeURIComponent(jobId.trim());
    return this.requestJson<UnblockIPhoneSearchResponse>("GET", `/v1/search/iphone/jobs/${encoded}`, undefined, timeoutMs, signal);
  }
}
