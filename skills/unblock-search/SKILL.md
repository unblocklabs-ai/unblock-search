---
name: unblock-search
description: Search the web, news, X/Twitter, and live Google Flights, or fetch and extract structured facts from webpages through the centralized Unblock Search gateway (web_search, unblock_search_extract, unblock_fetch, unblock_search_flights). Use whenever you need up-to-date web information, social/X posts, live flight fares and price insights, JS-rendered page content, or verified structured data extracted from web pages.
---

# Unblock Search

Use the centralized `unblock-search` tools instead of manual browser scraping or ad-hoc `curl` calls whenever you need web search, X/Twitter search, webpage reading, structured extraction, or live flight pricing.

## Tool Selection

| Need | Tool | Key Parameters |
| --- | --- | --- |
| General web / news lookup | `web_search` | `query`, optional `count` (`0` = all deduplicated hits), `mode` (`ranked` default, `fast`), `freshness` (`day`/`week`/`month`/`year`), `include_domains`, `exclude_domains` |
| Structured fact extraction from search results | `unblock_search_extract` | `query`, `fields` (typed map of `text`/`number`/`date`/`list`/`estimate`), `top_k_pages` (`0` = all hits), optional `rubric` |
| Live X / Twitter search | `unblock_search_extract` or `web_search` | `verticals: ["x"]`, `query`, optional `freshness` (`day`/`week`/`month`) — expect ~20–35s for live X queries |
| Read a specific URL (including JS-heavy or 403 pages) | `unblock_fetch` | `url`, optional `escalation` (`["direct","jina","cloudflare"]`), optional `extract_fields`, `max_chars` (`0` = unlimited) |
| Live Google Flights fares, cabins, booking links, price history | `unblock_search_flights` | `departure_id`, `arrival_id`, `outbound_date`, optional `return_date`, `type` (`1`=round-trip, `2`=one-way, `3`=multi-city), `travel_class` (`1`=Economy, `2`=Premium Economy, `3`=Business, `4`=First), `adults`, `stops` (`0`=any, `1`=nonstop, `2`=<=1 stop, `3`=<=2 stops), `include_airlines` (IATA codes like `"DL"`), `deep_search`, `departure_token`, `booking_token` |

## Best Practices

1. **Avoid unnecessary page fetches:** Default `web_search` (`ranked` mode) fans out across multiple orthogonal indexes, grades every hit with a calibrated decision model (`[d1.2=0..3]`), and prepends a `[Synthesized answer (d1.2 sufficiency=...)]` summary to result 0. Only call `unblock_fetch` if you need full page text beyond the graded snippets.
2. **Extract numbers and facts server-side:** When you need specific fields across multiple pages (prices, specs, dates, nutritional facts, counts), pass a `fields` map to `unblock_search_extract` instead of manually fetching and parsing pages. Each extracted field returns `value`, `confidence`, `p_null`, and verbatim `span_text` provenance.
3. **Two-step Google Flights flow:**
   - First call `unblock_search_flights` with `departure_id`, `arrival_id`, `outbound_date` (and `return_date` for round-trip) to inspect `best_flights`, `other_flights`, and `price_insights` (`lowest_price`, `price_level`, `typical_price_range`).
   - For round-trip return options, pass the chosen outbound flight's `departure_token`.
   - For direct vendor booking links and final ticketing prices, pass the itinerary's `booking_token`.
4. **Control caching explicitly:** Responses are cached server-side for **15 minutes (`cache_ttl_seconds: 900`)** by default to conserve upstream search credits. Pass `cache_ttl_seconds: 0` when you must force a fresh live lookup (e.g., breaking news or live fare re-checks), or pass a higher TTL for slower-changing queries.
5. **Escalate cleanly on stubborn pages:** `unblock_fetch` tries fast direct HTTP first, then automatically escalates to Reader markdown and headless browser rendering when a site blocks bots or requires JavaScript. Only fall back to interactive browser automation when login or UI clicks are required.
6. **Keep X/Twitter queries research-only:** Never include private credentials or sensitive internal data in search queries sent to external search verticals.
