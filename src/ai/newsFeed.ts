/**
 * Real, zero-API-key latest news detector using allowlisted public HTTPS RSS feeds.
 *
 * Security & honesty guarantees:
 *  - Hardcoded HTTPS RSS allowlist only (never fetches arbitrary user URLs).
 *  - Strict request timeout (4.5s) and payload cap (1 MB).
 *  - Safe XML tag extraction + entity decoding + HTML tag stripping (no eval, no raw HTML).
 *  - In-memory TTL cache (10 minutes) for sub-millisecond repeat queries.
 *  - Tracks seen article IDs per session to genuinely detect NEW/breaking news.
 *  - Never fabricates fake headlines when offline or feeds are unreachable.
 */

import { normalizeText } from "./nlp.js";

export interface NewsArticle {
  id: string;
  source: string;
  title: string;
  summary: string;
  link: string;
  publishedAt: string;
  category: string;
}

export interface NewsCheckResult {
  articles: NewsArticle[];
  newCount: number;
  freshlyDetected: NewsArticle[];
  sourcesChecked: string[];
  sourcesFailed: string[];
  cached: boolean;
  fetchedAt: string;
  online: boolean;
  spokenSummary: string;
}

interface FeedSpec {
  id: string;
  source: string;
  url: string;
  category: string;
}

const ALLOWED_FEEDS: readonly FeedSpec[] = [
  {
    id: "myjoyonline",
    source: "MyJoyOnline (Ghana)",
    url: "https://www.myjoyonline.com/feed/",
    category: "ghana",
  },
  {
    id: "graphic",
    source: "Graphic Online (Ghana)",
    url: "https://www.graphic.com.gh/news/general-news.feed?type=rss",
    category: "ghana",
  },
  {
    id: "bbc_africa",
    source: "BBC Africa",
    url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
    category: "africa",
  },
  {
    id: "bbc_world",
    source: "BBC World",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    category: "world",
  },
  {
    id: "bbc_science",
    source: "BBC Science & Environment",
    url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml",
    category: "science",
  },
  {
    id: "bbc_tech",
    source: "BBC Technology",
    url: "https://feeds.bbci.co.uk/news/technology/rss.xml",
    category: "tech",
  },
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4500;
const MAX_FEED_BYTES = 1024 * 1024;

let cachedArticles: NewsArticle[] = [];
let cachedAt = 0;
let cachedSourcesChecked: string[] = [];
let cachedSourcesFailed: string[] = [];
const seenBySession = new Map<string, Set<string>>();

function decodeEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number.parseInt(n, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

function stripTags(raw: string): string {
  return decodeEntities(raw)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = block.match(re);
  return match ? match[1] : "";
}

function safeHttpsLink(raw: string): string {
  const trimmed = decodeEntities(raw).trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return "";
}

function parseRssItems(xml: string, spec: FeedSpec): NewsArticle[] {
  const items: NewsArticle[] = [];
  const itemMatches = xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi);
  for (const match of itemMatches) {
    if (items.length >= 8) break;
    const block = match[1];
    const title = stripTags(extractTag(block, "title")).slice(0, 180);
    if (!title) continue;
    const rawDesc =
      extractTag(block, "description") || extractTag(block, "content:encoded");
    const summary = stripTags(rawDesc).slice(0, 260);
    const link = safeHttpsLink(extractTag(block, "link"));
    const guid = stripTags(extractTag(block, "guid")) || link || title;
    const pubRaw = stripTags(extractTag(block, "pubDate"));
    const parsedDate = pubRaw ? Date.parse(pubRaw) : NaN;
    const publishedAt = Number.isFinite(parsedDate)
      ? new Date(parsedDate).toISOString()
      : new Date().toISOString();
    items.push({
      id: `${spec.id}:${guid.slice(0, 120)}`,
      source: spec.source,
      title,
      summary,
      link,
      publishedAt,
      category: spec.category,
    });
  }
  return items;
}

async function fetchOneFeed(spec: FeedSpec): Promise<NewsArticle[]> {
  const response = await fetch(spec.url, {
    method: "GET",
    headers: {
      "User-Agent": "KofiLocalAI/1.0 (RSS Reader)",
      Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  // Ensure final redirect remained on HTTPS
  if (!response.url.startsWith("https://")) {
    throw new Error("Non-HTTPS redirect blocked");
  }
  const text = await response.text();
  const capped = text.length > MAX_FEED_BYTES ? text.slice(0, MAX_FEED_BYTES) : text;
  return parseRssItems(capped, spec);
}

export function getCachedNews(topic?: string): NewsArticle[] {
  if (!topic || !topic.trim()) return [...cachedArticles];
  const qTokens = normalizeText(topic, true)
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (qTokens.length === 0) return [...cachedArticles];
  return cachedArticles.filter((article) => {
    const hay = normalizeText(
      `${article.title} ${article.summary} ${article.source} ${article.category}`,
      true,
    );
    return qTokens.some((tok) => hay.includes(tok));
  });
}

export async function fetchLatestNews(options: {
  topic?: string;
  refresh?: boolean;
  sessionId?: string;
  language?: string;
  limit?: number;
} = {}): Promise<NewsCheckResult> {
  const {
    topic,
    refresh = false,
    sessionId = "default",
    language = "en-GH",
    limit = 5,
  } = options;
  const now = Date.now();
  const cacheFresh = cachedArticles.length > 0 && now - cachedAt < CACHE_TTL_MS;
  let usedCache = cacheFresh && !refresh;

  if (!usedCache) {
    const results = await Promise.allSettled(
      ALLOWED_FEEDS.map((spec) => fetchOneFeed(spec)),
    );
    const nextArticles: NewsArticle[] = [];
    const okSources: string[] = [];
    const failSources: string[] = [];

    results.forEach((result, idx) => {
      const spec = ALLOWED_FEEDS[idx];
      if (result.status === "fulfilled" && result.value.length > 0) {
        okSources.push(spec.source);
        nextArticles.push(...result.value);
      } else {
        failSources.push(spec.source);
      }
    });

    if (nextArticles.length > 0) {
      nextArticles.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
      cachedArticles = nextArticles;
      cachedAt = now;
      cachedSourcesChecked = okSources;
      cachedSourcesFailed = failSources;
    } else if (cachedArticles.length > 0) {
      usedCache = true;
      cachedSourcesFailed = failSources;
    } else {
      cachedSourcesChecked = [];
      cachedSourcesFailed = failSources;
    }
  }

  const matched = getCachedNews(topic);
  const pool = matched.length > 0 ? matched : topic ? [] : cachedArticles;
  const selected = pool.slice(0, Math.min(Math.max(1, limit), 12));

  let seen = seenBySession.get(sessionId);
  const isFirstCheck = !seen;
  if (!seen) {
    seen = new Set();
    seenBySession.set(sessionId, seen);
  }
  const freshlyDetected: NewsArticle[] = [];
  for (const article of selected) {
    if (!seen.has(article.id)) {
      if (!isFirstCheck) freshlyDetected.push(article);
      seen.add(article.id);
    }
  }

  const online = cachedArticles.length > 0;
  const isTwi = language === "tw";
  let spokenSummary = "";

  if (!online) {
    spokenSummary = isTwi
      ? "Seesei menntumi nnya live news feeds efisɛ network nni hɔ anaa sources no ammua."
      : "I could not reach the live news feeds right now, so I am not guessing or inventing headlines. Please try again when online.";
  } else if (selected.length === 0 && topic) {
    spokenSummary = isTwi
      ? `Mennhunu latest news biara a ɛfa "${topic}" ho wɔ headlines ${cachedArticles.length} a mewɔ mu seesei.`
      : `I checked ${cachedArticles.length} live headlines from ${cachedSourcesChecked.length} sources, and none matched "${topic}" right now.`;
  } else {
    const headlineList = selected
      .slice(0, 3)
      .map((a, i) => `${i + 1}, ${a.title} (${a.source})`)
      .join(". ");
    const newBanner =
      freshlyDetected.length > 0
        ? isTwi
          ? `News foforɔ ${freshlyDetected.length} aba! `
          : `${freshlyDetected.length} new headline(s) detected since your last check! `
        : "";
    spokenSummary = isTwi
      ? `${newBanner}Kaseɛbɔ foforɔ a mehwɛe: ${headlineList}.`
      : `${newBanner}Latest headlines${topic ? ` on ${topic}` : ""}: ${headlineList}.`;
  }

  return {
    articles: selected,
    newCount: freshlyDetected.length,
    freshlyDetected,
    sourcesChecked: [...cachedSourcesChecked],
    sourcesFailed: [...cachedSourcesFailed],
    cached: usedCache,
    fetchedAt: cachedAt > 0 ? new Date(cachedAt).toISOString() : new Date().toISOString(),
    online,
    spokenSummary,
  };
}

export function clearNewsSession(sessionId: string): void {
  seenBySession.delete(sessionId);
}
