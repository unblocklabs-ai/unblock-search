import { registerUnblockSearch } from "./src/plugin.js";

export { UnblockSearchClient, resolveCodexLbApiKey, DEFAULT_TIMEOUT_MS, USER_AGENT } from "./src/client.js";
export type {
  UnblockSearchClientConfig,
  UnblockSearchRequest,
  UnblockSearchResponse,
  UnblockFetchRequest,
  UnblockFetchResponse,
  UnblockFlightSearchRequest,
  UnblockFlightSearchResponse,
  UnblockIPhoneSearchRequest,
  UnblockIPhoneSearchResponse,
} from "./src/client.js";
export type {
  SearchKind,
  ExtractionFieldSpec,
  ExtractionFieldType,
  FlightCabin,
  UnblockSearchPluginConfig,
} from "./src/plugin.js";

export default {
  id: "unblock-search",
  name: "Unblock Search",
  description: "Centralized multi-provider web search, escalating page fetch, Google Flights, physical iPhone app search, and d1.2 reranking/extraction via codex-lb.",
  register: registerUnblockSearch,
};
