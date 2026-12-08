#!/bin/sh
# Daily SEO run: pull Search Console data, then let Claude Code act on it within seo/PLAYBOOK.md.
#
# Runs ONLY in the dedicated worktree ~/Dev/brewstamp-seo (branch seo/auto), never in the main checkout, so it
# cannot touch work in progress. Scheduled by ~/Library/LaunchAgents/app.brewstamp.seo-daily.plist.
# Run by hand to test: ~/Dev/brewstamp-seo/scripts/seo-daily.sh   (SEO_FORCE=1 to run again on the same day)
#
# Each run is recorded in ~/Downloads/brewstamp-seo-history.html (scripts/seo-history.mjs).
#
# The agent may only edit and commit locally. This script does the publishing: it checks every changed file
# against an allow-list, pushes seo/auto and keeps one open pull request to main. Nothing goes live until
# that pull request is merged by a person.
set -eu
export PATH="$HOME/.nvm/versions/node/v20.19.2/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
cd "$(dirname "$0")/.."
BRANCH=seo/auto
TODAY=$(date +%F)
REPORT="seo/reports/$TODAY.md"
RUNLOG="seo/reports/$TODAY.run.log"
PRBODY="seo/reports/$TODAY.pr.md"
SKIPPED="seo/reports/skipped.log"
mkdir -p seo/reports
# Every outcome is recorded in the history page: seo/reports/history.html, copied to ~/Downloads.
record() { node scripts/seo-history.mjs --site brewstamp.app --status "$1" --note "$2" --pr "${3:-}" --report "$REPORT" >> "$RUNLOG" 2>&1 || true; }
skip() { echo "$TODAY $(date +%H:%M): $1" >> "$SKIPPED"; record skipped "$1"; exit 0; }

# Once per day: launchd fires this at several times in case the Mac was off; later firings stop here.
DONE="seo/reports/.done-$TODAY"
[ -e "$DONE" ] && [ -z "${SEO_FORCE:-}" ] && exit 0

[ "$(git rev-parse --abbrev-ref HEAD)" = "$BRANCH" ] || skip "not on $BRANCH (this script only runs in the brewstamp-seo worktree)"
[ -z "$(git status --porcelain)" ] || skip "worktree not clean"

# Start from current main. With a pull request still open, keep its commits and rebase them; otherwise
# (merged, closed or never opened) start again from main.
git fetch -q origin
OPEN=$(gh pr list --head "$BRANCH" --base main --state open --json number --jq 'length')
if [ "$OPEN" = "0" ]; then
  git reset -q --hard origin/main
else
  git rebase -q origin/main || { git rebase --abort; skip "open pull request no longer rebases on main; needs a look"; }
fi
START=$(git rev-parse HEAD)

node scripts/seo-report.mjs > "$REPORT" || skip "Search Console report failed, see $REPORT"

rm -f "$PRBODY"
claude -p "Follow seo/PLAYBOOK.md exactly. Today is $TODAY. Search Console report: $REPORT. If you commit a change, write the pull request description to $PRBODY." \
  --permission-mode acceptEdits \
  --allowedTools "Read" "Glob" "Grep" "Edit" "Write" \
    "Bash(npm run lint)" "Bash(npm run check:i18n)" "Bash(npx tsc --noEmit)" \
    "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" \
    "Bash(git add:*)" "Bash(git commit:*)" "Bash(git restore:*)" \
  --max-budget-usd 5 \
  > "$RUNLOG" 2>&1 || skip "claude exited with an error, see $RUNLOG"
touch "$DONE"
find seo/reports -name '.done-*' -mtime +7 -delete 2>/dev/null || true

# Anything left uncommitted is not part of the run.
git restore -q --staged . 2>/dev/null || true
git restore -q . 2>/dev/null || true
git clean -qfd -- src 2>/dev/null || true

[ "$(git rev-parse --abbrev-ref HEAD)" = "$BRANCH" ] || skip "agent left the branch; nothing published"
if [ "$(git rev-parse HEAD)" = "$START" ]; then   # no-change day
  WHY=$(grep "^$TODAY" seo/reports/no-change.log 2>/dev/null | tail -1 | sed "s/^$TODAY[: ]*//")
  record none "${WHY:-No change.}"
  exit 0
fi

# Publish only if every changed file is one the playbook allows.
ALLOWED='^(seo/LOG\.md|src/lib/llms\.ts|src/app/blog/[a-z0-9-]+/page\.tsx|src/app/alternatives/[a-z0-9-]+/page\.tsx|src/app/(features|how-it-works|faq|cafe-loyalty-app|partners)/page\.tsx)$'
CHANGED=$(git diff --name-only --diff-filter=ACDMR origin/main...HEAD)
BAD=$(printf '%s\n' "$CHANGED" | grep -Ev "$ALLOWED" || true)
ADDED=$(git diff --name-only --diff-filter=AD origin/main...HEAD)
if [ -n "$BAD" ] || [ -n "$ADDED" ]; then
  git reset -q --hard "$START"
  skip "run changed files outside the allow-list, discarded: $(printf '%s %s' "$BAD" "$ADDED" | tr '\n' ' ')"
fi

git push -q --force-with-lease -u origin "$BRANCH"
[ -s "$PRBODY" ] || echo "Daily SEO job, $TODAY. See seo/LOG.md in this branch for the reasoning." > "$PRBODY"
if [ "$OPEN" = "0" ]; then
  gh pr create --base main --head "$BRANCH" --title "SEO: daily job changes ($TODAY)" --body-file "$PRBODY" >> "$RUNLOG" 2>&1
else
  gh pr comment "$BRANCH" --body-file "$PRBODY" >> "$RUNLOG" 2>&1
fi
record change "$(git log --format=%s origin/main..HEAD | tr '\n' ' ')" "$(gh pr view "$BRANCH" --json url --jq .url 2>/dev/null || true)"
