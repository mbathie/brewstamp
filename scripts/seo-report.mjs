#!/usr/bin/env node
// Search Console report for brewstamp.app, printed as Markdown. No dependencies.
//
//   node scripts/seo-report.mjs [--days 28]   (used by scripts/seo-daily.sh)
//
// Auth: reuses the Google OAuth client and refresh token saved by ~/Dev/brewstamp
// (~/.config/brewstamp/gsc-oauth-token.json: client_id, client_secret, refresh_token).
// That Google account must have access to the brewstamp.app property in Search Console.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SITE = "sc-domain:brewstamp.app";
const ORIGIN = "https://brewstamp.app";
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const DAYS = parseInt(arg("--days", "28"), 10);
const API = "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(SITE);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

async function accessToken() {
  const cfg = JSON.parse(readFileSync(join(homedir(), ".config/brewstamp/gsc-oauth-token.json"), "utf8"));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: cfg.refresh_token, client_id: cfg.client_id, client_secret: cfg.client_secret }),
  });
  if (!res.ok) throw new Error(`Token refresh failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function call(token, url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(45000),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${url} -> ${res.status} ${await res.text()}`);
  return res.json();
}

const query = async (token, startDate, endDate, dimensions, rowLimit = 250) =>
  (await call(token, `${API}/searchAnalytics/query`, { startDate, endDate, dimensions, rowLimit })).rows ?? [];

function totals(rows) {
  const t = rows.reduce((a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions, pos: a.pos + r.position * r.impressions }), { clicks: 0, impressions: 0, pos: 0 });
  return { clicks: t.clicks, impressions: t.impressions, ctr: t.impressions ? t.clicks / t.impressions : 0, position: t.impressions ? t.pos / t.impressions : 0 };
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const table = (head, rows) => (rows.length ? [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n") : "_No data._");

async function sitemapUrls() {
  const xml = await (await fetch(`${ORIGIN}/sitemap.xml`)).text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}

const token = await accessToken();

// Search Console data lags by a few days; find the last day that has any.
const probe = await query(token, iso(addDays(new Date(), -10)), iso(new Date()), ["date"], 20);
const lastDay = probe.length ? new Date(probe.map((r) => r.keys[0]).sort().pop()) : addDays(new Date(), -3);
const end = iso(lastDay);
const start = iso(addDays(lastDay, -(DAYS - 1)));
const prevEnd = iso(addDays(lastDay, -DAYS));
const prevStart = iso(addDays(lastDay, -(2 * DAYS - 1)));

const [byDate, prevByDate, queries, prevQueries, pages, queryPage] = await Promise.all([
  query(token, start, end, ["date"]),
  query(token, prevStart, prevEnd, ["date"]),
  query(token, start, end, ["query"]),
  query(token, prevStart, prevEnd, ["query"]),
  query(token, start, end, ["page"]),
  query(token, start, end, ["query", "page"], 500),
]);

const now = totals(byDate);
const prev = totals(prevByDate);
const prevQ = new Map(prevQueries.map((r) => [r.keys[0], r]));

console.log(`# Search Console report for brewstamp.app\n`);
console.log(`Run: ${iso(new Date())}. Window: ${start} to ${end} (${DAYS} days), compared with ${prevStart} to ${prevEnd}.\n`);
console.log(`## Totals\n`);
console.log(
  table(
    ["Metric", "This window", "Previous"],
    [
      ["Clicks", now.clicks, prev.clicks],
      ["Impressions", now.impressions, prev.impressions],
      ["CTR", pct(now.ctr), pct(prev.ctr)],
      ["Average position", now.position.toFixed(1), prev.position.toFixed(1)],
    ],
  ),
);

console.log(`\n## Queries (by impressions)\n`);
console.log(
  table(
    ["Query", "Clicks", "Impr", "CTR", "Pos", "Prev impr", "Prev pos"],
    queries
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 60)
      .map((r) => {
        const p = prevQ.get(r.keys[0]);
        return [r.keys[0], r.clicks, r.impressions, pct(r.ctr), r.position.toFixed(1), p ? p.impressions : 0, p ? p.position.toFixed(1) : "-"];
      }),
  ),
);

console.log(`\n## Pages\n`);
console.log(table(["Page", "Clicks", "Impr", "CTR", "Pos"], pages.sort((a, b) => b.impressions - a.impressions).slice(0, 40).map((r) => [r.keys[0].replace(ORIGIN, ""), r.clicks, r.impressions, pct(r.ctr), r.position.toFixed(1)])));

console.log(`\n## Query and page pairs (which page ranks for what)\n`);
console.log(
  table(
    ["Query", "Page", "Clicks", "Impr", "Pos"],
    queryPage
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 80)
      .map((r) => [r.keys[0], r.keys[1].replace(ORIGIN, ""), r.clicks, r.impressions, r.position.toFixed(1)]),
  ),
);

console.log(`\n## Opportunities (position 5 to 30 with impressions)\n`);
console.log(
  table(
    ["Query", "Impr", "Pos", "CTR"],
    queries
      .filter((r) => r.position >= 5 && r.position <= 30 && r.impressions >= 3)
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 30)
      .map((r) => [r.keys[0], r.impressions, r.position.toFixed(1), pct(r.ctr)]),
  ),
);

console.log(`\n## Index status of each sitemap URL\n`);
const rows = [];
// Each inspection takes a few seconds, so cap the list (the sitemap has about 50 URLs today).
for (const url of (await sitemapUrls()).slice(0, 60)) {
  try {
    const r = (await call(token, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { inspectionUrl: url, siteUrl: SITE })).inspectionResult?.indexStatusResult ?? {};
    rows.push([url.replace(ORIGIN, "") || "/", r.verdict ?? "-", r.coverageState ?? "-", r.lastCrawlTime?.slice(0, 10) ?? "never", r.googleCanonical ? r.googleCanonical.replace(ORIGIN, "") : "-"]);
  } catch (e) {
    rows.push([url.replace(ORIGIN, "") || "/", "error", String(e.message).slice(0, 80), "-", "-"]);
  }
}
console.log(table(["URL", "Verdict", "Coverage", "Last crawl", "Google canonical"], rows));

console.log(`\n## Sitemaps\n`);
const maps = (await call(token, `${API}/sitemaps`)).sitemap ?? [];
console.log(table(["Sitemap", "Last downloaded", "Pending", "Errors", "Warnings"], maps.map((m) => [m.path, m.lastDownloaded?.slice(0, 10) ?? "never", String(m.isPending), m.errors ?? 0, m.warnings ?? 0])));
