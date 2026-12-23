#!/usr/bin/env bash
# Repeatable cloud QA: static checks, tests, build, serial mobile/desktop probes.
# Heavy browser tests deliberately run one-at-a-time (SwiftShader CPU starvation
# causes false Playwright actionability failures when run in parallel).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
OUT="$ROOT/qa-out"
mkdir -p "$OUT"
FAIL=0
PORT="${CEL_QA_PORT:-3100}"
BASE="http://127.0.0.1:${PORT}"
VITE_PID=""
cleanup() { if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then kill "$VITE_PID" 2>/dev/null || true; fi; }
trap cleanup EXIT

step() { local name="$1"; shift; echo "== $name =="; if "$@"; then echo "PASS $name"; else echo "FAIL $name"; FAIL=1; fi; }

step "tsc" npx tsc --noEmit
step "physics" bash -c 'npx tsx src/game/physics.test.ts'
step "saves" bash -c 'npx tsx --test src/game/saveSlots.test.ts'
step "netcode" bash -c 'npx tsx --test src/net/netcode.test.ts'
step "online" bash -c 'npx tsx --test src/net/onlineTransport.test.ts'
step "build" npm run build

if ! curl -fsS --max-time 3 "${BASE}/" >/dev/null 2>&1; then
  node "$ROOT/node_modules/vite/bin/vite.js" --port "$PORT" --strictPort --host 127.0.0.1 >/tmp/cel-qa-vite.log 2>&1 &
  VITE_PID=$!
  for _ in $(seq 1 60); do curl -fsS --max-time 2 "${BASE}/" >/dev/null 2>&1 && break; sleep 0.5; done
fi

step "mobile-hud" bash -c "python3 scripts/probes/celestial_mobile_probe.py '${BASE}/?autostart=1&mobile=1' cloud '$OUT' > '$OUT/mobile-probe.json'"
step "vitals" bash -c "python3 scripts/probes/celestial_vitals_probe.py > '$OUT/vitals-probe.txt'"
step "visual" bash -c "python3 scripts/probes/cloud_visual_probe.py '${BASE}' '$OUT' > '$OUT/visual-probe.log' 2>&1"

echo "QA_RESULT=$([[ $FAIL == 0 ]] && echo PASS || echo FAIL)"
exit "$FAIL"
