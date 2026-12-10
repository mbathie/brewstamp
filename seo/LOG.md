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
  most needs a better snippet; its description contains a price. (2026-12-11: its three meta descriptions were
  rewritten without the price; the JSON-LD `description` on that page and the other five comparison pages
  still carry hand-typed "$9/mo" text. Consider generating those from the plan catalogue like the offers are.)

## 2026-12-11: description on the Square Loyalty comparison page

**Data (2026-11-11 to 2026-12-08).** `/alternatives/square-loyalty` had 339 impressions, 0 clicks, position 13.3.
The two earlier runs saw the same (316 and 326 impressions, 0 clicks, position 13.6 to 13.7), so that is three
overlapping 28-day windows with no click at a position that normally gives about one click per hundred
impressions. The report does not list which queries it ranks for (none reach the top-60 query table); a page at
position 13 for Square-related queries is being seen mostly by people who already run Square, and the old
description opened with "Brewstamp is a free Square Loyalty alternative — no Square POS lock-in ..." and ended
with a hand-typed "$9/mo flat after".

**Change.** Meta description, Open Graph and Twitter descriptions only. New description: "Not on Square POS?
Brewstamp is a digital stamp card that works alongside any POS: customers scan a QR code, no app. Free for your
first {N} stamps." (the stamp count stays generated from `FREE_STAMPS`). The hand-typed price is gone from all
three descriptions, so this job could rewrite them without writing a price. Title, JSON-LD and page body
unchanged; the JSON-LD `description` still carries the old wording and price (left alone, see below). Last
change to this file before today was the 2026-11-18 price update (23 days ago).

**Expect.** A handful of clicks from people who are not on Square and see a snippet that says what the product
is (digital stamp card, QR code, no app) rather than a price. If the impressions are from Square merchants
looking for Square's own product, no description will convert them and the result will stay at zero.

**Review.** From 2027-01-08 (28 days after merge): clicks and CTR on `/alternatives/square-loyalty`. Leave its
title and descriptions alone until then. If still zero clicks with position held, the queries are the wrong
intent and the next move is to change the title (it currently leads with "Square Loyalty Alternative"), not the
description again.

**Not acted on.**
- `/blog/coffee-shop-loyalty-cards` (5,481 impressions, 0.2% CTR) was edited on 2026-11-25 (16 days ago); its
  sections and snippet stay off limits until 2026-12-16 and 2026-12-23 respectively. When it opens up: the UK
  phrasings "coffee shop loyalty scheme" (130 impressions, position 25.1) and "coffee shop loyalty programme"
  (42, 19.0) land on it and the page never uses either word; one FAQ entry using "loyalty scheme" is the
  obvious small change. The punch-card-cost question (54 impressions, position 3.1) still needs a price.
- "cafe loyalty app" fell from position 12.9 to 24.2 while impressions doubled (289 to 585). The home page ranks
  9.7 for it and `/cafe-loyalty-app` 52.3; the 2026-11-25 link change was meant to consolidate on the home
  page, so this is being watched, not acted on. Judge it from 2026-12-23.
- "coffee stamp card app" is new (219 impressions, position 32.6) and spread across seven pages, the home page
  best at 11.3. Nothing this job may edit ranks well for it.
- Index status: `/faq` moved from "URL is unknown to Google" to "Discovered - currently not indexed" (still
  never crawled). `/blog/multi-location-cafe-loyalty-program` and `/blog/why-paper-loyalty-cards-dont-work`
  unchanged; all three already under "Suggested for Mark". `/contact` is "URL is unknown to Google" but it is a
  form, not a search target.
- `src/lib/llms.ts` page lists checked against the sitemap: all guides and the six comparison pages present;
  wording still matches the pages.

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
