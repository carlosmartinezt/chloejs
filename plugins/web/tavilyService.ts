// Tavily, on a key: web results through its search API, a basic search (one
// credit each) with a few lines from each page.
import { settings } from "#chloe/core/settings";
import { reach, type Found } from "./searchService.ts";

/** Asks Tavily for up to `count` results. Throws with Tavily's own words when it refuses. */
export async function tavilySearch(query: string, count: number): Promise<Found[]> {
  const response = await reach("Tavily", "https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.connections.tavily.api_key.trim()}` },
    // basic, named, so Tavily never picks the advanced search, which costs two credits.
    body: JSON.stringify({ query, max_results: Math.min(count, 20), search_depth: "basic" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = await response.text();
    let said = body.slice(0, 300);
    try {
      said = (JSON.parse(body) as { detail?: { error?: string } }).detail?.error ?? said;
    } catch {
      // Not JSON: its words as they came.
    }
    // 432 and 433 are Tavily's own: the month's credits, or the spending limit set on its dashboard.
    throw new Error(`Tavily answered ${response.status}: ${said}`);
  }
  const body = (await response.json()) as { results?: { title?: string; url: string; content?: string }[] };
  return (body.results ?? []).map((one) => ({
    title: one.title ?? one.url,
    url: one.url,
    snippet: (one.content ?? "").replace(/\s+/g, " ").trim(),
  }));
}
