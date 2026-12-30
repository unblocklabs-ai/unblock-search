# `@unblocklabs/unblock-search`

Thin OODA & OpenClaw plugin, bundled agent skill (`skills/unblock-search/SKILL.md`), and standalone TypeScript client for the centralized Unblock Search gateway (`POST /v1/search`, `POST /v1/fetch`, `POST /v1/search/flights`, and `POST/GET /v1/search/iphone`).

## Features

- **Zero per-node vendor keys:** Authenticates with a single bearer key (`CODEX_LB_API_KEY` env var, configurable `apiKeyFile`, or inline plugin config). Default HTTP timeout is `120_000`ms (configurable; `0` = unlimited).
- **Clean 2-tool surface on both OODA and OpenClaw:**
  - `unblock_search` — unified search tool supporting mutually exclusive branches:
    - **Web / news / X + extraction (`query`):** multi-provider fan-out with automatic failover, calibrated `d1.2` grading, synthesized answers, and optional typed `fields` array extraction (`text`, `number`, `date`, `list`, `estimate`).
    - **Live Google Flights (`flights`):** human-readable params (`from`, `to`, `depart_date`, `return_date`, `cabin`, `max_stops`, `airlines`, `exclude_airlines`, `max_price`, `departure_token`, `booking_token`, `multi_city_json`).
    - **Native iOS Instagram (`iphone`, opt-in via `enabledKinds`):** Meta AI summaries, ranked posts/reels, profile lookups, and `job_id` polling through the physical iPhone worker queue.
  - `unblock_fetch` — escalating URL fetch (`direct` → `jina` Reader → `cloudflare` headless browser) with optional typed `fields` extraction.
- **Per-node gating (`enabledKinds`):** Defaults to `["web", "extract", "flights"]` (iPhone is opt-in). Disabled kinds are omitted from registered JSON schemas and rejected at runtime (`enabledKinds: ["extract"]` registers only `unblock_fetch`). On OODA, narrowing `enabledKinds` hot-reloads cleanly while widening `enabledKinds` requires a restart.
- **OpenClaw `web_search` compatibility:** Also registers OpenClaw's core `web_search` provider `"unblock"` (thin web-only adapter keeping `domain_filter` and graded snippet formatting).
- **OODA codemode ready:** Registers closed `additionalProperties: false` parameter schemas (strict-schema compatible across OpenAI, Claude, and Gemini), concise `outputSchema`, and `structuredContent` so QuickJS codemode scripts receive native JS objects directly. `unblock_fetch` always registers with `readOnly: true`, and `unblock_search` registers with `readOnly: true` on default nodes (switching to `readOnly: false` when `"iphone"` is enabled so physical device worker jobs are not auto-replayed on failover).
- **Ships with an agent skill:** `./skills/unblock-search/SKILL.md` is declared in both `ooda.plugin.json` and `openclaw.plugin.json`.

## Configuration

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
          "defaultMode": "ranked",
          "enabledKinds": ["web", "extract", "flights"],
          "timeoutMs": 120000
        }
      }
    }
  }
}
```

Add `"iphone"` to `enabledKinds` on nodes that should expose native iOS Instagram search.
