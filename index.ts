import { registerUnblockSearch } from "./src/plugin.js";

export { UnblockSearchClient, resolveCodexLbApiKey } from "./src/client.js";
export type {
  UnblockSearchClientConfig,
  UnblockSearchRequest,
  UnblockSearchResponse,
  UnblockFetchRequest,
  UnblockFetchResponse,
  UnblockFlightSearchRequest,
  UnblockFlightSearchResponse,
} from "./src/client.js";

export default {
  id: "unblock-search",
  name: "Unblock Search",
  description: "Centralized multi-provider web search, escalating page fetch, and d1.2-ultra reranking/extraction via codex-lb.",
  register: registerUnblockSearch,
};
