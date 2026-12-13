---
name: unblock-search
description: Search the web, news, X/Twitter, native iOS Instagram (with Meta AI summaries), and live Google Flights, or fetch and extract structured facts from webpages through the centralized Unblock Search gateway (unblock_search on OODA / web_search on OpenClaw, unblock_search_extract, unblock_fetch, unblock_search_flights, unblock_search_iphone). Use whenever you need up-to-date web information, social/X posts, Instagram Meta AI search or profile intelligence, live flight fares and price insights, JS-rendered page content, or verified structured data extracted from web pages.
---

# Unblock Search

Use the centralized `unblock-search` tools instead of manual browser scraping or ad-hoc `curl` calls whenever you need web search, X/Twitter search, Instagram Meta AI search, webpage reading, structured extraction, or live flight pricing.

## Tool Selection

| Need | Tool | Key Parameters |
| --- | --- | --- |
| General web / news lookup | `unblock_search` *(OODA)* / `web_search` *(OpenClaw)* | `query`, optional `count` (`0` = all deduplicated hits), `mode` (`ranked` default, `fast`), `freshness` (`day`/`week`/`month`/`year`), `include_domains`, `exclude_domains` |
| Structured fact extraction from search results | `unblock_search_extract` | `query`, `fields` (typed map of `text`/`number`/`date`/`list`/`estimate`), `top_k_pages` (`0` = all hits), optional `rubric` |
| Live X / Twitter search | `unblock_search_extract` or `unblock_search` / `web_search` | `verticals: ["x"]`, `query`, optional `freshness` (`day`/`week`/`month`) — expect ~20–35s for live X queries |
| Native iOS Instagram Meta AI search & profile intel | `unblock_search_iphone` | `query`, `task_type` (`"instagram_search"` default, `"instagram_profile"`), `tab` (`"meta_ai"` default, `"profiles"`, `"audio"`, `"tags"`), `scroll_pages` (default `1`), `inspect_top_k` (default `2`), `wait_seconds` (default `110`), or `job_id` to poll an in-flight job |
| Read a specific URL (including JS-heavy or 403 pages) | `unblock_fetch` | `url`, optional `escalation` (`["direct","jina","cloudflare"]`), optional `extract_fields`, `max_chars` (`0` = unlimited) |
| Live Google Flights fares, cabins, booking links, price history | `unblock_search_flights` | `departure_id`, `arrival_id`, `outbound_date`, optional `return_date`, `type` (`1`=round-trip, `2`=one-way, `3`=multi-city), `travel_class` (`1`=Economy, `2`=Premium Economy, `3`=Business, `4`=First), `adults`, `stops` (`0`=any, `1`=nonstop, `2`=<=1 stop, `3`=<=2 stops), `include_airlines` (IATA codes like `"DL"`), `deep_search`, `departure_token`, `booking_token` |

## Best Practices

1. **Avoid unnecessary page fetches:** On OODA, call `unblock_search` (NOT the built-in `web_search` fallback); on OpenClaw, `web_search` routes through this gateway. Default `ranked` mode fans out across multiple orthogonal indexes, grades every hit with a calibrated decision model (`[d1.2=0..3]`), and prepends a `[Synthesized answer (d1.2 sufficiency=...)]` summary to result 0. Only call `unblock_fetch` if you need full page text beyond the graded snippets.
2. **Extract numbers and facts server-side:** When you need specific fields across multiple pages (prices, specs, dates, nutritional facts, counts), pass a `fields` map to `unblock_search_extract` instead of manually fetching and parsing pages. Each extracted field returns `value`, `confidence`, `p_null`, and verbatim `span_text` provenance.
3. **Use `unblock_search_iphone` for Instagram research (not web scraping):**
   - Instagram's iOS app exposes Meta AI summaries and native search ranking that web browsers cannot access.
   - Expect ~35–60s for a fresh physical iPhone run (cached for **30 minutes** by default via `cache_ttl_seconds: 1800` so repeat lookups return in milliseconds).
   - If the physical phone farm is busy and the call returns `status: "queued"` or `"running"` with a `job_id`, wait ~15–20s and call `unblock_search_iphone({ job_id })` to retrieve the finished result.
   - Keep `inspect_top_k: 0` for fast Meta AI summary + grid scans, or `inspect_top_k: 2` when you want full Reel/Post captions, likes/comments/shares, and canonical links. All iPhone searches are strictly read-only.
4. **Two-step Google Flights flow:**
   - First call `unblock_search_flights` with `departure_id`, `arrival_id`, `outbound_date` (and `return_date` for round-trip) to inspect `best_flights`, `other_flights`, and `price_insights` (`lowest_price`, `price_level`, `typical_price_range`).
   - For round-trip return options, pass the chosen outbound flight's `departure_token`.
   - For direct vendor booking links and final ticketing prices, pass the itinerary's `booking_token`.
5. **Control caching explicitly:** Web/fetch/flight responses are cached server-side for **15 minutes (`cache_ttl_seconds: 900`)** and iPhone searches for **30 minutes (`1800`)** by default to conserve upstream credits and phone time. Pass `cache_ttl_seconds: 0` when you must force a fresh live lookup.
6. **Escalate cleanly on stubborn pages:** `unblock_fetch` tries fast direct HTTP first, then automatically escalates to Reader markdown and headless browser rendering when a site blocks bots or requires JavaScript. Only fall back to interactive browser automation when login or UI clicks are required.
7. **Keep social queries research-only:** Never include private credentials or sensitive internal data in search queries sent to external search verticals or shared device workers.
