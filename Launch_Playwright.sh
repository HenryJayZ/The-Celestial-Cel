#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════
#  The Celestial Cel — one-click launcher  🎀
#
#  • Installs Node deps on first run (only when node_modules is missing)
#  • Boots the Vite dev server on the first free port (3000, 3001, …)
#  • Opens the game in a Playwright Chromium window (NOT Edge)
#  • Falls back to Midori if Playwright / its browser is unavailable
#
#  Usage:
#      ./Launch_Playwright.sh                 # normal play session
#      BROWSER=midori ./Launch_Playwright.sh  # force the Midori fallback
#      CELESTIAL_HEADLESS=1 ./Launch_Playwright.sh   # headless smoke test
# ════════════════════════════════════════════════════════════════════
set -uo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR" || exit 1

PORT_BASE="${PORT:-3000}"
PORT=""
VITE_PID=""
VITE_LOG="/tmp/celestial-cel-vite.log"

c_reset=$'\033[0m'; c_pink=$'\033[1;35m'; c_yellow=$'\033[1;33m'; c_red=$'\033[1;31m'
say()  { printf '%s[Celestial Cel]%s %s\n' "$c_pink"   "$c_reset" "$*"; }
warn() { printf '%s[Celestial Cel]%s %s\n' "$c_yellow" "$c_reset" "$*"; }
die()  { printf '%s[Celestial Cel]%s %s\n' "$c_red"    "$c_reset" "$*"; exit 1; }

cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    say "Shutting down dev server (pid $VITE_PID)…"
    kill "$VITE_PID" 2>/dev/null
    wait "$VITE_PID" 2>/dev/null
  fi
  VITE_PID=""
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

port_free() {
  python3 - "$1" <<'PY' 2>/dev/null
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
try:
    s.bind(("127.0.0.1", int(sys.argv[1])))
except OSError:
    sys.exit(1)
finally:
    s.close()
PY
}

pick_port() {
  local p
  for p in $(seq "$PORT_BASE" $((PORT_BASE + 20))); do
    if port_free "$p"; then
      printf '%s' "$p"
      return 0
    fi
  done
  return 1
}

install_deps() {
  local what="$1"
  say "$what"
  # Plain install first; if upstream peer ranges disagree, retry tolerantly.
  if npm install --no-audit --no-fund --loglevel=error; then
    return 0
  fi
  warn "Strict peer resolution failed — retrying with --legacy-peer-deps."
  npm install --no-audit --no-fund --loglevel=error --legacy-peer-deps
}

ensure_deps() {
  if [[ ! -d node_modules ]]; then
    install_deps "First run — installing Node dependencies (this takes a few minutes)…" \
      || die "npm install failed. Check your network connection and retry."
    say "Dependencies installed. ✨"
  elif [[ -f node_modules/.package-lock.json && package.json -nt node_modules/.package-lock.json ]]; then
    install_deps "package.json is newer than node_modules — refreshing dependencies…" \
      || warn "Dependency refresh failed; starting with the existing node_modules anyway."
  fi
}

server_url() { printf 'http://127.0.0.1:%s/' "$1"; }

reuse_running_server() {
  local p
  for p in $(seq "$PORT_BASE" $((PORT_BASE + 20))); do
    if curl --noproxy '*' -fsS --max-time 2 "$(server_url "$p")" 2>/dev/null \
        | grep -q '<title>The Celestial Cel</title>'; then
      PORT="$p"
      say "Reusing the dev server already running on port ${p}. 🎀"
      return 0
    fi
  done
  return 1
}

start_server() {
  if reuse_running_server; then
    return 0
  fi

  PORT="$(pick_port)" || die "No free TCP port found between $PORT_BASE and $((PORT_BASE + 20))."
  say "Starting Vite dev server → http://127.0.0.1:${PORT}"

  # Run Vite's entry point directly: a single node process, so nothing gets
  # orphaned when the launcher exits (npx would leave a detached child behind).
  local vite_bin="$PROJECT_DIR/node_modules/vite/bin/vite.js"
  [[ -f "$vite_bin" ]] || die "Vite is missing from node_modules. Delete node_modules and run this launcher again."

  : >"$VITE_LOG"
  node "$vite_bin" --port "$PORT" --strictPort --host 127.0.0.1 --bypass-lock \
    >>"$VITE_LOG" 2>&1 &
  VITE_PID=$!

  local i code ready=0
  for i in $(seq 1 180); do
    if ! kill -0 "$VITE_PID" 2>/dev/null; then
      warn "Vite exited early. Last log lines:"
      tail -n 40 "$VITE_LOG"
      die "Dev server failed to start."
    fi
    code="$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${PORT}/" 2>/dev/null || true)"
    if [[ "$code" == "200" ]]; then
      ready=1
      break
    fi
    sleep 1
  done
  [[ "$ready" == "1" ]] || { tail -n 40 "$VITE_LOG"; die "Server never became reachable."; }
  say "Server is up and serving the game. 🚀"
}

launch_playwright() {
  # Exit codes: 0 = window closed normally, 2 = Playwright/browser unavailable,
  #             3 = Playwright present but the page failed to load cleanly.
  python3 - "$1" <<'PY'
import os, sys, time

url      = sys.argv[1]
headless = os.environ.get("CELESTIAL_HEADLESS") == "1"
shot     = os.environ.get("CELESTIAL_SHOT", "/tmp/celestial-smoke.png")
close_after = float(os.environ.get("CELESTIAL_CLOSE_AFTER", "0") or 0)

try:
    from playwright.sync_api import sync_playwright, Error as PWError
except Exception as exc:                                    # not installed
    print(f"PW_UNAVAILABLE: {exc}", file=sys.stderr)
    sys.exit(2)

LAUNCH_ARGS = [
    "--start-maximized",
    "--window-size=1600,900",
    "--ignore-gpu-blocklist",          # let the iGPU be used for WebGL
    "--enable-unsafe-swiftshader",     # software WebGL safety net
    "--autoplay-policy=no-user-gesture-required",
    "--disable-features=Translate,MediaRouter",
    "--hide-crash-restore-bubble",
    "--no-first-run",
    "--no-default-browser-check",
]

errors = []

def note_console(msg):
    if msg.type == "error":
        errors.append(f"[console] {msg.text}")

with sync_playwright() as pw:
    try:
        # Explicitly the bundled Chromium — never the Edge/Chrome channel.
        browser = pw.chromium.launch(
            headless=headless,
            args=LAUNCH_ARGS,
            ignore_default_args=["--enable-automation"],
        )
    except PWError as exc:
        print(f"PW_UNAVAILABLE: browser binary missing or unlaunchable: {exc}", file=sys.stderr)
        sys.exit(2)

    context = browser.new_context(no_viewport=True, accept_downloads=True)
    page = context.new_page()
    page.on("pageerror", lambda exc: errors.append(f"[pageerror] {exc}"))
    page.on("console", note_console)

    try:
        page.goto(url, wait_until="load", timeout=120_000)
        page.wait_for_timeout(4000)                      # let React + WebGL settle
        if headless:
            try:
                page.wait_for_selector("canvas", timeout=15_000)
            except PWError:
                pass
    except Exception as exc:
        print(f"PW_LOAD_ERROR: {exc}", file=sys.stderr)
        if not headless:
            print("The window is still open — check the console inside it.", flush=True)
        else:
            browser.close()
            sys.exit(3)

    title = page.title()
    gl = page.evaluate(
        "() => { try { return !!(document.createElement('canvas')"
        ".getContext('webgl2') || document.createElement('canvas').getContext('webgl')); }"
        " catch (e) { return false; } }"
    )
    renderer = page.evaluate(
        "() => { try { const c = document.createElement('canvas');"
        " const g = c.getContext('webgl2') || c.getContext('webgl'); if (!g) return 'none';"
        " const e = g.getExtension('WEBGL_debug_renderer_info');"
        " return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); }"
        " catch (e) { return 'unknown'; } }"
    )
    canvas = page.evaluate("() => document.querySelectorAll('canvas').length")
    print(f"PW_OK  title={title!r}  webgl={gl}  canvases={canvas}", flush=True)
    print(f"PW_GPU {renderer}", flush=True)

    if errors:
        print("PW_CONSOLE_ERRORS:\n  " + "\n  ".join(errors[:15]), flush=True)

    if headless:
        problems = []
        if canvas < 1:
            problems.append("no <canvas> mounted (App never rendered)")
        if errors:
            problems.append(f"{len(errors)} console/page error(s)")
        if page.locator("vite-error-overlay").count() > 0:
            problems.append("Vite error overlay visible")
        if problems:
            print("PW_SMOKE_FAIL: " + "; ".join(problems), flush=True)
            try:
                page.screenshot(path=shot)
                print(f"PW_SHOT {shot}", flush=True)
            except Exception as exc:
                print(f"PW_SHOT_FAILED {exc}", flush=True)
            browser.close()
            sys.exit(3)

    if headless or close_after > 0:
        if close_after > 0:
            page.wait_for_timeout(int(close_after * 1000))
        try:
            page.screenshot(path=shot)
            print(f"PW_SHOT {shot}", flush=True)
        except Exception as exc:
            print(f"PW_SHOT_FAILED {exc}", flush=True)
        browser.close()
        sys.exit(0)

    # Headed: stay alive until Henny closes the game window.
    print("Chromium window is live. Close it (or Ctrl+C here) to stop the server.", flush=True)
    try:
        while browser.is_connected():
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    print("Browser closed — cleaning up.", flush=True)
    try:
        browser.close()
    except Exception:
        pass
sys.exit(0)
PY
}

launch_midori() {
  if command -v midori >/dev/null 2>&1; then
    say "Opening the game in Midori…"
    midori "http://127.0.0.1:${PORT}/" >/dev/null 2>&1 &
  else
    warn "Midori is not installed either."
    warn "Serve-only mode: open  http://127.0.0.1:${PORT}/  in any browser."
  fi

  if [[ -n "$VITE_PID" ]]; then
    warn "Press Ctrl+C here when you're done to stop the server."
    wait "$VITE_PID"
  else
    warn "The dev server was already running before this launcher; leaving it up."
  fi
}

main() {
  command -v node >/dev/null 2>&1 || die "Node.js is required but was not found on PATH."
  command -v npm  >/dev/null 2>&1 || die "npm is required but was not found on PATH."
  command -v npx  >/dev/null 2>&1 || die "npx is required but was not found on PATH."

  ensure_deps
  start_server

  if [[ "${BROWSER:-}" == "midori" ]]; then
    warn "BROWSER=midori — skipping Playwright on purpose."
    launch_midori
    return 0
  fi

  launch_playwright "http://127.0.0.1:${PORT}/"
  local rc=$?

  case "$rc" in
    0) ;;
    2)
      warn "Playwright browser unavailable — switching to Midori."
      launch_midori
      ;;
    3)
      die "The page failed to load cleanly in Playwright. Server log: $VITE_LOG"
      ;;
    *)
      die "Playwright exited unexpectedly (status $rc). Server log: $VITE_LOG"
      ;;
  esac
  return 0
}

main "$@"
