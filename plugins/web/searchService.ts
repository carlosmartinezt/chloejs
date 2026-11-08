// Searching the web: Tavily when `connections.tavily.api_key` is set, Brave
// Search when `connections.brave.api_key` is, and DuckDuckGo's plain results
// page when neither is.
//
// The tool a model reaches is `search()` in tools.ts, which calls this.
import { braveSearch } from "./braveService.ts";
import { tavilySearch } from "./tavilyService.ts";
import { settings } from "#chloe/core/settings";

import { htmlToText } from "./webService.ts";

/** One result of `searchWeb`. */
export interface Found {
  title: string;
  /** The page's own address, to read with `readPage`. */
  url: string;
  /** A line or two from the page, as plain text. */
  snippet: string;
}

const text = (html: string) => htmlToText(html.replace(/<\/?b>/g, ""), "https://duckduckgo.com/").text.replace(/\s+/g, " ").trim();

/**
 * Reads the results out of DuckDuckGo's plain HTML results page, leaving out
 * its ads. Each link there goes through DuckDuckGo's redirect, so the page's
 * own address is read off `uddg`.
 */
export function duckDuckGoResults(html: string): Found[] {
  const found: Found[] = [];
  for (const block of html.split(/<div class="result results_links/).slice(1)) {
    if (/result--ad/.test(block.slice(0, 200))) continue;
    const link = /class="result__a" href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!link) continue;
    const href = link[1].replace(/&amp;/g, "&");
    const url = new URL(href, "https://duckduckgo.com").searchParams.get("uddg") ?? href;
    if (!/^https?:/.test(url)) continue;
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block)?.[1] ?? "";
    found.push({ title: text(link[2]), url, snippet: text(snippet) });
  }
  return found;
}

/**
 * `fetch`, with a failure to connect said in words: on its own it is only
 * "fetch failed", which names neither the service nor the reason.
 */
export async function reach(service: string, url: string | URL, init: RequestInit, then = ""): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
    const why = cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
    throw new Error(`${service} could not be reached (${why}).${then && ` ${then}`}`);
  }
}

async function duckDuckGo(query: string, count: number): Promise<Found[]> {
  const response = await reach("DuckDuckGo", `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; chloe)" },
    signal: AbortSignal.timeout(30_000),
  }, "It refuses machines that search often: set connections.tavily.api_key or connections.brave.api_key to search through a service made for programs.");
  if (!response.ok) throw new Error(`DuckDuckGo answered ${response.status}. Set connections.tavily.api_key or connections.brave.api_key to search through a service made for programs.`);
  const html = await response.text();
  const found = duckDuckGoResults(html);
  // A page with no results and no "No results" line is DuckDuckGo refusing, usually with a puzzle for a person.
  if (!found.length && !/No results/i.test(html)) {
    throw new Error("DuckDuckGo did not answer with results, which usually means it is refusing this machine for now. Set connections.tavily.api_key or connections.brave.api_key to search through a service made for programs.");
  }
  return found.slice(0, count);
}

/**
 * Searches the web and returns up to `count` results (default 10, at most
 * 20), each a title, an address and a line from the page.
 *
 * Goes to Tavily when `connections.tavily.api_key` is set, to Brave Search
 * when `connections.brave.api_key` is, and otherwise to DuckDuckGo, which needs no key but is a page for people rather than an
 * API: it can refuse a machine that searches often. Throws when the service
 * refuses, never returns an empty list for it.
 */
export async function searchWeb(query: string, count = 10): Promise<Found[]> {
  const many = Math.max(1, Math.min(count, 20));
  if (settings.connections.tavily.api_key.trim()) return tavilySearch(query, many);
  if (settings.connections.brave.api_key.trim()) return braveSearch(query, many);
  return duckDuckGo(query, many);
}
