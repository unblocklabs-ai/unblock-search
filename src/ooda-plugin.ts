import { dirname, resolve } from "node:path";
import type { OodaHostContext, OodaPluginDefinition } from "@unblocklabs/ooda-sdk";
import manifest from "../ooda.plugin.json" with { type: "json" };
import { resolveCodexLbApiKey, UnblockSearchClient } from "./client.js";
import { buildUnifiedTools, extractPluginConfig, type SearchKind, type UnblockSearchPluginConfig } from "./plugin.js";

function resolveCfg(host: OodaHostContext, config = host.pluginConfig): UnblockSearchPluginConfig {
  const cfg = extractPluginConfig(config);
  if (cfg.apiKeyFile && !cfg.apiKeyFile.startsWith("~/")) {
    cfg.apiKeyFile = resolve(dirname(host.configPath), cfg.apiKeyFile);
  }
  return cfg;
}

export default {
  manifest,
  register(api) {
    let currentCfg = resolveCfg(api.host);
    const registeredKinds = new Set<SearchKind>(currentCfg.enabledKinds);
    let client = new UnblockSearchClient(currentCfg);
    const reload = (config?: Record<string, unknown>) => {
      const nextCfg = resolveCfg(api.host, config);
      const addedKinds = nextCfg.enabledKinds.filter((k) => !registeredKinds.has(k));
      if (addedKinds.length > 0) {
        throw new Error(
          `unblock-search: adding enabledKinds (${addedKinds.join(", ")}) requires restarting the agent so registered tool schemas and readOnly flags stay in sync.`,
        );
      }
      // Validate explicit apiKeyFile eagerly so a broken reload cannot silently fall back to ambient keys.
      if (nextCfg.apiKeyFile) resolveCodexLbApiKey(nextCfg);
      currentCfg = nextCfg;
      client = new UnblockSearchClient(nextCfg);
    };
    // SDK 0.0.46 delivers the next config to services before updating host.pluginConfig.
    api.registerService({
      id: manifest.id,
      async start() {},
      async stop() {},
      onConfigReload: reload,
    });

    const iphoneEnabled = currentCfg.enabledKinds.includes("iphone");
    for (const { name, description, parameters, outputSchema, run } of buildUnifiedTools(currentCfg.enabledKinds)) {
      api.registerTool({
        name,
        label: name,
        description,
        parameters,
        outputSchema,
        // iPhone search can enqueue physical device worker runs; keep unblock_search non-readOnly when iphone is opted in.
        readOnly: name === "unblock_fetch" ? true : !iphoneEnabled,
        async execute(params, ctx) {
          const res = await run(client, currentCfg, params, ctx.signal);
          return {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
            structuredContent: { ...res },
            details: { ...res },
          };
        },
      });
    }
  },
} satisfies OodaPluginDefinition;
