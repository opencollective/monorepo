#!/usr/bin/env bash
# Runs one mocha test of the API in a fresh container of the security repo's sandbox image
# (`npm run reports:build-sandbox`), with the isolation of its reports sandbox
# (opencollective-security/src/sandbox/docker.ts): no network, no host variable, token or
# mount, all capabilities dropped, the user `node`, CPU, memory and process limits. The
# container has its own Postgres, so proofs run in parallel; at most AUDIT_SLOTS (4) at once.
# One call ends within AUDIT_BUDGET seconds (570), under the 10 minutes a Bash tool call may last.
#
#   prove.sh <image> <run-dir>/poc/<candidate>/poc.test.ts
#       copies the test to test/security-poc/<candidate>.test.ts in the container, runs it,
#       writes output.txt next to it, prints its end, and exits with the test's exit code,
#       or with 75 when every slot stayed busy (run it again)
#   prove.sh <image> --commit [repo]
#       prints the commit of repo (opencollective-api) the image was built from
#
# Optional: AUDIT_SLOTS (4), AUDIT_BUDGET and AUDIT_TEST_TIMEOUT seconds (570, 420),
# AUDIT_RUNTIME=runsc (gVisor). Leftover containers carry the label opencollective-security=audit.
set -euo pipefail
start=$SECONDS
budget=${AUDIT_BUDGET:-570}

usage='usage: prove.sh <image> <path/to/poc.test.ts> | prove.sh <image> --commit [repo]'
image=${1:?$usage}
target=${2:?$usage}
api=/investigation/monorepo/opencollective-api

if [ "$target" = --commit ]; then
  docker run --rm --pull never --network none --entrypoint cat "$image" /investigation/IMAGE.json |
    jq -er --arg repo "${3:-opencollective-api}" '.submodules[$repo]'
  exit 0
fi

test_file=$(realpath "$target")
[ -f "$test_file" ] || { echo "No test file at $target" >&2; exit 2; }
dir=$(dirname "$test_file")
candidate=$(basename "$dir" | tr -c 'a-zA-Z0-9_\n-' '-')

# One of AUDIT_SLOTS slots, held until this script exits. Wait for one while at least
# 4 minutes of the budget remain for the container and the test.
slots=${AUDIT_SLOTS:-4}
lock_dir=${TMPDIR:-/tmp}/security-audit-slots
mkdir -p "$lock_dir"
slot=
while [ -z "$slot" ] && ((SECONDS - start < budget - 240)); do
  for i in $(seq 1 "$slots"); do
    exec 9>"$lock_dir/$i"
    if flock -n 9; then slot=$i; break; fi
  done
  [ -n "$slot" ] || sleep 2
done
[ -n "$slot" ] || { echo "All $slots sandbox slots stayed busy: run the same command again." >&2; exit 75; }

name="oc-audit-${candidate:0:40}-$$"
trap 'docker rm --force "$name" >/dev/null 2>&1 || true' EXIT
trap 'exit 143' INT TERM HUP

runtime=()
[ -n "${AUDIT_RUNTIME:-}" ] && runtime=(--runtime "$AUDIT_RUNTIME")
docker run --detach --rm --name "$name" --label opencollective-security=audit \
  --pull never --network none --cap-drop ALL --security-opt no-new-privileges=true \
  --ipc private --user node --workdir /investigation \
  --cpus 2 --memory 4096m --memory-swap 4096m --pids-limit 2048 --shm-size 512m --init \
  ${runtime[@]+"${runtime[@]}"} \
  --env PATH=/usr/lib/postgresql/16/bin:/usr/local/bin:/usr/bin:/bin --env HOME=/home/node \
  --env LANG=C.UTF-8 --env TZ=UTC --env PGDATA=/var/lib/postgresql/data \
  --env 'NODE_CONFIG={"aws":{"s3":{"key":""}}}' \
  --entrypoint sleep "$image" 1800 >/dev/null

docker exec "$name" oc-sandbox-start >/dev/null
docker exec -i "$name" sh -c 'mkdir -p "$(dirname "$1")" && cat > "$1"' sh \
  "$api/test/security-poc/$candidate.test.ts" < "$test_file"

test_timeout=${AUDIT_TEST_TIMEOUT:-420}
left=$((budget - (SECONDS - start) - 20))
((left < test_timeout)) && test_timeout=$left
set +e
docker exec "$name" timeout --kill-after=10 "$test_timeout" \
  sh -c 'cd "$1" && npm test -- "test/security-poc/$2.test.ts"' sh "$api" "$candidate" \
  > "$dir/output.txt" 2>&1
status=$?
set -e
case "$status" in
  0) footer='exit code 0: the test run passed' ;;
  124 | 137) footer="exit code $status: timed out after ${test_timeout} s" ;;
  *) footer="exit code $status: the test run failed" ;;
esac
echo "[prove.sh] $footer" >> "$dir/output.txt"
tail -n 80 "$dir/output.txt"
exit "$status"
