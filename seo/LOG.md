# SEO change log

Newest first. One entry per change made by the daily SEO job (`scripts/seo-daily.sh`, rules in
`seo/PLAYBOOK.md`): what the data showed, what changed, what to review and when. Quiet days are noted in
`seo/reports/no-change.log` (local only). Earlier manual passes are in `docs/seo-snapshots.md` and the git
history (`git log --grep SEO`).

## Suggested for Mark

Ideas the job is not allowed to act on by itself (new pages, prices, facts it doesn't have).

- 2026-12-08: `/faq` (published 2026-11-10) is still "URL is unknown to Google" after 28 days. Canonical is
  correct and it is in the sitemap and `/llms.txt`, but its only internal link is the footer and its content is
  the same FAQ list (and the same FAQPage structured data) as the home page, so Google has little reason to
  fetch or index it. Options: request indexing in Search Console, and give the page something the home page
  doesn't have (questions that only live there).
- 2026-12-08: `/blog/multi-location-cafe-loyalty-program` (published 2026-10-29) is "Discovered - currently not
  indexed", never crawled, after 40 days. Canonical is fine. It is linked only from the blog index and from
  `/blog/multiple-shops-and-team-logins`; it is not in the related-guides block. A link from the home page's
  or `/features`' multi-shop wording, plus an indexing request, would help. (Adding links means editing JSX,
  which this job doesn't do.)
- 2026-12-08: `/blog/why-paper-loyalty-cards-dont-work` is "Crawled - currently not indexed", last crawled
  2026-07-23. Two posts link to it. It covers the same ground as `/blog/coffee-shop-loyalty-cards` (paper vs
  digital), so Google most likely treats it as redundant. Consider redirecting it to that guide rather than
  rewriting it.
- 2026-12-08: the comparison pages and several posts have Brewstamp prices typed into titles, descriptions and
  body text (updated by hand on 2026-11-18). This job may not write prices, so it cannot rewrite those
  descriptions. `/alternatives/square-loyalty` (316 impressions, 0 clicks, position 13.6) is the one that
  most needs a better snippet; its description contains a price.

## 2026-12-08: description on the best-apps comparison post

**Data (2026-11-08 to 2026-12-05).** `/blog/best-coffee-shop-loyalty-apps` had 2,279 impressions and 12 clicks
(0.5%). It ranks high for owner-intent "program" queries and gets no clicks from them: "best loyalty program
for coffee shops 2026" (110 impressions, position 3.9), "best loyalty program for cafes" (92, 4.1), "best
loyalty program for coffee shops" (30, 14.7): 232 impressions, 0 clicks, and the same in the previous window
(118 impressions). The title fits those queries; the description opened with "Choosing a coffee shop loyalty
app?" followed by seven product names, and never said "loyalty program" or gave an answer.

**Change.** Meta description only, now: "The best loyalty program for a coffee shop depends on your POS and
whether customers will download an app. 7 cafe loyalty apps compared on price and lock-in." Title, Open Graph
text and page body unchanged (the description was last changed when the post was published, 2026-10-21).

**Expect.** A few clicks from the "best loyalty program for ..." queries, where there are none now. Some of
those impressions are probably citations inside Google's AI answers rather than ordinary results, in which
case the description will make little difference; the two question-style consumer queries at position 2
("best coffee loyalty apps for frequent buyers?", 142 impressions, 0 clicks) look like that and were left
alone.

**Review.** From 2027-01-05 (28 days of data after merge): CTR on the three "best loyalty program" queries and
on the page. Leave this page's title and description alone until then. If positions hold and clicks are still
zero, revert to the old description.

**Not acted on.** `/alternatives/square-loyalty` has 316 impressions and 0 clicks at position 13.6, but its
description was edited on 2026-11-18 (20 days ago, inside the 21-day limit) and contains a price; see
"Suggested for Mark".

## 2026-12-08

Daily job set up. No change made.
