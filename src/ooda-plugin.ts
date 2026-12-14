import { dirname, resolve } from "node:path";
import type { OodaHostContext, OodaPluginDefinition } from "@unblocklabs/ooda-sdk";
import manifest from "../ooda.plugin.json" with { type: "json" };
import { resolveCodexLbApiKey, UnblockSearchClient } from "./client.js";
import { extractPluginConfig, searchTools, webSearch } from "./plugin.js";

function resolveCfg(host: OodaHostContext, config = host.pluginConfig) {
  const cfg = extractPluginConfig(config);
  if (cfg.apiKeyFile && !cfg.apiKeyFile.startsWith("~/")) {
    cfg.apiKeyFile = resolve(dirname(host.configPath), cfg.apiKeyFile);
  }
  return cfg;
}

export default {
  manifest,
  register(api) {
    let client = new UnblockSearchClient(resolveCfg(api.host));
    const reload = (config?: Record<string, unknown>) => {
      const nextCfg = resolveCfg(api.host, config);
      // Validate explicit apiKeyFile eagerly so a broken reload cannot silently fall back to ambient keys.
      if (nextCfg.apiKeyFile) resolveCodexLbApiKey(nextCfg);
      client = new UnblockSearchClient(nextCfg);
    };
    // SDK 0.0.46 delivers the next config to services before updating host.pluginConfig.
    api.registerService({
      id: manifest.id,
      async start() {},
      async stop() {},
      onConfigReload: reload,
    });

    for (const { name, description, parameters, run } of [webSearch, ...searchTools]) {
      api.registerTool({
        name,
        label: name,
        description,
        parameters,
        // iPhone search enqueues work on physical device workers; keep it non-readOnly so failover doesn't auto-replay.
        ...(name !== "unblock_search_iphone" && { readOnly: true }),
        async execute(params, ctx) {
          const res = await run(client, params, ctx.signal);
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
            details: { ...res },
          };
        },
      });
    }
  },
} satisfies OodaPluginDefinition;
