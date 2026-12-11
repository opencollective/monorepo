#!/usr/bin/env bash
# Files one approved finding on oficonsortium/opencollective-security, as FILING.md says: issue
# type Bug, `source > harness`, the service from the fingerprint, `severity > <severity>`, and
# the extra labels given (existing labels only). A high or critical finding also becomes a
# sub-issue of SECURITY_TRACKING_ISSUE (default: the one in the security repo's .env.example).
#
#   file-issue.sh [--dry-run] <run-dir> <candidate> <critical|high|medium|low> ['type > …' 'scope > …' …]
#       reads issues/<candidate>.md (the body, its first line the fingerprint comment) and
#       issues/<candidate>.title.txt
#   file-issue.sh [--dry-run] <run-dir> <candidate> comment <issue-number>
#       posts issues/<candidate>.md as a comment on that issue
#
# Both write issues/<candidate>.url and post nothing when that URL exists, so running again is
# safe. The posted text is a copy with em and en dashes replaced: the draft stays as reviewed.
# --dry-run prints what would be posted and posts nothing.
set -euo pipefail

usage='usage: file-issue.sh [--dry-run] <run-dir> <candidate> <critical|high|medium|low> [label ...]
       file-issue.sh [--dry-run] <run-dir> <candidate> comment <issue-number>'
dry_run=
if [ "${1:-}" = --dry-run ]; then dry_run=1; shift; fi
run_dir=${1:?$usage}
candidate=${2:?$usage}
mode=${3:?$usage}
shift 3
repo=oficonsortium/opencollective-security
body="$run_dir/issues/$candidate.md"
title_file="$run_dir/issues/$candidate.title.txt"
url_file="$run_dir/issues/$candidate.url"

case "$mode" in critical | high | medium | low | comment) ;; *) echo "$usage" >&2; exit 2 ;; esac
if [ "$mode" = comment ]; then
  issue=${1:-}
  [[ "$issue" =~ ^[0-9]+$ ]] || { echo "$usage" >&2; exit 2; }
fi
if [ -s "$url_file" ]; then echo "Already posted: $(cat "$url_file")"; exit 0; fi
[ -f "$body" ] || { echo "Missing $body" >&2; exit 2; }

# The team's style: hyphens, never em or en dashes.
filed_body=$(mktemp)
trap 'rm -f "$filed_body"' EXIT
sed 's/ — / - /g; s/—/-/g; s/–/-/g' "$body" > "$filed_body"

if [ "$mode" = comment ]; then
  if [ -n "$dry_run" ]; then
    echo "Would comment on $repo#$issue:"
    cat "$filed_body"
    exit 0
  fi
  url=$(gh issue comment "$issue" -R "$repo" --body-file "$filed_body" |
    grep -o 'https://github.com/[^ ]*' | tail -n 1)
  [ -n "$url" ] || { echo "gh issue comment returned no URL: check the issue before running again" >&2; exit 1; }
  echo "$url" > "$url_file"
  echo "Commented $url"
  exit 0
fi

severity=$mode
[ -f "$title_file" ] || { echo "Missing $title_file" >&2; exit 2; }
fingerprint=$(sed -n '1s/^<!-- oc-fingerprint: \([^ ]*\) -->$/\1/p' "$body")
[ -n "$fingerprint" ] || { echo "The first line of $body is not <!-- oc-fingerprint: ... -->" >&2; exit 2; }
service=$(cut -d: -f2 <<< "$fingerprint")
title=$(head -n 1 "$title_file" | sed 's/[. ]*$//')

labels=(--label "source > harness" --label "severity > $severity")
# The repository has no `service > images` label.
case "$service" in api | frontend | rest | pdf) labels+=(--label "service > $service") ;; esac
for label in "$@"; do labels+=(--label "$label"); done
if [ -n "$dry_run" ]; then
  echo "Would file on $repo, type Bug: $title"
  printf 'label: %s\n' "${labels[@]}" | grep -v '^label: --label$'
  cat "$filed_body"
  exit 0
fi
url=$(gh issue create -R "$repo" --type Bug --title "$title" --body-file "$filed_body" "${labels[@]}" |
  grep -o 'https://github.com/[^ ]*' | tail -n 1)
[ -n "$url" ] || { echo "gh issue create returned no URL: check the repository before running again" >&2; exit 1; }
echo "$url" > "$url_file"
echo "Filed $url"

if [ "$severity" = critical ] || [ "$severity" = high ]; then
  parent=${SECURITY_TRACKING_ISSUE:-$(sed -n 's/^# *SECURITY_TRACKING_ISSUE=//p' \
    "${SECURITY_REPO:-/workspace/opencollective-security}/.env.example" 2>/dev/null | head -n 1)}
  case "$parent" in
    none) exit 0 ;;
    '') echo "No SECURITY_TRACKING_ISSUE: add $url under the tracking issue by hand" >&2; exit 0 ;;
  esac
  id=$(gh api "repos/$repo/issues/${url##*/}" --jq .id)
  gh api "repos/${parent%#*}/issues/${parent##*#}/sub_issues" -F sub_issue_id="$id" --silent
  echo "Added under $parent"
fi
