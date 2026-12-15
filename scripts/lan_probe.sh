#!/usr/bin/env bash
# Two-client LAN PVP probe: dedicated server + Vite client + desktop/mobile Playwright.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${LAN_PROBE_OUT:-/tmp/opencode/lan}"
BASE="http://127.0.0.1:3200"
PY="/home/henry/Documents/Projects/Python/venv/bin/python"
mkdir -p "$OUT"

if ss -ltn 2>/dev/null | grep -Eq ':(3199|3200)[[:space:]]'; then
  echo "ERROR: port 3199 or 3200 is already in use. Stop the existing dev/LAN server first." >&2
  exit 1
fi

SERVER_PID=""
VITE_PID=""
cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
  fi
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  wait "$VITE_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

cd "$ROOT"
LAN_PORT=3199 LAN_DEBUG=1 node --import tsx server/lanServer.ts >"$OUT/server.log" 2>&1 &
SERVER_PID=$!
DISABLE_HMR=true node node_modules/vite/bin/vite.js --port=3200 --host=0.0.0.0 --strictPort >"$OUT/vite.log" 2>&1 &
VITE_PID=$!

echo "Waiting for LAN server :3199 and Vite :3200…"
for _ in $(seq 1 120); do
  if curl --noproxy '*' -sf "http://127.0.0.1:3199/health" >/dev/null 2>&1 && curl --noproxy '*' -sf "$BASE/" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if ! curl --noproxy '*' -sf "http://127.0.0.1:3199/health" >/dev/null 2>&1; then
  echo "ERROR: LAN server did not start. See $OUT/server.log" >&2
  tail -30 "$OUT/server.log" >&2 || true
  exit 1
fi
if ! curl --noproxy '*' -sf "$BASE/" >/dev/null 2>&1; then
  echo "ERROR: Vite did not start. See $OUT/vite.log" >&2
  tail -30 "$OUT/vite.log" >&2 || true
  exit 1
fi

echo "Servers up. Running two-client probe…"
"$PY" scripts/probes/lan_two_client_probe.py "$BASE" "$OUT" 2>&1 | tee "$OUT/probe.log"
