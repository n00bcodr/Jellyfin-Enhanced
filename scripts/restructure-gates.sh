#!/usr/bin/env bash
# Gates for the v12 restructure. Each gate runs in a `set -e` subshell; the script exits non-zero on the first failure.
#
#   scripts/restructure-gates.sh be              backend B, T, F + INV + TOOL, as two concurrent lanes (run_lanes)
#   scripts/restructure-gates.sh fe              frontend gate G (includes INV and TOOL)
#   scripts/restructure-gates.sh all             be's lanes plus fe's output keys, each check once (merge points)
#   scripts/restructure-gates.sh browser         npm run test:browser, failures ratcheted vs baselines/browser-failures.txt
#   scripts/restructure-gates.sh r <pattern>     no stale references: fails if `git grep -nE <pattern>` matches outside artifacts/
#   scripts/restructure-gates.sh h               poster harness builds + gen-resolution-data --check
#   scripts/restructure-gates.sh inv             generate.py --check + route list == baselines/inventory-routes.txt (never regenerates)
#   scripts/restructure-gates.sh tool            python3 tests/run.py tooling + no AI attribution in commits since the base
#                                                + mutation/history path check vs baselines/mutation-check.txt
#   scripts/restructure-gates.sh bundle <out.js> raw bytes of the in-process GET /JellyfinEnhanced/bundle.js; prints nothing on stdout
#   scripts/restructure-gates.sh bundle-hash <f> prints `<stable sha256> <comment-stripped sha256>` of a bundle file
#   scripts/restructure-gates.sh size            served bundle raw and gzip -9 bytes vs client/bundle-budget.json (high on purpose)
#   scripts/restructure-gates.sh image           the HOST image tag in baselines/jf12-digest.txt still has the recorded RepoDigest
#   scripts/restructure-gates.sh quick [feature…] THE inner loop, not a merge gate: client build with its type check, inventory,
#                                                the features' node tests + architecture + guards (new failures only), changed
#                                                test files, and when a .cs file changed the features' dotnet tests + Architecture
#                                                (JE_QUICK_DOTNET=0 leaves them out). Steps overlap: tests/runner/quick.mjs.
#                                                Features default to those the diff from $JE_BASE_REF (else
#                                                restructure/integration) touches; JE_BASE_REF=HEAD: uncommitted changes only.
#   scripts/restructure-gates.sh affected record [suites] optional: records the affected map for HEAD (tests/runner/affected.py;
#                                                needs strace; `frontend` ~45 s, everything ~5 min). `quick` then adds the
#                                                tests whose traced inputs the change touches. `affected` alone = `quick`.
#
# Pre-existing test failures are ratcheted, not fixed: a dotnet or node test run passes when every failing test is
# listed in baselines/{dotnet,npm}-failures.txt and the total and passed counts are >= baselines/{dotnet,npm}-tests.txt.
# The browser suite passes when every failing test is listed in baselines/browser-failures.txt.
#
# Run dotnet gates one worktree at a time on the 16 GB worker (PLAN.md "Worktrees and parallelism"). Inside be and all
# two lanes run at once: dotnet (B, one test build, T as several test hosts), and every other suite and check under one
# budget of cores and free memory (tests/all.mjs). Tuning: JE_DOTNET_SINGLETON_SHARDS (T's singleton test hosts; default
# 3, 0 = one process), JE_GATE_WIDE_NICE (priority of the suites lane; default 5), JE_GATE_FAIL_FAST=1 (stop the other lanes at the first failure), JE_GATE_LIMIT (seconds a lane may take; default 1800),
# JE_BROWSER_WORKERS (browser tests at once; default tests/browser/run.cjs's own, one per hardware thread up to 24).
# scripts/gate-timing.py times any gate: wall, CPU and parallelism per step, test file and class.
set -euo pipefail

SELF=$(readlink -f "${BASH_SOURCE[0]}")
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
BASELINES=tests/baselines
PLUGIN=Jellyfin.Plugin.JellyfinEnhanced/JellyfinEnhanced.csproj
TESTS=tests/backend/JE.Tests.csproj

step() {
  printf '\n== %s\n' "$*" >&2
  # scripts/gate-timing.py: one `<epoch seconds> <subshell pid> <label>` line per step, so the harness can attribute
  # each process to the step whose subshell started it. Unset (the default), nothing is written.
  if [ -n "${JE_GATE_TRACE:-}" ]; then printf '%s\t%s\t%s\n' "$(date +%s.%N)" "$BASHPID" "$*" >> "$JE_GATE_TRACE"; fi
}

# scripts/gate-timing.py: keep a copy of a test report (TRX, node results, Playwright JSON) as $JE_GATE_KEEP/<name>.
# A free TCP port on 127.0.0.1 (the fixture server binds it next).
free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
keep_report() { if [ -n "${JE_GATE_KEEP:-}" ] && [ -s "$1" ]; then mkdir -p "$JE_GATE_KEEP"; cp "$1" "$JE_GATE_KEEP/$2"; fi; }

no_snapshot_updates() {
  if [ -n "${JE_UPDATE_SNAPSHOTS:-}" ]; then
    echo "JE_UPDATE_SNAPSHOTS is set; gates never update snapshots (PLAN.md gate BE). Unset it." >&2
    return 1
  fi
}

# backend.md §4: the mutation/history path check (stdlib only, no dotnet).
mutation_check() { python3 - <<'PY'
import glob, importlib.util, json, re, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location('mutations', 'tests/runner/mutations.py')
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)   # main() is guarded by __name__
defaults = set(re.findall(r"case\.get\('test_file', '([^']+)'\)", Path('tests/runner/mutations.py').read_text()))
cases = [('mutations.py', c) for c in m.CASES]
for f in sorted(glob.glob('tests/history/*-mutations.json')):
    cases += [(f, c) for c in json.load(open(f))]
bad = [f'default test_file missing: {d}' for d in defaults if not Path(d).is_file()]
for src, c in cases:
    if not Path(c['file']).is_file(): bad.append(f"{src}:{c['name']}: file missing {c['file']}"); continue
    if c.get('test_file') and not Path(c['test_file']).is_file(): bad.append(f"{src}:{c['name']}: test_file missing {c['test_file']}")
    n = Path(c['file']).read_text().count(c['before'])
    if n != 1: bad.append(f"{src}:{c['name']}: anchor occurs {n}x in {c['file']}")
print('\n'.join(sorted(bad)))
PY
}

# Failure ratchet. $1 label, $2 baseline failure list, $3/$4 baseline total/passed, $5 results file
# (`PASS|FAIL|SKIP <id>` lines), $6/$7 observed total/passed. New failures fail; listed tests that pass are a note.
ratchet() {
  local label=$1 list=$2 btotal=$3 bpassed=$4 results=$5 total=$6 passed=$7 rc=0 new gone
  new=$(sed -n 's/^FAIL //p' "$results" | LC_ALL=C sort -u | LC_ALL=C comm -23 - "$list")
  gone=$(sed -n 's/^FAIL //p' "$results" | LC_ALL=C sort -u | LC_ALL=C comm -13 - "$list")
  if [ -n "$new" ]; then
    echo "$label: $(printf '%s\n' "$new" | wc -l) failing test(s) not in $list:" >&2
    printf '  %s\n' "$new" >&2
    rc=1
  fi
  if [ -n "$gone" ]; then
    echo "$label: note: listed in $list but did not fail (now passing, or no longer run; remove it from the list):" >&2
    printf '  %s\n' "$gone" >&2
  fi
  if [ -z "$total" ] || [ -z "$passed" ]; then echo "$label: could not read the test counts" >&2; return 1; fi
  if [ "$total" -lt "$btotal" ]; then echo "$label: total $total < baseline $btotal" >&2; rc=1; fi
  if [ "$passed" -lt "$bpassed" ]; then echo "$label: passed $passed < baseline $bpassed" >&2; rc=1; fi
  echo "$label: total $total (baseline $btotal), passed $passed (baseline $bpassed), failed $(grep -c '^FAIL ' "$results" || true) (baseline list $(wc -l < "$list"))" >&2
  return "$rc"
}

# Every suite but the backend and browser tests, at the same time and under one budget of cores and memory (tests/all.mjs):
# frontend, contracts, client build, client:check, both inventories, the runners' tests, the type checker's self-test.
# Each must pass; the frontend tests' failures are ratcheted (npm test == npm run test:frontend, so this serves both FE G
# and BE F). tests/all.mjs also fails a suite that did not run all the tests in the sources.
suites() (
  set -e
  local results=artifacts/all/test-frontend.results summary=artifacts/all/summary.json rc=0 bad
  rm -f "$summary"
  # In the lanes, every failing frontend test is also written to a lane log the moment it fails, for the failure watcher.
  if [ -n "${JE_LANE_LOG_DIR:-}" ]; then export JE_EARLY_FAILURES="$JE_LANE_LOG_DIR/frontend-early.log"; fi
  node tests/all.mjs --without test:backend,test:browser || rc=$?
  [ -s "$summary" ] || { echo "tests/all.mjs ended without a summary (exit $rc)" >&2; false; }
  keep_report "$results" frontend-results.txt
  bad=$(jq -r '.[] | select((.passed | not) and (.name != "test:frontend" or .problem)) | "\(.name) \(.problem // "")"' "$summary")
  # It can fail although each suite passed, e.g. when it had to stop one of its processes for its memory.
  if [ "$rc" != 0 ] && jq -e 'all(.[]; .passed)' "$summary" >/dev/null; then bad="the run itself (exit $rc, see above)"; fi
  ratchet "npm test" "$BASELINES/npm-failures.txt" \
    "$(awk '$1=="ℹ" && $2=="tests" {print $3}' "$BASELINES/npm-tests.txt")" \
    "$(awk '$1=="ℹ" && $2=="pass" {print $3}' "$BASELINES/npm-tests.txt")" \
    "$results" "$(grep -cE '^(PASS|FAIL|SKIP) ' "$results")" "$(grep -c '^PASS ' "$results")" || rc=ratchet
  if [ -n "$bad" ]; then echo "suites that did not pass:" >&2; printf '  %s\n' "$bad" >&2; fi
  [ -z "$bad" ] && [ "$rc" != ratchet ]
)

# Build log -> sorted, de-duplicated `<code> <file relative to repo>` (no line numbers).
build_warnings() { python3 -c '
import os, re, sys
root = os.path.realpath(sys.argv[1]) + os.sep
out = set()
for line in sys.stdin:
    m = re.match(r"\s*(.+?)(?:\(\d+(?:,\d+)*\))?\s*:\s+warning\s+([A-Za-z]+\d+)\s*:", line)
    if m:
        f = m.group(1).strip()
        out.add(f"{m.group(2)} {f[len(root):] if f.startswith(root) else f}")
print("\n".join(sorted(out)))
' "$ROOT" | sed '/^$/d' | LC_ALL=C sort -u
}

inventory_routes() {
  python3 -c "import json;[print(r['verb'],r['path']) for r in sorted(json.load(open('tests/docs/production-inventory.json'))['routes'],key=lambda r:(r['path'],r['verb']))]"
}

# The commits a change owns start after this: JE_BASE_REF, else restructure/integration, else main (the trial
# checkouts have only main); HEAD itself when none exists.
change_base() {
  local ref
  for ref in ${JE_BASE_REF:-} restructure/integration main; do
    if git rev-parse -q --verify "$ref^{commit}" >/dev/null; then git merge-base HEAD "$ref"; return; fi
  done
  git rev-parse HEAD
}

# No AI attribution in commit messages (AGENTS.md): Co-Authored-By trailers or "Generated with/by" lines naming a tool.
attribution_check() (
  set -e
  local base c hits=0 pat
  base=$(change_base)
  pat='^[[:space:]]*co-authored-by:.*(claude|anthropic|codex|openai|chatgpt|copilot|gemini|cursor|devin|aider)|generated (with|by|using) .{0,40}(claude|codex|chatgpt|gpt-|copilot|gemini|cursor|openai|anthropic|\bai\b)'
  for c in $(git rev-list "$base..HEAD"); do
    while IFS= read -r line; do
      echo "  $(git rev-parse --short "$c"): $line" >&2
      hits=$((hits + 1))
    done < <(git log -1 --format=%B "$c" | grep -iE "$pat" || true)
  done
  if [ "$hits" -gt 0 ]; then echo "TOOL: $hits AI-attribution line(s) in $(git rev-parse --short "$base")..HEAD (above); reword those commits" >&2; false; fi
)

gate_inv() (
  set -e
  step "INV: generate.py --check"
  python3 tests/inventory/generate.py --check
  route_list
)
route_list() (
  set -e
  step "INV: route list vs $BASELINES/inventory-routes.txt"
  inventory_routes | diff - "$BASELINES/inventory-routes.txt"
)

tool_tests() ( set -e; step "TOOL: python3 tests/run.py tooling"; python3 tests/run.py tooling )
tool_typecheck() (
  set -e
  # The type checker (tsc-rs) must still catch every planted type error and report nothing on clean code
  # (scripts/typecheck-selftest.mjs: 129 planted errors on their recorded tree, a fixture per strictness option).
  step "TOOL: the type checker's self-test (tsc-rs: planted errors, strictness fixtures, the clean tree)"
  node scripts/typecheck-selftest.mjs
)

gate_tool() (
  set -e
  run_lanes tests=tool_tests typecheck=tool_typecheck
  history_checks
)
history_checks() (
  set -e
  step "TOOL: no AI attribution in commit messages since the base"
  attribution_check
  step "TOOL: mutation/history path check vs $BASELINES/mutation-check.txt"
  local out new
  out=$(mutation_check)
  new=$(printf '%s\n' "$out" | sed '/^$/d' | LC_ALL=C sort | LC_ALL=C comm -13 "$BASELINES/mutation-check.txt" -)
  if [ -n "$new" ]; then echo "New mutation/history path failures:" >&2; echo "$new"; false; fi
)

# B: plugin build (warning ratchet) and test build.
be_build() (
  set -e
  no_snapshot_updates
  step "B: build plugin (--no-incremental, so every warning is reported) + warnings vs $BASELINES/build-warnings.txt"
  local log new
  log=$(mktemp)
  # The build itself also runs client:check (Directory.Build.targets); the suites lane runs that once for both.
  dotnet build "$PLUGIN" -c Release -p:JellyfinTarget=jf12 -p:_JEClientPluginDirectory=checked-by-client-check --no-restore --no-incremental -tl:off | tee "$log"
  new=$(build_warnings <"$log" | LC_ALL=C comm -23 - "$BASELINES/build-warnings.txt")
  rm -f "$log"
  if [ -n "$new" ]; then echo "B: build warnings not in $BASELINES/build-warnings.txt (code file):" >&2; printf '  %s\n' "$new" >&2; false; fi
  # The plugin was just built (B, same configuration), so the test project builds against its output without building it
  # again (BuildProjectReferences=false).
  step "B: build the test project once against B's plugin build (T runs --no-build)"
  dotnet build "$TESTS" -c Release --no-restore -p:JellyfinTarget=jf12 -p:BuildProjectReferences=false -tl:off
)

# T, plus the verify:rewrite backend part (coverage floors on T's results).
# T runs as several test-host processes at once (tests/runner/dotnet_shards.py): JE_DOTNET_SINGLETON_SHARDS (default 3)
# processes split the `Plugin singleton` classes, each running them alone and one at a time as xUnit does in one process,
# and one process runs every other test with xUnit's parallel collections. Results and coverage are merged (exactly:
# coverlet JSON, hits summed per line and branch). JE_DOTNET_SINGLETON_SHARDS=0 runs the whole suite in one process.
be_t() (
  set -e
  local res rc=0 plan name filter shards=${JE_DOTNET_SINGLETON_SHARDS:-3}
  local -a names=() pids=()
  res=$(mktemp -d)
  if [ "$shards" = 0 ]; then
    plan='{"all":""}'
  else
    plan=$(python3 tests/runner/dotnet_shards.py plan --shards "$shards")
  fi
  mapfile -t names < <(jq -r 'keys[]' <<<"$plan")
  step "T: full backend suite in ${#names[@]} test host(s): ${names[*]} (failure ratchet vs $BASELINES/dotnet-failures.txt, dotnet-tests.txt)"
  # Coverlet instruments the plugin (and test) assembly in place in the output directory and restores it after the
  # run, so concurrent test hosts must not share that directory: each host runs from its own copy (hard links, except
  # the assemblies coverlet rewrites, which are real copies), inside bin/ so the tests' upward search for the
  # repository root still works. `dotnet test` still runs the project (-p:OutDir points it at the copy), so the
  # collector and settings the project's package targets supply are the same as in one process.
  local out=tests/backend/bin/Release/net10.0 shards_dir=tests/backend/bin/Release/shards f
  rm -rf "$shards_dir"
  for name in "${names[@]}"; do
    filter=$(jq -r --arg n "$name" '.[$n]' <<<"$plan")
    mkdir -p "$shards_dir"
    cp -al "$out" "$shards_dir/$name"
    for f in "$out"/*.pdb; do
      cp --remove-destination "$f" "$shards_dir/$name/"
      cp --remove-destination "${f%.pdb}.dll" "$shards_dir/$name/"
    done
    # shellcheck disable=SC2086
    dotnet test "$TESTS" -c Release --no-restore --no-build -p:JellyfinTarget=jf12 -p:OutDir="$ROOT/$shards_dir/$name/" ${filter:+--filter "$filter"} \
      --logger "trx;LogFileName=$name.trx" --results-directory "$res/$name" --collect:"XPlat Code Coverage" \
      -- DataCollectionRunSettings.DataCollectors.DataCollector.Configuration.Format=json,cobertura >"$res/$name.log" 2>&1 &
    pids+=($!)
    if [ -n "${JE_LANE_LOG_DIR:-}" ]; then ln -sf "$res/$name.log" "$JE_LANE_LOG_DIR/dotnet-T-$name.log"; fi
  done
  for name in "${!pids[@]}"; do wait "${pids[$name]}" || rc=$?; done
  for name in "${names[@]}"; do
    echo "-- T host $name:" >&2
    grep -E '^(Passed|Failed)!|^\s+Failed |error' "$res/$name.log" >&2 || tail -n 20 "$res/$name.log" >&2
    [ -s "$res/$name/$name.trx" ] || { echo "T: $name wrote no TRX (dotnet test exit $rc); its log:" >&2; tail -n 80 "$res/$name.log" >&2; false; }
    keep_report "$res/$name/$name.trx" "T-$name.trx"
  done
  rm -rf "$shards_dir"
  python3 tests/runner/dotnet_shards.py merge "$res" "${names[@]}" > "$res/results"
  # The Architecture gates are part of T. They have no known failures: listing one does not make it pass.
  if grep -F .Architecture. "$BASELINES/dotnet-failures.txt" >&2; then echo "T: an Architecture test in $BASELINES/dotnet-failures.txt; those are never tolerated" >&2; false; fi
  ratchet "T (dotnet test)" "$BASELINES/dotnet-failures.txt" \
    "$(grep -oE 'Total: *[0-9]+' "$BASELINES/dotnet-tests.txt" | grep -oE '[0-9]+')" \
    "$(grep -oE 'Passed: *[0-9]+' "$BASELINES/dotnet-tests.txt" | grep -oE '[0-9]+')" \
    "$res/results" $(head -1 "$res/results")
  # `npm run verify:rewrite` (scripts/client-verify.mjs) = contracts:check, client:check, inventory:rewrite:check,
  # test:client-build, test:contract-boundary, test:frontend, then `tests/run.py backend` (dotnet test + coverage floors).
  # It stops at the first pre-existing failure, so F runs those parts here instead: test:frontend ratcheted, the dotnet
  # run reused from T, and its coverage floors checked on T's results (merged over T's hosts).
  step "F: verify:rewrite backend part: coverage floors on T's results (tests/runner/coverage.py)"
  python3 tests/runner/coverage.py "$res/merged"
  keep_report "$res/merged/coverage-summary.json" coverage-summary.json
  rm -rf "$res"
)

# T and the ratcheted frontend suite at the same time, each in its own subshell with its own log. The frontend suite
# runs no dotnet, so dotnet still builds and tests one process at a time. Both tails are printed; either failing fails.
# Lanes. be and all run two lanes at once, each in its own subshell with its own log:
#   dotnet     B (plugin build, warning ratchet) -> test-project build -> T (+ coverage floors on T's results)
#   suites     every other suite and check at the same time (suites, tests/all.mjs), then the route list, the attribution
#              and the mutation/history path checks [-> all: fe's output keys]
# Each lane stops at its own first failure (set -e). A lane's result is printed the moment it ends, so the first
# failure shows when it happens; then every lane's summary and tail (whole tail on failure). Any failed lane fails the
# gate. JE_GATE_FAIL_FAST=1 also stops the other lanes at the first failure (default: they run to the end).
lane_dotnet() ( set -e; be_build; be_t )
lane_suites() (
  set -e
  step "F, INV, TOOL: every suite but dotnet's and the browser's (tests/all.mjs; the frontend's failures ratcheted)"
  suites
  route_list
  history_checks
  if [ "${1:-}" = with-fe ]; then output_keys; fi
)

# stop_tree <pid>...: ends these processes and everything they started, and returns when all of it is gone. What does not
# end by itself within JE_GATE_STOP_GRACE seconds (default 10) is killed. The gate's process group is left as it is, because
# callers stop a whole gate by it. Each process is halted before its children are listed, so none can start another unseen.
# Build servers go on, because other builds of this user use them too (SERVERS in tests/runner/all/processes.mjs). An ended
# process that nobody collects (a zombie) counts as gone.
stop_tree() {
  local -a tree=("$@")
  local -a left
  local i pid deadline=$(( SECONDS + ${JE_GATE_STOP_GRACE:-10} ))
  for ((i = 0; i < ${#tree[@]}; i++)); do
    kill -STOP "${tree[i]}" 2>/dev/null || continue
    for pid in $(pgrep -P "${tree[i]}"); do
      tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -qiE '^[^ ]*VBCSCompiler|^[^ ]*dotnet .*(VBCSCompiler|/nodemode:|nodeReuse)' || tree+=("$pid")
    done
  done
  kill -TERM "${tree[@]}" 2>/dev/null
  kill -CONT "${tree[@]}" 2>/dev/null
  while :; do
    mapfile -t left < <(ps -o pid= -o stat= -p "$(IFS=,; echo "${tree[*]}")" | awk '$2 !~ /^Z/ { print $1 }')
    [ ${#left[@]} -gt 0 ] || return 0
    if [ "$SECONDS" -ge "$deadline" ]; then kill -KILL "${left[@]}" 2>/dev/null; fi
    sleep 0.1
  done
}

# run_lanes <name>=<command> ...: runs each command (a function, with its arguments) as a lane.
# A lane that has not ended after JE_GATE_LIMIT seconds (default 1800; a whole gate takes a few minutes on the slowest
# machine) hangs: it is stopped and fails, and the programs it was still running are named with the end of what each test
# host had said. The seconds are the watcher's own, so a run that is halted for a while and goes on later (a machine
# somebody plays on) loses nothing.
run_lanes() (
  set +e
  local dir t0 spec name rc failed=0 done_pid
  local -A lane_pid lane_rc lane_end
  # What still runs below each lane, the longest first: the suites and test hosts, not the shells around them.
  name_lanes() {
    local name pid log
    for name in "${!lane_pid[@]}"; do
      [ -z "${lane_rc[$name]:-}" ] || continue
      echo "lane $name was still running (seconds, program):" >&2
      ps -eo pid=,ppid=,etimes=,args= | awk -v root="${lane_pid[$name]}" '
        { pid[NR] = $1; up[$1] = $2; age[$1] = $3; $1 = $2 = $3 = ""; sub(/^ +/, ""); said[NR] = $0 }
        END { for (i = 1; i <= NR; i++) { for (p = up[pid[i]]; p && p != root; p = up[p]); if (p == root) print age[pid[i]], said[i] } }' |
        grep -vE '^[0-9]+ (bash |\(|\[|sleep [01]$|tail |tee )' | sort -rns | cut -c1-240 | head -n 30 | sed 's/^/  | /' >&2
    done
    for log in "$dir"/dotnet-T-*.log; do
      [ -s "$log" ] && ! grep -qE '^(Passed|Failed)!' "$log" || continue
      echo "test host $(basename "$log" .log) had no result; its last lines:" >&2
      tail -n 8 "$log" | cut -c1-300 | sed 's/^/  | /' >&2
    done
  }
  stop_lanes() {
    local other running=()
    for other in "${!lane_pid[@]}"; do if [ -z "${lane_rc[$other]:-}" ]; then running+=("${lane_pid[$other]}"); fi; done
    if [ ${#running[@]} -gt 0 ]; then stop_tree "${running[@]}"; fi
  }
  # What ended next (a lane, else the watcher), in done_pid; its exit code is the result. Bash before 5.3 (Ubuntu 24.04) never
  # names in `wait -n` what ended while it waited for another program, such as the tail of a lane's log, so that is asked first.
  next_end() {
    local pid
    for pid in "${lane_pid[@]}" "$watcher"; do
      case " $ended " in *" $pid "*) continue ;; esac
      kill -0 "$pid" 2>/dev/null || { done_pid=$pid; wait "$pid"; return; }
    done
    wait -n -p done_pid
  }
  dir=$(mktemp -d)
  t0=$(date +%s)
  # Lanes that start their own processes' logs (T's test hosts) put them here, so the watcher below sees them too.
  export JE_LANE_LOG_DIR=$dir
  step "lanes, concurrently: ${*%%=*} (separate logs; each result as it ends, then the tails)"
  for spec in "$@"; do
    name=${spec%%=*}
    # The lane that is one long chain (dotnet) bounds the run; the one with many parallel files (suites) has slack.
    # Under contention the chain should get the CPU first, so the wide lane runs at a lower
    # priority (JE_GATE_WIDE_NICE, default 5; 0 = all equal). Only the order in which the CPU is shared changes.
    # shellcheck disable=SC2086  # the command and its arguments are single words
    ( case $name in suites) renice -n "${JE_GATE_WIDE_NICE:-5}" -p "$BASHPID" >/dev/null ;; esac; ${spec#*=} ) >"$dir/$name.log" 2>&1 &
    lane_pid[$name]=$!
  done
  # The first failing line of any lane, as soon as it is written (a failing test, a type or build error), so a broken
  # change is reported long before its lane, let alone the gate, ends. Reporting only: every lane still runs.
  (
    seen=''
    for ((tick = 0; tick < ${JE_GATE_LIMIT:-1800}; tick++)); do
      for f in "$dir"/*.log; do
        case " $seen " in *" $f "*) continue ;; esac
        line=$(grep -m1 -E '^[[:space:]]*(✖|✘) |^[[:space:]]+Failed [A-Za-z]|error (TS|CS|MSB|NETSDK)[0-9]+|^Client build failed|failing test\(s\) not in|^not ok ' "$f" 2>/dev/null) || continue
        echo "FAILURE seen after $(( $(date +%s) - t0 )) s in lane $(basename "$f" .log) (the lane keeps running): ${line:0:300}" >&2
        seen="$seen $f"
      done
      sleep 1
    done
  ) &
  local watcher=$!
  local remaining=$# ended=
  while [ "$remaining" -gt 0 ]; do
    next_end
    rc=$?
    ended+=" $done_pid"
    if [ "$done_pid" = "$watcher" ]; then
      echo "TIMEOUT: no end after ${JE_GATE_LIMIT:-1800} s, stopping what still runs" >&2
      name_lanes
      stop_lanes
      continue
    fi
    for name in "${!lane_pid[@]}"; do
      if [ "${lane_pid[$name]}" = "$done_pid" ]; then
        remaining=$((remaining - 1))
        lane_rc[$name]=$rc
        lane_end[$name]=$(( $(date +%s) - t0 ))
        if [ "$rc" = 0 ]; then
          echo "lane $name: passed after ${lane_end[$name]} s" >&2
        else
          failed=1
          echo "lane $name: FAILED (exit $rc) after ${lane_end[$name]} s; its last lines:" >&2
          tail -n 25 "$dir/$name.log" | sed 's/^/  | /' >&2
          if [ "${JE_GATE_FAIL_FAST:-}" = 1 ]; then
            echo "JE_GATE_FAIL_FAST=1: stopping the other lanes" >&2
            stop_lanes
          fi
        fi
      fi
    done
  done
  kill "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
  for spec in "$@"; do
    name=${spec%%=*}
    step "lane $name: summary and tail (exit ${lane_rc[$name]}, ${lane_end[$name]} s)"
    grep -E '^(Passed|Failed)!|^T \(dotnet test\)|^npm test:|^ℹ (tests|pass|fail|duration_ms) |"passed"|^B: build warnings|^lane |^restructure-gates' "$dir/$name.log" >&2 || true
    if [ "${lane_rc[$name]}" = 0 ]; then tail -n 4 "$dir/$name.log" >&2; else tail -n 250 "$dir/$name.log" >&2; fi
  done
  rm -rf "$dir"
  [ "$failed" = 0 ]
)

gate_be() (
  set -e
  run_lanes dotnet=lane_dotnet suites=lane_suites
)

# The regeneration, then every check on what it wrote. (client:build type-checks before it writes.)
gate_fe() (
  set -e
  local before stale
  step "FE G: build (includes the typecheck), inventory"
  before=$(tree_state)
  npm run client:build
  npm run inventory:rewrite
  if [ "$before" != "$(tree_state)" ]; then
    stale=$(git status --porcelain -uall -- $(jq -r '.outputs | keys[]' client/generated-manifest.json) client/generated-manifest.json docs/rewrite/migration-inventory.json | cut -c4-)
    echo "fe: note: the committed generated files were not current and have been regenerated; commit them with their sources (be and all fail without them):" >&2
    printf '%s\n' "$stale" | sed 's/^/  /' >&2
  fi
  step "FE G, INV, TOOL: every suite but dotnet's and the browser's (tests/all.mjs; the frontend's failures ratcheted)"
  run_lanes suites=suites    # as a lane, so that it has the lanes' time limit
  route_list
  history_checks
  output_keys
)
output_keys() (
  set -e
  step "FE G: component-scripts.json and client/entries output keys vs restructure-base plus the approved additions"
  # restructure-base's entries unchanged (no removal, rename or reordering), and nothing added that
  # scripts/component-outputs-approved.json does not list (each with its upstream commit and why).
  node scripts/check-component-outputs.mjs
)

# Merge points: be's lanes and fe's output keys. fe's regeneration is not repeated: client:check and both inventory checks
# pass only when the committed files are what it would write. The tree is compared at the start and at the end, because
# results that belong to two trees prove nothing.
gate_all() (
  set -e
  local before after
  no_snapshot_updates
  before=$(tree_state)
  run_lanes dotnet=lane_dotnet "suites=lane_suites with-fe"
  after=$(tree_state)
  if [ "$before" != "$after" ]; then
    echo "all: the working tree changed during the run (an edit, or a step that writes outside ignored paths), so the results do not cover one tree:" >&2
    git status --short >&2
    false
  fi
)

tree_state() { { git status --porcelain=v1 -uall; git diff HEAD; } | sha256sum; }

# Playwright JSON report -> `PASS|FAIL|SKIP <identity>` per test, identity = `[project] › <repo-relative file>:<line>:<col>
# › <describe titles › test title>`, as the list reporter prints it. unexpected and flaky (retries are 0) are FAIL.
browser_results() { python3 - "$1" "$ROOT" <<'PY'
import json, os, sys
data = json.load(open(sys.argv[1]))
root_dir = data['config']['rootDir']
def walk(suite, titles):
    for spec in suite.get('specs', []):
        path = os.path.relpath(os.path.join(root_dir, spec['file']), sys.argv[2])
        for test in spec['tests']:
            status = test['status']
            outcome = 'FAIL' if status in ('unexpected', 'flaky') else 'SKIP' if status == 'skipped' else 'PASS'
            print(outcome, f"[{test['projectName']}] › {path}:{spec['line']}:{spec['column']} › {' › '.join(titles + [spec['title']])}")
    for child in suite.get('suites', []):
        walk(child, titles + [child['title']])
for file_suite in data['suites']:   # the top level is one suite per file; its title is the file, not a describe
    walk(file_suite, [])
PY
}

# What else is wrong with a browser run, one line each: $1 its JSON report, $2 its browser_results, $3 its exit code. An error
# outside a test, a spec file without a result, and a failed run that names no failing test: such a run did not test everything.
browser_problems() (
  set -e
  jq -r '.errors[]? | "error outside a test: \(.message // tostring | split("\n")[0])"' "$1"
  printf '%s\n' tests/browser/*.spec.cjs | LC_ALL=C sort |
    LC_ALL=C comm -23 - <(sed -nE 's/^[A-Z]+ \[[^]]*\] › ([^:]*):.*/\1/p' "$2" | LC_ALL=C sort -u) | sed 's/^/no result for /'
  if [ "$3" != 0 ] && ! grep -q '^FAIL ' "$2"; then echo "the run ended with exit $3 but named no failing test"; fi
)

# BROWSER (PLAN.md): npm run test:browser with a failure ratchet. New failures fail by name; a listed test that passes
# is a note (remove it from the list). Never add a line to baselines/browser-failures.txt. A run that did not test
# everything fails whatever its results say (browser_problems).
# tests/browser/run.cjs starts the longest tests first and has no deadline a busy machine can miss, so this is one run with
# as many tests at once as the machine has hardware threads, whatever else is running.
gate_browser() (
  set -e
  local dir rc=0 problems new gone
  dir=$(mktemp -d)
  step "BROWSER: npm run test:browser, failures vs $BASELINES/browser-failures.txt"
  PLAYWRIGHT_JSON_OUTPUT_NAME="$dir/results.json" npm run test:browser -- --reporter=list,json || rc=$?
  [ -s "$dir/results.json" ] || { echo "BROWSER: no JSON report written (exit $rc)" >&2; rm -rf "$dir"; false; }
  keep_report "$dir/results.json" browser-results.json
  browser_results "$dir/results.json" > "$dir/results"
  problems=$(browser_problems "$dir/results.json" "$dir/results" "$rc")
  new=$(sed -n 's/^FAIL //p' "$dir/results" | LC_ALL=C sort -u | LC_ALL=C comm -23 - "$BASELINES/browser-failures.txt")
  gone=$(sed -n 's/^FAIL //p' "$dir/results" | LC_ALL=C sort -u | LC_ALL=C comm -13 - "$BASELINES/browser-failures.txt")
  echo "BROWSER: $(wc -l < "$dir/results") tests, passed $(grep -c '^PASS ' "$dir/results" || true), failed $(grep -c '^FAIL ' "$dir/results" || true) (baseline list $(wc -l < "$BASELINES/browser-failures.txt")), skipped $(grep -c '^SKIP ' "$dir/results" || true)" >&2
  if [ -n "$gone" ]; then
    echo "BROWSER: note: listed in $BASELINES/browser-failures.txt but did not fail (remove it from the list):" >&2
    printf '  %s\n' "$gone" >&2
  fi
  rm -rf "$dir"
  if [ -n "$new" ]; then
    echo "BROWSER: $(printf '%s\n' "$new" | wc -l) failing test(s) not in $BASELINES/browser-failures.txt:" >&2
    printf '  %s\n' "$new" >&2
  fi
  if [ -n "$problems" ]; then echo "BROWSER: the run is not complete:" >&2; printf '  %s\n' "$problems" >&2; fi
  [ -z "$new" ] && [ -z "$problems" ]
)

gate_r() (
  set -e
  local pattern=$1
  step "R: stale references to /$pattern/"
  # git grep: 0 = matches (stale refs), 1 = none; anything else (e.g. a bad regex) is an error, not a pass.
  local rc=0
  git grep -nE "$pattern" -- . ':!artifacts' || rc=$?
  case $rc in
    1) return 0 ;;
    0) echo "R: stale references found" >&2; return 1 ;;
    *) echo "R: git grep failed (exit $rc)" >&2; return "$rc" ;;
  esac
)

gate_h() (
  set -e
  no_snapshot_updates
  local p
  # Unlike the backend.md loop (`|| break`, which ends the loop with status 0), a failed build fails the gate.
  for p in tests/poster/rendering/PosterTagsHarness.csproj tests/poster/pipeline/PosterTagsPipelineHarness.csproj tests/poster/parity/PosterTagParity/PosterTagParity.csproj; do
    step "H: build $p"
    dotnet build "$p" -c Release -p:JellyfinTarget=jf12
  done
  step "H: gen-resolution-data --check"
  node tests/poster/parity/gen-resolution-data.mjs --check
)

# stdout carries nothing; the dotnet log goes to stderr only on failure.
gate_bundle() (
  set -e
  local out log
  out=$(realpath -m "$1")
  log=$(mktemp)
  trap 'rm -f "$log"' EXIT
  rm -f "$out"
  if ! JE_BUNDLE_OUT="$out" dotnet test "$TESTS" -c Release --no-restore -p:JellyfinTarget=jf12 \
      --filter "FullyQualifiedName=JE.Tests.BundleDump.WritesServedBundleWhenRequested" >"$log" 2>&1; then
    cat "$log" >&2; false
  fi
  if [ ! -s "$out" ]; then
    cat "$log" >&2; echo "bundle: $out was not written (did the BundleDump test run?)" >&2; false
  fi
)

# Stable = without the bundle's own last line, `//# sourceMappingURL=bundle.js.map?v=<version>-<DLL mtime ticks>`, which
# changes on every plugin rebuild (ClientScriptBundle.cs). The ~183 per-module `//# sourceMappingURL=<module>.js.map`
# lines stay. Comment-stripped = stable minus every `// client/src/…` source comment (they are indented).
gate_bundle_hash() (
  set -e
  local map='^//# sourceMappingURL=bundle\.js\.map\?v='
  [ -f "$1" ] || { echo "bundle-hash: $1 not found" >&2; false; }
  [ "$(grep -cE "$map" "$1")" = 1 ] || { echo "bundle-hash: expected exactly one bundle.js.map?v= line in $1" >&2; false; }
  printf '%s %s\n' \
    "$(grep -vE "$map" "$1" | sha256sum | cut -d' ' -f1)" \
    "$(grep -vE "$map|^[[:space:]]*// client/src/" "$1" | sha256sum | cut -d' ' -f1)"
)

# canopy K1 bundle-size gate: the identity body of the in-process GET /JellyfinEnhanced/bundle.js (gate_bundle) must fit
# client/bundle-budget.json `limits`, raw and gzip -9 (tests/backend/Api/BundleBudgetTests.cs checks the same in T, and
# that the budget only rises with a reason). Brotli -q 11 (what the endpoint sends to browsers) is printed, not gated.
gate_size() (
  set -e
  local dir raw gzip br max_raw max_gzip rc=0
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  step "SIZE: served bundle vs client/bundle-budget.json"
  gate_bundle "$dir/bundle.js"
  raw=$(wc -c < "$dir/bundle.js")
  gzip=$(gzip -9 -n -c "$dir/bundle.js" | wc -c)
  max_raw=$(jq -e '.limits.rawBytes' client/bundle-budget.json)
  max_gzip=$(jq -e '.limits.gzipBytes' client/bundle-budget.json)
  br=$(if command -v brotli >/dev/null; then brotli -q 11 -c "$dir/bundle.js" | wc -c; else echo 'n/a (no brotli CLI)'; fi)
  echo "SIZE: raw $raw (budget $max_raw), gzip -9 $gzip (budget $max_gzip), brotli -q 11 $br" >&2
  if [ "$raw" -gt "$max_raw" ]; then echo "SIZE: raw $raw > budget $max_raw" >&2; rc=1; fi
  if [ "$gzip" -gt "$max_gzip" ]; then echo "SIZE: gzip -9 $gzip > budget $max_gzip" >&2; rc=1; fi
  if [ "$rc" != 0 ]; then
    echo "SIZE: make the bundle smaller, or raise the budget in a new client/bundle-budget.json history entry with a reason." >&2
  fi
  return "$rc"
)

# quick: the inner loop for the features a change touches (docs/feature-map.json). Not a merge gate: `all` (and
# `browser` for client changes) still run once on the final tree. Node failures are ratcheted by name only against
# baselines/npm-failures.txt, because a subset cannot meet the full-suite totals.
quick_map() { python3 - "$@" <<'PY'
import json, pathlib, re, sys
mode, args = sys.argv[1], sys.argv[2:]
features = json.load(open('docs/feature-map.json'))['features']
root = json.load(open('docs/feature-map.json'))['backendRoot']


def touched(paths):                         # changed paths -> feature names
    hit = []
    for p in paths:
        if p.endswith(('.md', '.js', '.js.map')) or p.startswith(('docs/', 'artifacts/')) or p in (
                'client/generated-manifest.json', 'tests/docs/production-inventory.json'):
            continue
        best, size = None, 0
        for f in features:
            prefixes = list(f.get('client') or []) + [x for x in (f.get('tests') or {}).get('frontend', [])
                                                      if x.startswith('tests/frontend/features/')]
            if f.get('backend'):
                prefixes += [f"{root}/{f['backend']}", f"tests/backend/Features/{f['backend']}"]
            for pre in prefixes:
                if p.startswith(pre.rstrip('/') + '/') and len(pre) > size:
                    best, size = f['name'], len(pre)
        if best is None and p.startswith(('client/src/', 'Jellyfin.Plugin.JellyfinEnhanced/', 'tests/')):
            best = 'platform'
        if best and best not in hit:
            hit.append(best)
    return hit


def node_tests(names):                      # feature names -> node test files
    unknown = set(names) - {f['name'] for f in features}
    if unknown:
        sys.exit(f"quick: unknown feature(s) {sorted(unknown)}")
    dirs = {'tests/frontend/architecture', 'tests/frontend/guards'}
    for f in features:
        if f['name'] in names:
            dirs |= set((f.get('tests') or {}).get('frontend', []))
    return sorted({str(p) for d in dirs for p in pathlib.Path(d).rglob('*.test.mjs')})


def dotnet_tests(names):                    # feature names -> what their dotnet tests' full names start with
    return ['JE.Tests.Architecture.'] + [
        f"JE.Tests.Features.{f['backend']}." for f in features if f['name'] in names and f.get('backend')]


def neighbours(paths):
    """The test classes of a changed test file, those named after a changed plugin file (UrlPolicy.cs: UrlPolicy*Tests.cs), and
    for a change in Shared/<Area>/ the tests of the feature of that name."""
    tests = [p for p in pathlib.Path('tests/backend').rglob('*Tests.cs') if p.parts[2] not in ('bin', 'obj')]
    stems = {pathlib.PurePath(p).stem for p in paths if p.endswith('.cs') and p.startswith('Jellyfin.Plugin.JellyfinEnhanced/')}
    names = set()
    for t in tests:
        if str(t) in paths or any(t.name.startswith(s) for s in stems):
            text = t.read_text(encoding='utf-8-sig')
            space = re.search(r'^\s*namespace\s+([\w.]+)', text, re.M)
            names |= {f'{space[1]}.{c}.' for c in re.findall(r'^\s*(?:(?:public|internal|sealed|partial|abstract)\s+)*class\s+(\w+)', text, re.M)} if space else set()
    backends = {f['backend'] for f in features if f.get('backend')}
    areas = {p.split('/')[2] for p in paths if p.endswith('.cs') and p.startswith('Jellyfin.Plugin.JellyfinEnhanced/Shared/')}
    return sorted(names | {f'JE.Tests.Features.{area}.' for area in areas & backends})


def not_run(paths):
    """Changed tests of the suites that quick leaves to the gates."""
    suites = {'npm run test:browser': r'tests/browser/.*\.spec\.cjs', 'python3 tests/run.py tooling': r'tests/runner/tests/.*\.py',
              'npm run test:contract-boundary': r'tools/ClientContracts/boundary\.test\.mjs',
              'npm run test:client-build': r'scripts/(client-build|tag-data|typecheck-tool)\.mjs|scripts/client/.*'}
    for command, pattern in suites.items():
        hit = [p for p in paths if re.fullmatch(pattern, p)]
        if hit:
            yield f"quick does not run what {', '.join(hit[:3])}{', ...' if len(hit) > 3 else ''} needs: {command}"


if mode == 'features':
    print(' '.join(touched(args)))
elif mode == 'tests':
    print('\n'.join(node_tests(args)))
elif mode == 'backend':
    print('\n'.join(dotnet_tests(args)))
elif mode == 'plan':                        # base commit, given feature names (or ''), changed paths -> the plan for tests/runner/quick.mjs
    base, given, paths = args[0], args[1].split(), args[2:]
    names = given or touched(paths)
    files = set(node_tests(names)) | {p for p in paths if re.fullmatch(r'tests/(frontend|client-build)/.*\.test\.mjs', p) and pathlib.Path(p).is_file()}
    sources = {str(pathlib.PurePosixPath(p)) for p in re.findall(r'Compile Include="\.\./\.\./([^"]+)"', open('tools/ClientContracts/ClientContracts.csproj').read())}
    sources |= {'contracts/bootstrap.schema.json', 'client/src/contracts/generated.ts', 'client/src/contracts/schema.ts', 'tools/ClientContracts/Program.cs'}
    print(json.dumps({'base': base, 'features': names, 'changed': paths, 'files': sorted(files), 'specs': [], 'skipped': '',
                      'dotnet': dotnet_tests(names) + neighbours(set(paths)) if any(p.endswith('.cs') for p in paths) else [],
                      'contracts': bool(sources & set(paths)), 'notes': list(not_run(paths))}))
PY
}

# The selection is made here; tests/runner/quick.mjs runs it, each step as early as its inputs allow.
gate_quick() (
  set -e
  no_snapshot_updates
  local base dir rc=0
  local -a changed
  base=$(change_base)
  mapfile -d '' -t changed < <({ git diff --name-only -z "$base"; git ls-files --others --exclude-standard -z; } | LC_ALL=C sort -zu)
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  quick_map plan "$base" "$*" "${changed[@]}" > "$dir/plan.json"
  node tests/runner/quick.mjs "$dir/plan.json" || rc=$?
  return "$rc"
)

# affected record: (re)build the affected map for HEAD (every test file run once under strace; ~5 min on 10 cores), which
# `quick` then uses. Do it on a clean base commit. `affected` alone runs `quick`.
gate_affected() (
  set -e
  no_snapshot_updates
  if [ "${1:-}" = record ]; then
    step "AFFECTED: recording the map for $(git rev-parse --short HEAD) (every test file of ${2:-every suite} once, traced)"
    python3 tests/runner/affected.py record ${2:+--suites "$2"}
    return
  fi
  echo "affected: the inner loop is \`quick\`, which uses the affected map when one is recorded; running quick" >&2
  gate_quick
)

# baselines/jf12-digest.txt: `<tag> <RepoDigest>`; the image a Docker lab runs (`je12 up --image <tag>`).
gate_image() (
  set -e
  local tag digest current
  read -r tag digest < "$BASELINES/jf12-digest.txt"
  current=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$tag")
  if ! grep -qxF "$digest" <<<"$current"; then
    echo "image: $tag is now ${current:-<missing>}, baseline $digest. Restore it with: docker pull $digest && docker tag $digest $tag; never re-record it mid-restructure." >&2
    false
  fi
  echo "image: $tag = $digest" >&2
)

usage() { sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

[ $# -ge 1 ] || usage
cmd=$1; shift
# One heavy gate at a time per machine. `all` keeps ~8.5 of 10 cores busy and needs up to ~6 GB, `browser` runs a
# test per hardware thread; side by side on a 10-core, 15 GB machine they failed. So a heavy gate started while another
# runs (in any checkout, e.g. a caller that starts `all` and `browser` together) waits for it, then runs: the two finish
# in sequence instead of failing.
# The slot is its own lock file, never JE12_GATE_LOCK, so callers that hold the gate lock cannot deadlock on it.
# JE_GATE_HEAVY_LOCK moves it; JE_GATE_SIDE_BY_SIDE=1 skips the wait.
# Everything a heavy gate starts has one place in the line of this machine's runs (tests/runner/all/machine.py). It takes
# the place first and gives it back while it waits for the slot: who has the slot may be waiting for a place. That happens
# only beside checkouts without the line: in it one gate comes after the other (--alone). Its turn stays that of its first
# ask (--since), and when this script is stopped while it waits, nothing of it runs later (--of).
case "$cmd" in
  be|fe|all|browser)
    if [ -z "${JE_GATE_HEAVY_HELD:-}" ]; then
      export JE_GATE_HEAVY_HELD=1
      in_turn=(python3 "${SELF%/*}/../tests/runner/all/machine.py" much --since "${EPOCHREALTIME/,/.}")
      [ "${JE_GATE_SIDE_BY_SIDE:-}" != 1 ] || exec "${in_turn[@]}" bash "$SELF" "$cmd" "$@"
      heavy_lock=${JE_GATE_HEAVY_LOCK:-${TMPDIR:-/tmp}/je-restructure-gates-heavy.lock}
      says="restructure-gates: another heavy gate is running on this machine; $cmd waits for it ($heavy_lock)"
      while :; do
        code=0
        "${in_turn[@]}" --of $$ --alone "$heavy_lock" flock -n -E 75 --close "$heavy_lock" bash "$SELF" "$cmd" "$@" || code=$?
        [ "$code" -eq 75 ] || exit "$code"
        [ -z "$says" ] || echo "$says" >&2
        says=
        flock "$heavy_lock" true
      done
    fi ;;
esac
case "$cmd" in
  be|fe|all|browser|h|inv|tool|size) [ $# -eq 0 ] || usage; "gate_$cmd" ;;
  r) [ $# -eq 1 ] && [ -n "$1" ] || usage; gate_r "$1" ;;
  bundle) [ $# -eq 1 ] && [ -n "$1" ] || usage; gate_bundle "$1" ;;
  bundle-hash) [ $# -eq 1 ] && [ -n "$1" ] || usage; gate_bundle_hash "$1"; exit 0 ;;
  image) [ $# -eq 0 ] || usage; gate_image ;;
  quick) gate_quick "$@" ;;
  affected) [ $# -le 2 ] || usage; gate_affected "$@" ;;
  *) usage ;;
esac
echo "restructure-gates: $cmd passed" >&2
