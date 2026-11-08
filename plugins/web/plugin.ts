// The web: reading one public page as plain text, and searching, through
// Tavily or Brave Search on a key, or DuckDuckGo's results page without one.
import type { Plugin } from "#chloe/load/plugin";
import { readPage, savePictures, search } from "./tools.ts";

declare module "#chloe/load/abilities" {
  interface Abilities {
    /**
     * Adds the tools `webReadPage` (read one public web page as plain text),
     * `webSavePictures` (save pictures from the web, to send them) and
     * `webSearch` (search the web). Off by default. `webReadPage` and
     * `webSavePictures` reach only public addresses, and `webReadPage` does not
     * run the page's JavaScript. `webSearch` goes to Tavily when
     * `connections.tavily.api_key` is set, to Brave Search when
     * `connections.brave.api_key` is, and to DuckDuckGo when neither is. Switch the search tool off on its own to read
     * pages only.
     */
    web?: boolean;
  }
}

declare module "#chloe/core/settings" {
  interface Connections {
    /** Tavily, where `web.search` sends a query first. */
    tavily: {
      /**
       * Your Tavily API key, `tvly-` and more. It is a secret: put it in
       * `.env`. Default: "" (none, so `web.search` asks Brave Search if it has
       * a key, and DuckDuckGo's results page if not).
       */
      api_key: string;
    };
    /** Brave Search, where `web.search` sends a query. */
    brave: {
      /**
       * Your Brave Search API key. It is a secret: put it in `.env`.
       * Default: "" (none, so `web.search` asks DuckDuckGo's results page
       * instead, which needs no key but can refuse a machine that searches
       * often).
       */
      api_key: string;
    };
  }
}

export const web: Plugin = {
  name: "web",
  settings: {
    defaults: { connections: { tavily: { api_key: "" }, brave: { api_key: "" } } },
    keys: ["connections.tavily.api_key", "connections.brave.api_key"],
  },
  configuration: {
    title: "Web search",
    fields: [
      {
        path: "connections.tavily.api_key",
        label: "Tavily API key",
        kind: "secret",
        about: "Optional, and used first. A free account at tavily.com has 1,000 searches a month, with no card.",
      },
      {
        path: "connections.brave.api_key",
        label: "Brave Search API key",
        kind: "secret",
        about: "Optional, used when there is no Tavily key. Without either, Chloe searches DuckDuckGo, which can stop answering if you search a lot.",
      },
    ],
  },
  abilities: [
    {
      name: "web",
      label: "Web",
      on: false,
      does: "Reads public web pages as plain text, saves the pictures on them, and searches the web.",
      tools: ["webReadPage", "webSavePictures", "webSearch"],
      make: () => ({ webReadPage: readPage(), webSavePictures: savePictures(), webSearch: search() }),
    },
  ],
};
