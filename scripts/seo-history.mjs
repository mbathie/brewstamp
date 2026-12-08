#!/usr/bin/env node
// Keeps the running history of the daily SEO job and rebuilds the page Mark reads.
//
//   node scripts/seo-history.mjs --site brewstamp.app --status change|none|skipped \
//        [--report seo/reports/2026-12-08.md] [--note "what happened"] [--pr https://github.com/...]
//
// Each call records one entry for today in seo/reports/history.jsonl (local, not committed; a later
// call on the same day replaces the earlier one), then rewrites seo/reports/history.html and copies it
// to ~/Downloads/<name>-seo-history.html. No dependencies.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const arg = (name, fallback = "") => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const SITE = arg("--site");
if (!SITE) {
  console.error("seo-history: --site is required");
  process.exit(1);
}
const DIR = "seo/reports";
const STORE = join(DIR, "history.jsonl");
const HTML = join(DIR, "history.html");
const OUT = join(homedir(), "Downloads", `${SITE.split(".")[0]}-seo-history.html`);
const now = new Date();
const pad = (n) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// Pull the headline numbers out of the Markdown report written by the Search Console script.
function metrics(path) {
  if (!path || !existsSync(path)) return null;
  const md = readFileSync(path, "utf8");
  const row = (label) => {
    const m = md.match(new RegExp(`^\\| ${label} \\| ([^|]+) \\| ([^|]+) \\|`, "m"));
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : [null, null];
  };
  const [clicks, prevClicks] = row("Clicks");
  const [impressions, prevImpressions] = row("Impressions");
  const [ctr] = row("CTR");
  const [position] = row("Average position");
  if (clicks === null) return null;
  const window = md.match(/Window: (\S+) to (\S+)/);
  const index = md.split("## Index status of each sitemap URL")[1]?.split("\n## ")[0] ?? "";
  const rows = index.split("\n").filter((l) => l.startsWith("| /") || l.startsWith("| http"));
  const section = (title) => (md.split(`## ${title}`)[1]?.split("\n## ")[0] ?? "").split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| ---")).slice(1);
  const cells = (l) => l.split("|").slice(1, -1).map((c) => c.trim());
  return {
    windowStart: window?.[1] ?? "",
    windowEnd: window?.[2] ?? "",
    clicks,
    prevClicks,
    impressions,
    prevImpressions,
    ctr,
    position,
    indexed: rows.filter((l) => l.includes("| PASS |")).length,
    sitemapUrls: rows.length,
    topQueries: section("Queries (by impressions)").slice(0, 8).map((l) => {
      const c = cells(l);
      return { query: c[0], clicks: +c[1], impressions: +c[2], position: +c[4] };
    }),
    topPages: section("Pages").slice(0, 8).map((l) => {
      const c = cells(l);
      return { page: c[0], clicks: +c[1], impressions: +c[2], position: +c[4] };
    }),
  };
}

const status = arg("--status", "none");
const entry = { date: today, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, status, note: arg("--note"), pr: arg("--pr"), ...(metrics(arg("--report")) ?? {}) };

mkdirSync(DIR, { recursive: true });
const all = existsSync(STORE) ? readFileSync(STORE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const earlier = all.find((e) => e.date === today);
// A skipped firing never overwrites a real run from the same day.
if (!(earlier && status === "skipped" && earlier.status !== "skipped")) {
  const kept = all.filter((e) => e.date !== today);
  kept.push(entry);
  kept.sort((a, b) => a.date.localeCompare(b.date));
  writeFileSync(STORE, kept.map((e) => JSON.stringify(e)).join("\n") + "\n");
  all.length = 0;
  all.push(...kept);
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? "–" : Number(v).toLocaleString("en-AU", { minimumFractionDigits: d, maximumFractionDigits: d }));
const withData = all.filter((e) => typeof e.impressions === "number");
const latest = withData[withData.length - 1];

// One small line chart per measure, drawn as inline SVG. `invert` puts low values at the top (position).
function chart(title, key, { invert = false, digits = 0 } = {}) {
  const pts = withData.filter((e) => typeof e[key] === "number");
  if (pts.length < 2) return `<div class="chart"><h3>${title}</h3><p class="muted">Needs two or more runs to draw a trend.</p></div>`;
  const W = 520, H = 150, L = 46, R = 12, T = 12, B = 24;
  const vals = pts.map((e) => e[key]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= 1; hi += 1; }
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => { const f = (v - lo) / (hi - lo); return invert ? T + f * (H - T - B) : H - B - f * (H - T - B); };
  const path = pts.map((e, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(e[key]).toFixed(1)}`).join(" ");
  const marks = pts.map((e, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(e[key]).toFixed(1)}" r="${e.status === "change" ? 4 : 2}" class="${e.status === "change" ? "dot change" : "dot"}"><title>${e.date}: ${num(e[key], digits)}${e.status === "change" ? " (change made)" : ""}</title></circle>`).join("");
  return `<div class="chart"><h3>${title}</h3><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title} over time">
<line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" class="axis"/><line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" class="axis"/>
<text x="${L - 6}" y="${(invert ? y(lo) : y(hi)) + 4}" text-anchor="end">${num(invert ? lo : hi, digits)}</text><text x="${L - 6}" y="${(invert ? y(hi) : y(lo)) + 4}" text-anchor="end">${num(invert ? hi : lo, digits)}</text>
<text x="${L}" y="${H - 6}">${pts[0].date}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${pts[pts.length - 1].date}</text>
<path d="${path}" class="line"/>${marks}</svg></div>`;
}

const label = { change: "Change", none: "No change", skipped: "Skipped" };
const rows = [...all].reverse().map((e) => `<tr class="${esc(e.status)}"><td>${e.date}</td><td><span class="tag ${esc(e.status)}">${label[e.status] ?? esc(e.status)}</span></td><td class="n">${num(e.clicks)}</td><td class="n">${num(e.impressions)}</td><td class="n">${e.ctr == null ? "–" : num(e.ctr, 1) + "%"}</td><td class="n">${num(e.position, 1)}</td><td class="n">${e.sitemapUrls ? `${e.indexed}/${e.sitemapUrls}` : "–"}</td><td>${esc(e.note)}${e.pr ? ` <a href="${esc(e.pr)}">Pull request</a>` : ""}</td></tr>`).join("\n");
const changes = [...all].reverse().filter((e) => e.status === "change");
const list = (items, key) => (items?.length ? `<table><thead><tr><th>${key === "query" ? "Query" : "Page"}</th><th class="n">Clicks</th><th class="n">Impr.</th><th class="n">Pos.</th></tr></thead><tbody>${items.map((q) => `<tr><td>${esc(q[key])}</td><td class="n">${num(q.clicks)}</td><td class="n">${num(q.impressions)}</td><td class="n">${num(q.position, 1)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No data yet.</p>`);

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(SITE)} SEO history</title>
<style>
:root{--bg:#fafaf8;--card:#fff;--ink:#1c1c1a;--muted:#6b6b66;--line:#e4e2dc;--accent:#2563eb;--ok:#15803d;--warn:#b45309}
@media (prefers-color-scheme:dark){:root{--bg:#141412;--card:#1d1d1a;--ink:#ecebe6;--muted:#9a988f;--line:#33322e;--accent:#7aa7ff;--ok:#4ade80;--warn:#fbbf24}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:28px 16px 60px}h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 10px}h3{font-size:13px;margin:0 0 6px;color:var(--muted);font-weight:600}
.muted{color:var(--muted)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:18px}
.card,.chart,.box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}.card b{display:block;font-size:24px;font-variant-numeric:tabular-nums}.card small{color:var(--muted)}
.charts,.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}svg{width:100%;height:auto;display:block}svg text{font-size:10px;fill:var(--muted)}
.axis{stroke:var(--line)}.line{fill:none;stroke:var(--accent);stroke-width:2}.dot{fill:var(--accent)}.dot.change{fill:var(--warn);stroke:var(--card);stroke-width:1.5}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600;font-size:12px}
.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}td:first-child{white-space:nowrap}
.tag{font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid var(--line);white-space:nowrap}.tag.change{color:var(--warn);border-color:var(--warn)}.tag.none{color:var(--muted)}.tag.skipped{color:var(--muted);border-style:dashed}
a{color:var(--accent)}li{margin-bottom:8px}
</style></head><body><main>
<h1>${esc(SITE)}: SEO and AI-search history</h1>
<p class="muted">Written by the daily SEO job. Last run ${entry.date} ${entry.time}. ${all.length} day${all.length === 1 ? "" : "s"} recorded, ${changes.length} with a change. Figures are Search Console totals for the 28 days ending on the last day Google has data for.</p>
${latest ? `<div class="cards">
<div class="card"><small>Clicks (28 days)</small><b>${num(latest.clicks)}</b><small>previous 28: ${num(latest.prevClicks)}</small></div>
<div class="card"><small>Impressions</small><b>${num(latest.impressions)}</b><small>previous 28: ${num(latest.prevImpressions)}</small></div>
<div class="card"><small>CTR</small><b>${num(latest.ctr, 1)}%</b><small>window ends ${esc(latest.windowEnd)}</small></div>
<div class="card"><small>Average position</small><b>${num(latest.position, 1)}</b><small>lower is better</small></div>
<div class="card"><small>Sitemap pages indexed</small><b>${latest.sitemapUrls ? `${latest.indexed}/${latest.sitemapUrls}` : "–"}</b><small>of those checked</small></div>
</div>` : `<p>No Search Console data recorded yet.</p>`}
<h2>Trend</h2>
<div class="charts">${chart("Impressions (28 days)", "impressions")}${chart("Clicks (28 days)", "clicks")}${chart("Average position (higher on the chart is better)", "position", { invert: true, digits: 1 })}${chart("CTR %", "ctr", { digits: 1 })}</div>
<p class="muted">Larger orange points are days the job made a change.</p>
<h2>Changes made</h2>
<div class="box">${changes.length ? `<ul>${changes.map((e) => `<li><strong>${e.date}</strong>: ${esc(e.note)}${e.pr ? ` <a href="${esc(e.pr)}">Pull request</a>` : ""}</li>`).join("")}</ul>` : `<p class="muted">None yet. Most days the right amount of change is none.</p>`}</div>
<h2>Top queries and pages, latest run</h2>
<div class="two"><div class="box scroll">${list(latest?.topQueries, "query")}</div><div class="box scroll">${list(latest?.topPages, "page")}</div></div>
<h2>Every run</h2>
<div class="box scroll"><table><thead><tr><th>Date</th><th>Outcome</th><th class="n">Clicks</th><th class="n">Impr.</th><th class="n">CTR</th><th class="n">Pos.</th><th class="n">Indexed</th><th>Notes</th></tr></thead><tbody>
${rows}
</tbody></table></div>
</main></body></html>
`;
writeFileSync(HTML, html);
try {
  copyFileSync(HTML, OUT);
  console.log(`seo-history: ${OUT}`);
} catch (e) {
  // macOS can refuse a background job access to ~/Downloads; the copy in seo/reports is always current.
  appendFileSync(join(DIR, "skipped.log"), `${today}: could not write ${OUT} (${e.code ?? e.message}); see ${HTML}\n`);
}
