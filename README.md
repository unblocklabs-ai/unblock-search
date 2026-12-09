# `@unblocklabs/unblock-search`

Thin OpenClaw plugin, bundled agent skill (`skills/unblock-search/SKILL.md`), and standalone TypeScript client for a centralized multi-provider search, fetch, extraction, and flight-pricing gateway (`POST /v1/search`, `POST /v1/fetch`, and `POST /v1/search/flights`).

## Features

- **Zero per-node vendor keys:** Authenticates with a single bearer key (`CODEX_LB_API_KEY` env var, configurable `apiKeyFile`, or inline plugin config).
- **Registers `web_search` provider `"unblock"`:** Multi-provider fan-out with automatic failover, calibrated `d1.2` usefulness grading, and synthesized answer summaries.
- **Registers power tools:**
  - `unblock_search_extract` — multi-provider web/news/X search with calibrated grading, optional custom rubrics, and typed server-side field extraction (`text`, `number`, `date`, `list`, `estimate`).
  - `unblock_fetch` — escalating URL fetch (`direct` → Reader markdown → headless browser rendering) with optional field extraction.
  - `unblock_search_flights` — live Google Flights fares, cabin classes, airline/stop filters, booking links, and `price_insights`.
- **Ships with an OpenClaw skill:** `./skills/unblock-search/SKILL.md` is declared in `openclaw.plugin.json` so OpenClaw and skill whisperers discover it automatically.

## Configuration (`openclaw.json`)

```json
{
  "tools": {
    "web": {
      "search": {
        "enabled": true,
        "provider": "unblock"
      }
    }
  },
  "plugins": {
    "allow": ["unblock-search"],
    "entries": {
      "unblock-search": {
        "enabled": true,
        "config": {
          "baseUrl": "https://codex.unblocklabs.ai",
          "apiKeyFile": "~/.openclaw/secrets/unblock-memory-decisions.env",
          "defaultMode": "ranked"
        }
      }
    }
  }
}
```
