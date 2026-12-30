---
name: unblock-search
description: Search the web, news, X/Twitter, live Google Flights, and (when opted in) native iOS Instagram with Meta AI summaries via `unblock_search`, or fetch and extract structured facts from webpages via `unblock_fetch` through the centralized Unblock Search gateway (plus OpenClaw's `web_search` provider slot). Use whenever you need up-to-date web information, social/X posts, live flight fares and price insights, Instagram Meta AI search or profile intelligence, JS-rendered page content, or verified structured data extracted from web pages.
---

# Unblock Search

Use the centralized 2-tool `unblock-search` surface (`unblock_search` + `unblock_fetch`) instead of manual browser scraping or ad-hoc `curl` calls whenever you need web/news/X search, structured extraction, live Google Flights, native iOS Instagram research, or stubborn webpage reads.

## Tool Selection

| Need | Tool & Call Shape | Key Parameters |
| --- | --- | --- |
| General web / news lookup | `unblock_search({ query, ... })` *(or OpenClaw `web_search`)* | `query`, optional `count` (`0` = all deduplicated hits), `mode` (`ranked` default, `fast`, `extract`), `freshness` (`day`/`week`/`month`/`year`), `include_domains`, `exclude_domains`, `rubric` |
| Structured fact extraction from search results | `unblock_search({ query, fields, ... })` | `fields`: typed array `[{ name, type, instructions?, null_threshold?, decimals?, max?, unit? }]` (`type`: `text`/`number`/`date`/`list`/`estimate`; auto-infers `mode: "extract"`), optional `top_k_pages` (default `3`; `0` = all hits), `rubric` |
| Live X / Twitter search | `unblock_search({ query, verticals: ["x"], ... })` | `verticals: ["x"]`, optional `freshness` (`day`/`week`/`month`) — expect ~20–35s for live X queries |
| Live Google Flights fares, cabins, booking links, price insights | `unblock_search({ flights: { ... } })` | `from`, `to`, `depart_date`, optional `return_date`, `cabin` (`economy`/`premium_economy`/`business`/`first`), `adults`, `children`, `max_stops` (`0`=nonstop, `1`=<=1 stop, `2`=<=2 stops, omit=any), `airlines` (`["DL"]`), `exclude_airlines`, `max_price`, `currency`, `deep_search`, `departure_token`, `booking_token`, `multi_city_json`, `cache_ttl_seconds` |
| Native iOS Instagram Meta AI search & profile intel *(opt-in via `enabledKinds`)* | `unblock_search({ iphone: { ... } })` | Start: `query`, optional `task_type` (`"instagram_search"` default, `"instagram_profile"`), `tab` (`"meta_ai"` default, `"for_you"`, `"top"`, `"profiles"`, `"audio"`, `"tags"`), `scroll_pages` (server default `2`), `inspect_top_k` (server default `3`), `max_results`, `include_screenshots`, `wait_seconds` (default `110`), `preferred_worker`, `rubric`, `cache_ttl_seconds` (default `1800`). Poll: `{ iphone: { job_id } }` only. |
| Read a specific URL (including JS-heavy or 403 pages) | `unblock_fetch({ url, ... })` | `url`, optional `escalation` (`["direct","jina","cloudflare"]`), optional `fields` (same typed array as `unblock_search`), `max_chars` (`0` = unlimited), `cache_ttl_seconds` |

## Best Practices

1. **One branch per `unblock_search` call:** Pass exactly one of `query`, `flights`, or `iphone` — never mix them in the same call, and keep flight/iPhone options inside their nested object.
2. **Avoid unnecessary page fetches:** On OODA, call `unblock_search` (NOT the built-in `web_search` fallback); on OpenClaw, both `unblock_search` and `web_search` route through this gateway. Default `ranked` mode fans out across multiple orthogonal indexes, grades every hit with `d1.2`, and returns a synthesized `answer`, `sufficiency`, and full structured `results` (including `hit.extraction` when extracting). Only call `unblock_fetch` if you need full page text beyond the graded snippets/extractions.
3. **Extract numbers and facts server-side:** Pass a typed `fields` array to `unblock_search` (or `unblock_fetch` for a known URL) instead of manually fetching and parsing pages. Example:
   `fields: [{ name: "price", type: "number", unit: "USD" }, { name: "pros", type: "list", max: 5 }]`.
   Each extracted field returns `value`, `confidence`, `p_null`, and verbatim `span_text` provenance.
4. **Two-step Google Flights flow:**
   - First call `unblock_search({ flights: { from: "JFK", to: "LHR", depart_date: "2027-02-10", return_date: "2027-02-17", cabin: "business", max_stops: 0 } })` to inspect `best_flights`, `other_flights`, and `price_insights`.
   - For round-trip return options, pass the chosen outbound flight's `departure_token`.
   - For direct vendor booking links and final ticketing prices, pass the itinerary's `booking_token`.
5. **Physical iPhone Instagram search (when `"iphone"` is enabled on this node):**
   - Instagram's iOS app exposes Meta AI summaries and native search ranking that web browsers cannot access.
   - Expect ~35–60s for a fresh physical iPhone run (cached for **30 minutes** by default via `cache_ttl_seconds: 1800` so repeat lookups return in milliseconds).
   - If the physical phone farm is busy and the call returns `status: "queued"` or `"running"` with a `job_id`, wait ~15–20s and call `unblock_search({ iphone: { job_id } })` (with `job_id` alone — do not mix start parameters).
   - Pass `inspect_top_k: 0` for fast Meta AI summary + grid scans, or leave the server default (`scroll_pages: 2`, `inspect_top_k: 3`) when you want full Reel/Post captions, engagement metrics, and canonical links. All iPhone searches are strictly read-only.
6. **Control caching explicitly:** Web/fetch/flight responses are cached server-side for **15 minutes (`cache_ttl_seconds: 900`)** and iPhone searches for **30 minutes (`1800`)** by default. Pass `cache_ttl_seconds: 0` when you must force a fresh live lookup.
7. **Escalate cleanly on stubborn pages:** `unblock_fetch` tries fast direct HTTP first, then escalates to Reader markdown (`jina`) and headless browser rendering (`cloudflare`) when a site blocks bots or requires JavaScript. Only fall back to interactive browser automation when login or UI clicks are required.
8. **Keep queries research-only:** Never include private credentials or sensitive internal data in search queries sent to external search verticals or shared device workers.
