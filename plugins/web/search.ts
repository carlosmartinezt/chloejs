// Where web.search sends a query: Tavily when its key is set, then Brave
// Search, then DuckDuckGo's results page, which needs no key.
import type { Connection } from "#chloe/connections/connection";

export const searching: Connection = {
  name: "search",
  does:
    "Where web searches go: Tavily or Brave Search on a key. Without either they go to DuckDuckGo's results page, " +
    "which needs none but can stop answering without warning.",
  settings: ["connections.tavily.api_key", "connections.brave.api_key"],
  async missing() {
    return [];
  },
};
