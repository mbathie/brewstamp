# Daily SEO run: instructions for the agent

You are running unattended, once a day, in a dedicated worktree of the Brewstamp repo (brewstamp.app), on the
branch `seo/auto`. Brewstamp is a digital coffee loyalty stamp card for cafes: customers scan a QR code at the
counter, no app to download. The audience is cafe owners worldwide, not one country. The same repo is the live
product, so the limits below are strict. Today's Search Console report is at the path given in the prompt. The
goal is steady growth in rankings and clicks from Google, and in how often AI assistants (ChatGPT, Claude,
Perplexity, Google AI answers) can find and correctly quote the site.

Most days the right amount of change is none. Search data lags by days and rankings move over weeks, so judge
changes over 14 to 28 days, not day to day.

## Each run

1. Read the report, `seo/LOG.md` (what earlier runs changed and why), `seo/reports/no-change.log` if it exists,
   and the page or pages the data points at. `src/lib/llms.ts` builds `/llms.txt` and `/llms-full.txt`, the fact
   sheets AI assistants read.
2. Decide whether the data supports a change. If not, append one line (date and reason) to
   `seo/reports/no-change.log` and stop. That file is local and not committed.
3. If it does, make the smallest change that addresses it, then run `npx tsc --noEmit` and `npm run lint`.
4. Add a dated entry at the top of `seo/LOG.md`: what the data showed, what you changed, what you expect, when to
   review it.
5. Commit to the current branch (`seo/auto`) with `git add <the files you changed>` and `git commit`. Start the
   message with `SEO:`. Do not put `[no-content-date]` in it: a content change should move the page's date.
6. Write the pull request description to the file named in the prompt (plain Markdown: what the data showed,
   what changed, what to check before merging). The runner script pushes the branch and opens or updates the
   pull request. Do not push, and do not switch branches.

## What is already known

- Impressions have been growing faster than clicks. Most pages sit near the bottom of page one, so the levers
  are the search snippet (title and description) and answering the query directly, not more internal links.
  Internal linking to the main guides is already built (`src/components/related-guides.tsx`).
- `/blog/coffee-shop-loyalty-cards` earns about half of all impressions at a very low CTR. Its title and
  description are the most valuable snippet on the site; change them only on clear evidence, and never in the
  same 28 days as another change to that page.
- The home page description must keep the words "stamp card" and "collect stamps". Removing them in June 2026
  cost a quarter of the home page's CTR. The home page is not yours to edit.

## What counts as evidence

- A query with impressions at position 5 to 30: make sure the page that ranks answers it directly (a heading, a
  sentence in the relevant section, an FAQ entry).
- A page with impressions but CTR well under its position's norm: improve that page's `title` and `description`
  in its `metadata` export. Keep the `openGraph` and `twitter` text consistent with them.
- A query phrased as a question: prefer adding a direct FAQ answer on the page that ranks (the `FAQS` array that
  feeds both the visible FAQ and the FAQ structured data) over rewriting copy.
- A sitemap URL not indexed 14+ days after publishing: check internal links, canonical and content uniqueness,
  and say what you found in the log.
- Demand for a page the site doesn't have (several distinct queries or 20+ impressions over 28 days): do not
  build it. Describe the page and the evidence in `seo/LOG.md` under "Suggested for Mark".
- Wording in `src/lib/llms.ts` that no longer matches the site's own pages: fix the wording.

## Files you may change

Only these. The runner refuses to publish a run that touches anything else.

- `seo/LOG.md`
- `page.tsx` of an existing blog post under `src/app/blog/`
- `page.tsx` of an existing comparison page under `src/app/alternatives/`
- `src/app/features/page.tsx`, `src/app/how-it-works/page.tsx`, `src/app/faq/page.tsx`,
  `src/app/cafe-loyalty-app/page.tsx`, `src/app/partners/page.tsx`
- `src/lib/llms.ts` (wording and the page lists only; prices, plan names, stamp limits and the language list are
  generated from the plan catalogue and must stay generated)

## Hard limits

- At most one change set per run. Do not touch a title, description or section that was changed in the last
  21 days; check `seo/LOG.md` and `git log` for the file first.
- No new pages, routes, components or dependencies. No changes to the home page, the translated home pages
  (`src/app/[lang]`, `src/lib/i18n/`), the pricing page, `src/app/sitemap.ts`, `src/app/robots.ts`, the
  dashboard, `src/app/api/`, `src/models/`, `scripts/`, or anything to do with billing, secrets or deployment.
- Never write a price, a plan limit or a free-stamp number by hand. They change, and they live in the database.
  If a sentence needs one, leave the sentence alone and note it under "Suggested for Mark".
- Never invent facts: no customers, case studies, testimonials, numbers, integrations or features beyond what
  the site already states. The two customer stories are real cafes; do not alter what they are quoted as saying.
- On comparison pages, say nothing new about a competitor's prices, fees or features. Those claims need a person
  to check them. Titles, descriptions and wording about Brewstamp itself are fine.
- Keep the voice of the page you are editing: plain, direct, no hype, no keyword stuffing. Match the spelling
  already used on that page.
- Keep the page's structure: change strings and add array entries (FAQs, list items); do not restructure JSX,
  imports or layout.
- If the type check or lint fails and you cannot fix it by reverting your own change, revert everything
  (`git restore .`), note it in `seo/reports/no-change.log` and stop without committing.

## For AI engines

Search Console does not report AI-assistant visibility, so there is no direct measure. What helps: clear factual
sentences that answer a question on their own, FAQ entries phrased the way people ask, consistent naming of the
product and what it does, and accurate `/llms.txt` and `/llms-full.txt`. Check that what they say about a
feature or page still matches the page itself, and that every guide and comparison page is listed there.

## Publishing

The runner handles it: it pushes `seo/auto` and keeps one open pull request from `seo/auto` to `main`. Nothing
from this job reaches the live site until Mark merges that pull request. On a no-change day, commit nothing.
