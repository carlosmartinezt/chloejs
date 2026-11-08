// Reading one web page, as text, and saving the pictures on one.
//
// Only public addresses: this box serves its own sites and the runtime on
// loopback ports, and a page that redirects to one of them must not be read
// back to whoever asked. Every redirect is checked the same way as the first
// address.
//
// The tool a model reaches is tools.ts, which calls this.
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns";
import { writeFile } from "node:fs/promises";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { basename } from "node:path";
import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } from "node:zlib";

import { typeOfFile } from "#chloe/services/chatFilesService";
import { madeFolder } from "#chloe/services/receivedService";

/** A web page that `readPage` read as text. A long page comes in parts, one part per call. */
export interface Page {
  /** The page's address, after any redirects. */
  url: string;
  /** The HTTP status code the site answered with, such as `200`. A `404` page that is text is still returned. */
  status: number;
  /** The page's title, if it has one. */
  title?: string;
  /** This part of the page as plain text, up to 20,000 characters. Links on an HTML page are written as `[text](url)`. */
  text: string;
  /** Where the next part starts, if there is more. Pass it as `from` to `readPage` to read on. Not set on the last part. */
  next?: number;
  /** When `readPage` was given words to find: how many times the page has them. `text` is then only the passages around them. */
  found?: number;
  /** The pictures on an HTML page, the one it says stands for it first, on the first part only. */
  pictures?: PictureOnPage[];
}

/** A picture on a page: its full address, and what the page says it shows. */
export interface PictureOnPage {
  url: string;
  alt?: string;
}

/** How many pictures of a page are listed, and how many one call saves. */
const PICTURES = 8;

/** Enough for a results table, short enough not to fill a turn. */
const SLICE = 20_000;
/** How much of the page is kept on each side of a word that was looked for. */
const AROUND = 500;
/** How much of a page that answered 400 or more is read. */
const ERROR_PAGE = 1_000;
const HOPS = 5;
const LARGEST = 5_000_000;

function privateV4([a, b]: number[]): boolean {
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** An IPv6 address as its eight 16-bit groups, however it was written. */
function groups(address: string): number[] | null {
  let text = address.toLowerCase().replace(/%.*$/, "");
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = text.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = text.includes("::") ? 8 - left.length - right.length : 0;
  const all = [...left, ...Array(fill).fill("0"), ...right].map((one) => parseInt(one, 16));
  return all.length === 8 && all.every((one) => one >= 0 && one <= 0xffff) ? all : null;
}

/**
 * Tells you whether an IP address is private, which means `readPage` will not
 * read it.
 *
 * - `address`: an IP address, such as `"10.0.0.1"` or `"::1"`. Not a name like `"example.com"`.
 *
 * Private means any address that is not on the public internet: this machine
 * (such as `127.0.0.1`), home and office networks (such as `192.168.1.5`),
 * and other reserved addresses, in IPv4 and IPv6. An IPv4 address written
 * inside an IPv6 one is checked too.
 *
 * Returns `true` if the address is private. Also returns `true` for anything
 * that is not a valid IP address, names included.
 */
export function isPrivate(address: string): boolean {
  if (isIP(address) === 4) return privateV4(address.split(".").map(Number));
  const g = groups(address);
  if (!g) return true;
  const inner = [g[6] >> 8, g[6] & 0xff];
  // ::/96 and ::ffff:0:0/96 carry an IPv4 address, and 64:ff9b::/96 translates to one.
  if (g.slice(0, 5).every((one) => one === 0) && (g[5] === 0 || g[5] === 0xffff)) {
    return (g[5] === 0 && g[6] === 0) || privateV4(inner);
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((one) => one === 0)) return privateV4(inner);
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00 || g[0] === 0x2001 && g[1] === 0xdb8;
}

/**
 * The name is resolved once, here, and the socket connects to what was
 * checked, so a name cannot answer public for the check and private for the
 * connection.
 */
const publicOnly: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, "", 0);
    const bad = found.find((one) => isPrivate(one.address));
    if (bad) return done(new Error(`${host} is a private address, and those are not read.`), "", 0);
    if (options.all) return (done as any)(null, found);
    done(null, found[0].address, found[0].family);
  });
};

interface Reply {
  status: number;
  location?: string;
  retryAfter?: string;
  type: string;
  body: string;
  /** The same answer, not read as text. */
  bytes: Buffer;
}

/**
 * The body as the page wrote it. Some sites compress a reply though they were
 * asked not to (`Accept-Encoding: identity`), and read as text that is only
 * unreadable bytes. Never more than `LARGEST` once unpacked.
 */
export function unpacked(bytes: Buffer, encoding: string): Buffer {
  const limit = { maxOutputLength: LARGEST };
  switch (encoding.trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return gunzipSync(bytes, limit);
    case "deflate":
      try {
        return inflateSync(bytes, limit);
      } catch {
        // Some servers send deflate without the wrapper it is meant to have.
        return inflateRawSync(bytes, limit);
      }
    case "br":
      return brotliDecompressSync(bytes, limit);
    default:
      return bytes;
  }
}

function get(url: URL): Promise<Reply> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`Only http and https pages, not ${url.protocol}`);
  // A literal address is connected to without a lookup, so it is checked here.
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(literal) && isPrivate(literal)) throw new Error(`${url.hostname} is a private address, and those are not read.`);
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http)(
      url,
      {
        lookup: publicOnly,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; chloe)",
          Accept: "text/html,text/plain,application/json,*/*",
          "Accept-Encoding": "identity",
        },
        timeout: 30_000,
        // Node's own limit is 16 KB, and some large sites (americanexpress.com)
        // send twice that, which fails as "Header overflow".
        maxHeaderSize: 64 * 1024,
      },
      (response) => {
        const type = String(response.headers["content-type"] ?? "");
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > LARGEST) return request.destroy(new Error(`${url.href} is over ${LARGEST / 1_000_000} MB.`));
          chunks.push(chunk);
        });
        response.on("end", () => {
          const charset = /charset=([\w-]+)/i.exec(type)?.[1] ?? "utf-8";
          let decoder: TextDecoder;
          try {
            decoder = new TextDecoder(charset);
          } catch {
            decoder = new TextDecoder();
          }
          let bytes: Buffer;
          try {
            bytes = unpacked(Buffer.concat(chunks), String(response.headers["content-encoding"] ?? ""));
          } catch (error) {
            return reject(new Error(`${url.href} sent a compressed page that could not be unpacked: ${error instanceof Error ? error.message : error}`));
          }
          resolve({
            status: response.statusCode ?? 0,
            location: response.headers.location,
            retryAfter: response.headers["retry-after"],
            type,
            body: decoder.decode(bytes),
            bytes,
          });
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error(`${url.href} did not answer in 30 seconds.`)));
    request.on("error", reject);
    request.end();
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "-", ndash: "-" };

function decode(text: string): string {
  // Some sites write &nbsp with no semicolon, and browsers forgive it.
  return text.replace(/&nbsp(?!;)/gi, " ").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/**
 * Turns HTML into readable plain text.
 *
 * - `html`: the HTML.
 * - `base`: the page's own address, used to turn relative links into full ones.
 *
 * It removes scripts, styles and the `<head>`. Paragraphs, rows and other
 * blocks become lines, table cells are separated by ` | `, and links become
 * `[text](url)`.
 *
 * Returns `{ title, text }`. `title` is the page's `<title>`, if it has one.
 * It does not throw.
 */
export function htmlToText(html: string, base: string): { title?: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const text = html
    .replace(/\s+/g, " ")
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->|<![^>]*>/g, "")
    .replace(/<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_whole, _quote, href: string, inner: string) => {
      const words = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      let address = decode(href);
      try {
        address = new URL(address, base).href;
      } catch {}
      if (!words) return "";
      return /^(javascript|mailto):|^#/.test(href) ? words : `[${words}](${address.replace(/ /g, "%20")})`;
    })
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table|section|article|header|footer)>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, " ");
  return {
    title: title ? decode(title).replace(/\s+/g, " ").trim() : undefined,
    text: decode(text)
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").replace(/(\s*\|\s*)+$/, "").trim())
      .filter(Boolean)
      .join("\n"),
  };
}

/**
 * The pictures on an HTML page, at most `PICTURES`: the one its head says
 * stands for the page (`og:image`), then each `<img>`, with its `alt`. Leaves
 * out one drawn from an address that is not http or https, an SVG, and one that
 * says it is under 64 pixels wide or high, which is an icon or a tracker.
 *
 * - `html`: the HTML.
 * - `base`: the page's own address, used to turn relative addresses into full ones.
 */
export function picturesIn(html: string, base: string): PictureOnPage[] {
  const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((one) => one !== undefined);
  const found = new Map<string, PictureOnPage>();
  const add = (address: string | undefined, alt?: string) => {
    if (!address || found.size >= PICTURES) return;
    try {
      const url = new URL(decode(address), base);
      if (!/^https?:$/.test(url.protocol) || /\.svg$/i.test(url.pathname) || found.has(url.href)) return;
      found.set(url.href, { url: url.href, ...(alt?.trim() && { alt: decode(alt).trim() }) });
    } catch {}
  };
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/^og:image(:url|:secure_url)?$/i.test(attribute(tag, "property") ?? "")) add(attribute(tag, "content"));
  }
  for (const [tag] of html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, "").matchAll(/<img\b[^>]*>/gi)) {
    const small = ["width", "height"].some((side) => Number(attribute(tag, side)) > 0 && Number(attribute(tag, side)) < 64);
    if (!small) add(attribute(tag, "src") ?? attribute(tag, "data-src"), attribute(tag, "alt"));
  }
  return [...found.values()];
}

/**
 * Saves pictures from public addresses in the agent's made folder
 * (`madeFolder`), so they can be sent. The same rule as `readPage`: nothing on
 * this machine or a private network, even through a redirect.
 *
 * - `agent`: the agent's id.
 * - `addresses`: at most 8 addresses.
 *
 * Returns one line per address, with its full `path`, or the `problem` when it
 * could not be saved, which is also what comes back for an address that does not
 * answer with a PNG, JPEG, GIF or WebP.
 */
export async function savePictures(agent: string, addresses: string[]): Promise<({ url: string; path: string } | { url: string; problem: string })[]> {
  const folder = await madeFolder(agent);
  return Promise.all(
    addresses.slice(0, PICTURES).map(async (address) => {
      try {
        let url = new URL(address);
        let reply = await get(url);
        for (let hop = 0; reply.status >= 300 && reply.status < 400 && reply.location; hop++) {
          if (hop >= HOPS) throw new Error(`More than ${HOPS} redirects.`);
          url = new URL(reply.location, url);
          reply = await get(url);
        }
        if (reply.status >= 400) throw new Error(`It answered ${reply.status}.`);
        const type = typeOfFile(reply.bytes);
        if (!type.startsWith("image/")) throw new Error(`It is ${reply.type || "not a picture"}, not a picture.`);
        const name = basename(url.pathname).replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "-").slice(-60) || "picture";
        const path = `${folder}/${randomUUID().slice(0, 8)}-${name}.${type.split("/")[1]}`;
        await writeFile(path, reply.bytes, { mode: 0o600 });
        return { url: address, path };
      } catch (error) {
        return { url: address, problem: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}

/** The inside of the first `<name>` element in `xml`, CDATA unwrapped and entities left alone. */
function element(xml: string, name: string): { inner: string; cdata: boolean } | undefined {
  const inner = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1];
  if (inner === undefined) return undefined;
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(inner);
  return cdata ? { inner: cdata[1], cdata: true } : { inner, cdata: false };
}

/**
 * Turns an RSS or Atom feed (a site's list of new posts) into readable text.
 *
 * - `xml`: the feed.
 * - `base`: the feed's own address, used to turn relative links into full ones.
 *
 * Each entry becomes its title as a link, then who wrote it and when, then its
 * text. A blank line separates the entries.
 *
 * Returns `{ title, text }`: the feed's title, if it has one, and the entries.
 * It does not throw.
 */
export function feedToText(xml: string, base: string): { title?: string; text: string } {
  const words = (name: string, from: string) => {
    const found = element(from, name);
    if (!found) return "";
    return htmlToText(found.cdata ? found.inner : decode(found.inner), base).text;
  };
  const entries = xml.match(/<(entry|item)\b[\s\S]*?<\/\1>/gi) ?? [];
  const first = xml.search(/<(entry|item)\b/i);
  const head = first < 0 ? xml : xml.slice(0, first);
  const text = entries.map((entry) => {
    const title = words("title", entry).replace(/\s+/g, " ");
    // Atom's link is an empty element with an href, RSS's is the address as text.
    const link =
      /<link\b(?![^>]*\brel=["'](?!alternate))[^>]*\bhref=["']([^"']+)["']/i.exec(entry)?.[1] ?? element(entry, "link")?.inner.trim();
    const by = words("name", entry) || words("dc:creator", entry) || words("author", entry);
    const when = words("published", entry) || words("pubDate", entry) || words("updated", entry);
    const body = words("content", entry) || words("description", entry) || words("summary", entry);
    return [link ? `[${title}](${decode(link)})` : title, [by, when].filter(Boolean).join(", "), body].filter(Boolean).join("\n");
  });
  return { title: words("title", head) || undefined, text: text.join("\n\n") };
}

/** The passages of `text` around each place it has `find`, from `from` on, merged where they touch, up to one part's worth. */
export function passages(text: string, find: string, from: number): { text: string; found: number; next?: number } {
  const page = text.toLowerCase();
  const word = find.toLowerCase();
  const places: number[] = [];
  for (let at = page.indexOf(word, from); at >= 0; at = page.indexOf(word, at + word.length)) places.push(at);
  const kept: [number, number][] = [];
  let size = 0;
  let next: number | undefined;
  for (const at of places) {
    const start = Math.max(from, at - AROUND);
    const end = Math.min(text.length, at + word.length + AROUND);
    const last = kept.at(-1);
    const adds = last && start <= last[1] ? end - last[1] : end - start;
    if (size + adds > SLICE) {
      next = last ? last[1] : at;
      break;
    }
    size += adds;
    if (last && start <= last[1]) last[1] = end;
    else kept.push([start, end]);
  }
  return { text: kept.map(([start, end]) => text.slice(start, end)).join("\n\n…\n\n"), found: places.length, ...(next !== undefined && { next }) };
}

/**
 * Reads a web page and returns it as plain text, 20,000 characters at a time.
 * A page that answered 400 or more comes back as its first 1,000 only.
 *
 * - `address`: the full web address, starting with `http://` or `https://`.
 * - `from`: where to start in the page's text, in characters. Default: 0. To read on, pass the `next` of the last `Page`.
 * - `find`: a word or a few, as the page would write them. Then `text` is only
 *   the passages around each place the page has them, in any case, up to
 *   20,000 characters from `from` on, and `found` is how many places there
 *   are. `next` is where to look on from, when the passages filled the part.
 *
 * An HTML page becomes readable text, with links kept as `[text](url)`. An RSS
 * or Atom feed becomes a list of its entries. Plain text, JSON and other XML
 * come back as they are. Each call reads the whole page again.
 *
 * It only reads public addresses. It refuses this machine, home and office
 * networks and other private addresses (see `isPrivate`), and checks each
 * redirect the same way. If the site answers "too many requests" (429), it
 * waits 30 to 60 seconds and tries once more.
 *
 * Returns a `Page`.
 *
 * Throws if the address is not valid or not `http` or `https`, if it is
 * private, or if the page:
 * - takes more than 30 seconds to answer,
 * - is larger than 5 MB,
 * - is not text (such as an image or a PDF),
 * - redirects more than 5 times,
 * - answers 429 twice.
 */
export async function readPage(address: string, from = 0, find?: string): Promise<Page> {
  let url = new URL(address);
  let waited = false;
  for (let hop = 0; ; hop++) {
    const reply = await get(url);
    if (reply.status >= 300 && reply.status < 400 && reply.location) {
      if (hop >= HOPS) throw new Error(`More than ${HOPS} redirects from ${address}.`);
      url = new URL(reply.location, url);
      continue;
    }
    // A model cannot wait, so a site that limits how often it is read (Reddit
    // allows about one read in 30 seconds from a server) is waited for here,
    // once, and the same address asked again.
    if (reply.status === 429 && !waited) {
      waited = true;
      hop--;
      const seconds = Math.min(Math.max(Number(reply.retryAfter) || 0, 30), 60);
      await new Promise((done) => setTimeout(done, seconds * 1000));
      continue;
    }
    // A refusal often has no body worth reading, and "not text" would hide why.
    if (reply.status === 429) throw new Error(`${url.href} answered 429 twice, too many requests. Read something else first.`);
    if (!/text|json|xml/.test(reply.type)) {
      throw new Error(reply.status >= 400 ? `${url.href} answered ${reply.status}.` : `${url.href} is ${reply.type || "not text"}, which this cannot read.`);
    }
    const { title, text } = /html/.test(reply.type)
      ? htmlToText(reply.body, url.href)
      : /xml/.test(reply.type) && /^\s*(<\?xml[^>]*>\s*)?<(feed|rss)\b/i.test(reply.body)
        ? feedToText(reply.body, url.href)
        : { title: undefined, text: reply.body };
    // A page that is not there is mostly the site's menus, and a model pays
    // for every word of it on each step after.
    const slice = reply.status >= 400 ? ERROR_PAGE : SLICE;
    if (find?.trim() && reply.status < 400) return { url: url.href, status: reply.status, title, ...passages(text, find.trim(), from) };
    const end = from + slice;
    const pictures = /html/.test(reply.type) && from === 0 && reply.status < 400 ? picturesIn(reply.body, url.href) : [];
    return { url: url.href, status: reply.status, title, text: text.slice(from, end), next: end < text.length && reply.status < 400 ? end : undefined, ...(pictures.length && { pictures }) };
  }
}
